// The Summary side pane (`g335g.summary.pane`): lists the main conversation's comments (AI answers and people's
// messages) to choose the summary's start comment, tags a start comment in advance with a comment's pin button, and
// watches the hidden summary conversation that covers the start comment through the newest comment, showing its
// Markdown answer. Each person has their own start comment and summary, kept by the session's worker (`Summary.mine`):
// opening the pane summarizes from their tagged start comment, while a comment chosen here (with no tag, or another
// one) is summarized from right away and becomes their start comment.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import {
	type Access,
	CloseSmallIcon,
	ErrorLine,
	KeepIcon,
	NotAvailable,
	PersonIcon,
	SmartToyIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type SidePartProps, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Summary, type SummaryComment, type SummaryMine } from "./contract.ts";
import { messages } from "./messages.ts";
import { anchorOf, anchorOfComment, savedSummaryOf } from "./state.ts";
import styles from "./summary.module.css";
import { busyOf, failureOf, lastAnswerText, newestEntryOf } from "./view.ts";

/** The caller's own state: their start comment and the summary conversation of it. */
const MINE_READ = ["mine"] as const;
/** A conversation's view: whether it works, its failure and its newest answer. */
const VIEW_READ = ["view"] as const;
/** How many recent comments the picker loads at once. */
const COMMENTS_LIMIT = 30;

/** What a hold of `Summary` grants: Read (`mine`, `comments`, `find`) and Send (`setAnchor`, `summarize`). */
type ReadAccess = Access<typeof Summary, "read">;
type SendAccess = Access<typeof Summary, "send">;

/** A session's Summary side entry. Keyed by the session: nothing leaks into another session's pane. */
export function SummaryPaneView({ session }: SidePartProps<undefined>) {
	return <SummaryPane key={session} session={session} />;
}

/** The pane of one session: once its main conversation is known, the chooser and the summary. */
function SummaryPane({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	if (main.kind === "loading") return <PaneNote text={t("loading")} />;
	if (main.kind === "unavailable") {
		return (
			<PaneNote>
				<NotAvailable />
				<p className={styles.note}>{main.why ?? t("noAccess")}</p>
			</PaneNote>
		);
	}
	if (main.kind === "failed") return <PaneNote error={main.error} />;
	return <SummaryBody session={session} main={main.main} />;
}

/** The pane of one session whose main conversation is `main`. */
function SummaryBody({ session, main }: { readonly session: SessionId; readonly main: ConversationKey }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Summary, { session }, MINE_READ);
	const mine: SummaryMine | undefined = hold.kind === "ready" ? hold.held.data.mine : undefined;
	const read: ReadAccess | undefined = hold.kind === "ready" ? hold.held.can.read : undefined;
	const send: SendAccess | undefined = hold.kind === "ready" ? hold.held.can.send : undefined;
	const readAction = useAction(read);
	const sendAction = useAction(send);
	const mainFeed = useHeld(AgentConversation, { session, conversation: main }, VIEW_READ);
	const mainView = mainFeed.kind === "ready" ? (mainFeed.held.data.view as ConversationView | null) : undefined;
	const newestMain = newestEntryOf(mainView);

	const anchor = anchorOf(mine);
	const anchorEntry = anchor?.entry;
	const summary = savedSummaryOf(mine);

	const [pickerOpen, setPickerOpen] = useState(false);
	const [comments, setComments] = useState<readonly SummaryComment[] | undefined>(undefined);
	const [commentsLoading, setCommentsLoading] = useState(false);
	const [commentsError, setCommentsError] = useState<string | undefined>(undefined);
	const [starting, setStarting] = useState(false);
	// The hidden conversation a summarize call just started, until the caller's state carries it.
	const [awaiting, setAwaiting] = useState<string | undefined>(undefined);
	const [startError, setStartError] = useState<string | undefined>(undefined);
	// The entry the last summarize call asked for (undefined: the caller's tagged start, or the newest comment).
	const [attempt, setAttempt] = useState<number | undefined>(undefined);
	const [anchorError, setAnchorError] = useState<string | undefined>(undefined);
	const commentsTicket = useRef(0);
	const summaryTicket = useRef(0);
	// The anchor entry whose summary this pane started or awaits (an anchor set elsewhere starts on its own once).
	const autoFor = useRef<number | null>(null);
	// An anchor entry pinned here without asking for a summary yet (pressing "Summarize" starts it).
	const pinnedOnly = useRef<number | null>(null);
	const loadRef = useRef<(before?: number) => void>(() => {});
	const startRef = useRef<(entry?: number) => void>(() => {});

	const loadComments = (before?: number) => {
		if (read === undefined) return;
		const ticket = ++commentsTicket.current;
		setCommentsLoading(true);
		setCommentsError(undefined);
		void readAction
			.overlap((ctx) => read.comments({ limit: COMMENTS_LIMIT, ...(before === undefined ? {} : { before }) }, ctx))
			.then((result) => {
				if (ticket !== commentsTicket.current) return;
				setCommentsLoading(false);
				if (result.kind === "done") {
					// The conversation's order: older comments join above the ones already listed.
					setComments((current) => (before === undefined ? result.value : [...result.value, ...(current ?? [])]));
				} else {
					setCommentsError(result.error);
				}
			});
	};
	loadRef.current = loadComments;

	const startSummary = (entry?: number) => {
		if (send === undefined) return;
		const ticket = ++summaryTicket.current;
		pinnedOnly.current = null;
		setAttempt(entry);
		setStarting(true);
		setAwaiting(undefined);
		setStartError(undefined);
		setAnchorError(undefined);
		void sendAction
			.overlap((ctx) => send.summarize(entry === undefined ? {} : { anchor: entry }, ctx))
			.then((result) => {
				if (ticket !== summaryTicket.current) return;
				setStarting(false);
				if (result.kind === "done") setAwaiting(result.value.conversation);
				else setStartError(result.error);
			});
	};
	startRef.current = startSummary;

	const showPicker = pickerOpen || anchor === undefined;

	// Loads the comment list the first time the picker shows (and for each new session/control); a failure waits for
	// the retry button instead of loading again by itself.
	useEffect(() => {
		if (!showPicker || read === undefined || comments !== undefined || commentsLoading || commentsError !== undefined)
			return;
		loadRef.current();
	}, [showPicker, read, comments, commentsLoading, commentsError]);

	// The caller's state now carries the summary a call started: no longer awaiting it.
	useEffect(() => {
		if (awaiting !== undefined && mine?.summary?.conversation === awaiting) setAwaiting(undefined);
	}, [awaiting, mine]);

	// A start comment cleared (here or on the composer's chip) lets the next tagged one start its summary anew.
	useEffect(() => {
		if (anchorEntry === undefined) {
			autoFor.current = null;
			pinnedOnly.current = null;
		}
	}, [anchorEntry]);

	// A start comment set before (by the hotkey or the composer button) starts its summary on opening the pane; one
	// pinned here waits for the Summarize button.
	useEffect(() => {
		if (send === undefined || anchorEntry === undefined || summary !== undefined) return;
		if (starting || awaiting !== undefined) return;
		if (pinnedOnly.current === anchorEntry || autoFor.current === anchorEntry) return;
		autoFor.current = anchorEntry;
		startRef.current(undefined);
	}, [send, anchorEntry, summary, starting, awaiting]);

	/** Picks `comment` as the start and summarizes from it through the newest comment. */
	const chooseComment = (comment: SummaryComment) => {
		autoFor.current = comment.entry;
		setPickerOpen(false);
		startSummary(comment.entry);
	};

	/** Tags `comment` as the start comment only (no summary yet). */
	const pinComment = (comment: SummaryComment) => {
		if (send === undefined) return;
		pinnedOnly.current = comment.entry;
		setAnchorError(undefined);
		void sendAction
			.overlap((ctx) => send.setAnchor({ anchor: anchorOfComment(comment) }, ctx))
			.then((result) => {
				if (result.kind !== "failed") return;
				if (pinnedOnly.current === comment.entry) pinnedOnly.current = null;
				setAnchorError(result.error);
			});
	};

	/** Forgets the caller's start comment and any summary of it. */
	const clearStart = () => {
		if (send === undefined) return;
		summaryTicket.current++;
		autoFor.current = null;
		pinnedOnly.current = null;
		setStarting(false);
		setAwaiting(undefined);
		setStartError(undefined);
		setAnchorError(undefined);
		setPickerOpen(true);
		void sendAction
			.overlap((ctx) => send.setAnchor({ anchor: null }, ctx))
			.then((result) => {
				if (result.kind === "failed") setAnchorError(result.error);
			});
	};

	if (hold.kind === "loading") return <PaneNote text={t("loading")} />;
	if (hold.kind === "unavailable") {
		return (
			<PaneNote>
				<NotAvailable />
				<p className={styles.note}>{hold.why ?? t("noAccess")}</p>
			</PaneNote>
		);
	}
	if (hold.kind === "failed") return <PaneNote error={hold.error} />;
	if (send === undefined || read === undefined) {
		return (
			<PaneNote>
				<NotAvailable />
				<p className={styles.note}>{t("noAccess")}</p>
			</PaneNote>
		);
	}

	const waiting = starting || awaiting !== undefined;

	let body: ReactNode;
	if (pickerOpen || anchor === undefined) {
		const newest = comments?.at(-1);
		body = (
			<div className={styles.field} data-summary-picker="">
				<div className={styles.header}>
					<span className={styles.label}>{t("pickTitle")}</span>
				</div>
				<p className={styles.note}>{t("pickHint")}</p>
				{newest === undefined ? null : (
					<div>
						<Button hierarchy="secondary" onClick={() => chooseComment(newest)}>
							{t("summarizeNewest")}
						</Button>
					</div>
				)}
				{commentsError === undefined ? null : (
					<>
						<ErrorLine text={commentsError} />
						<div>
							<Button hierarchy="secondary" onClick={() => loadComments()}>
								{t("retry")}
							</Button>
						</div>
					</>
				)}
				{commentsLoading && comments === undefined ? <p className={styles.note}>{t("pickLoading")}</p> : null}
				{comments !== undefined && comments.length >= COMMENTS_LIMIT ? (
					<div>
						<Button hierarchy="tertiary" onClick={() => loadComments(comments[0]?.entry)}>
							{commentsLoading ? t("pickLoading") : t("pickLoadOlder")}
						</Button>
					</div>
				) : null}
				{comments === undefined ? null : comments.length === 0 ? (
					<p className={styles.note}>{t("pickEmpty")}</p>
				) : (
					<div className={styles.comments}>
						{comments.map((comment) => (
							<div
								className={
									anchor?.entry === comment.entry
										? `${styles.commentRow} ${styles.commentCurrent}`
										: styles.commentRow
								}
								data-summary-comment={comment.entry}
								key={comment.entry}
							>
								<button className={styles.commentPick} onClick={() => chooseComment(comment)} type="button">
									<span className={styles.commentSpeaker}>
										{comment.kind === "ai" ? (
											<SmartToyIcon />
										) : comment.kind === "person" ? (
											<PersonIcon />
										) : null}
										<span>{comment.speaker}</span>
										{anchor?.entry === comment.entry ? (
											<span className={styles.badge}>{t("current")}</span>
										) : null}
									</span>
									<span className={styles.commentExcerpt}>{comment.excerpt}</span>
								</button>
								<IconButton aria-label={t("setStart")} hierarchy="tertiary" onClick={() => pinComment(comment)}>
									<KeepIcon />
								</IconButton>
							</div>
						))}
					</div>
				)}
			</div>
		);
	} else if (waiting) {
		body = (
			<div className={styles.stack} data-summary-starting="">
				<p className={styles.note}>
					<WorkingMark working /> {t("starting")}
				</p>
			</div>
		);
	} else if (startError !== undefined) {
		body = (
			<div className={styles.stack}>
				<ErrorLine text={t("failed", startError)} />
				<div>
					<Button hierarchy="primary" onClick={() => startSummary(attempt)}>
						{t("retry")}
					</Button>
				</div>
			</div>
		);
	} else if (summary !== undefined) {
		body = (
			<SummaryWatch
				conversation={summary.conversation}
				key={summary.conversation}
				newestMain={newestMain}
				onRestart={() => startSummary(anchor.entry)}
				session={session}
				through={summary.through}
			/>
		);
	} else {
		body = (
			<div className={styles.stack}>
				<div>
					<Button hierarchy="primary" onClick={() => startSummary(anchor.entry)}>
						{t("summarize")}
					</Button>
				</div>
			</div>
		);
	}

	return (
		<div className={styles.pane} data-summary-pane="">
			<div className={styles.content}>
				<div className={styles.header}>
					<div className={styles.headerText}>
						<span className={styles.title}>{t("title")}</span>
						<span className={styles.status} data-summary-anchor={anchor?.entry}>
							{anchor === undefined ? t("anchorNone") : `${t("anchorPrefix")}: ${anchor.speaker}`}
						</span>
					</div>
					<div className={styles.actions}>
						{anchor === undefined ? null : (
							<Button hierarchy="tertiary" onClick={() => setPickerOpen((open) => !open)}>
								{pickerOpen ? t("pickClose") : t("pickChange")}
							</Button>
						)}
						{anchor === undefined ? null : (
							<IconButton
								aria-label={t("clearStart")}
								density="default"
								hierarchy="tertiary"
								onClick={clearStart}
							>
								<CloseSmallIcon />
							</IconButton>
						)}
					</div>
				</div>
				{anchorError === undefined ? null : <ErrorLine text={anchorError} />}
				{anchor === undefined ? null : <blockquote className={styles.context}>{anchor.excerpt}</blockquote>}
				{body}
			</div>
		</div>
	);
}

/** Watches a hidden summary conversation and draws its Markdown answer, its progress and failures. */
function SummaryWatch({
	session,
	conversation,
	through,
	newestMain,
	onRestart,
}: {
	readonly session: SessionId;
	readonly conversation: string;
	readonly through: number;
	readonly newestMain: number | undefined;
	readonly onRestart: () => void;
}) {
	const { t } = useMessages(messages);
	const feed = useHeld(AgentConversation, { session, conversation: conversation as ConversationKey }, VIEW_READ);
	const view = feed.kind === "ready" ? (feed.held.data.view as ConversationView | null) : undefined;
	const busy = view !== null && view !== undefined && busyOf(view);
	const failure = view !== null && view !== undefined ? failureOf(view) : undefined;
	const answerText =
		view !== null && view !== undefined && !busy && failure === undefined ? lastAnswerText(view) : undefined;
	const stale = newestMain !== undefined && newestMain > through;
	const again = (
		<div className={styles.actions}>
			<Button hierarchy={stale ? "primary" : "tertiary"} onClick={onRestart}>
				{stale ? t("updateButton") : t("summarizeAgain")}
			</Button>
		</div>
	);

	if (feed.kind === "loading") return <p className={styles.note}>{t("loading")}</p>;
	if (feed.kind === "unavailable") return <ErrorLine text={feed.why ?? t("noAccess")} />;
	if (feed.kind === "failed") return <ErrorLine text={feed.error} />;
	if (view === null) {
		return (
			<div className={styles.stack} data-summary-gone="">
				<p className={styles.note}>{t("summaryGone")}</p>
				{again}
			</div>
		);
	}
	if (busy) {
		return (
			<div className={styles.stack} data-summary-working="">
				<p className={styles.note}>
					<WorkingMark working /> {t("summarizing")}
				</p>
			</div>
		);
	}
	if (failure !== undefined) {
		return (
			<div className={styles.stack}>
				<ErrorLine text={t("failed", failure)} />
				{again}
			</div>
		);
	}
	if (answerText === undefined) {
		return (
			<div className={styles.stack}>
				<p className={styles.note}>{t("noResult")}</p>
				{again}
			</div>
		);
	}
	return (
		<div className={styles.stack} data-summary-answer="">
			{stale ? <p className={styles.note}>{t("updateHint")}</p> : null}
			<div className={styles.summaryText}>
				<Markdown text={answerText} />
			</div>
			{again}
		</div>
	);
}

/** A one-message state of the pane (loading, unavailable, failed). */
function PaneNote({
	children,
	text,
	error,
}: {
	readonly children?: ReactNode;
	readonly text?: string;
	readonly error?: string;
}) {
	return (
		<div className={styles.pane} data-summary-pane="">
			<div className={styles.empty}>
				{text === undefined ? null : <p className={styles.note}>{text}</p>}
				{error === undefined ? null : <ErrorLine text={error} />}
				{children}
			</div>
		</div>
	);
}
