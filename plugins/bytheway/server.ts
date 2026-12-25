// The By the way plugin on the server: the session row's attention while its worker's By the way plugin works
// (`ByTheWayWorking`). The sessions plugin publishes a session's facts from its conversations; the side and shaping
// conversations are not among them, so while one runs this puts the row's attention to `working` and, once it stops,
// puts back what the session's own summary (its run and its busy conversations) asks for. Only the session's own
// worker tells it.

import {
	type Admission,
	type AdmitSelf,
	allow,
	constant,
	defineFacet,
	deny,
	type PiRoamPrincipal,
	type SessionId,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ByTheWayWorking } from "./own.ts";

export default defineFacet((host) => {
	host.serve(
		ByTheWayWorking,
		({ session }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			return {
				set: async ({ active }, ctx) => {
					const [row] = await things.factsOf({ rows: [session] }, ctx);
					// An archived or removed session has no World row to mark (nothing to restore either).
					if (row === undefined) return null;
					const attention = active ? "working" : attentionOf(row.summary as SessionSummary | null);
					if (row.attention !== attention) {
						await setRowFacts(things, SessionWorkspace, { row: session, attention }, ctx);
					}
					return null;
				},
			};
		},
		{ admit: admitOwnWorker },
	);
});

/**
 * The session row's attention without the By the way work, as the sessions plugin derives it from the session's
 * summary: failed, else working while any of its conversations is busy, else none.
 */
function attentionOf(summary: SessionSummary | null): "failed" | "working" | "none" {
	if (summary === null) return "none";
	if (summary.run === "failed") return "failed";
	return summary.busy > 0 ? "working" : "none";
}

/** The session's own worker and the server: only they call `ByTheWayWorking`. */
const ALLOWED: Admission<Record<never, never>> = allow({});
const REFUSED = deny("bytheway: the session's own worker only");

/** Admits session `session`'s worker (and the server's own code, for tests and recovery). */
function admitOwnWorker(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	_self: AdmitSelf,
): Watchable<Admission<Record<never, never>>> {
	const allowed = (principal.kind === "worker" && principal.session === session) || principal.kind === "server";
	return constant(allowed ? ALLOWED : REFUSED);
}
