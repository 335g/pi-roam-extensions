// The By the way side pane (`g335g.bytheway.pane`): the side conversation's transcript over a small composer; and the
// hand-to-main form that shapes the side conversation into one message, shows it for editing, and sends it to the main
// conversation as the person's own message.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Ticker } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import {
	type Access,
	ErrorLine,
	NotAvailable,
	useAction,
	useComponent,
	useHeld,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type SidePartProps, TranscriptDock, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { type Perspective, Space } from "./contract.ts";
import {
	busyOf,
	failureOf,
	lastAnswerText,
	type SideActivity,
	type SideMessage,
	sideActivityOf,
	sideMessagesOf,
	thoughtWords,
} from "./conversation.ts";
import { messages } from "./messages.ts";
import { ByTheWayInputHeightSlot, ByTheWaySpaceSlot } from "./own.web.ts";
import styles from "./pane.module.css";

/** No member read: the holds of `Space` and of a conversation's feed only for their states and methods. */
const NO_READ = [] as const;
/** A conversation's view: whether it works, its failure and its newest answer. */
const VIEW_READ = ["view"] as const;
/** The range of the question input's height in pixels, and the step a key press moves it by. */
const INPUT_HEIGHT_MIN = 48;
const INPUT_HEIGHT_MAX = 1200;
const INPUT_HEIGHT_STEP = 24;

function clampInputHeight(height: number): number {
	return Math.min(INPUT_HEIGHT_MAX, Math.max(INPUT_HEIGHT_MIN, Math.round(height)));
}

/** What a hold of `Space` with Send can call. */
type SpaceAccess = Access<typeof Space, "send">;

/** A session's By the way side entry. Keyed by the session: nothing leaks into another session's pane. */
export function ByTheWayPaneView({ session }: SidePartProps<undefined>) {
	return <ByTheWay key={session} session={session} />;
}

/** The pane of one session: its side-space control, the empty intro, or the side conversation's view. */
function ByTheWay({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const [stored, setStored] = usePageSlot(ByTheWaySpaceSlot, session);
	const conversation = stored === "" ? undefined : (stored as ConversationKey);
	const hold = useHeld(Space, { session }, NO_READ);
	const space = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(space);
	const [startError, setStartError] = useState<string | undefined>(undefined);

	switch (hold.kind) {
		case "loading":
			return <p className={styles.note}>{t("loading")}</p>;
		case "unavailable":
			return (
				<div className={styles.empty}>
					<NotAvailable />
					<p className={styles.note}>{hold.why ?? t("noAccess")}</p>
				</div>
			);
		case "failed":
			return (
				<div className={styles.empty}>
					<ErrorLine text={hold.error} />
				</div>
			);
		case "ready":
			break;
	}
	if (space === undefined) {
		return (
			<div className={styles.empty}>
				<NotAvailable />
				<p className={styles.note}>{t("noAccess")}</p>
			</div>
		);
	}
	if (conversation === undefined) {
		const start = () => {
			setStartError(undefined);
			void action
				.run((ctx) => space.open({}, ctx))
				.then((result) => {
					if (result.kind === "done") setStored(result.value.conversation);
					else if (result.kind === "failed") setStartError(result.error);
				});
		};
		return (
			<div className={styles.empty}>
				<p className={styles.note}>{t("intro")}</p>
				<div>
					<Button hierarchy="primary" pending={action.pending} onClick={start}>
						{action.pending ? t("starting") : t("start")}
					</Button>
				</div>
				<ErrorLine text={startError ?? action.error} />
			</div>
		);
	}
	return <SpaceBody conversation={conversation} onDiscard={() => setStored("")} session={session} space={space} />;
}

/** One side conversation: its transcript, composer and the hand-to-main mode. */
function SpaceBody({
	session,
	conversation,
	space,
	onDiscard,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly space: SpaceAccess;
	readonly onDiscard: () => void;
}) {
	const { t } = useMessages(messages);
	const feed = useHeld(AgentConversation, { session, conversation }, VIEW_READ);
	const sender = feed.kind === "ready" ? feed.held.can.send : undefined;
	const stopper = feed.kind === "ready" ? feed.held.can.stop : undefined;
	const sendAction = useAction(sender);
	const stopAction = useAction(stopper);
	const [text, setText] = useState("");
	const [mode, setMode] = useState<"chat" | "hand">("chat");
	const [storedHeight, setStoredHeight] = usePageSlot(ByTheWayInputHeightSlot);
	const savedHeight = useMemo(() => {
		const parsed = Number.parseInt(storedHeight, 10);
		return Number.isFinite(parsed) && parsed >= INPUT_HEIGHT_MIN && parsed <= INPUT_HEIGHT_MAX ? parsed : undefined;
	}, [storedHeight]);
	// The height while a drag goes on; the stored one otherwise.
	const [dragHeight, setDragHeight] = useState<number | undefined>(undefined);
	const inputHeight = dragHeight ?? savedHeight;
	const root = useRef<HTMLDivElement>(null);
	const input = useRef<HTMLTextAreaElement>(null);
	const drag = useRef<
		{ readonly pointerId: number; readonly startY: number; readonly startHeight: number } | undefined
	>(undefined);
	const maxInputHeight = () => {
		const pane = root.current;
		const room = pane === null ? INPUT_HEIGHT_MAX : pane.clientHeight - 96;
		return Math.min(INPUT_HEIGHT_MAX, window.innerHeight * 0.7, Math.max(INPUT_HEIGHT_MIN, room));
	};
	const rememberHeight = (height: number) => {
		const next = clampInputHeight(height);
		if (String(next) !== storedHeight) setStoredHeight(String(next));
	};
	const startResize = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		const element = input.current;
		if (element === null) return;
		event.preventDefault();
		event.currentTarget.setPointerCapture(event.pointerId);
		const startHeight = element.getBoundingClientRect().height;
		drag.current = { pointerId: event.pointerId, startY: event.clientY, startHeight };
		setDragHeight(Math.round(startHeight));
	};
	const moveResize = (event: PointerEvent<HTMLDivElement>) => {
		const state = drag.current;
		if (state === undefined || state.pointerId !== event.pointerId) return;
		// Moving the handle up grows the input; the conversation above takes less room.
		const height = state.startHeight + (state.startY - event.clientY);
		setDragHeight(Math.min(maxInputHeight(), Math.max(INPUT_HEIGHT_MIN, Math.round(height))));
	};
	const endResize = (event: PointerEvent<HTMLDivElement>) => {
		const state = drag.current;
		if (state === undefined || state.pointerId !== event.pointerId) return;
		drag.current = undefined;
		if (event.currentTarget.hasPointerCapture(event.pointerId)) {
			event.currentTarget.releasePointerCapture(event.pointerId);
		}
		setDragHeight(undefined);
		const height = state.startHeight + (state.startY - event.clientY);
		rememberHeight(Math.min(maxInputHeight(), height));
	};
	const cancelResize = (event: PointerEvent<HTMLDivElement>) => {
		if (drag.current?.pointerId !== event.pointerId) return;
		drag.current = undefined;
		setDragHeight(undefined);
	};
	const resizeWithKeys = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
		event.preventDefault();
		const current = inputHeight ?? input.current?.getBoundingClientRect().height ?? 96;
		const next =
			event.key === "ArrowUp"
				? Math.min(maxInputHeight(), current + INPUT_HEIGHT_STEP)
				: Math.max(INPUT_HEIGHT_MIN, current - INPUT_HEIGHT_STEP);
		rememberHeight(next);
	};

	if (feed.kind === "loading") {
		return (
			<div className={styles.pane}>
				<div className={styles.empty}>
					<p className={styles.note}>{t("loading")}</p>
				</div>
			</div>
		);
	}
	if (feed.kind === "unavailable") {
		return (
			<div className={styles.pane}>
				<div className={styles.empty}>
					<NotAvailable />
					<p className={styles.note}>{feed.why ?? t("noAccess")}</p>
				</div>
			</div>
		);
	}
	if (feed.kind === "failed") {
		return (
			<div className={styles.pane}>
				<div className={styles.empty}>
					<ErrorLine text={feed.error} />
				</div>
			</div>
		);
	}
	const view = feed.held.data.view as ConversationView | null;
	const busy = busyOf(view);

	const send = () => {
		const said = text.trim();
		if (said === "" || sender === undefined) return;
		void sendAction
			.run((ctx) => sender.submit({ parts: [said], whenBusy: "steer", requestId: crypto.randomUUID() }, ctx))
			.then((result) => {
				if (result.kind === "done") setText("");
			});
	};
	const stop = () => {
		if (stopper === undefined) return;
		void stopAction.run((ctx) => stopper.abort(ctx));
	};
	const discard = () => {
		if (busy) stop();
		setMode("chat");
		onDiscard();
	};
	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
		event.preventDefault();
		send();
	};

	return (
		<div className={styles.pane} ref={root}>
			<SideTranscript view={view} />
			<TranscriptDock>
				<div className={styles.dock}>
					{mode === "hand" ? (
						<HandPanel
							conversation={conversation}
							onBack={() => setMode("chat")}
							session={session}
							space={space}
						/>
					) : (
						<div className={styles.field}>
							<div
								aria-label={t("resize")}
								aria-orientation="horizontal"
								aria-valuemax={INPUT_HEIGHT_MAX}
								aria-valuemin={INPUT_HEIGHT_MIN}
								aria-valuenow={inputHeight === undefined ? undefined : Math.round(inputHeight)}
								className={styles.resizeHandle}
								onKeyDown={resizeWithKeys}
								onPointerCancel={cancelResize}
								onPointerDown={startResize}
								onPointerMove={moveResize}
								onPointerUp={endResize}
								role="slider"
								tabIndex={0}
								title={t("resize")}
							/>
							<textarea
								aria-label={t("placeholder")}
								className={`${styles.textarea} ${styles.composerInput}`}
								onChange={(event) => setText(event.target.value)}
								onKeyDown={onKeyDown}
								placeholder={t("placeholder")}
								ref={input}
								rows={5}
								style={inputHeight === undefined ? undefined : { height: `${inputHeight}px` }}
								value={text}
							/>
							<div className={styles.actions}>
								<Button hierarchy="tertiary" onClick={() => setMode("hand")}>
									{t("hand")}
								</Button>
								<Button hierarchy="tertiary" onClick={discard}>
									{t("discard")}
								</Button>
								<span className={styles.spacer} />
								{busy ? <span className={styles.status}>{t("busy")}</span> : null}
								{busy && stopper !== undefined ? (
									<Button hierarchy="secondary" onClick={stop} pending={stopAction.pending}>
										{t("stop")}
									</Button>
								) : null}
								<Button
									disabled={sender === undefined || text.trim() === ""}
									hierarchy="primary"
									onClick={send}
									pending={sendAction.pending}
								>
									{t("send")}
								</Button>
							</div>
							<ErrorLine text={sendAction.error ?? stopAction.error} />
						</div>
					)}
				</div>
			</TranscriptDock>
		</div>
	);
}

/**
 * What the side pane shows of its conversation: the side space's own questions and answers, with the streaming answer
 * at the end. The session's earlier history, forked into the conversation as context, stays out of the pane.
 */
function SideTranscript({ view }: { readonly view: ConversationView | null }) {
	const { t } = useMessages(messages);
	const list = useMemo(() => sideMessagesOf(view), [view]);
	const busy = busyOf(view);
	const activity = useMemo(() => (busy ? sideActivityOf(view) : undefined), [busy, view]);
	const scroller = useRef<HTMLDivElement>(null);
	const follow = useRef(true);
	useEffect(() => {
		const element = scroller.current;
		if (element !== null && follow.current && (list.length > 0 || activity !== undefined)) {
			element.scrollTop = element.scrollHeight;
		}
	}, [list, activity]);
	const onScroll = () => {
		const element = scroller.current;
		if (element !== null) {
			follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32;
		}
	};
	if (list.length === 0 && activity === undefined) {
		return (
			<div className={styles.transcript} data-bytheway-transcript="">
				<p className={styles.note}>{t("intro")}</p>
			</div>
		);
	}
	// The streaming answer comes after the activity line that names the steps and thoughts before it.
	const streaming = list.at(-1)?.key === "live" ? list.at(-1) : undefined;
	const settled = streaming === undefined ? list : list.slice(0, -1);
	const renderMessage = (message: SideMessage) =>
		message.role === "user" ? (
			<div className={styles.question} data-bytheway-message="user" key={message.key}>
				{message.text}
			</div>
		) : (
			<div
				className={styles.answer}
				data-bytheway-message="assistant"
				data-bytheway-streaming={message.streaming === true ? "" : undefined}
				key={message.key}
			>
				<Markdown text={message.text} />
			</div>
		);
	return (
		<div className={styles.transcript} data-bytheway-transcript="" onScroll={onScroll} ref={scroller}>
			{settled.map(renderMessage)}
			{activity === undefined ? null : <SideActivityView activity={activity} />}
			{streaming === undefined ? null : renderMessage(streaming)}
		</div>
	);
}

/**
 * The side conversation at work: a working line over the turn's steps (its thoughts and tool calls, the newest in
 * front) and, below it, its newest thought as it is written, as a run in the main transcript shows itself.
 */
function SideActivityView({ activity }: { readonly activity: SideActivity }) {
	const { t } = useMessages(messages);
	const Mark = useComponent(WorkingMark);
	// The transcript plugin gives the mark; a page without it draws no activity line.
	if (Mark === undefined) return null;
	return (
		<div className={styles.activity} data-bytheway-activity="">
			<Ticker.Root active live>
				<Ticker.Line className={styles.activityLine}>
					<span className={styles.working}>
						<Mark working />
					</span>
					<Ticker.Viewport>
						{activity.steps.length === 0 ? (
							<Ticker.Item value="working">
								<span className={styles.activityVerb}>{t("working")}</span>
							</Ticker.Item>
						) : (
							activity.steps.map((step) => (
								<Ticker.Item key={`${step.kind}:${step.id}`} value={`${step.kind}:${step.id}`}>
									{step.kind === "thought" ? (
										<span className={styles.activityVerb}>
											{step.streaming ? t("thinking") : t("thought")}
										</span>
									) : (
										<>
											<span className={styles.activityVerb}>{step.name}</span>
											{step.argument === undefined ? null : (
												<span className={styles.activityArgument}> {step.argument}</span>
											)}
										</>
									)}
								</Ticker.Item>
							))
						)}
					</Ticker.Viewport>
				</Ticker.Line>
				{activity.thought === undefined ? null : (
					<Ticker.Detail data-bytheway-thought="">{thoughtWords(activity.thought.text)}</Ticker.Detail>
				)}
			</Ticker.Root>
		</div>
	);
}

/** The preset perspectives, with the message key of their labels. */
const PERSPECTIVE_OPTIONS: readonly {
	readonly value: Perspective;
	readonly label:
		| "perspectiveConclusion"
		| "perspectiveDecision"
		| "perspectiveOpen"
		| "perspectiveRejected"
		| "perspectiveCustom";
}[] = [
	{ value: "conclusion", label: "perspectiveConclusion" },
	{ value: "decision", label: "perspectiveDecision" },
	{ value: "open", label: "perspectiveOpen" },
	{ value: "rejected", label: "perspectiveRejected" },
	{ value: "custom", label: "perspectiveCustom" },
];

/**
 * The hand-to-main form: perspective and the person's own view, a hidden shaping conversation, the editable draft, and
 * sending it to the main conversation as the person's message.
 */
function HandPanel({
	session,
	conversation,
	space,
	onBack,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly space: SpaceAccess;
	readonly onBack: () => void;
}) {
	const { t } = useMessages(messages);
	const [perspective, setPerspective] = useState<Perspective>("conclusion");
	const [perspectiveText, setPerspectiveText] = useState("");
	const [note, setNote] = useState("");
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const [shapeKey, setShapeKey] = useState<ConversationKey | undefined>(undefined);
	const [shapeError, setShapeError] = useState<string | undefined>(undefined);
	const [sent, setSent] = useState(false);
	const shapeAction = useAction(space);
	const rawAction = useAction(space);
	const main = useMainConversation(session);
	const mainKey = main.kind === "ready" ? main.main : undefined;
	const mainFeed = useHeld(
		AgentConversation,
		mainKey === undefined ? undefined : { session, conversation: mainKey },
		NO_READ,
	);
	const mainSender = mainFeed.kind === "ready" ? mainFeed.held.can.send : undefined;
	const sendMainAction = useAction(mainSender);
	const shaping = shapeAction.pending || (shapeKey !== undefined && draft === undefined && shapeError === undefined);

	const shape = () => {
		setShapeError(undefined);
		setDraft(undefined);
		setShapeKey(undefined);
		setSent(false);
		void shapeAction
			.run((ctx) =>
				space.shape(
					{
						conversation,
						perspective,
						...(perspective === "custom" ? { perspectiveText } : {}),
						...(note.trim() === "" ? {} : { note: note.trim() }),
					},
					ctx,
				),
			)
			.then((result) => {
				if (result.kind === "done") setShapeKey(result.value.conversation);
				else if (result.kind === "failed") setShapeError(result.error);
			});
	};
	const rawDraft = () => {
		setShapeError(undefined);
		setShapeKey(undefined);
		setSent(false);
		void rawAction
			.run((ctx) => space.raw({ conversation }, ctx))
			.then((result) => {
				if (result.kind === "done") setDraft(result.value.text);
				else if (result.kind === "failed") setShapeError(result.error);
			});
	};
	const sendMain = () => {
		if (draft === undefined || draft.trim() === "" || mainSender === undefined) return;
		setSent(false);
		void sendMainAction
			.run((ctx) => mainSender.submit({ parts: [draft], whenBusy: "followUp", requestId: crypto.randomUUID() }, ctx))
			.then((result) => {
				if (result.kind === "done") setSent(true);
			});
	};

	const errorText = shapeError ?? shapeAction.error ?? rawAction.error ?? sendMainAction.error;
	const mainError =
		mainFeed.kind === "unavailable"
			? (mainFeed.why ?? t("mainUnavailable"))
			: mainFeed.kind === "failed"
				? mainFeed.error
				: undefined;

	return (
		<div className={styles.field}>
			<div className={styles.form}>
				<div className={styles.formRow}>
					<label className={styles.label} htmlFor="bytheway-perspective">
						{t("perspective")}
					</label>
					<select
						className={styles.select}
						id="bytheway-perspective"
						onChange={(event) => setPerspective(event.target.value as Perspective)}
						value={perspective}
					>
						{PERSPECTIVE_OPTIONS.map((option) => (
							<option key={option.value} value={option.value}>
								{t(option.label)}
							</option>
						))}
					</select>
				</div>
				{perspective === "custom" ? (
					<textarea
						aria-label={t("perspectiveCustomPlaceholder")}
						className={styles.textarea}
						onChange={(event) => setPerspectiveText(event.target.value)}
						placeholder={t("perspectiveCustomPlaceholder")}
						rows={2}
						value={perspectiveText}
					/>
				) : null}
				<div className={styles.formRow}>
					<label className={styles.label} htmlFor="bytheway-note">
						{t("note")}
					</label>
					<textarea
						className={styles.textarea}
						id="bytheway-note"
						onChange={(event) => setNote(event.target.value)}
						placeholder={t("notePlaceholder")}
						rows={2}
						value={note}
					/>
				</div>
				<div className={styles.actions}>
					<Button hierarchy="tertiary" onClick={onBack}>
						{t("back")}
					</Button>
					<Button hierarchy="tertiary" onClick={rawDraft} pending={rawAction.pending}>
						{t("raw")}
					</Button>
					<span className={styles.spacer} />
					<Button disabled={shaping} hierarchy="primary" onClick={shape} pending={shapeAction.pending}>
						{shaping ? t("shaping") : t("shape")}
					</Button>
				</div>
			</div>
			{shapeKey !== undefined && draft === undefined && shapeError === undefined ? (
				<Shaper conversation={shapeKey} onError={setShapeError} onText={setDraft} session={session} />
			) : null}
			{draft !== undefined ? (
				<>
					<label className={styles.label} htmlFor="bytheway-draft">
						{t("draft")}
					</label>
					<textarea
						className={styles.draft}
						id="bytheway-draft"
						onChange={(event) => setDraft(event.target.value)}
						placeholder={t("draftPlaceholder")}
						rows={8}
						value={draft}
					/>
					<div className={styles.actions}>
						<Button hierarchy="tertiary" onClick={shape} pending={shapeAction.pending}>
							{t("reshape")}
						</Button>
						<span className={styles.spacer} />
						{sent ? <span className={styles.status}>{t("sentMain")}</span> : null}
						<Button
							disabled={draft.trim() === "" || mainSender === undefined}
							hierarchy="primary"
							onClick={sendMain}
							pending={sendMainAction.pending}
						>
							{t("sendMain")}
						</Button>
					</div>
				</>
			) : null}
			<ErrorLine text={errorText ?? mainError} />
		</div>
	);
}

/**
 * Holds the hidden shaping conversation and reports its answer (or failure) once its run is over. Draws nothing.
 */
function Shaper({
	session,
	conversation,
	onText,
	onError,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly onText: (text: string) => void;
	readonly onError: (error: string) => void;
}) {
	const hold = useHeld(AgentConversation, { session, conversation }, VIEW_READ);
	const reported = useRef(false);
	useEffect(() => {
		if (reported.current) return;
		if (hold.kind === "failed") {
			reported.current = true;
			onError(hold.error);
			return;
		}
		if (hold.kind === "unavailable") {
			reported.current = true;
			onError(hold.why ?? "The shaping conversation is unavailable.");
			return;
		}
		if (hold.kind !== "ready") return;
		const view = hold.held.data.view as ConversationView | null;
		if (view === null || busyOf(view)) return;
		const text = lastAnswerText(view);
		if (text !== undefined) {
			reported.current = true;
			onText(text);
			return;
		}
		const failure = failureOf(view);
		if (failure !== undefined) {
			reported.current = true;
			onError(failure);
		}
	}, [hold, onText, onError]);
	return null;
}
