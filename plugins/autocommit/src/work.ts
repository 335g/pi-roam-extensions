// The worker's autocommit work, independent of Durable's hook/task plumbing: open the session's repository on its
// machine, commit a checkpoint, reorganise pending checkpoints (the shared batch at HEAD, and stranded runs earlier
// in the history), append the trace log and write the transcript notice.
//
// Multiple sessions may change the same repository at once: every git mutation runs under a repository-wide lock
// (`repo-lock.ts`), checkpoints are a shared batch (not per session), a push pauses other sessions' checkpoints
// through a short lease, and automatic recovery of stranded runs waits until no other session is active.

import { type Context, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type {
	ConversationId,
	Cursor,
	EntryId,
	EntryQuery,
	EntryRecord,
	ExecutionEnv,
	Models,
	Page,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type OrganiseAnswer, OrganiseNotice, type OrganiseNoticeData, type SettingsValues } from "../contract.ts";
import { runCheckpointCommit } from "./checkpoint.ts";
import { findCheckpointRuns } from "./checkpoint-range.ts";
import type { OrganizerResult } from "./commit-events.ts";
import { CHECKPOINT_COMMIT_MARKER, organizeCheckpointCommits, reorganiseCheckpointRange } from "./commit-organizer.ts";
import { BACKSTOP_REORGANISE_AT } from "./commit-policy.ts";
import { type AutocommitConfig, configFromSettings, isJapanese } from "./config.ts";
import { execInEnv, GitOperations } from "./git-operations.ts";
import { type CompleteText, completeTextWithModels, type ModelRef } from "./llm.ts";
import { readableText } from "./readable.ts";
import {
	acquireRepoLock,
	clearPushLease,
	otherActiveSessions,
	setPushLease,
	touchSessionLease,
	waitForPushLease,
} from "./repo-lock.ts";
import { SessionGitStore } from "./store.ts";
import { appendOrganiseTrace, eventLines } from "./trace.ts";

/** Per-worker state kept between afterRun passes (so a stranded notice is not repeated for the same count). */
export interface SessionState {
	strandedKey?: string;
}

/** Everything one piece of autocommit work needs from the worker. */
export interface WorkDeps {
	readonly open: OpenHarness;
	readonly sessionId: SessionId;
	/** The conversation whose location (machine, folder) and transcript this work belongs to. */
	readonly conversationId: ConversationId;
	readonly context: Context;
	/** The settings in effect at the call (live values read from the held settings thing). */
	readonly settings: SettingsValues;
	/** The harness's models; `undefined` when no hook has handed them yet (the heuristic fallback writes then). */
	readonly models: Models | undefined;
	/** The session's model reference (used when the settings name no usable model). */
	readonly sessionModel: ModelRef | undefined;
	/** The conversation's model messages (or those in the range), oldest first. */
	readonly messages: (range?: { readonly from?: EntryId; readonly to?: EntryId }) => Promise<readonly unknown[]>;
	/** Per-worker state (stranded notice throttle). */
	readonly sessionState: SessionState;
}

interface Repo {
	readonly env: ExecutionEnv;
	readonly git: GitOperations;
	readonly store: SessionGitStore;
	readonly gitDir: string | null;
}

/** How far back the manual command and stranded detection look. */
const HISTORY_SCAN = 200;
/** At most this many runs the manual command reorganises in one invocation. */
const MAX_MANUAL_STEPS = 10;
/** At most this many stranded runs an automatic recovery reorganises in one afterRun pass. */
const MAX_AUTO_STRANDED_STEPS = 5;

function emptyAnswer(): OrganiseAnswer {
	return { organised: false, checkpointCount: 0, commitCount: 0, lines: [] };
}

/** The session's repository on the machine and folder its conversation works in (`undefined`: no environment). */
async function openRepo(deps: WorkDeps): Promise<Repo | undefined> {
	const location = await deps.open.location(conversationKey(deps.conversationId), deps.context);
	if (location === undefined) return undefined;
	const env = await deps.open.env(location, deps.context);
	if (env === undefined) return undefined;
	const git = new GitOperations((argv, ctx) => execInEnv(env, argv, ctx));
	const store = new SessionGitStore(git, deps.context);
	const gitDir = await git.getGitDir(deps.context);
	return { env, git, store, gitDir };
}

/** How a conversation's entries are read (a task's `runtime.entries`, a hook's `api.entries`, a conversation's). */
export type EntryRead = (
	query: Omit<EntryQuery, "conversationId">,
	limit: number,
	cursor: Cursor | undefined,
) => Promise<Page<EntryRecord, Cursor>>;

/** Messages in the given range of a conversation read through `read`, oldest first. */
export async function readMessages(
	read: EntryRead,
	range?: { readonly from?: EntryId; readonly to?: EntryId },
): Promise<unknown[]> {
	const entries: EntryRecord[] = [];
	if (range?.from !== undefined && range.to !== undefined) {
		let cursor: Cursor | undefined;
		for (;;) {
			const page = await read({ minEntryId: range.from, maxEntryId: range.to, order: "ascending" }, 200, cursor);
			entries.push(...page.items);
			if (page.next === undefined || entries.length >= 1000) break;
			cursor = page.next;
		}
	} else {
		// No range (backstop, push, manual): the newest entries matter most.
		const page = await read({ order: "descending" }, 100, undefined);
		entries.push(...[...page.items].reverse());
	}
	const messages: unknown[] = [];
	for (const entry of entries) {
		if (entry.model !== undefined) messages.push(...entry.model);
	}
	return messages;
}

/** The LLM completion for one reorganisation (the heuristic fallback writes when no model resolves). */
function completeFor(deps: WorkDeps, config: AutocommitConfig): CompleteText {
	if (deps.models === undefined) {
		return async () => {
			throw new Error("No model available");
		};
	}
	return completeTextWithModels(deps.models, config, deps.sessionModel, { sessionId: deps.sessionId });
}

/**
 * Runs `work` under the repository-wide lock (also touched: this session's lease). `undefined` when the lock could
 * not be acquired in time or there is no git directory to lock.
 */
async function withRepoLock<T>(deps: WorkDeps, repo: Repo, work: () => Promise<T>): Promise<T | undefined> {
	if (repo.gitDir === null) return work();
	const lock = await acquireRepoLock(repo.env, repo.gitDir, deps.sessionId, deps.context);
	if (lock === undefined) return undefined;
	try {
		await touchSessionLease(repo.env, repo.gitDir, deps.sessionId, deps.context);
		return await work();
	} finally {
		await lock.release();
	}
}

/**
 * Commit the working tree as a checkpoint, then reorganise the shared batch at HEAD if enough checkpoints piled up
 * (the backstop for a run that never ends).
 */
export async function checkpointRound(deps: WorkDeps): Promise<void> {
	const repo = await openRepo(deps);
	if (repo === undefined) return;
	try {
		if (!(await repo.store.isInsideGitRepo())) return;
		if (repo.gitDir !== null && !(await waitForPushLease(repo.env, repo.gitDir, deps.context))) return;
		await withRepoLock(deps, repo, async () => {
			const result = await runCheckpointCommit(repo.store, "wip(checkpoint): auto-commit", deps.sessionId);
			if (!result.committed) return;
			const pending = await repo.store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER);
			if (pending < BACKSTOP_REORGANISE_AT) return;
			const messages = await deps.messages();
			await organiseHeadBatch(deps, repo, "backstop", messages);
		});
	} catch {
		// Best-effort: a failed checkpoint never breaks the agent run.
	}
}

/**
 * Reorganise the shared pending checkpoints before a push goes through, then place the push lease so other sessions
 * pause their checkpoints until the push's afterTool hook clears it.
 *
 * `nothing`: no pending checkpoints; `organised`: reorganised and pushed history is safe; `failed`: the pending
 * checkpoints remain (or the lock could not be taken), so the push is blocked.
 */
export async function reorganiseForPush(deps: WorkDeps): Promise<"nothing" | "organised" | "failed"> {
	const repo = await openRepo(deps);
	if (repo === undefined) return "nothing";
	try {
		if (!(await repo.store.isInsideGitRepo())) return "nothing";
		if (repo.gitDir !== null && !(await waitForPushLease(repo.env, repo.gitDir, deps.context))) return "failed";
		const outcome = await withRepoLock(deps, repo, async () => {
			const pending = await repo.store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER);
			if (pending === 0) {
				if (repo.gitDir !== null) await setPushLease(repo.env, repo.gitDir, deps.sessionId, deps.context);
				return "nothing" as const;
			}
			const messages = await deps.messages();
			const answer = await organiseHeadBatch(deps, repo, "push", messages);
			if (!answer.organised) return "failed" as const;
			// Still under the lock: no checkpoint of another session can slip in before the lease is visible.
			if (repo.gitDir !== null) await setPushLease(repo.env, repo.gitDir, deps.sessionId, deps.context);
			return "organised" as const;
		});
		if (outcome === undefined || outcome === "failed") return "failed";
		return outcome;
	} catch {
		return "failed";
	}
}

/** Removes the push lease once the push tool call is over (the ToolTask afterTool hook). */
export async function clearPushLeaseFor(
	open: OpenHarness,
	conversationId: ConversationId,
	context: Context,
): Promise<void> {
	const location = await open.location(conversationKey(conversationId), context);
	if (location === undefined) return;
	const env = await open.env(location, context);
	if (env === undefined) return;
	const git = new GitOperations((argv, ctx) => execInEnv(env, argv, ctx));
	const gitDir = await git.getGitDir(context);
	if (gitDir !== null) await clearPushLease(env, gitDir, context);
}

/** Reorganise pending checkpoints now: at the end of a run (`afterRun`) or from the command menu (`manual`). */
export async function reorganisePending(deps: WorkDeps, mode: "afterRun" | "manual"): Promise<OrganiseAnswer> {
	const repo = await openRepo(deps);
	if (repo === undefined) return emptyAnswer();
	try {
		if (!(await repo.store.isInsideGitRepo())) return emptyAnswer();
		if (repo.gitDir !== null && !(await waitForPushLease(repo.env, repo.gitDir, deps.context))) return emptyAnswer();
		const answer = await withRepoLock(deps, repo, async () => {
			const messages = await deps.messages();
			return mode === "manual" ? manualReorganise(deps, repo, messages) : afterRunReorganise(deps, repo, messages);
		});
		return answer ?? emptyAnswer();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const lines = [readableText(`autocommit: reorganisation failed — ${message}`) || "reorganisation failed"];
		await writeNotice(deps.open, deps.conversationId, noticeData(false, 0, 0, lines), deps.context).catch(() => {});
		return { organised: false, checkpointCount: 0, commitCount: 0, lines };
	}
}

/** The shared batch at HEAD: every contiguous checkpoint commit, whichever session made it. */
async function organiseHeadBatch(
	deps: WorkDeps,
	repo: Repo,
	mode: string,
	messages: readonly unknown[],
): Promise<OrganiseAnswer> {
	const config = configFromSettings(deps.settings);
	const result = await organizeCheckpointCommits(config, messages, repo.store, completeFor(deps, config));
	return reportResult(deps, repo, mode, result);
}

/** After a run ended: the shared batch at HEAD, then stranded runs earlier in the history. */
async function afterRunReorganise(deps: WorkDeps, repo: Repo, messages: readonly unknown[]): Promise<OrganiseAnswer> {
	const config = configFromSettings(deps.settings);
	let organised = false;
	let checkpointCount = 0;
	let commitCount = 0;
	const lines: string[] = [];
	const accumulate = (answer: OrganiseAnswer): void => {
		organised = organised || answer.organised;
		checkpointCount += answer.checkpointCount;
		commitCount += answer.commitCount;
		lines.push(...answer.lines);
	};

	// 1. The shared batch at HEAD.
	const headCount = await repo.store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER);
	if (headCount > 0) {
		accumulate(await organiseHeadBatch(deps, repo, "afterRun", messages));
	}

	// 2. Stranded runs left earlier in the history (below HEAD).
	const strandedRuns = async () => {
		const recent = await repo.store.listRecentCommits(HISTORY_SCAN);
		return findCheckpointRuns(
			recent.map((commit) => commit.subject),
			CHECKPOINT_COMMIT_MARKER,
		).filter((run) => run.lo > 0);
	};
	let runs = await strandedRuns();
	if (runs.length === 0) {
		deps.sessionState.strandedKey = undefined;
		return { organised, checkpointCount, commitCount, lines };
	}

	const others =
		repo.gitDir === null ? [] : await otherActiveSessions(repo.env, repo.gitDir, deps.sessionId, deps.context);
	if (others.length === 0) {
		// No other session is active: recover the stranded runs in place, under the lock (held by the caller).
		const complete = completeFor(deps, config);
		for (let step = 0; step < MAX_AUTO_STRANDED_STEPS && runs.length > 0; step++) {
			const run = runs[0];
			if (run === undefined) break;
			const result = await reorganiseCheckpointRange(config, repo.store, complete, run, messages);
			const answer = await reportResult(deps, repo, "stranded", result);
			accumulate(answer);
			if (!answer.organised) break;
			runs = await strandedRuns();
		}
		deps.sessionState.strandedKey = undefined;
	} else {
		// Other sessions are active: do not rewrite history; tell the person once for this count.
		const total = runs.reduce((sum, run) => sum + (run.hi - run.lo + 1), 0);
		const key = `${total}:${runs.length}`;
		if (deps.sessionState.strandedKey !== key) {
			deps.sessionState.strandedKey = key;
			const ja = isJapanese(config);
			const headline = ja ? "未整理のチェックポイントが残っています" : "Unorganised checkpoint commits remain";
			const line = ja
				? `履歴に未整理のチェックポイントが ${total} 件（${runs.length} か所）残っています。他のセッションが動いているため自動では書き換えませんでした。⌘K「チェックポイントを整理」で整理できます。`
				: `${total} unorganised checkpoint(s) remain in the history (${runs.length} run(s)); they were left alone while other sessions are active. Run "Organise checkpoint commits" from the command menu (⌘K) to organise them.`;
			await writeNotice(
				deps.open,
				deps.conversationId,
				{ ok: true, checkpointCount: 0, commitCount: 0, headline, lines: [readableText(line)] },
				deps.context,
			).catch(() => {});
		}
	}

	return { organised, checkpointCount, commitCount, lines };
}

/** The manual command: every pending checkpoint run (the shared batch at HEAD, then each stranded run). */
async function manualReorganise(deps: WorkDeps, repo: Repo, messages: readonly unknown[]): Promise<OrganiseAnswer> {
	const config = configFromSettings(deps.settings);
	const complete = completeFor(deps, config);
	let organised = false;
	let checkpointCount = 0;
	let commitCount = 0;
	let found = false;
	const lines: string[] = [];

	for (let step = 0; step < MAX_MANUAL_STEPS; step++) {
		let result: OrganizerResult;
		const headCount = await repo.store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER);
		if (headCount > 0) {
			result = await organizeCheckpointCommits(config, messages, repo.store, complete);
		} else {
			const recent = await repo.store.listRecentCommits(HISTORY_SCAN);
			const run = findCheckpointRuns(
				recent.map((commit) => commit.subject),
				CHECKPOINT_COMMIT_MARKER,
			)[0];
			if (run === undefined) break;
			result = await reorganiseCheckpointRange(config, repo.store, complete, run, messages);
		}
		found = true;
		const reported = result.events.some((event) => event.type !== "stage-changed");
		if (reported && repo.gitDir !== null) {
			await appendOrganiseTrace(
				repo.env,
				repo.gitDir,
				{ mode: "manual", session: deps.sessionId, result },
				deps.context,
			).catch(() => {});
		}
		const answer = answerOf(result);
		organised = organised || answer.organised;
		checkpointCount += answer.checkpointCount;
		commitCount += answer.commitCount;
		lines.push(...answer.lines);
		if (!answer.organised) break;
	}

	if (!found) {
		const noop = isJapanese(config)
			? "整理できるチェックポイントが見つかりませんでした。"
			: "No checkpoint commits found to organise.";
		await writeNotice(
			deps.open,
			deps.conversationId,
			{ ok: true, checkpointCount: 0, commitCount: 0, headline: noop, lines: [] },
			deps.context,
		).catch(() => {});
		return { organised: false, checkpointCount: 0, commitCount: 0, lines: [noop] };
	}

	await writeNotice(
		deps.open,
		deps.conversationId,
		noticeData(organised, checkpointCount, commitCount, lines),
		deps.context,
	).catch(() => {});
	deps.sessionState.strandedKey = undefined;
	return { organised, checkpointCount, commitCount, lines };
}

/** Reports a result: appends the trace log and writes the transcript notice when something was reported. */
async function reportResult(
	deps: WorkDeps,
	repo: Repo,
	mode: string,
	result: OrganizerResult,
): Promise<OrganiseAnswer> {
	const answer = answerOf(result);
	const reported = result.events.some((event) => event.type !== "stage-changed");
	if (reported) {
		if (repo.gitDir !== null) {
			await appendOrganiseTrace(
				repo.env,
				repo.gitDir,
				{ mode, session: deps.sessionId, result },
				deps.context,
			).catch(() => {});
		}
		await writeNotice(
			deps.open,
			deps.conversationId,
			noticeData(answer.organised, answer.checkpointCount, answer.commitCount, answer.lines),
			deps.context,
		).catch(() => {});
	}
	return answer;
}

function noticeData(
	ok: boolean,
	checkpointCount: number,
	commitCount: number,
	lines: string[],
	headline?: string,
): OrganiseNoticeData {
	return {
		ok,
		checkpointCount,
		commitCount,
		...(headline === undefined ? {} : { headline }),
		lines,
	};
}

/** The counts and lines one reorganisation result reports. */
function answerOf(result: OrganizerResult): OrganiseAnswer {
	let checkpointCount = 0;
	let commitCount = 0;
	for (const event of result.events) {
		if (event.type === "organised") {
			checkpointCount = event.checkpointCount;
			commitCount = event.commitCount;
		}
	}
	return {
		organised: result.organised,
		checkpointCount,
		commitCount,
		lines: eventLines(result.events)
			.map(readableText)
			.filter((line) => line !== ""),
	};
}

/**
 * Write a display-only notice entry into a conversation's transcript: it shows at once, also while the agent works,
 * and the agent never reads it (`type: "write"`).
 */
async function writeNotice(
	open: OpenHarness,
	conversationId: ConversationId,
	data: OrganiseNoticeData,
	context: Context,
): Promise<void> {
	const conversation = await open.durable.conversation(conversationId, context);
	if (conversation === undefined) return;
	await open.ready(context);
	const requestId = `autocommit:notice:${uuidv7()}`;
	await conversation.commit(async (tx) => {
		if ((await tx.submissionByRequest(conversation.id, requestId)) !== undefined) return;
		await conversation.admit(tx, {
			type: "write",
			requestId,
			entry: { kind: OrganiseNotice.kind, data },
		});
	}, context);
}
