// The Summary side pane (`g335g.summary.pane`): lists the main conversation's comments (AI answers and people's
// messages) to choose the summary's start comment, sets it in advance with a comment's pin button, and watches the
// hidden summary conversation that covers the start comment through the newest comment, showing its Markdown answer.
// The newest comment is the default start; the pane remembers each session's start comment and summary conversation.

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
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type SidePartProps, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Summary, type SummaryComment } from "./contract.ts";
import { messages } from "./messages.ts";
import { SummaryStateSlot } from "./own.web.ts";
import {
	parseSummaryState,
	type SavedSummary,
	type SummaryAnchor,
	serializeSummaryState,
	withAnchor,
	withoutAnchor,
} from "./state.ts";
import styles from "./summary.module.css";
import { busyOf, failureOf, lastAnswerText, newestEntryOf } from "./view.ts";

/** No member read: the holds of `Summary` and of a conversation's feed only for their states and methods. */
const NO_READ = [] as const;
/** A conversation's view: whether it works, its failure and its newest answer. */
const VIEW_READ = ["view"] as const;
/** How many recent comments the picker loads at once. */
const COMMENTS_LIMIT = 30;

/** What a hold of `Summary` with Send can call. */
type SummaryAccess = Access<typeof Summary, "send">;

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

/** The anchor a contract comment makes. */
function anchorOf(comment: SummaryComment): SummaryAnchor {
	return { entry: comment.entry, speaker: comment.speaker, excerpt: comment.excerpt };
}

/** The pane of one session whose main conversation is `main`. */
function SummaryBody({ session, main }: { readonly session: SessionId; readonly main: ConversationKey }) {
	const { t } = useMessages(messages);
	const [stored, setStored] = usePageSlot(SummaryStateSlot, session);
	const state = useMemo(() => parseSummaryState(stored), [stored]);
	const hold = useHeld(Summary, { session }, NO_READ);
	const control: SummaryAccess | undefined = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(control);
	const mainFeed = useHeld(AgentConversation, { session, conversation: main }, VIEW_READ);
	const mainView = mainFeed.kind === "ready" ? (mainFeed.held.data.view as ConversationView | null) : undefined;
	const newestMain = newestEntryOf(mainView);

	const anchor = state.anchor;
	const anchorEntry = anchor?.entry;
	const summary: SavedSummary | undefined =
		state.summary !== undefined && anchor !== undefined && state.summary.anchor === anchor.entry
			? state.summary
			: undefined;

	const [pickerOpen, setPickerOpen] = useState(anchor === undefined);
	const [comments, setComments] = useState<readonly SummaryComment[] | undefined>(undefined);
	const [commentsLoading, setCommentsLoading] = useState(false);
	const [commentsError, setCommentsError] = useState<string | undefined>(undefined);
	const [starting, setStarting] = useState(false);
	const [startError, setStartError] = useState<string | undefined>(undefined);
	const commentsTicket = useRef(0);
	const summaryTicket = useRef(0);
	// The anchor entry whose summary this pane last started (an anchor set elsewhere starts on its own once).
	const autoFor = useRef<number | null>(null);
	// The anchor entry pinned here without asking for a summary yet (pressing "Summarize" starts it).
	const pinnedOnly = useRef<number | null>(null);
	const loadRef = useRef<(before?: number) => void>(() => {});
	const startRef = useRef<(entry?: number) => void>(() => {});

	const loadComments = (before?: number) => {
		if (control === undefined) return;
		const ticket = ++commentsTicket.current;
		setCommentsLoading(true);
		setCommentsError(undefined);
		void action
			.overlap((ctx) =>
				control.comments({ limit: COMMENTS_LIMIT, ...(before === undefined ? {} : { before }) }, ctx),
			)
			.then((result) => {
				if (ticket !== commentsTicket.current) return;
				setCommentsLoading(false);
				if (result.kind === "done") {
					setComments((current) => (before === undefined ? result.value : [...(current ?? []), ...result.value]));
				} else {
					setCommentsError(result.error);
				}
			});
	};
	loadRef.current = loadComments;

	const startSummary = (entry?: number) => {
		if (control === undefined) return;
		const ticket = ++summaryTicket.current;
		pinnedOnly.current = null;
		setStarting(true);
		setStartError(undefined);
		void action
			.overlap((ctx) => control.summarize(entry === undefined ? {} : { anchor: entry }, ctx))
			.then((result) => {
				if (ticket !== summaryTicket.current) return;
				setStarting(false);
				if (result.kind === "done") {
					const started = result.value;
					setStored(
						serializeSummaryState({
							anchor: anchorOf(started.anchor),
							summary: {
								conversation: started.conversation,
								anchor: started.anchor.entry,
								through: started.through,
							},
						}),
					);
				} else {
					setStartError(result.error);
				}
			});
	};
	startRef.current = startSummary;

	const showPicker = pickerOpen || anchor === undefined;

	// Loads the comment list the first time the picker shows (and for each new session/control); a failure waits for
	// the retry button instead of loading again by itself.
	useEffect(() => {
		if (
			!showPicker ||
			control === undefined ||
			comments !== undefined ||
			commentsLoading ||
			commentsError !== undefined
		)
			return;
		loadRef.current();
	}, [showPicker, control, comments, commentsLoading, commentsError]);

	// An anchor set before (by the hotkey or the composer button) or picked elsewhere starts its summary on opening.
	useEffect(() => {
		if (control === undefined || anchorEntry === undefined || summary !== undefined) return;
		if (pinnedOnly.current === anchorEntry || autoFor.current === anchorEntry) return;
		autoFor.current = anchorEntry;
		startRef.current(anchorEntry);
	}, [control, anchorEntry, summary]);

	/** Picks `comment` as the start and summarizes from it through the newest comment. */
	const chooseComment = (comment: SummaryComment) => {
		autoFor.current = comment.entry;
		setStored((raw) => serializeSummaryState(withAnchor(parseSummaryState(raw), anchorOf(comment))));
		setPickerOpen(false);
		startSummary(comment.entry);
	};

	/** Sets `comment` as the start comment only (no summary yet). */
	const pinComment = (comment: SummaryComment) => {
		pinnedOnly.current = comment.entry;
		setStored((raw) => serializeSummaryState(withAnchor(parseSummaryState(raw), anchorOf(comment))));
	};

	/** Forgets the start comment and any summary of it. */
	const clearStart = () => {
		summaryTicket.current++;
		autoFor.current = null;
		pinnedOnly.current = null;
		setStarting(false);
		setStartError(undefined);
		setStored(serializeSummaryState(withoutAnchor()));
		setPickerOpen(true);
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
	if (control === undefined) {
		return (
			<PaneNote>
				<NotAvailable />
				<p className={styles.note}>{t("noAccess")}</p>
			</PaneNote>
		);
	}

	let body: ReactNode;
	if (pickerOpen || anchor === undefined) {
		body = (
			<div className={styles.field} data-summary-picker="">
				<div className={styles.header}>
					<span className={styles.label}>{t("pickTitle")}</span>
					{anchor === undefined ? null : (
						<Button hierarchy="tertiary" onClick={() => setPickerOpen(false)}>
							{t("pickClose")}
						</Button>
					)}
				</div>
				<p className={styles.note}>{t("pickHint")}</p>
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
				{comments !== undefined && comments.length >= COMMENTS_LIMIT ? (
					<div>
						<Button hierarchy="tertiary" onClick={() => loadComments(comments.at(-1)?.entry)}>
							{commentsLoading ? t("pickLoading") : t("pickLoadOlder")}
						</Button>
					</div>
				) : null}
			</div>
		);
	} else if (starting) {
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
					<Button hierarchy="primary" onClick={() => startSummary(anchor.entry)}>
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
							<IconButton aria-label={t("clearStart")} hierarchy="tertiary" onClick={clearStart}>
								<CloseSmallIcon />
							</IconButton>
						)}
					</div>
				</div>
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
