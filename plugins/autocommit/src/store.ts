// The seam the checkpoint and reorganisation logic talk to git through: one session's `Context` bound to a
// `GitOperations`, so the pure modules keep the store method shapes they were written against (no `context` argument
// on each call). Tests use in-memory fakes satisfying the same interfaces.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecResult, GitOperations, GitStatus } from "./git-operations.ts";

/** The git state the checkpoint pipeline needs. */
export interface CheckpointStore {
	isInsideGitRepo(): Promise<boolean>;
	hasMergeConflict(): Promise<boolean>;
	hasStagedChanges(): Promise<boolean>;
	checkStatus(): Promise<GitStatus>;
	stageAll(): Promise<void>;
	commit(message: string): Promise<ExecResult>;
	getCurrentBranch(): Promise<string | null>;
	unstageAll(): Promise<void>;
}

/** The git state the commit reorganiser needs. */
export interface ReorganiserStore {
	isInsideGitRepo(): Promise<boolean>;
	countCheckpointCommits(marker: string, sessionId?: string): Promise<number>;
	checkUncommittedChanges(): Promise<boolean>;
	resetSoft(commitCount: number): Promise<void>;
	getStagedMaterials(): Promise<{ diff: string; nameStatus: string; stat: string }>;
	getStagedNameStatus(): Promise<string>;
	getStagedDiff(pathspec?: string): Promise<string>;
	getStagedDiffSize(pathspec?: string): Promise<number>;
	unstageAll(): Promise<void>;
	hasStagedChanges(): Promise<boolean>;
	stageFiles(files: string[]): Promise<void>;
	stageAll(): Promise<void>;
	commit(message: string): Promise<ExecResult>;
	getCommitSummary(ref: string): Promise<{ subject: string; files: string[]; committerTime: number } | null>;
	findReachableCheckpoints(
		marker: string,
	): Promise<Array<{ sha: string; subject: string; session: string | null; branch: string | null }>>;
	findCheckpointsSince(
		ref: string,
		marker: string,
	): Promise<Array<{ sha: string; subject: string; session: string | null; branch: string | null }>>;
	applyCommitDiffToIndex(sha: string): Promise<{ success: boolean; error?: string }>;
	hardReset(sha: string): Promise<void>;
	applyRangeDiff(ancestor: string, descendant: string): Promise<{ success: boolean; error?: string }>;
	cherryPick(sha: string): Promise<{ success: boolean; error?: string }>;
	listRecentCommits(maxCount: number): Promise<Array<{ sha: string; subject: string }>>;
	getUpstreamAheadCount(): Promise<number | null>;
}

/** A session's git operations bound to one `Context` (the task call or hook call that does the work). */
export class SessionGitStore implements CheckpointStore, ReorganiserStore {
	private readonly git: GitOperations;
	private readonly context: Context;

	constructor(git: GitOperations, context: Context) {
		this.git = git;
		this.context = context;
	}

	isInsideGitRepo(): Promise<boolean> {
		return this.git.isInsideGitRepo(this.context);
	}
	getHead(): Promise<string | null> {
		return this.git.getHead(this.context);
	}
	countCheckpointCommits(marker: string, sessionId?: string): Promise<number> {
		return this.git.countCheckpointCommits(this.context, marker, sessionId);
	}
	checkUncommittedChanges(): Promise<boolean> {
		return this.git.checkUncommittedChanges(this.context);
	}
	resetSoft(commitCount: number): Promise<void> {
		return this.git.resetSoft(commitCount, this.context);
	}
	async getStagedMaterials(): Promise<{ diff: string; nameStatus: string; stat: string }> {
		const [diff, nameStatus, stat] = await Promise.all([
			this.git.getStagedDiff(this.context),
			this.git.getStagedNameStatus(this.context),
			this.git.getStagedStat(this.context),
		]);
		return { diff, nameStatus, stat };
	}
	getStagedNameStatus(): Promise<string> {
		return this.git.getStagedNameStatus(this.context);
	}
	getStagedDiff(pathspec?: string): Promise<string> {
		return this.git.getStagedDiff(this.context, pathspec);
	}
	getStagedDiffSize(pathspec?: string): Promise<number> {
		return this.git.getStagedDiffSize(this.context, pathspec);
	}
	unstageAll(): Promise<void> {
		return this.git.unstageAll(this.context);
	}
	hasStagedChanges(): Promise<boolean> {
		return this.git.hasStagedChanges(this.context);
	}
	stageFiles(files: string[]): Promise<void> {
		return this.git.stageFiles(files, this.context);
	}
	stageAll(): Promise<void> {
		return this.git.stageAll(this.context);
	}
	commit(message: string): Promise<ExecResult> {
		return this.git.commit(message, this.context);
	}
	getCommitSummary(ref: string): Promise<{ subject: string; files: string[]; committerTime: number } | null> {
		return this.git.getCommitSummary(ref, this.context);
	}
	findReachableCheckpoints(
		marker: string,
	): Promise<Array<{ sha: string; subject: string; session: string | null; branch: string | null }>> {
		return this.git.findReachableCheckpoints(this.context, marker);
	}
	findCheckpointsSince(
		ref: string,
		marker: string,
	): Promise<Array<{ sha: string; subject: string; session: string | null; branch: string | null }>> {
		return this.git.findCheckpointsSince(this.context, ref, marker);
	}
	applyCommitDiffToIndex(sha: string): Promise<{ success: boolean; error?: string }> {
		return this.git.applyCommitDiffToIndex(sha, this.context);
	}
	hardReset(sha: string): Promise<void> {
		return this.git.hardReset(sha, this.context);
	}
	applyRangeDiff(ancestor: string, descendant: string): Promise<{ success: boolean; error?: string }> {
		return this.git.applyRangeDiff(ancestor, descendant, this.context);
	}
	cherryPick(sha: string): Promise<{ success: boolean; error?: string }> {
		return this.git.cherryPick(sha, this.context);
	}
	listRecentCommits(maxCount: number): Promise<Array<{ sha: string; subject: string }>> {
		return this.git.listRecentCommits(this.context, maxCount);
	}
	getUpstreamAheadCount(): Promise<number | null> {
		return this.git.getUpstreamAheadCount(this.context);
	}
	// Checkpoint extras.
	checkStatus(): Promise<GitStatus> {
		return this.git.checkStatus(this.context);
	}
	hasMergeConflict(): Promise<boolean> {
		return this.git.hasMergeConflict(this.context);
	}
	getCurrentBranch(): Promise<string | null> {
		return this.git.getCurrentBranch(this.context);
	}
}
