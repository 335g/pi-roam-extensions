// The checkpoint pipeline: stage everything and commit a lightweight checkpoint commit after a round of tools.

import type { PipelineEvent, PipelineResult } from "./commit-events.ts";
import type { CheckpointStore } from "./store.ts";

/**
 * Build the checkpoint commit message body: the subject plus `Checkpoint-Session` and `Checkpoint-Branch` Git trailers
 * when available. Trailers are omitted entirely when neither is present so the message stays a plain subject.
 */
export function buildCheckpointMessage(message: string, sessionId?: string, branch?: string | null): string {
	const trailers: string[] = [];
	if (sessionId) trailers.push(`Checkpoint-Session: ${sessionId}`);
	if (branch) trailers.push(`Checkpoint-Branch: ${branch}`);
	if (trailers.length === 0) return message;
	return `${message}\n\n${trailers.join("\n")}`;
}

/**
 * Create a lightweight checkpoint commit.
 *
 * Steps: verify the git repository, check for merge conflicts, check for uncommitted changes, stage everything
 * (`git add -A`), skip when nothing became stageable, commit with the given message plus trailers.
 *
 * Error boundary: on any error, `unstageAll` runs before re-throwing.
 */
export async function runCheckpointCommit(
	store: CheckpointStore,
	message: string,
	sessionId?: string,
): Promise<PipelineResult> {
	const events: PipelineEvent[] = [];
	let committed = false;

	try {
		if (!(await store.isInsideGitRepo())) {
			return { events, committed: false };
		}

		if (await store.hasMergeConflict()) {
			events.push({
				type: "error",
				message: "Merge conflict in progress. Skipping checkpoint commit.",
			});
			return { events, committed: false };
		}

		const status = await store.checkStatus();
		if (!status.hasChanges) {
			return { events, committed: false };
		}

		await store.stageAll();

		// `git status` can report changes that `git add -A` cannot stage — dirt inside a submodule whose gitlink is
		// unchanged, or ignored entries. Committing then fails with "nothing to commit"; treat it as a clean skip.
		if (!(await store.hasStagedChanges())) {
			events.push({
				type: "info",
				message: "No stageable changes (submodule or ignored content only)",
			});
			return { events, committed: false };
		}

		const branch = await store.getCurrentBranch();
		const commitMessage = buildCheckpointMessage(message, sessionId, branch);
		const result = await store.commit(commitMessage);
		if (result.code !== 0) {
			throw new Error(`Commit failed (code ${result.code}): ${result.stderr.trim() || "Unknown error"}`);
		}

		committed = true;
		events.push({
			type: "committed",
			message: result.stdout.trim() || message.split("\n")[0]!,
		});
		return { events, committed };
	} catch (error) {
		try {
			await store.unstageAll();
		} catch {
			// Best-effort cleanup.
		}
		throw error;
	}
}
