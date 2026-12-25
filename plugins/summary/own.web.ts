// The plugin's page-side names (`g335g.summary`): the side pane's token. Browser only.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The maker of the plugin's page-side names. */
export const summaryWeb = plugin("g335g.summary");

/**
 * The Summary side entry of a session's area (`g335g.summary.pane`): summarizes the main conversation from a chosen
 * start comment through the newest comment, separating every speaker.
 */
export const SummaryPane = summaryWeb.sidePart<undefined>("pane");
