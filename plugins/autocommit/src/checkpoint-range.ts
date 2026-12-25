// Finds the newest contiguous run of checkpoint commits in a history listing (subjects newest first, as from
// `git log --max-count=N --pretty=format:%s`).

/** A contiguous run of checkpoint commits, by their positions from HEAD (0-based; `lo` newest, `hi` oldest). */
export interface CheckpointRun {
	readonly lo: number;
	readonly hi: number;
}

/**
 * The newest contiguous run of commits whose subject starts with `marker`, or `null` when no commit does.
 *
 * A run below HEAD (the commit right above it is not a checkpoint) is still found, so earlier checkpoints can be
 * reorganised in place: the callers preserve the commits above the run.
 */
export function findNewestCheckpointRun(subjects: readonly string[], marker: string): CheckpointRun | null {
	for (let at = 0; at < subjects.length; at++) {
		const subject = subjects[at];
		if (subject === undefined || !subject.startsWith(marker)) continue;
		let end = at;
		while (end + 1 < subjects.length && (subjects[end + 1]?.startsWith(marker) ?? false)) end++;
		return { lo: at, hi: end };
	}
	return null;
}
