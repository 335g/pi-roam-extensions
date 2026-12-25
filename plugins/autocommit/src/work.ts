// The worker's autocommit work, independent of Durable's hook/task plumbing: open the session's repository on its
// machine, commit a checkpoint, reorganise pending checkpoints, append the trace log and write the transcript notice.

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
import { findNewestCheckpointRun } from "./checkpoint-range.ts";
import type { OrganizerResult } from "./commit-events.ts";
import { CHECKPOINT_COMMIT_MARKER, organizeCheckpointCommits, reorganiseCheckpointRange } from "./commit-organizer.ts";
import { BACKSTOP_REORGANISE_AT } from "./commit-policy.ts";
import { configFromSettings, isJapanese } from "./config.ts";
import { execInEnv, GitOperations } from "./git-operations.ts";
import { completeTextWithModels, type ModelRef } from "./llm.ts";
import { readableText } from "./readable.ts";
import { SessionGitStore } from "./store.ts";
import { appendOrganiseTrace, eventLines } from "./trace.ts";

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
}

interface Repo {
	readonly env: ExecutionEnv;
	readonly git: GitOperations;
	readonly store: SessionGitStore;
}

/** The session's repository on the machine and folder its conversation works in (`undefined`: no environment). */
async function openRepo(deps: WorkDeps): Promise<Repo | undefined> {
	const location = await deps.open.location(conversationKey(deps.conversationId), deps.context);
	if (location === undefined) return undefined;
	const env = await deps.open.env(location, deps.context);
	if (env === undefined) return undefined;
	const git = new GitOperations((argv, ctx) => execInEnv(env, argv, ctx));
	return { env, git, store: new SessionGitStore(git, deps.context) };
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

/**
 * Commit the working tree as a checkpoint, then reorganise if enough checkpoints have piled up (the backstop for a
 * run that never ends: a single long request with dozens of tool rounds).
 */
export async function checkpointRound(deps: WorkDeps): Promise<void> {
	const repo = await openRepo(deps);
	if (repo === undefined) return;
	try {
		if (!(await repo.store.isInsideGitRepo())) return;
		const result = await runCheckpointCommit(repo.store, "wip(checkpoint): auto-commit", deps.sessionId);
		if (!result.committed) return;
		const pending = await repo.store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER, deps.sessionId);
		if (pending < BACKSTOP_REORGANISE_AT) return;
		const messages = await deps.messages();
		await reorganiseInRepo(deps, repo, "backstop", messages, deps.sessionId);
	} catch {
		// Best-effort: a failed checkpoint never breaks the agent run.
	}
}

/**
 * Reorganise the pending checkpoints before a push goes through.
 *
 * `nothing`: no pending checkpoints (the push may go); `organised`: reorganised and pushed history is safe;
 * `failed`: the pending checkpoints remain, so the push is blocked.
 */
export async function reorganiseForPush(deps: WorkDeps): Promise<"nothing" | "organised" | "failed"> {
	const repo = await openRepo(deps);
	if (repo === undefined) return "nothing";
	try {
		if (!(await repo.store.isInsideGitRepo())) return "nothing";
		const pending = await repo.store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER, deps.sessionId);
		if (pending === 0) return "nothing";
		const messages = await deps.messages();
		const answer = await reorganiseInRepo(deps, repo, "push", messages, deps.sessionId);
		return answer.organised ? "organised" : "failed";
	} catch {
		return "failed";
	}
}

/** How far back the manual command looks for a checkpoint run when HEAD has none. */
const MANUAL_HISTORY_SCAN = 200;

/** Reorganise pending checkpoints now: our own run's (after it answered) or, manually, the newest ones found. */
export async function reorganisePending(deps: WorkDeps, mode: "afterRun" | "manual"): Promise<OrganiseAnswer> {
	const repo = await openRepo(deps);
	if (repo === undefined) return { organised: false, checkpointCount: 0, commitCount: 0, lines: [] };
	try {
		const messages = await deps.messages();
		return await reorganiseInRepo(deps, repo, mode, messages, deps.sessionId);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const lines = [readableText(`autocommit: reorganisation failed — ${message}`) || "reorganisation failed"];
		await writeNotice(deps.open, deps.conversationId, notice(false, 0, 0, lines), deps.context).catch(() => {});
		return { organised: false, checkpointCount: 0, commitCount: 0, lines };
	}
}

/** The reorganisation itself over an opened repository. */
async function reorganiseInRepo(
	deps: WorkDeps,
	repo: Repo,
	mode: string,
	messages: readonly unknown[],
	targetSessionId: string | undefined,
): Promise<OrganiseAnswer> {
	const config = configFromSettings(deps.settings);
	const complete = deps.models
		? completeTextWithModels(deps.models, config, deps.sessionModel, { sessionId: deps.sessionId })
		: async (): Promise<string> => {
				throw new Error("No model available");
			};

	let result: OrganizerResult;
	if (mode === "manual") {
		// The manual command takes any checkpoint commits, not only this session's at HEAD: when HEAD has none,
		// it finds the newest contiguous run of them earlier in the history and reorganises it in place.
		const headCount = await repo.store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER);
		if (headCount > 0) {
			result = await organizeCheckpointCommits(config, messages, repo.store, complete);
		} else {
			const recent = await repo.store.listRecentCommits(MANUAL_HISTORY_SCAN);
			const run = findNewestCheckpointRun(
				recent.map((commit) => commit.subject),
				CHECKPOINT_COMMIT_MARKER,
			);
			result =
				run === null
					? { events: [], organised: false }
					: await reorganiseCheckpointRange(config, repo.store, complete, run, messages);
		}
	} else {
		result = await organizeCheckpointCommits(config, messages, repo.store, complete, targetSessionId);
	}

	const reported = result.events.some((event) => event.type !== "stage-changed");
	const answer = answerOf(result);

	if (reported || mode === "manual") {
		const noopLine = isJapanese(config)
			? "整理できるチェックポイントが見つかりませんでした。"
			: "No checkpoint commits found to organise.";
		const lines = answer.lines.length > 0 ? answer.lines : [readableText(noopLine)];
		const gitDir = await repo.git.getGitDir(deps.context);
		if (gitDir !== null) {
			await appendOrganiseTrace(repo.env, gitDir, { mode, session: deps.sessionId, result }, deps.context).catch(
				() => {},
			);
		}
		await writeNotice(
			deps.open,
			deps.conversationId,
			notice(answer.organised, answer.checkpointCount, answer.commitCount, lines),
			deps.context,
		).catch(() => {});
	}

	return answer;
}

function notice(ok: boolean, checkpointCount: number, commitCount: number, lines: string[]): OrganiseNoticeData {
	return { ok, checkpointCount, commitCount, lines };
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
