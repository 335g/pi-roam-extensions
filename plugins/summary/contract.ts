// The plugin's contract: the session worker's summary control (`g335g.summary.summary`) and the shapes its methods
// share. Data only: every facet imports it.

import {
	arr,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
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

/** A person's start comment: the comment their summary begins at. */
export const SummaryAnchor = obj({
	entry: int({ min: 1 }),
	speaker: str({ max: 200 }),
	excerpt: str({ max: 500 }),
});

/** A person's start comment (see `SummaryAnchor`). */
export type SummaryAnchor = Static<typeof SummaryAnchor>;

/** The hidden summary conversation and what it covered. */
export const SavedSummary = obj({
	conversation: ConversationKey,
	anchor: int({ min: 1 }),
	through: int({ min: 1 }),
});

/** The hidden summary conversation and what it covered (see `SavedSummary`). */
export type SavedSummary = Static<typeof SavedSummary>;

/** One person's Summary state in a session: their own start comment and the summary of it. */
export const SummaryMine = obj({
	anchor: union([SummaryAnchor, nul()]),
	summary: union([SavedSummary, nul()]),
});

/** One person's Summary state (see `SummaryMine`); independent for every person in the session. */
export type SummaryMine = Static<typeof SummaryMine>;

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
 * A session's Summary control (`g335g.summary.summary`, served on its worker): `mine` is the calling person's own
 * start comment and summary conversation (each person of a shared session has their own); `comments` lists the main
 * conversation's recent comments (AI answers, people's messages and chat messages, and other senders) in the
 * conversation's order — oldest first, newest last, like the transcript — for the picker; `find` resolves a comment
 * from selected text or returns the newest comment; `setAnchor` tags the
 * calling person's start comment in advance (or clears it); `summarize` reads the comments from a start comment
 * through the newest one — the one given, else the caller's tagged one, else the newest — and starts a hidden
 * conversation that writes their summary as Markdown, keeping every speaker apart. Reading the state, comments and
 * `find` needs Read on the session's agent thing (a Viewer); `setAnchor` and `summarize` need Send (a Participant or
 * above). The hidden summary conversations are not registered on the agent thing, so session lists, the subagents
 * bar and the main transcript never carry them.
 */
export const Summary = summaryPlugin.remote("summary", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { mine: SummaryMine },
	methods: {
		/**
		 * Lists up to `limit` (default 30) recent comments of the main conversation, oldest first (the newest last, as
		 * the transcript shows them); `before` lists those older than that entry, also oldest first.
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
		 * Sets the caller's own start comment to `anchor`, or clears it (`null`). Keeping the same start keeps its
		 * summary; another start drops the summary of the old one. Answers the caller's state after the change.
		 */
		setAnchor: method(obj({ anchor: union([SummaryAnchor, nul()]) }), SummaryMine),
		/**
		 * Starts a hidden summary conversation for the comments from `anchor` (when left out: the caller's start
		 * comment, or the newest comment when they tagged none) through the newest comment, and keeps it as the
		 * caller's start comment and summary. Answers the hidden conversation and what it covers.
		 */
		summarize: method(obj({ anchor: opt(int({ min: 1 })) }), SummaryStarted),
	},
	ticks: {
		read: { gives: ["mine", "comments", "find"] },
		send: { gives: ["setAnchor", "summarize"] },
	},
});
