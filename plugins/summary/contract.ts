// The plugin's contract: the session worker's summary control (`g335g.summary.summary`) and the shapes its methods
// share. Data only: every facet imports it.

import { arr, int, method, obj, oneOf, opt, Session, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { summaryPlugin } from "./plugin.ts";

/** Who a comment is from, for the picker's and the pane's labels: an AI, a person, or another kind of sender. */
export const CommentKind = oneOf("ai", "person", "other");

/** What kind of sender a comment has (see `CommentKind`). */
export type CommentKind = Static<typeof CommentKind>;

/** One comment of the main conversation: an AI answer, a person's message (or chat message), or another sender's. */
export const SummaryComment = obj({
	entry: int({ min: 1 }),
	speaker: str({ max: 200 }),
	kind: CommentKind,
	excerpt: str({ max: 500 }),
});

/** One comment of the main conversation (see `SummaryComment`). */
export type SummaryComment = Static<typeof SummaryComment>;

/** What `summarize` answers: the hidden summary conversation and the comments it covers. */
export const SummaryStarted = obj({
	conversation: ConversationKey,
	anchor: SummaryComment,
	through: int({ min: 1 }),
	count: int({ min: 1 }),
});

/** What `summarize` answers (see `SummaryStarted`). */
export type SummaryStarted = Static<typeof SummaryStarted>;

/**
 * A session's Summary control (`g335g.summary.summary`, served on its worker): `comments` lists the main conversation's
 * recent comments (AI answers, people's messages and chat messages, and other senders) newest first for the picker;
 * `find` resolves a comment from selected text or returns the newest comment, so a button or a hotkey can set the
 * start comment in advance; `summarize` reads the comments from the chosen start comment (`anchor`; the newest comment
 * when left out) through the newest one and starts a hidden conversation that writes their summary as Markdown,
 * keeping every speaker apart. Its one tick, Send, is the caller's Send on the session's agent thing (a Participant
 * or above). The hidden summary conversations are not registered on the agent thing, so session lists, the subagents
 * bar and the main transcript never carry them.
 */
export const Summary = summaryPlugin.remote("summary", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		/**
		 * Lists up to `limit` (default 30) recent comments of the main conversation, newest first; `before` lists those
		 * older than that entry.
		 */
		comments: method(
			obj({ limit: opt(int({ min: 1, max: 50 })), before: opt(int({ min: 1 })) }),
			arr(SummaryComment),
		),
		/**
		 * Finds the comment containing `text` (the newest match when several do; the beginning of a long selection is
		 * tried too); with no text, the newest comment.
		 */
		find: method(obj({ text: opt(str({ max: 4_000 })) }), SummaryComment),
		/**
		 * Starts a hidden summary conversation for the comments from `anchor` (default: the newest comment) through the
		 * newest comment. Answers the hidden conversation and what it covers.
		 */
		summarize: method(obj({ anchor: opt(int({ min: 1 })) }), SummaryStarted),
	},
	ticks: {
		send: { gives: ["comments", "find", "summarize"] },
	},
});
