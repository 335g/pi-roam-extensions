import type { OrganizerResult, PipelineEvent } from "./commit-events.ts";
import {
	type CommitGroup,
	type CompleteText,
	completeCommitGroups,
	extractAssistantContext,
	MAX_LLM_DIFF_CHARS,
} from "./commit-prompt.ts";
import type { AutocommitConfig } from "./config.ts";
import { detectLanguage, languageName, userMessageTexts } from "./language.ts";
import { commitGroups, fallbackSingleCommit, nameStatusLinePath, parseNameStatusPaths } from "./reorganiser-helpers.ts";
import type { ReorganiserStore } from "./store.ts";

/** Marker used for checkpoint commits created at `turn_end`. */
export const CHECKPOINT_COMMIT_MARKER = "wip(checkpoint):";

/**
 * Why a reorganisation had nothing to commit groups and collapsed into one
 * commit. The proposal returns an empty list when the model's answer could not
 * be parsed and when the diff exceeded what the model was given, so a
 * collapsed batch is not a guess — it is one of these two.
 */
const NO_GROUPS_REASON =
	"no commit groups were proposed (unparseable model answer, or the staged diff was too large to hand over)";

/** Conventional Commit `type`/`scope` extracted from a subject line. */
interface TypeScope {
	type: string;
	scope: string | null;
}

/**
 * Parse `type(scope): subject` (or `type: subject`) from a commit subject.
 * Returns `null` when the subject is not a Conventional Commit.
 */
function parseTypeScope(subject: string): TypeScope | null {
	const match = /^([a-z]+)(?:\(([^)]*)\))?!?:/.exec(subject.trim());
	if (!match) return null;
	const scope = match[2] ? match[2].trim() : "";
	return { type: match[1], scope: scope.length > 0 ? scope : null };
}

/**
 * Whether two type/scope pairs count as the same kind of change. A missing
 * scope on either side degrades to a type-only match.
 */
function typeScopeMatches(a: TypeScope, b: TypeScope): boolean {
	if (a.type !== b.type) return false;
	if (a.scope === null || b.scope === null) return true;
	return a.scope === b.scope;
}

/**
 * Jaccard similarity of two changed-file lists (order-independent):
 * `|a ∩ b| / |a ∪ b|`, in `[0, 1]`. Two empty lists score 1.
 */
export function fileSetOverlap(a: readonly string[], b: readonly string[]): number {
	const setA = new Set(a);
	const setB = new Set(b);
	if (setA.size === 0 && setB.size === 0) return 1;
	let shared = 0;
	for (const path of setA) {
		if (setB.has(path)) shared++;
	}
	return shared / (setA.size + setB.size - shared);
}

/** Seconds of committer-time gap that still counts as one previous commit group. */
export const PREVIOUS_GROUP_MAX_GAP_SECONDS = 10;
/** Upper bound on how many commits one previous group may absorb. */
export const PREVIOUS_GROUP_MAX_SIZE = 20;
/**
 * Minimum {@link fileSetOverlap} for a proposed group to count as the same
 * work as a previous commit. 0.5 means at least half the files on either side
 * are shared: one extra test file next to the file it covers still merges,
 * while an unrelated change does not.
 *
 * ponytail: fixed threshold, expose it in config when real use shows it is wrong.
 */
export const PREVIOUS_GROUP_MIN_FILE_OVERLAP = 0.5;

/** One commit in the previous commit group, with the data needed to match it. */
interface PreviousGroupMember {
	subject: string;
	files: string[];
	typeScope: TypeScope | null;
}

/** The contiguous run of commits directly below the checkpoint run. */
interface PreviousGroup {
	/** Newest first: `HEAD~checkpointCount`, `HEAD~(checkpointCount+1)`, … */
	members: PreviousGroupMember[];
	/** True when any member already exists on the upstream branch. */
	pushed: boolean;
}

/**
 * Walk from `HEAD~checkpointCount` downwards while consecutive commits are no
 * more than {@link PREVIOUS_GROUP_MAX_GAP_SECONDS} apart in committer time,
 * so the commits one `agent_end` produced as a batch are treated as a single
 * group. Returns `null` when there is no commit below the run.
 */
async function findPreviousGroup(store: ReorganiserStore, checkpointCount: number): Promise<PreviousGroup | null> {
	const members: PreviousGroupMember[] = [];
	let previousTime: number | null = null;

	for (let index = checkpointCount; index < checkpointCount + PREVIOUS_GROUP_MAX_SIZE; index++) {
		const summary = await store.getCommitSummary(`HEAD~${index}`);
		if (!summary) break;
		if (previousTime !== null && Math.abs(previousTime - summary.committerTime) > PREVIOUS_GROUP_MAX_GAP_SECONDS) {
			break;
		}
		members.push({
			subject: summary.subject,
			files: summary.files,
			typeScope: parseTypeScope(summary.subject),
		});
		previousTime = summary.committerTime;
	}

	if (members.length === 0) return null;

	// Index of the oldest member from HEAD; the group is on the remote when
	// that index has reached the upstream tip.
	const aheadCount = await store.getUpstreamAheadCount();
	const oldestIndex = checkpointCount + members.length - 1;
	const pushed = aheadCount !== null && oldestIndex >= aheadCount;
	return { members, pushed };
}

/**
 * Whether any proposed checkpoint group matches a member of the previous
 * group: a mostly shared changed-file set ({@link
 * PREVIOUS_GROUP_MIN_FILE_OVERLAP}) and a matching Conventional `type(scope)`.
 */
function hasMatchingPreviousCommit(groups: CommitGroup[], members: PreviousGroupMember[]): boolean {
	for (const group of groups) {
		const groupTypeScope = parseTypeScope(group.message);
		if (!groupTypeScope) continue;
		for (const member of members) {
			if (!member.typeScope) continue;
			if (
				fileSetOverlap(group.files, member.files) >= PREVIOUS_GROUP_MIN_FILE_OVERLAP &&
				typeScopeMatches(groupTypeScope, member.typeScope)
			) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Hard limit on the staged change set a reorganisation will touch at all.
 *
 * Above these limits the change set is not a commit anyone can review — it is
 * vendored dependencies or build output that should never have been staged —
 * so the reorganisation aborts instead of manufacturing a giant commit.
 * Between {@link MAX_LLM_DIFF_CHARS} and these limits the diff is split by
 * path bucket (see {@link proposeCommitGroups}) instead.
 */
const MAX_CHUNKED_DIFF_BYTES = 20 * 1024 * 1024;
const MAX_CHUNKED_FILES = 5_000;

/**
 * Cap on LLM calls for one reorganisation in chunked mode.
 *
 * Each call is one path bucket; past this the buckets are folded into a single
 * manifest pass, because dozens of calls per `agent_end` is worse than one
 * coarse commit.
 */
const MAX_CHUNK_BUCKETS = 12;

/**
 * Abort a reorganisation whose staged change set is too large for any
 * meaningful split.
 *
 * Nothing is committed, and the soft reset that detached the checkpoint
 * commits is deliberately left in place: the checkpoint changes stay staged so
 * the user can unstage the junk and commit the rest file by file. The
 * detached checkpoint tip survives in `ORIG_HEAD` for anyone who wants it
 * back.
 *
 * The size is measured with `git diff | wc -c` and the file count from
 * `--name-status`, neither of which reads the diff, so an oversized change set
 * never allocates the string that would abort the process.
 *
 * Callers must have the diff staged already — the checks need it.
 *
 * @returns true when the caller must abort without committing.
 */
async function abortAboveHardCap(store: ReorganiserStore, events: PipelineEvent[]): Promise<boolean> {
	const size = await store.getStagedDiffSize();
	const overLimit = size > MAX_CHUNKED_DIFF_BYTES;

	// 0 means the byte measurement failed: fall back to the file count, which is
	// read from name-status and cannot allocate the diff either.
	const fileCount = overLimit ? 0 : parseNameStatusPaths(await store.getStagedNameStatus()).length;
	if (!overLimit && fileCount <= MAX_CHUNKED_FILES) {
		return false;
	}

	const detail = overLimit
		? `約 ${size} バイト > ${MAX_CHUNKED_DIFF_BYTES} バイト`
		: `${fileCount} ファイル > ${MAX_CHUNKED_FILES} ファイル`;

	events.push({
		type: "error",
		message:
			`pi-autocommit: ステージされた変更が大きすぎるため整理を中止しました（${detail}）。` +
			"コミットは作成していません。チェックポイントの変更は staged のまま残しているので、" +
			"node_modules やビルド成果物などの不要なファイルを unstage（例: git rm -r --cached <path>）してから、" +
			"必要なファイルを手動でコミットしてください。",
	});
	events.push({
		type: "stage-changed",
		hasChanges: await store.checkUncommittedChanges(),
	});
	return true;
}

/**
 * Result of checking whether matching checkpoints are contiguous at HEAD.
 */
interface ContiguityCheck {
	/** True when every matching checkpoint is contiguous at the top of HEAD. */
	contiguous: boolean;
	/**
	 * Number of consecutive matching checkpoints from HEAD (only meaningful when
	 * `contiguous` is true).
	 */
	matchCount: number;
}

/**
 * At `agent_end`, detect any checkpoint commits created during the agent
 * loop and reorganise them into logical Conventional Commits.
 *
 * The function uses the current model to analyse the combined diff and the
 * assistant's own explanations (from `event.messages`) to decide how to split
 * the changes. If the LLM call fails or the response cannot be parsed, it
 * falls back to a single Conventional Commit containing all changes.
 *
 * When the staged diff is too large to send in one call (see
 * {@link MAX_LLM_DIFF_CHARS}) it is split by top-level path bucket, so the
 * diff is never held in memory whole. Above {@link MAX_CHUNKED_DIFF_BYTES} /
 * {@link MAX_CHUNKED_FILES} nothing is committed: the checkpoints are left
 * soft-reset with their changes staged, and a warning explains what to do.
 *
 * @param targetSessionId When provided, only reorganise checkpoint commits
 *   whose `Checkpoint-Session` trailer matches. Scattered (non-consecutive)
 *   matching commits from older sessions are NOT handled here — use
 *   {@link reorganiseCheckpointsManual} for that.
 */
export async function organizeCheckpointCommits(
	config: AutocommitConfig,
	messages: ReadonlyArray<unknown>,
	store: ReorganiserStore,
	complete: CompleteText,
	targetSessionId?: string,
): Promise<OrganizerResult> {
	const events: PipelineEvent[] = [];
	let organised = false;

	if (!(await store.isInsideGitRepo())) {
		return { events, organised: false };
	}

	const checkpointCount = await store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER, targetSessionId);
	if (checkpointCount === 0) {
		events.push({
			type: "stage-changed",
			hasChanges: await store.checkUncommittedChanges(),
		});
		return { events, organised: false };
	}

	// Never rewrite commits that already exist on the upstream branch: the
	// agent may push mid-run, and rewriting pushed history breaks the next
	// push. Older pushed checkpoints stay in history as `wip(checkpoint)`;
	// only the un-pushed ones at the top are reorganised.
	const aheadCount = await store.getUpstreamAheadCount();
	const resetCount = aheadCount === null ? checkpointCount : Math.min(checkpointCount, aheadCount);
	if (resetCount === 0) {
		events.push({
			type: "info",
			message:
				"pi-autocommit: 未 push のチェックポイントがないため整理をスキップしました（push 済みの履歴は書き換えません）。",
		});
		events.push({
			type: "stage-changed",
			hasChanges: await store.checkUncommittedChanges(),
		});
		return { events, organised: false };
	}
	if (resetCount < checkpointCount) {
		events.push({
			type: "info",
			message: `pi-autocommit: push 済みのチェックポイント ${checkpointCount - resetCount} 件は書き換えないため、残り ${resetCount} 件だけを整理しました。`,
		});
	}

	// The previous commit group (the batch the last reorganisation produced)
	// sits directly below the checkpoint run. Capture it before the reset moves
	// HEAD.
	const previousGroup = config.mergeSimilarPrevious ? await findPreviousGroup(store, resetCount) : null;

	// Undo the checkpoint commits but keep all their changes staged. Leaving
	// them staged is also the abort state: an oversized diff stops here with the
	// changes ready for the user to commit by hand.
	await store.resetSoft(resetCount);

	if (await abortAboveHardCap(store, events)) {
		return { events, organised: false };
	}

	// Resolve the commit message language from the conversation when `lang`
	// is unset (auto-detect). Detection needs user messages, so the manual
	// command (no messages) keeps the configured/default language.
	resolveLanguageFromMessages(config, messages);

	try {
		let groups = await proposeCommitGroups(config, store, extractAssistantContext(messages), complete);

		if (previousGroup && groups.length > 0 && hasMatchingPreviousCommit(groups, previousGroup.members)) {
			if (previousGroup.pushed) {
				events.push({
					type: "info",
					message:
						"pi-autocommit: 前回の似たコミット群は push 済みのため統合しませんでした。" +
						"チェックポイントのみを整理しました。",
				});
			} else {
				// Extend the soft reset over the whole previous group. The index
				// already holds the combined diff (the group's tip tree plus the
				// checkpoint changes), so resetting HEAD further only widens it.
				await store.resetSoft(previousGroup.members.length);
				if (await abortAboveHardCap(store, events)) {
					return { events, organised: false };
				}

				// Re-split the combined diff: the right message for the merged
				// changes can differ from either side's, so this is a fresh pass.
				groups = await proposeCommitGroups(config, store, extractAssistantContext(messages), complete);
				events.push({
					type: "merged",
					message: `pi-autocommit: 前回のコミット群（${previousGroup.members.length} 件）と統合して再整理しました。`,
				});
			}
		}

		if (groups.length === 0) {
			// No logical groups: fall back to one commit.
			await fallbackSingleCommit(config, store, events, complete, NO_GROUPS_REASON);
			organised = true;
			events.push({
				type: "stage-changed",
				hasChanges: await store.checkUncommittedChanges(),
			});
			return { events, organised };
		}

		// Stage and commit each logical group in order.
		const commitCount = await commitGroups(store, groups, events);

		events.push({
			type: "organised",
			checkpointCount: resetCount,
			commitCount,
		});
		organised = true;
		events.push({
			type: "stage-changed",
			hasChanges: await store.checkUncommittedChanges(),
		});
		return { events, organised };
	} catch (error) {
		// Fall back to a single commit so checkpoint commits are not left half-organised.
		const cause = error instanceof Error ? error.message : String(error);
		try {
			await store.stageAll();
			await fallbackSingleCommit(config, store, events, complete, `split failed — ${cause}`);
			organised = true;
		} catch {
			events.push({
				type: "error",
				message: `pi-autocommit: reorganisation failed — ${cause}`,
			});
		}
		events.push({
			type: "stage-changed",
			hasChanges: await store.checkUncommittedChanges(),
		});
		return { events, organised };
	}
}

/**
 * Entry point for the manual `/autocommit-organise` command.
 *
 * When `targetSessionId` is omitted, reorganises ALL reachable checkpoint commits at
 * HEAD (same as the no-argument manual command). When provided, reorganises
 * only the commits that carry that session's `Checkpoint-Session` trailer,
 * handling both contiguous and scattered (interleaved) cases.
 *
 * @param complete Optional LLM adapter (injected in tests).
 */
export async function reorganiseCheckpointsManual(
	config: AutocommitConfig,
	store: ReorganiserStore,
	complete: CompleteText,
	targetSessionId?: string,
): Promise<OrganizerResult> {
	const events: PipelineEvent[] = [];

	if (!(await store.isInsideGitRepo())) {
		return { events, organised: false };
	}

	const reachableCheckpoints = await store.findReachableCheckpoints(CHECKPOINT_COMMIT_MARKER);
	if (reachableCheckpoints.length === 0) {
		events.push({
			type: "info",
			message: "No checkpoint commits found at HEAD.",
		});
		events.push({
			type: "stage-changed",
			hasChanges: await store.checkUncommittedChanges(),
		});
		return { events, organised: false };
	}

	// ── No target session: reorganise ALL reachable checkpoint commits ──
	if (targetSessionId === undefined) {
		const checkpointCount = await store.countCheckpointCommits(CHECKPOINT_COMMIT_MARKER);
		if (checkpointCount > 0) {
			// Consecutive at HEAD: fast path with resetSoft.
			if (await crossesRemoteTip(store, checkpointCount, events)) {
				return { events, organised: false };
			}
			await store.resetSoft(checkpointCount);
			return assembleAndCommit(config, store, checkpointCount, events, "", complete);
		}

		// Non-consecutive (scattered): reorganise only checkpoint commits that
		// carry a session trailer. Historical checkpoints without a trailer
		// are skipped — they are buried under regular commits so their changes
		// are already part of the normal history and cannot be reapplied safely.
		const trailered = reachableCheckpoints.filter((w) => w.session !== null);
		if (trailered.length === 0) {
			events.push({
				type: "info",
				message:
					"No reorganisable checkpoint commits found. Scattered historical " +
					"checkpoints without a session trailer are already part of the regular history.",
			});
			events.push({
				type: "stage-changed",
				hasChanges: await store.checkUncommittedChanges(),
			});
			return { events, organised: false };
		}

		// Apply each trailered checkpoint's diff to the index in oldest-first
		// order so they apply sequentially without conflict.
		const oldestFirst = [...trailered].reverse();
		for (const commit of oldestFirst) {
			const result = await store.applyCommitDiffToIndex(commit.sha);
			if (!result.success) {
				events.push({
					type: "error",
					message: `散在チェックポイントの適用に失敗しました — ${result.error || "不明なエラー"}。手動で解決してください。`,
				});
				return { events, organised: false };
			}
		}
		return assembleAndCommit(config, store, trailered.length, events, "", complete);
	}

	// ── Target session: check contiguity ────────────────────────────────
	const targetCheckpoints = reachableCheckpoints.filter((w) => w.session === targetSessionId);
	if (targetCheckpoints.length === 0) {
		events.push({
			type: "info",
			message: `No checkpoint commits found for session ${targetSessionId}.`,
		});
		events.push({
			type: "stage-changed",
			hasChanges: await store.checkUncommittedChanges(),
		});
		return { events, organised: false };
	}

	const contiguity = checkContiguity(reachableCheckpoints, targetSessionId);

	if (contiguity.contiguous) {
		// Contiguous from HEAD: happy path.
		if (await crossesRemoteTip(store, contiguity.matchCount, events)) {
			return { events, organised: false };
		}
		await store.resetSoft(contiguity.matchCount);
		return assembleAndCommit(config, store, contiguity.matchCount, events, "", complete);
	}

	// ── Scattered case: reassemble via git apply --cached ────────────────
	// Order oldest-first so diffs apply sequentially without conflict.
	const oldestFirst = [...targetCheckpoints].reverse();
	for (const commit of oldestFirst) {
		const result = await store.applyCommitDiffToIndex(commit.sha);
		if (!result.success) {
			events.push({
				type: "error",
				message: `散在チェックポイントの適用に失敗しました — ${result.error || "不明なエラー"}。手動で解決してください。`,
			});
			return { events, organised: false };
		}
	}

	return assembleAndCommit(config, store, targetCheckpoints.length, events, "", complete);
}

/**
 * Shared post-stage-assembly pipeline: propose commit groups, commit them,
 * and return an {@link OrganizerResult}.
 *
 * Expects the caller to have already assembled the desired staged state
 * (via `resetSoft` or `applyCommitDiffToIndex`).
 *
 * @param reasoning Assistant reasoning text (empty string for manual
 *   commands).
 * @param complete Optional LLM adapter for tests.
 */
async function assembleAndCommit(
	config: AutocommitConfig,
	store: ReorganiserStore,
	checkpointCount: number,
	events: PipelineEvent[],
	reasoning: string,
	complete: CompleteText,
): Promise<OrganizerResult> {
	let organised = false;

	if (await abortAboveHardCap(store, events)) {
		return { events, organised: false };
	}

	try {
		const groups = await proposeCommitGroups(config, store, reasoning, complete);

		if (groups.length === 0) {
			await fallbackSingleCommit(config, store, events, complete, NO_GROUPS_REASON);
			organised = true;
			events.push({
				type: "stage-changed",
				hasChanges: await store.checkUncommittedChanges(),
			});
			return { events, organised };
		}

		const commitCount = await commitGroups(store, groups, events);

		events.push({
			type: "organised",
			checkpointCount,
			commitCount,
		});
		organised = true;
		events.push({
			type: "stage-changed",
			hasChanges: await store.checkUncommittedChanges(),
		});
		return { events, organised };
	} catch (error) {
		const cause = error instanceof Error ? error.message : String(error);
		try {
			await store.stageAll();
			await fallbackSingleCommit(config, store, events, complete, `split failed — ${cause}`);
			organised = true;
		} catch {
			events.push({
				type: "error",
				message: `pi-autocommit: reorganisation failed — ${cause}`,
			});
		}
		events.push({
			type: "stage-changed",
			hasChanges: await store.checkUncommittedChanges(),
		});
		return { events, organised };
	}
}

/**
 * Check whether soft-resetting `commitCount` commits from HEAD would
 * rewrite commits that already exist on the upstream branch. When it
 * would, pushes an error event and returns `true`.
 */
async function crossesRemoteTip(
	store: ReorganiserStore,
	commitCount: number,
	events: PipelineEvent[],
): Promise<boolean> {
	const aheadCount = await store.getUpstreamAheadCount();
	if (aheadCount === null || commitCount <= aheadCount) {
		return false;
	}
	const remoteTipLabel = aheadCount === 0 ? "現在のHEAD" : `HEAD~${aheadCount}`;
	events.push({
		type: "error",
		message:
			`pi-autocommit: チェックポイントがリモート先端（${remoteTipLabel}）より古いコミットまで続いているため中止しました。` +
			"先に push するか、範囲を狭めて再実行してください。",
	});
	events.push({
		type: "stage-changed",
		hasChanges: await store.checkUncommittedChanges(),
	});
	return true;
}

/**
 * Check whether all commits matching `targetSessionId` are contiguous at
 * the very top of the `reachableCheckpoints` list (i.e. HEAD is one of them and
 * every commit before the first non-matching one also matches).
 */
function checkContiguity(
	reachableCheckpoints: Array<{
		sha: string;
		subject: string;
		session: string | null;
	}>,
	targetSessionId: string,
): ContiguityCheck {
	let matchCount = 0;
	for (const checkpoint of reachableCheckpoints) {
		if (checkpoint.session === targetSessionId) {
			matchCount++;
		} else {
			break;
		}
	}
	return {
		contiguous: matchCount > 0,
		matchCount,
	};
}

/**
 * Resolve the commit message language from the conversation when `lang` is
 * unset (auto-detect), storing the display name on the config. No-op when
 * `lang` is fixed or no user message has a detectable script.
 */
function resolveLanguageFromMessages(config: AutocommitConfig, messages: ReadonlyArray<unknown>): void {
	if (config.lang && config.lang !== "auto") {
		return;
	}
	const detected = detectLanguage(userMessageTexts(messages));
	if (detected) {
		config.langName = languageName(detected);
	}
}

/**
 * Group staged paths by their first path segment (`src/foo.ts` → `src`).
 *
 * The key doubles as a git pathspec, so each bucket can be diffed and measured
 * on its own — one segment keeps that pathspec within the argv limit even for
 * tens of thousands of files.
 */
export function bucketByTopLevelPath(paths: string[]): Map<string, string[]> {
	const buckets = new Map<string, string[]>();
	for (const path of paths) {
		const slash = path.indexOf("/");
		const key = slash === -1 ? path : path.slice(0, slash);
		const bucket = buckets.get(key);
		if (bucket) {
			bucket.push(path);
		} else {
			buckets.set(key, [path]);
		}
	}
	return buckets;
}

/**
 * Build a diff substitute from the name-status lines of one bucket.
 *
 * Used when a bucket's diff is too large to send: the paths alone still carry
 * enough signal to split and name the commits ("vendor/…", "docs/…"), and the
 * manifest is bounded by the same character budget as a diff.
 */
function manifestFor(files: string[], nameStatus: string): string {
	const wanted = new Set(files);
	const kept: string[] = [];
	let total = 0;
	for (const line of nameStatus.split("\n")) {
		const path = nameStatusLinePath(line);
		if (path === null || !wanted.has(path)) continue;
		if (total + line.length + 1 > MAX_LLM_DIFF_CHARS) {
			kept.push("... (file list truncated)");
			break;
		}
		kept.push(line);
		total += line.length + 1;
	}
	return kept.join("\n");
}

/**
 * Propose commit groups without ever holding a diff larger than
 * {@link MAX_LLM_DIFF_CHARS} in memory.
 *
 * Under the limit this is a single pass over the whole staged diff. Over it,
 * the change set is split by top-level path bucket and each bucket is sent
 * separately: buckets whose diff fits are sent as a diff (full split quality),
 * the rest as a name-status manifest. Groups from every bucket are
 * concatenated — buckets never share a file, so the partition stays exact.
 *
 * Callers must have checked {@link MAX_CHUNKED_DIFF_BYTES} /
 * {@link MAX_CHUNKED_FILES} first; this function assumes the change set is
 * worth committing.
 */
async function proposeCommitGroups(
	config: AutocommitConfig,
	store: ReorganiserStore,
	reasoning: string,
	complete: CompleteText,
): Promise<CommitGroup[]> {
	const size = await store.getStagedDiffSize();

	if (size === 0 || size <= MAX_LLM_DIFF_CHARS) {
		const { diff, nameStatus } = await store.getStagedMaterials();
		if (!diff) {
			return [];
		}
		return completeCommitGroups(config, { diff, reasoning, paths: parseNameStatusPaths(nameStatus) }, complete);
	}

	const nameStatus = await store.getStagedNameStatus();
	const paths = parseNameStatusPaths(nameStatus);
	if (paths.length === 0) {
		return [];
	}

	const buckets = bucketByTopLevelPath(paths);
	const targets: Array<[string, string[]]> =
		buckets.size <= MAX_CHUNK_BUCKETS ? [...buckets.entries()] : [["", paths]];

	const groups: CommitGroup[] = [];
	for (const [pathspec, files] of targets) {
		const bucketSize = pathspec ? await store.getStagedDiffSize(pathspec) : size;

		// A failed measurement (0) means "unknown": sending the diff is what the
		// caller asked for, and the length guard inside completeCommitGroups
		// still refuses anything over the limit.
		const diff =
			bucketSize === 0 || bucketSize <= MAX_LLM_DIFF_CHARS
				? await store.getStagedDiff(pathspec || undefined)
				: manifestFor(files, nameStatus);

		if (!diff) continue;
		groups.push(...(await completeCommitGroups(config, { diff, reasoning, paths: files }, complete)));
	}
	return groups;
}

/**
 * Reorganise a contiguous run of checkpoint commits anywhere in the recent history, not only at HEAD.
 *
 * `run.lo` and `run.hi` are the run's 0-based positions from HEAD (newest first). When the run starts at HEAD it is
 * reorganised with a soft reset (the same path as the end of a run). When commits sit above it, those commits are
 * preserved: the work tree is hard-reset to the commit before the run, the run's combined diff is reorganised into new
 * commits, and then each commit from above the run is cherry-picked back on top (oldest first). On any failure the
 * original HEAD is restored. Pushed history (at or below the upstream tip) is never rewritten.
 */
export async function reorganiseCheckpointRange(
	config: AutocommitConfig,
	store: ReorganiserStore,
	complete: CompleteText,
	run: { readonly lo: number; readonly hi: number },
	messages: ReadonlyArray<unknown> = [],
): Promise<OrganizerResult> {
	const events: PipelineEvent[] = [];
	const { lo, hi } = run;
	const checkpointCount = hi - lo + 1;
	resolveLanguageFromMessages(config, messages);

	// Remote-tip guard: never rewrite commits at or below the upstream tip.
	const aheadCount = await store.getUpstreamAheadCount();
	if (aheadCount !== null && hi >= aheadCount) {
		const remoteTipLabel = aheadCount === 0 ? "現在のHEAD" : `HEAD~${aheadCount}`;
		events.push({
			type: "error",
			message:
				`autocommit: 整理対象のチェックポイントがリモート先端（${remoteTipLabel}）まで達しているため中止しました。` +
				"push 済みの履歴は書き換えません。",
		});
		events.push({ type: "stage-changed", hasChanges: await store.checkUncommittedChanges() });
		return { events, organised: false };
	}

	if (lo === 0) {
		// Fast path: the run starts at HEAD, so a soft reset leaves everything staged.
		await store.resetSoft(hi + 1);
		if (await abortAboveHardCap(store, events)) {
			return { events, organised: false };
		}
		const organised = await commitProposedRange(config, store, complete, checkpointCount, events);
		events.push({ type: "stage-changed", hasChanges: await store.checkUncommittedChanges() });
		return { events, organised };
	}

	// Slow path: commits sit above the run and must survive.
	if (await store.checkUncommittedChanges()) {
		events.push({
			type: "error",
			message:
				"autocommit: 未コミットの変更があるため、HEAD にないチェックポイントの整理を中止しました。" +
				"先にコミットするか stash してください。",
		});
		events.push({ type: "stage-changed", hasChanges: true });
		return { events, organised: false };
	}

	const recent = await store.listRecentCommits(hi + 2);
	if (recent.length <= hi + 1) {
		events.push({ type: "error", message: "autocommit: 整理対象のコミット情報を取得できませんでした。" });
		return { events, organised: false };
	}
	const beforeSha = recent[hi + 1]?.sha;
	const rangeTipSha = recent[lo]?.sha;
	const originalHead = recent[0]?.sha;
	if (beforeSha === undefined || rangeTipSha === undefined || originalHead === undefined) {
		events.push({ type: "error", message: "autocommit: 整理対象のコミット情報を取得できませんでした。" });
		return { events, organised: false };
	}
	// Oldest first, so each cherry-pick lands on the one before it.
	const aboveShas = recent
		.slice(0, lo)
		.map((commit) => commit.sha)
		.reverse();

	try {
		await store.hardReset(beforeSha);
		const applied = await store.applyRangeDiff(beforeSha, rangeTipSha);
		if (!applied.success) {
			throw new Error(`範囲の差分適用に失敗しました — ${applied.error || "不明なエラー"}`);
		}
		if (await abortAboveHardCap(store, events)) {
			await store.hardReset(originalHead).catch(() => {});
			events.push({ type: "stage-changed", hasChanges: await store.checkUncommittedChanges() });
			return { events, organised: false };
		}
		const committed = await commitProposedRange(config, store, complete, checkpointCount, events);
		if (!committed) {
			throw new Error("分割にもフォールバックにも失敗しました");
		}
		for (const sha of aboveShas) {
			const cherry = await store.cherryPick(sha);
			if (!cherry.success) {
				throw new Error(`上のコミットの復元（cherry-pick）に失敗しました — ${cherry.error || "不明なエラー"}`);
			}
		}
		events.push({ type: "stage-changed", hasChanges: await store.checkUncommittedChanges() });
		return { events, organised: true };
	} catch (error) {
		await store.hardReset(originalHead).catch(() => {});
		const message = error instanceof Error ? error.message : String(error);
		events.push({
			type: "error",
			message: `autocommit: 範囲の再編成に失敗しました（操作前の状態に復元済み）— ${message}`,
		});
		events.push({ type: "stage-changed", hasChanges: await store.checkUncommittedChanges() });
		return { events, organised: false };
	}
}

/** Propose groups for the staged range, commit them (or fall back to one commit); true when something was committed. */
async function commitProposedRange(
	config: AutocommitConfig,
	store: ReorganiserStore,
	complete: CompleteText,
	checkpointCount: number,
	events: PipelineEvent[],
): Promise<boolean> {
	try {
		const groups = await proposeCommitGroups(config, store, "", complete);
		if (groups.length === 0) {
			await fallbackSingleCommit(config, store, events, complete, NO_GROUPS_REASON);
			events.push({ type: "organised", checkpointCount, commitCount: 1 });
			return true;
		}
		const actual = await commitGroups(store, groups, events);
		events.push({ type: "organised", checkpointCount, commitCount: actual });
		return true;
	} catch (error) {
		const cause = error instanceof Error ? error.message : String(error);
		try {
			await store.stageAll();
			await fallbackSingleCommit(config, store, events, complete, `split failed — ${cause}`);
			events.push({ type: "organised", checkpointCount, commitCount: 1 });
			return true;
		} catch {
			events.push({ type: "error", message: `autocommit: 範囲の再編成に失敗しました — ${cause}` });
			return false;
		}
	}
}
