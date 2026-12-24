// The Answer side pane (`g335g.answer.pane`): watches the hidden extraction conversation, shows its questions as a
// choice form with free input (the first option is the recommended one), builds the prompt for the main conversation
// automatically from the answers, lets the person edit it, and sends it there. The newest AI comment is the default
// target; older comments are chosen on demand from a list fetched only when the person opens the target picker.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import {
	type Access,
	ErrorLine,
	NotAvailable,
	useAction,
	useHeld,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { AnswerTarget } from "./contract.ts";
import { Extraction } from "./contract.ts";
import { busyOf, failureOf, lastAnswerText } from "./conversation.ts";
import { messages } from "./messages.ts";
import { AnswerStateSlot } from "./own.web.ts";
import styles from "./pane.module.css";
import {
	buildPrompt,
	type ExtractedQuestion,
	type PromptLabels,
	parseExtractionResult,
	parseSavedState,
	type SavedAnswerState,
	serializeSavedState,
} from "./questions.ts";

/** No member read: the holds of `Extraction` and of a conversation's feed only for their states and methods. */
const NO_READ = [] as const;
/** A conversation's view: whether it works, its failure and its newest answer. */
const VIEW_READ = ["view"] as const;
/** How many recent AI comments the target picker lists when opened. */
const TARGETS_LIMIT = 20;

/** A session's Answer side entry. Keyed by the session: nothing leaks into another session's pane. */
export function AnswerPaneView({ session }: SidePartProps<undefined>) {
	return <AnswerPane key={session} session={session} />;
}

/** The pane of one session: target choice, extraction, the questions form or a sent notice. */
function AnswerPane({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const [stored, setStored] = usePageSlot(AnswerStateSlot, session);
	const saved = useMemo(() => parseSavedState(stored), [stored]);
	const hold = useHeld(Extraction, { session }, NO_READ);
	const extraction: Access<typeof Extraction, "send"> | undefined =
		hold.kind === "ready" ? hold.held.can.send : undefined;
	const extractAction = useAction(extraction);
	const targetsAction = useAction(extraction);
	const autoStarted = useRef(false);
	const extractTicket = useRef(0);
	const targetsTicket = useRef(0);
	const startRef = useRef<(index: number, excerpt?: string) => void>(() => {});
	const [sent, setSent] = useState(false);
	const [attempt, setAttempt] = useState<{ readonly index: number; readonly excerpt?: string }>({ index: 0 });
	const [extracting, setExtracting] = useState(false);
	const [extractError, setExtractError] = useState<string | undefined>(undefined);
	const [pickerOpen, setPickerOpen] = useState(false);
	const [targets, setTargets] = useState<readonly AnswerTarget[] | undefined>(undefined);
	const [targetsLoading, setTargetsLoading] = useState(false);
	const [targetsError, setTargetsError] = useState<string | undefined>(undefined);

	const targetLabel = (index: number): string => (index === 0 ? t("targetLast") : t("targetBack", index));

	const startExtraction = (index: number, excerpt?: string) => {
		if (extraction === undefined) return;
		autoStarted.current = true;
		const ticket = ++extractTicket.current;
		setAttempt(excerpt === undefined ? { index } : { index, excerpt });
		setExtracting(true);
		setExtractError(undefined);
		setSent(false);
		setStored("");
		void extractAction
			.overlap((ctx) => extraction.extract({ index }, ctx))
			.then((result) => {
				if (ticket !== extractTicket.current) return;
				setExtracting(false);
				if (result.kind === "done") {
					setStored(
						serializeSavedState({
							conversation: result.value.conversation,
							answers: [],
							notes: "",
							target: index,
							targetExcerpt: result.value.excerpt,
						}),
					);
				} else {
					setExtractError(result.error);
				}
			});
	};
	startRef.current = startExtraction;

	const needsStart = stored === "" || saved === null;
	// Starts extraction once from the newest comment when there is nothing saved to resume and the control is ready.
	// The target list is not fetched at all here, so the common newest-comment path costs no extra round trip.
	useEffect(() => {
		if (autoStarted.current || !needsStart || sent || extraction === undefined) return;
		autoStarted.current = true;
		startRef.current(0);
	}, [needsStart, sent, extraction]);

	/** Re-extracts the currently shown target (same comment). */
	const restart = () => {
		const index = saved?.target ?? attempt.index;
		const excerpt = saved !== null && saved.targetExcerpt !== "" ? saved.targetExcerpt : attempt.excerpt;
		startExtraction(index, excerpt);
	};
	/** Starts over from the newest comment (after a send or from the sent notice). */
	const againFromNewest = () => {
		startExtraction(0);
	};
	const sentToMain = () => {
		extractTicket.current++;
		setExtracting(false);
		setPickerOpen(false);
		setSent(true);
		setStored("");
	};

	const loadTargets = () => {
		if (extraction === undefined) return;
		const ticket = ++targetsTicket.current;
		setTargetsLoading(true);
		setTargetsError(undefined);
		void targetsAction
			.overlap((ctx) => extraction.targets({ limit: TARGETS_LIMIT }, ctx))
			.then((result) => {
				if (ticket !== targetsTicket.current) return;
				setTargetsLoading(false);
				if (result.kind === "done") setTargets(result.value);
				else setTargetsError(result.error);
			});
	};
	const openPicker = () => {
		setPickerOpen(true);
		loadTargets();
	};
	const chooseTarget = (target: AnswerTarget) => {
		setPickerOpen(false);
		startExtraction(target.index, target.excerpt);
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
	if (extraction === undefined) {
		return (
			<PaneNote>
				<NotAvailable />
				<p className={styles.note}>{t("noAccess")}</p>
			</PaneNote>
		);
	}
	if (sent) {
		return (
			<PaneNote>
				<p className={styles.note}>{t("sent")}</p>
				<p className={styles.note}>{t("sentHint")}</p>
				<Button hierarchy="primary" onClick={againFromNewest}>
					{t("restart")}
				</Button>
			</PaneNote>
		);
	}

	const currentIndex = saved?.target ?? attempt.index;
	const currentExcerpt = saved !== null && saved.targetExcerpt !== "" ? saved.targetExcerpt : attempt.excerpt;

	let body: ReactNode;
	if (saved !== null) {
		body = (
			<ExtractionWatch
				key={saved.conversation}
				onRestart={restart}
				onSave={(next) => setStored(serializeSavedState(next))}
				onSent={sentToMain}
				saved={saved}
				session={session}
			/>
		);
	} else if (extractError !== undefined) {
		body = (
			<div className={styles.stack}>
				<ErrorLine text={extractError} />
				<div>
					<Button
						hierarchy="primary"
						onClick={() => startExtraction(attempt.index, attempt.excerpt)}
						pending={extracting}
					>
						{t("retry")}
					</Button>
				</div>
			</div>
		);
	} else {
		body = (
			<div className={styles.stack}>
				<p className={styles.note} data-answer-extracting="">
					{extracting ? t("extracting") : t("starting")}
				</p>
			</div>
		);
	}

	return (
		<div className={styles.pane} data-answer-pane="">
			<div className={styles.content}>
				<div className={styles.header}>
					<div className={styles.headerText}>
						<span className={styles.title}>{t("title")}</span>
						<span className={styles.status} data-answer-target={currentIndex}>
							{t("targetPrefix")}: {targetLabel(currentIndex)}
						</span>
					</div>
					<div className={styles.actions}>
						{saved === null ? null : (
							<Button hierarchy="tertiary" onClick={restart}>
								{t("restart")}
							</Button>
						)}
						<Button hierarchy="tertiary" onClick={openPicker}>
							{t("targetChange")}
						</Button>
					</div>
				</div>
				{currentExcerpt === undefined || currentExcerpt === "" ? null : (
					<blockquote className={styles.context}>{currentExcerpt}</blockquote>
				)}
				{pickerOpen ? (
					<div className={styles.field}>
						<div className={styles.header}>
							<span className={styles.label}>{t("targetPickerTitle")}</span>
							<Button hierarchy="tertiary" onClick={() => setPickerOpen(false)}>
								{t("targetCancel")}
							</Button>
						</div>
						{targetsError === undefined ? null : (
							<>
								<ErrorLine text={targetsError} />
								<div>
									<Button onClick={loadTargets} pending={targetsLoading}>
										{t("retry")}
									</Button>
								</div>
							</>
						)}
						{targetsLoading && targets === undefined ? <p className={styles.note}>{t("targetLoading")}</p> : null}
						{targets === undefined ? null : targets.length === 0 ? (
							<p className={styles.note}>{t("targetEmpty")}</p>
						) : (
							<div className={styles.targets}>
								{targets.map((target) => (
									<button
										className={
											target.index === currentIndex
												? `${styles.targetRow} ${styles.targetRowCurrent}`
												: styles.targetRow
										}
										data-answer-target-option={target.index}
										key={target.index}
										onClick={() => chooseTarget(target)}
										type="button"
									>
										<span className={styles.targetLabel}>
											{targetLabel(target.index)}
											{target.index === currentIndex ? ` · ${t("targetCurrent")}` : ""}
										</span>
										<span className={styles.targetExcerpt}>{target.excerpt}</span>
									</button>
								))}
							</div>
						)}
					</div>
				) : (
					body
				)}
			</div>
		</div>
	);
}

/** A one-message state of the pane (loading, unavailable, failed, sent). */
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
		<div className={styles.pane} data-answer-pane="">
			<div className={styles.empty}>
				{text === undefined ? null : <p className={styles.note}>{text}</p>}
				{error === undefined ? null : <ErrorLine text={error} />}
				{children}
			</div>
		</div>
	);
}

/** Watches the hidden extraction conversation and draws its questions once the extractor answered. */
function ExtractionWatch({
	session,
	saved,
	onSave,
	onRestart,
	onSent,
}: {
	readonly session: SessionId;
	readonly saved: SavedAnswerState;
	readonly onSave: (next: SavedAnswerState) => void;
	readonly onRestart: () => void;
	readonly onSent: () => void;
}) {
	const { t } = useMessages(messages);
	const feed = useHeld(AgentConversation, { session, conversation: saved.conversation as ConversationKey }, VIEW_READ);
	const view = feed.kind === "ready" ? (feed.held.data.view as ConversationView | null) : undefined;
	const busy = view !== null && view !== undefined && busyOf(view);
	const failure = view !== null && view !== undefined ? failureOf(view) : undefined;
	const answerText =
		view !== null && view !== undefined && !busy && failure === undefined ? lastAnswerText(view) : undefined;
	const parsed = useMemo(() => (answerText === undefined ? null : parseExtractionResult(answerText)), [answerText]);

	if (feed.kind === "loading") {
		return (
			<div className={styles.stack}>
				<p className={styles.note}>{t("loading")}</p>
			</div>
		);
	}
	if (feed.kind === "unavailable") {
		return (
			<div className={styles.stack}>
				<NotAvailable />
				<p className={styles.note}>{feed.why ?? t("noAccess")}</p>
			</div>
		);
	}
	if (feed.kind === "failed") {
		return (
			<div className={styles.stack}>
				<ErrorLine text={feed.error} />
				<div>
					<Button hierarchy="primary" onClick={onRestart}>
						{t("restart")}
					</Button>
				</div>
			</div>
		);
	}
	if (view === null) {
		return (
			<div className={styles.stack}>
				<ErrorLine text={t("extractionGone")} />
				<div>
					<Button hierarchy="primary" onClick={onRestart}>
						{t("restart")}
					</Button>
				</div>
			</div>
		);
	}
	if (view === undefined || busy) {
		return (
			<div className={styles.stack}>
				<p className={styles.note} data-answer-extracting="">
					{t("extracting")}
				</p>
			</div>
		);
	}
	if (failure !== undefined) {
		return (
			<div className={styles.stack}>
				<ErrorLine text={t("extractionFailed", failure)} />
				<div>
					<Button hierarchy="primary" onClick={onRestart}>
						{t("restart")}
					</Button>
				</div>
			</div>
		);
	}
	if (answerText === undefined) {
		return (
			<div className={styles.stack}>
				<ErrorLine text={t("noAnswerText")} />
				<div>
					<Button hierarchy="primary" onClick={onRestart}>
						{t("restart")}
					</Button>
				</div>
			</div>
		);
	}
	if (parsed === null) {
		return (
			<div className={styles.stack}>
				<ErrorLine text={t("invalidResult")} />
				<div>
					<Button hierarchy="primary" onClick={onRestart}>
						{t("restart")}
					</Button>
				</div>
			</div>
		);
	}
	if (parsed.questions.length === 0) {
		return (
			<div className={styles.stack}>
				<p className={styles.note}>{t("noQuestions")}</p>
				<div>
					<Button hierarchy="primary" onClick={onRestart}>
						{t("restart")}
					</Button>
				</div>
			</div>
		);
	}
	return (
		<QuestionsForm onSave={onSave} onSent={onSent} questions={parsed.questions} saved={saved} session={session} />
	);
}

/** The questions, the notes and the editable prompt that is sent to the main conversation. */
function QuestionsForm({
	session,
	questions,
	saved,
	onSave,
	onSent,
}: {
	readonly session: SessionId;
	readonly questions: readonly ExtractedQuestion[];
	readonly saved: SavedAnswerState;
	readonly onSave: (next: SavedAnswerState) => void;
	readonly onSent: () => void;
}) {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const mainKey = main.kind === "ready" ? main.main : undefined;
	const mainFeed = useHeld(
		AgentConversation,
		mainKey === undefined ? undefined : { session, conversation: mainKey },
		NO_READ,
	);
	const sender = mainFeed.kind === "ready" ? mainFeed.held.can.send : undefined;
	const sendAction = useAction(sender);
	const [edited, setEdited] = useState<string | undefined>(undefined);
	const [editedFor, setEditedFor] = useState("");

	const answers = useMemo(
		() => Array.from({ length: questions.length }, (_, at) => saved.answers[at] ?? ""),
		[questions.length, saved.answers],
	);
	const labels: PromptLabels = {
		intro: t("promptIntro"),
		context: t("promptContext"),
		answer: t("promptAnswer"),
		notes: t("promptNotes"),
	};
	const generated = buildPrompt(questions, answers, saved.notes, labels);
	const signature = JSON.stringify([answers, saved.notes]);
	const draft = edited !== undefined && editedFor === signature ? edited : generated;
	const answered = answers.filter((answer) => answer.trim() !== "").length;

	const setAnswer = (index: number, value: string) => {
		const next = [...answers];
		next[index] = value;
		onSave({ ...saved, answers: next });
	};
	const setNotes = (value: string) => onSave({ ...saved, notes: value });
	const send = () => {
		if (sender === undefined || draft.trim() === "") return;
		void sendAction
			.run((ctx) => sender.submit({ parts: [draft], whenBusy: "followUp", requestId: crypto.randomUUID() }, ctx))
			.then((result) => {
				if (result.kind === "done") onSent();
			});
	};
	const mainProblem =
		mainFeed.kind === "unavailable"
			? (mainFeed.why ?? t("mainUnavailable"))
			: mainFeed.kind === "failed"
				? mainFeed.error
				: mainFeed.kind === "ready" && sender === undefined
					? t("mainUnavailable")
					: (sendAction.error ?? undefined);

	return (
		<>
			<span className={styles.status} data-answer-progress="">
				{t("progress", answered, questions.length)}
			</span>

			{questions.map((question, index) => (
				<QuestionCard
					answer={answers[index] ?? ""}
					index={index}
					key={`${index}:${question.question}`}
					labels={{
						recommended: t("recommended"),
						customLabel: t("customLabel"),
						customPlaceholder: t("customPlaceholder"),
						clear: t("clear"),
					}}
					onChange={(value) => setAnswer(index, value)}
					question={question}
				/>
			))}

			<div className={styles.field}>
				<label className={styles.label} htmlFor="answer-notes">
					{t("notes")}
				</label>
				<textarea
					className={styles.textarea}
					data-answer-notes=""
					id="answer-notes"
					onChange={(event) => setNotes(event.target.value)}
					placeholder={t("notesPlaceholder")}
					rows={2}
					value={saved.notes}
				/>
			</div>

			<div className={styles.field}>
				<span className={styles.label}>{t("promptLabel")}</span>
				<p className={styles.note}>{t("promptHint")}</p>
				<textarea
					aria-label={t("promptLabel")}
					className={styles.draft}
					data-answer-prompt=""
					onChange={(event) => {
						setEdited(event.target.value);
						setEditedFor(signature);
					}}
					placeholder={t("draftPlaceholder")}
					rows={8}
					value={draft}
				/>
				<div className={styles.actions}>
					{draft.trim() === "" ? <span className={styles.note}>{t("nothingToSend")}</span> : null}
					<span className={styles.spacer} />
					<Button
						data-answer-send=""
						disabled={sender === undefined || draft.trim() === ""}
						hierarchy="primary"
						onClick={send}
						pending={sendAction.pending}
					>
						{t("send")}
					</Button>
				</div>
				<ErrorLine text={mainProblem} />
			</div>
		</>
	);
}

/** One question: its text, context, recommended options (the first is recommended) and free input. */
function QuestionCard({
	question,
	index,
	answer,
	onChange,
	labels,
}: {
	readonly question: ExtractedQuestion;
	readonly index: number;
	readonly answer: string;
	readonly onChange: (value: string) => void;
	readonly labels: {
		readonly recommended: string;
		readonly customLabel: string;
		readonly customPlaceholder: string;
		readonly clear: string;
	};
}) {
	const options = question.options ?? [];
	const selected = options.includes(answer);
	return (
		<section className={styles.question} data-answer-question={index}>
			<div className={styles.questionHead}>
				<span className={styles.questionNumber}>Q{index + 1}</span>
				<p className={styles.questionText}>{question.question}</p>
				{answer.trim() !== "" ? (
					<Button data-answer-clear={index} hierarchy="tertiary" onClick={() => onChange("")}>
						{labels.clear}
					</Button>
				) : null}
			</div>
			{question.context === undefined ? null : (
				<blockquote className={styles.context}>{question.context}</blockquote>
			)}
			{options.length === 0 ? null : (
				<div className={styles.options} role="radiogroup">
					{options.map((option, optionIndex) => (
						<label
							className={answer === option ? `${styles.option} ${styles.optionSelected}` : styles.option}
							key={`${optionIndex}:${option}`}
						>
							<input
								checked={answer === option}
								data-answer-option={optionIndex}
								name={`answer-${index}`}
								onChange={() => onChange(option)}
								type="radio"
							/>
							<span className={styles.optionText}>{option}</span>
							{optionIndex === 0 ? <span className={styles.badge}>{labels.recommended}</span> : null}
						</label>
					))}
				</div>
			)}
			<div className={styles.free}>
				{options.length === 0 ? null : <span className={styles.label}>{labels.customLabel}</span>}
				<textarea
					aria-label={options.length === 0 ? labels.customPlaceholder : labels.customLabel}
					className={styles.input}
					data-answer-free={index}
					onChange={(event) => onChange(event.target.value)}
					placeholder={labels.customPlaceholder}
					rows={2}
					value={selected ? "" : answer}
				/>
			</div>
		</section>
	);
}
