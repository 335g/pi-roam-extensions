// The reorganisation log: one JSON line per reorganisation appended to `<gitdir>/pi-autocommit.log`.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { OrganizerResult } from "./commit-events.ts";

/** Bytes after which the log is rotated to a single `.1` backup. */
const MAX_TRACE_BYTES = 1_000_000;

/** Name of the log file inside the git directory. */
export const TRACE_FILE_NAME = "pi-autocommit.log";

/**
 * Append one reorganisation record as a JSON line to `<gitdir>/pi-autocommit.log`: the counts, whether it organised,
 * and every message it reported. A reorganisation decides how a whole run is split; the transcript notice scrolls
 * away, so this line is the record of what actually happened.
 *
 * Best-effort: logging never breaks a reorganisation.
 */
export async function appendOrganiseTrace(
	env: ExecutionEnv,
	gitDir: string,
	record: { mode: string; session: string | null; result: OrganizerResult },
	context: Context,
): Promise<void> {
	const joined = await env.joinPath([gitDir, TRACE_FILE_NAME], context);
	if (!joined.ok) return;
	const path = joined.value;

	let checkpoints = 0;
	let commits = 0;
	const notes: string[] = [];
	for (const event of record.result.events) {
		if (event.type === "organised") {
			checkpoints = event.checkpointCount;
			commits = event.commitCount;
		} else if (event.type !== "stage-changed") {
			notes.push(event.message.replace(/\s+/g, " "));
		}
	}

	const line = JSON.stringify({
		at: new Date().toISOString(),
		mode: record.mode,
		session: record.session,
		organised: record.result.organised,
		checkpoints,
		commits,
		notes,
	});

	const info = await env.fileInfo(path, context);
	if (info.ok && info.value.size > MAX_TRACE_BYTES) {
		await env.renameFile(path, `${path}.1`, context);
	}
	await env.appendFile(path, `${line}\n`, context);
}

/** A reorganisation's events as the lines a person reads (stage bookkeeping left out). */
export function eventLines(events: ReadonlyArray<{ type: string; message?: string }>): string[] {
	const lines: string[] = [];
	for (const event of events) {
		if (event.type === "stage-changed" || event.type === "organised") continue;
		if (typeof event.message === "string" && event.message.trim() !== "") lines.push(event.message);
	}
	return lines;
}
