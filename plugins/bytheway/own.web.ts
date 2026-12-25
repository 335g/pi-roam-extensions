// The plugin's page-side names (`g335g.bytheway`): the side entry's token and the page slot remembering each
// session's side conversation. Browser only.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The maker of the plugin's page-side names. */
const bythewayWeb = plugin("g335g.bytheway");

/**
 * The By the way side entry of a session's area (`g335g.bytheway.pane`): a private place to ask questions about the
 * session, read-only, whose answers do not enter the main conversation.
 */
export const ByTheWayPane = bythewayWeb.sidePart<undefined>("pane");

/**
 * The conversation key a session's By the way pane shows, kept in browser storage so a reload returns to the same
 * side conversation; `""` when none was opened yet (or the person discarded it).
 */
export const ByTheWaySpaceSlot = bythewayWeb.pageSlot<string>("space", {
	initial: "",
	stored: {
		version: 1,
		parse: (value) => (typeof value === "string" ? value : undefined),
	},
});

/**
 * The height of the By the way composer's input field, as pixels the person resized it to, kept in browser storage so
 * a reload keeps it; `""` until the person resizes it.
 */
export const ByTheWayInputHeightSlot = bythewayWeb.pageSlot<string>("input-height", {
	initial: "",
	stored: {
		version: 1,
		parse: (value) => (typeof value === "string" ? value : undefined),
	},
});
