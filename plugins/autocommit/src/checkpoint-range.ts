// Finds contiguous runs of checkpoint commits in a history listing (subjects newest first, as from
// `git log --max-count=N --pretty=format:%s`).

/** A contiguous run of checkpoint commits, by their positions from HEAD (0-based; `lo` newest, `hi` oldest). */
export interface CheckpointRun {
	readonly lo: number;
	readonly hi: number;
}

/**
 * Every contiguous run of commits whose subject starts with \`marker\`, newest first (a run starting at 0 is at HEAD;
 * one starting lower down is a run left behind in the history).
 */
export function findCheckpointRuns(subjects: readonly string[], marker: string): CheckpointRun[] {
	const runs: CheckpointRun[] = [];
	let at = 0;
	while (at < subjects.length) {
		const subject = subjects[at];
		if (subject === undefined || !subject.startsWith(marker)) {
			at++;
			continue;
		}
		let end = at;
		while (end + 1 < subjects.length && (subjects[end + 1]?.startsWith(marker) ?? false)) end++;
		runs.push({ lo: at, hi: end });
		at = end + 1;
	}
	return runs;
}

/**
 * The newest contiguous run of commits whose subject starts with \`marker\`, or \`null\` when no commit does.
 *
 * A run below HEAD (the commit right above it is not a checkpoint) is still found, so earlier checkpoints can be
 * reorganised in place: the callers preserve the commits above the run.
 */
export function findNewestCheckpointRun(subjects: readonly string[], marker: string): CheckpointRun | null {
	return findCheckpointRuns(subjects, marker)[0] ?? null;
}
