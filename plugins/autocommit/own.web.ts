// The plugin's page-side names (`g335g.autocommit`): the hidden session side entry that carries the command menu
// handler (the "Organise checkpoint commits" command shows in a session's command scope only through a session part).

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The maker of the plugin's page-side names. */
export const autocommitWeb = plugin("g335g.autocommit");

/**
 * The hidden side entry of a session's area: never opened by itself; it exists so the session frame mounts its
 * "Organise checkpoint commits" command handler (`opens: "open"` keeps it out of the side area's menu).
 */
export const AutocommitCommands = autocommitWeb.sidePart<undefined>("commands");
