// The plugin's page-side names (`g335g.answer`): the side pane's token and the page slot remembering each session's
// extraction conversation, answers and notes. Browser only.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The maker of the plugin's page-side names. */
export const answerWeb = plugin("g335g.answer");

/**
 * The Answer side entry of a session's area (`g335g.answer.pane`): asks the questions extracted from the last AI
 * comment and sends the composed prompt to the main conversation.
 */
export const AnswerPane = answerWeb.sidePart<undefined>("pane");

/**
 * The Answer pane's state per session, kept as JSON in browser storage so a reload returns to the same extraction
 * conversation, answers and notes; `""` when there is nothing to resume.
 */
export const AnswerStateSlot = answerWeb.pageSlot<string>("state", {
	initial: "",
	stored: {
		version: 1,
		parse: (value) => (typeof value === "string" ? value : undefined),
	},
});
