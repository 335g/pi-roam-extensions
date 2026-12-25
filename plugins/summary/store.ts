// The session's per-person Summary state: each person's own start comment and the summary conversation of it, kept
// in the session's store (a Session-scoped document) so it is shared across their devices and independent for every
// person of a shared session. Worker only.

import { unknown } from "@earendil-works/pi-roam/v1";
import { defineDoc } from "@earendil-works/pi-roam/v1/worker";
import type { SummaryMine } from "./contract.ts";
import { summaryPlugin } from "./plugin.ts";

/** The session's Summary document: each person's own state by their id. */
export type SummaryStore = { users: { [person: string]: SummaryMine } };

/**
 * The Summary document of one session (a Session-scoped singleton): by person id, their start comment and the hidden
 * summary conversation of it. Written by the Summary control (`setAnchor`, `summarize`), never by another plugin.
 */
export const SummaryDoc = defineDoc<SummaryStore>({
	kind: summaryPlugin.id("state"),
	version: 1,
	scope: "session",
	initial: () => ({ users: {} }),
	checkpointWhen: () => true,
});

/** A person who set nothing yet: no start comment, no summary. */
export const EMPTY_MINE: SummaryMine = { anchor: null, summary: null };

/** Person `person`'s row of `store` (`EMPTY_MINE` when they set nothing, or before the document exists). */
export function mineOf(store: Readonly<SummaryStore> | undefined, person: string | undefined): SummaryMine {
	if (store === undefined || person === undefined || !Object.hasOwn(store.users, person)) return EMPTY_MINE;
	const row = store.users[person];
	if (row === undefined) return EMPTY_MINE;
	return { anchor: row.anchor ?? null, summary: row.summary ?? null };
}

/** Whether two states are the same (so another person's change sends this person's page nothing). */
export function sameMine(one: SummaryMine, other: SummaryMine): boolean {
	const a = one.anchor;
	const b = other.anchor;
	if (a === null || b === null) {
		if (a !== b) return false;
	} else if (a.entry !== b.entry || a.speaker !== b.speaker || a.excerpt !== b.excerpt) {
		return false;
	}
	const s = one.summary;
	const t = other.summary;
	if (s === null || t === null) return s === t;
	return (
		s.conversation === t.conversation && s.anchor === t.anchor && s.through === t.through
	);
}

/**
 * The worker's one follower of the session's Summary document (`Store`): one observed value shared by every person's
 * Summary view, so one change reaches each person's own row once.
 */
export const Store = summaryPlugin.local("store", {
	version: 1,
	params: {},
	members: { value: unknown() },
});
