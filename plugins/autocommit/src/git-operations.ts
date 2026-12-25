// Git operations on the session's machine (its execution environment), as the checkpoint and reorganisation logic
// needs them. All commands run through `GitExec` (`env.exec`), so they run in the session's folder on its machine.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

/** What `git` (or a shell it is piped in) answered: the collected output and the exit code. */
export interface ExecResult {
	stdout: string;
	stderr: string;
	code: number;
	/** Present only in test fakes (pi-coding-agent's shape). */
	killed?: boolean;
}

/** Runs one program (an argv, no shell) and answers its collected output and exit code. */
export type GitExec = (argv: readonly string[], context: Context) => Promise<ExecResult>;

/** A `GitExec` over an execution environment: stdout and stderr gathered separately, in order. */
export function execInEnv(env: ExecutionEnv, argv: readonly string[], context: Context): Promise<ExecResult> {
	return exec(env, argv, context);
}

async function exec(env: ExecutionEnv, argv: readonly string[], context: Context): Promise<ExecResult> {
	let stdout = "";
	let stderr = "";
	const result = await env.exec(
		argv,
		{
			onOutput: (text, _context, info) => {
				if (info.stream === "stderr") stderr += text;
				else stdout += text;
			},
		},
		context,
	);
	if (!result.ok) {
		throw new Error(`Command failed (${result.error.code}): ${result.error.message}`);
	}
	return { stdout, stderr, code: result.value.exitCode };
}

/** Result of checking the repository state. */
export interface GitStatus {
	hasChanges: boolean;
	raw: string;
}

/** A checkpoint commit found in the history. */
export interface CheckpointCommit {
	sha: string;
	subject: string;
	session: string | null;
	branch: string | null;
}

/**
 * Wrapper around git operations. Every command goes through `run` (the execution environment of the session's
 * location), so it sees the session's folder and machine.
 */
export class GitOperations {
	private readonly run: GitExec;

	constructor(run: GitExec) {
		this.run = run;
	}

	/** The current HEAD commit SHA, or `null` when git is not available or HEAD cannot be resolved. */
	async getHead(context: Context): Promise<string | null> {
		const { stdout, code } = await this.git(["rev-parse", "HEAD"], context);
		if (code !== 0) return null;
		const sha = stdout.trim();
		return sha.length > 0 ? sha : null;
	}

	/** Whether the working folder is inside a git working tree. */
	async isInsideGitRepo(context: Context): Promise<boolean> {
		const { code } = await this.git(["rev-parse", "--is-inside-work-tree"], context);
		return code === 0;
	}

	/** Absolute path of the git directory (`.git`, or the worktree's git dir). */
	async getGitDir(context: Context): Promise<string | null> {
		const { stdout, code } = await this.git(["rev-parse", "--absolute-git-dir"], context);
		const dir = stdout.trim();
		return code === 0 && dir.length > 0 ? dir : null;
	}

	/** Run `git status --short` and return whether there are uncommitted changes. */
	async checkStatus(context: Context): Promise<GitStatus> {
		const { stdout } = await this.git(["status", "--short"], context);
		const trimmed = stdout.trim();
		return { hasChanges: trimmed.length > 0, raw: trimmed };
	}

	/** Stage all changes (`git add -A`). */
	async stageAll(context: Context): Promise<void> {
		const result = await this.git(["add", "-A"], context);
		if (result.code !== 0) {
			throw new Error(`git add -A failed (code ${result.code}): ${result.stderr.trim() || "Unknown error"}`);
		}
	}

	/** Get the stat summary of staged changes (`git diff --cached --stat`). */
	async getStagedStat(context: Context): Promise<string> {
		const { stdout } = await this.git(["-c", "core.quotePath=false", "diff", "--cached", "--stat"], context);
		return stdout.trim();
	}

	/** Full diff of staged changes (`git diff --cached --submodule=log`), optionally limited to one pathspec. */
	async getStagedDiff(context: Context, pathspec?: string): Promise<string> {
		const { stdout } = await this.git(
			["-c", "core.quotePath=false", "diff", "--cached", "--submodule=log", ...(pathspec ? ["--", pathspec] : [])],
			context,
		);
		return stdout.trim();
	}

	/**
	 * Byte size of the staged diff, measured without materialising it in the worker process (`git diff | wc -c`).
	 *
	 * @returns `0` when the measurement fails, so callers fall back to the length check on the diff they read anyway.
	 */
	async getStagedDiffSize(context: Context, pathspec?: string): Promise<number> {
		const { stdout, code } = await this.run(
			[
				"sh",
				"-c",
				`git -c core.quotePath=false diff --cached --submodule=log${pathspec ? ` -- ${shellQuote(pathspec)}` : ""} | wc -c`,
			],
			context,
		);
		const size = Number.parseInt(stdout.trim(), 10);
		return code === 0 && Number.isFinite(size) ? size : 0;
	}

	/** Name-status of staged changes (`git diff --cached --name-status`, paths raw). */
	async getStagedNameStatus(context: Context): Promise<string> {
		const { stdout } = await this.git(["-c", "core.quotePath=false", "diff", "--cached", "--name-status"], context);
		return stdout.trim();
	}

	/** Whether a merge conflict is in progress (`git ls-files --unmerged` non-empty). */
	async hasMergeConflict(context: Context): Promise<boolean> {
		const { stdout } = await this.git(["ls-files", "--unmerged"], context);
		return stdout.trim().length > 0;
	}

	/** Commit with the given message (`git commit`, GPG signing off). */
	async commit(message: string, context: Context): Promise<ExecResult> {
		return this.git(["-c", "commit.gpgsign=false", "commit", "-m", message], context);
	}

	/**
	 * A commit's subject, changed file paths (relative to its first parent) and committer time (UNIX seconds), or
	 * `null` when `ref` cannot be resolved. Renames report the new path, matching the staged name-status parser.
	 */
	async getCommitSummary(
		ref: string,
		context: Context,
	): Promise<{ subject: string; files: string[]; committerTime: number } | null> {
		const subjectResult = await this.git(["log", "-1", "--format=%s%x00%ct", ref], context);
		if (subjectResult.code !== 0) return null;

		const [subject = "", committerTimeRaw = ""] = subjectResult.stdout.trim().split("\0");
		const committerTime = Number.parseInt(committerTimeRaw, 10);
		if (!Number.isFinite(committerTime)) return null;

		const filesResult = await this.git(
			["diff-tree", "--no-commit-id", "--name-status", "--no-renames", "--root", "-r", ref],
			context,
		);
		if (filesResult.code !== 0) return null;

		const files = filesResult.stdout
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.length > 0)
			.map((line) => {
				const parts = line.split("\t");
				return parts[parts.length - 1] ?? "";
			})
			.filter((path) => path.length > 0);

		return { subject, files, committerTime };
	}

	/** Unstage all changes (`git reset HEAD --`). */
	async unstageAll(context: Context): Promise<void> {
		const result = await this.git(["reset", "HEAD", "--"], context);
		if (result.code !== 0) {
			throw new Error(`git reset HEAD -- failed (code ${result.code}): ${result.stderr.trim() || "Unknown error"}`);
		}
	}

	/** Whether there are any uncommitted changes (staged, unstaged, or untracked). */
	async checkUncommittedChanges(context: Context): Promise<boolean> {
		const { stdout } = await this.git(["status", "--porcelain"], context);
		return stdout.trim().length > 0;
	}

	/**
	 * Count how many consecutive checkpoint commits exist at HEAD. When `sessionId` is given, only commits whose
	 * `Checkpoint-Session` trailer equals it count, and the scan stops at the first mismatch.
	 */
	async countCheckpointCommits(context: Context, marker: string, sessionId?: string): Promise<number> {
		if (sessionId === undefined) {
			const { stdout, code } = await this.git(["log", "--pretty=format:%s", "--no-decorate"], context);
			if (code !== 0) return 0;
			let count = 0;
			for (const subject of stdout.split("\n")) {
				if (subject.startsWith(marker)) count++;
				else break;
			}
			return count;
		}

		const { stdout, code } = await this.git(
			[
				"log",
				"--pretty=format:%H%x00%s%x00%(trailers:key=Checkpoint-Session,valueonly,separator=%x00)",
				"--no-decorate",
			],
			context,
		);
		if (code !== 0) return 0;

		const lines = stdout.trim().split("\n");
		let count = 0;
		for (const line of lines) {
			if (!line) continue;
			const [, subject, trailerSession] = line.split("\0");
			if (subject?.startsWith(marker)) {
				if (trailerSession?.trim() === sessionId) count++;
				else break;
			} else {
				break;
			}
		}
		return count;
	}

	/**
	 * Soft reset the last N commits, keeping their changes staged. When `HEAD~N` does not exist (N >= total commits,
	 * e.g. every commit is a checkpoint), `git update-ref -d HEAD` makes HEAD unborn while keeping the index.
	 */
	async resetSoft(commitCount: number, context: Context): Promise<void> {
		if (commitCount <= 0) return;

		const { code: verifyCode } = await this.git(["rev-parse", "--verify", `HEAD~${commitCount}`], context);
		if (verifyCode === 0) {
			const result = await this.git(["reset", "--soft", `HEAD~${commitCount}`], context);
			if (result.code !== 0) {
				throw new Error(
					`git reset --soft HEAD~${commitCount} failed (code ${result.code}): ${result.stderr.trim() || "Unknown error"}`,
				);
			}
			return;
		}

		const result = await this.git(["update-ref", "-d", "HEAD"], context);
		if (result.code !== 0) {
			throw new Error(
				`git update-ref -d HEAD failed (code ${result.code}): ${result.stderr.trim() || "Unknown error"}`,
			);
		}
	}

	/** Whether the index contains any staged changes (`git diff --cached --quiet` exit code 1). */
	async hasStagedChanges(context: Context): Promise<boolean> {
		const { code } = await this.git(["diff", "--cached", "--quiet"], context);
		return code === 1;
	}

	/** Stage only the given files (`git add -- <file>...`). */
	async stageFiles(files: string[], context: Context): Promise<void> {
		if (files.length === 0) return;
		const result = await this.git(["add", "--", ...files], context);
		if (result.code !== 0) {
			throw new Error(`git add failed (code ${result.code}): ${result.stderr.trim() || "Unknown error"}`);
		}
	}

	/** The current branch name, or `null` when HEAD is detached. */
	async getCurrentBranch(context: Context): Promise<string | null> {
		const { stdout, code } = await this.git(["branch", "--show-current"], context);
		if (code !== 0) return null;
		const branch = stdout.trim();
		return branch.length > 0 ? branch : null;
	}

	/** The upstream tip SHA (`@{upstream}`, falling back to `origin/HEAD`), or `null`. */
	async getUpstreamTip(context: Context): Promise<string | null> {
		for (const ref of ["@{upstream}", "origin/HEAD"]) {
			const { stdout, code } = await this.git(["rev-parse", "--verify", ref], context);
			if (code !== 0) continue;
			const tip = stdout.trim();
			if (tip) return tip;
		}
		return null;
	}

	/**
	 * How many commits on HEAD are not on the upstream branch; `null` when no upstream can be resolved. Reorganising a
	 * range whose oldest commit is at or below this index rewrites already-pushed commits.
	 */
	async getUpstreamAheadCount(context: Context): Promise<number | null> {
		const tip = await this.getUpstreamTip(context);
		if (!tip) return null;
		const { stdout, code } = await this.git(["rev-list", "--count", `${tip}..HEAD`], context);
		if (code !== 0) return null;
		const count = Number.parseInt(stdout.trim(), 10);
		return Number.isFinite(count) && count >= 0 ? count : null;
	}

	/** Every reachable commit whose subject starts with `marker`, with its session and branch trailers. */
	async findReachableCheckpoints(context: Context, marker: string): Promise<CheckpointCommit[]> {
		const { stdout, code } = await this.git(
			[
				"log",
				"--pretty=format:%H%x00%s%x00%(trailers:key=Checkpoint-Session,valueonly,separator=%x00)%x00%(trailers:key=Checkpoint-Branch,valueonly,separator=%x00)",
				"--no-decorate",
			],
			context,
		);
		if (code !== 0) return [];
		return parseCheckpointLog(stdout, marker);
	}

	/** Checkpoint commits reachable from HEAD but not from `ref`. */
	async findCheckpointsSince(context: Context, ref: string, marker: string): Promise<CheckpointCommit[]> {
		const { stdout, code } = await this.git(
			[
				"log",
				"--pretty=format:%H%x00%s%x00%(trailers:key=Checkpoint-Session,valueonly,separator=%x00)%x00%(trailers:key=Checkpoint-Branch,valueonly,separator=%x00)",
				"--no-decorate",
				`${ref}..HEAD`,
			],
			context,
		);
		if (code !== 0) return [];
		return parseCheckpointLog(stdout, marker);
	}

	/**
	 * Apply one commit's diff (relative to its first parent) to the index via `git apply --3way --cached`. Used for
	 * scattered checkpoint reassembly: each target commit's diff is staged independently without moving HEAD.
	 */
	async applyCommitDiffToIndex(sha: string, context: Context): Promise<{ success: boolean; error?: string }> {
		const { stdout: parent, code: parentCode } = await this.git(["rev-parse", `${sha}^`], context);
		if (parentCode !== 0 || !parent.trim()) {
			return { success: false, error: `No parent for commit ${sha}` };
		}
		const parentSha = parent.trim();
		const { code, stderr } = await this.run(
			["sh", "-c", `git diff ${parentSha} ${sha} | git apply --3way --cached`],
			context,
		);
		if (code !== 0) {
			return { success: false, error: stderr.trim() || `git apply --3way --cached failed for ${sha}` };
		}
		return { success: true };
	}

	/** Hard reset HEAD, index and working tree to `sha` (`git reset --hard <sha>`). */
	async hardReset(sha: string, context: Context): Promise<void> {
		const result = await this.git(["reset", "--hard", sha], context);
		if (result.code !== 0) {
			throw new Error(
				`git reset --hard ${sha} failed (code ${result.code}): ${result.stderr.trim() || "Unknown error"}`,
			);
		}
	}

	/**
	 * Compute the diff between two commits and apply it to both the working tree and the index via
	 * `git apply --3way --index` (piped so the diff is streamed, not written to a temp file).
	 */
	async applyRangeDiff(
		ancestor: string,
		descendant: string,
		context: Context,
	): Promise<{ success: boolean; error?: string }> {
		const { code, stderr } = await this.run(
			["sh", "-c", `git diff ${ancestor} ${descendant} | git apply --3way --index`],
			context,
		);
		if (code !== 0) {
			return {
				success: false,
				error: stderr.trim() || `git apply --3way --index failed for ${ancestor}..${descendant}`,
			};
		}
		return { success: true };
	}

	/** Cherry-pick one commit onto HEAD. On failure, aborts the cherry-pick so the repo is not left conflicted. */
	async cherryPick(sha: string, context: Context): Promise<{ success: boolean; error?: string }> {
		const result = await this.git(["cherry-pick", sha], context);
		if (result.code !== 0) {
			await this.git(["cherry-pick", "--abort"], context).catch(() => {});
			return {
				success: false,
				error: result.stderr.trim() || `git cherry-pick ${sha} failed (code ${result.code})`,
			};
		}
		return { success: true };
	}

	/** The newest `maxCount` commits reachable from HEAD (newest first): each SHA and subject. */
	async listRecentCommits(context: Context, maxCount: number): Promise<Array<{ sha: string; subject: string }>> {
		const { stdout, code } = await this.git(
			["log", `--max-count=${maxCount}`, "--pretty=format:%H%x00%s", "--no-decorate"],
			context,
		);
		if (code !== 0) return [];
		const commits: Array<{ sha: string; subject: string }> = [];
		for (const line of stdout.split("\n")) {
			if (!line) continue;
			const [sha, subject] = line.split("\0");
			if (sha !== undefined && subject !== undefined) commits.push({ sha, subject });
		}
		return commits;
	}

	/** Run one `git` invocation. */
	private git(args: readonly string[], context: Context): Promise<ExecResult> {
		return this.run(["git", ...args], context);
	}
}

/**
 * Parse the `%H%x00%s%x00%(trailers...)` log output into checkpoint entries, keeping only commits whose subject
 * starts with `marker`.
 */
function parseCheckpointLog(stdout: string, marker: string): CheckpointCommit[] {
	const result: CheckpointCommit[] = [];
	for (const line of stdout.trim().split("\n")) {
		if (!line) continue;
		const [sha, subject, sessionRaw, branchRaw] = line.split("\0");
		if (subject?.startsWith(marker) && sha !== undefined) {
			result.push({
				sha,
				subject,
				session: sessionRaw?.trim() || null,
				branch: branchRaw?.trim() || null,
			});
		}
	}
	return result;
}

/** Wrap a string for single-quoted use inside a `sh -c` command. */
function shellQuote(value: string): string {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}
