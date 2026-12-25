// The plugin's own names its server and worker facets share (`g335g.bytheway`), not its public API: no other plugin's
// code imports them.

import { bool, method, nul, obj, Server, SessionId } from "@earendil-works/pi-roam/v1";
import { bythewayPlugin } from "./plugin.ts";

/**
 * The session's By the way activity on the server (`g335g.bytheway.working`), the session's own worker's alone: the
 * worker says whether its hidden side or shaping conversation works, and the server keeps the session row's attention
 * `working` while it is, back to what the session's own summary asks for once it stops. A session list then shows the
 * row's working mark as it does while the session's main conversation runs.
 */
export const ByTheWayWorking = bythewayPlugin.remote("working", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** Sets whether the By the way plugin is working in session `session`. */
		set: method(obj({ active: bool() }), nul()),
	},
});
