// The plugin's page-side names (`g335g.summary`): the side pane's token and the page slot remembering each session's
// start comment and summary conversation. Browser only.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The maker of the plugin's page-side names. */
export const summaryWeb = plugin("g335g.summary");

/**
 * The Summary side entry of a session's area (`g335g.summary.pane`): summarizes the main conversation from a chosen
 * start comment through the newest comment, separating every speaker.
 */
export const SummaryPane = summaryWeb.sidePart<undefined>("pane");

/**
 * The Summary pane's state per session, kept as JSON in browser storage so a reload returns to the same start comment
 * and summary conversation; `""` when nothing was set yet.
 */
export const SummaryStateSlot = summaryWeb.pageSlot<string>("state", {
	initial: "",
	stored: {
		version: 1,
		parse: (value) => (typeof value === "string" ? value : undefined),
	},
});
