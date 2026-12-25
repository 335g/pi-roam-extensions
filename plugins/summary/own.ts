// The plugin's own names its server and worker facets share (`g335g.summary`), not its public API: no other plugin's
// code imports them.

import { bool, method, nul, obj, Server, SessionId } from "@earendil-works/pi-roam/v1";
import { summaryPlugin } from "./plugin.ts";

/**
 * The session's Summary activity on the server (`g335g.summary.working`), the session's own worker's alone: the worker
 * says whether its hidden summary conversation works, and the server keeps the session row's attention `working`
 * while it is, back to what the session's own summary asks for once it stops. A session list then shows the row's
 * working mark (spinner) as it does while the session's main conversation runs.
 */
export const SummaryWorking = summaryPlugin.remote("working", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** Sets whether the Summary plugin is working in session `session`. */
		set: method(obj({ active: bool() }), nul()),
	},
});
