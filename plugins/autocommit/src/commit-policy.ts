// The commit guard and the checkpoint policy: pure decisions, no git and no plugin imports.

/**
 * Number of un-reorganised checkpoint commits that forces a reorganisation during a run, right after a checkpoint
 * round (`afterTools`), regardless of the end of the run.
 *
 * `afterRun` is the normal boundary. A single run that takes dozens of tool rounds without ending would otherwise
 * accumulate one change set for the whole run, so this caps the pending window. Fixed for now; a setting can come
 * later if real use shows another number fits better.
 */
export const BACKSTOP_REORGANISE_AT = 10;

/**
 * Tools that may have changed files in the working tree. Read-only tools (`read`, `grep`, `find`, `ls`) are
 * intentionally excluded. `bash` is included because many file mutations happen through shell commands (`sed`,
 * `make`, `npm install`, ...). The final authority is `git status`, so a non-mutating `bash` command simply results in
 * no checkpoint commit.
 */
const POTENTIALLY_MUTATING_TOOLS = new Set(["write", "edit", "bash"]);

/** Whether a tool name is one that may have changed files. */
export function isMutatingTool(toolName: string): boolean {
	return POTENTIALLY_MUTATING_TOOLS.has(toolName);
}

/** Whether a round whose tools are named `toolNames` may have changed files worth checkpointing. */
export function shouldCreateCheckpoint(toolNames: readonly string[]): boolean {
	return toolNames.some((name) => isMutatingTool(name));
}

/**
 * Split a shell command string into segments that could each be a distinct command, then test each segment for a
 * `git ... <verb>` invocation.
 *
 * Splits on `&&`, `||`, `;`, `|`, and newlines — the shell operators that separate commands. Quoted substrings are
 * *not* unescaped: the segment retains its quotes, so `sh -c "git commit"` stays inside one segment and the
 * `git commit` inside the quotes is detected.
 *
 * Within each segment, the pattern `/\bgit\b(?:\s+\S+)*\s+<verb>/` matches `git` followed by zero or more global
 * options (e.g. `-C /path`) followed by `<verb>`.
 */
function shouldBlockGitVerb(command: string, verb: string): boolean {
	if (!command) {
		return false;
	}

	// A literal `|` inside quotes would wrongly split, but the resulting segments still contain `git commit` if
	// present, so a false split cannot cause a false negative — only a redundant check.
	const segments = command.split(/&&|\|\||;|\||\n/);

	// `git` optionally followed by global options, then the verb as a standalone word (followed by whitespace or end
	// of segment). The lookahead `(?=\s|$)` prevents matching a verb inside a filename like `commit-message.txt`.
	const pattern = new RegExp(`\\bgit\\b(?:\\s+\\S+)*\\s+${verb}(?=\\s|$)`);

	return segments.some((segment) => pattern.test(segment));
}

/** Detect a `git ... commit` invocation inside a shell command. */
export function shouldBlockGitCommit(command: string): boolean {
	return shouldBlockGitVerb(command, "commit");
}

/** Detect a `git ... push` invocation inside a shell command. */
export function isGitPushCommand(command: string): boolean {
	return shouldBlockGitVerb(command, "push");
}

/**
 * Detect a `git ... reset --hard` invocation inside a shell command.
 *
 * `git reset --soft` / `--mixed` (the default) only move HEAD and staging and are left alone — agents legitimately
 * use them to inspect and rewind history. `--hard` additionally destroys the working tree, which can wipe changes
 * made in the current round before the next checkpoint captures them.
 */
export function shouldBlockGitHardReset(command: string): boolean {
	if (!command) {
		return false;
	}

	const segments = command.split(/&&|\|\||;|\||\n/);
	const resetPattern = /\bgit\b(?:\s+\S+)*\s+reset(?=\s|$)/;
	return segments.some((segment) => resetPattern.test(segment) && /--hard\b/.test(segment));
}

/** The git operations the guard can block. */
export type BlockedGitOperation = "commit" | "reset --hard" | "push";

/** Footer note appended to every block reason. */
const DISABLE_NOTE_JA = "無効化するには場所の Settings で「自動コミット」をオフにしてください。";
const DISABLE_NOTE_EN = "To disable this guard, turn off Auto-commit in the place's Settings.";

/**
 * Build the model-facing block reason for a blocked git operation: why it is blocked and how to disable the guard.
 * Written in Japanese when `japanese` is true, English otherwise.
 */
export function buildBlockReason(blocked: BlockedGitOperation, japanese: boolean): string {
	if (japanese) {
		switch (blocked) {
			case "push":
				return (
					"autocommit: 未整理のチェックポイントを整理できなかったため push をブロックしました。" +
					"⌘K の「チェックポイントを整理」で整理してから、もう一度 push してください。" +
					DISABLE_NOTE_JA
				);
			case "reset --hard":
				return (
					"autocommit: エージェント実行中の `git reset --hard` はインデックスと作業ツリーを破棄するためブロックされました。" +
					"履歴を戻すには `git reset --soft` を使ってください。" +
					DISABLE_NOTE_JA
				);
			default:
				return (
					"autocommit がコミット履歴を管理しているため、エージェント実行中の `git commit` はブロックされました。" +
					"ツール実行ごとにチェックポイントコミットが自動作成され、実行の終了時などに論理的な Conventional Commits に整理されます。" +
					"手動でコミットする必要はありません。push や merge などの他の git 操作は許可されています。" +
					DISABLE_NOTE_JA
				);
		}
	}

	switch (blocked) {
		case "push":
			return (
				"autocommit: the push was blocked because the pending checkpoint commits could not be reorganised. " +
				'Run "Organise checkpoint commits" from the command menu (⌘K), then push again. ' +
				DISABLE_NOTE_EN
			);
		case "reset --hard":
			return (
				"autocommit: `git reset --hard` is blocked during the agent run because it destroys the index and the working tree. " +
				"To rewind history use `git reset --soft`. " +
				DISABLE_NOTE_EN
			);
		default:
			return (
				"autocommit manages the commit history, so `git commit` is blocked during the agent run. " +
				"Checkpoint commits are created after each round of tools and reorganised into logical Conventional Commits when the run ends. " +
				"There is no need to commit manually. Other git operations such as push and merge are allowed. " +
				DISABLE_NOTE_EN
			);
	}
}
