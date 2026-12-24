// Pure helpers for the extracted questions: parsing the extractor's JSON, the prompt built from the person's
// answers, and the small state kept in a page slot. No host API at runtime, so the page, the worker and tests share
// them.

/** One question or item extracted from the assistant's last comment. */
export interface ExtractedQuestion {
	readonly question: string;
	readonly context?: string;
	/** Candidate answers, the recommended one first (`options` omitted for an open-ended question). */
	readonly options?: readonly string[];
}

/** What extraction answers: the questions in the order they appeared. */
export interface ExtractionResult {
	readonly questions: readonly ExtractedQuestion[];
}

/** The labels of the prompt sent to the main conversation, in the person's language. */
export interface PromptLabels {
	readonly intro: string;
	readonly context: string;
	readonly answer: string;
	readonly notes: string;
}

/** What the Answer pane keeps per session: the hidden extractor conversation, its target comment, the answers and notes. */
export interface SavedAnswerState {
	readonly conversation: string;
	readonly answers: readonly string[];
	readonly notes: string;
	/** Distance back of the answered assistant comment: 0 is the newest, 1 the one before it, ... */
	readonly target: number;
	/** A short excerpt of that comment, shown in the pane without fetching the target list again. */
	readonly targetExcerpt: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function parseQuestion(value: unknown): ExtractedQuestion | undefined {
	const record = asRecord(value);
	if (record === undefined || typeof record.question !== "string") return undefined;
	const question = record.question.trim();
	if (question === "") return undefined;
	if (record.context !== undefined && record.context !== null && typeof record.context !== "string") {
		return undefined;
	}
	const parsed: { question: string; context?: string; options?: string[] } = { question };
	if (typeof record.context === "string" && record.context.trim() !== "") {
		parsed.context = record.context.trim();
	}
	if (Array.isArray(record.options)) {
		const options = record.options
			.filter((option): option is string => typeof option === "string")
			.map((option) => option.trim())
			.filter((option) => option.length > 0)
			.slice(0, 9);
		if (options.length > 0) parsed.options = options;
	}
	return parsed;
}

function toExtractionResult(value: unknown): ExtractionResult | null {
	const record = asRecord(value);
	if (record === undefined || !Array.isArray(record.questions)) return null;
	const questions: ExtractedQuestion[] = [];
	for (const item of record.questions) {
		const parsed = parseQuestion(item);
		if (parsed === undefined) return null;
		questions.push(parsed);
	}
	return { questions };
}

function jsonCandidates(text: string): string[] {
	const candidates: string[] = [];
	for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
		const inside = match[1]?.trim();
		if (inside !== undefined && inside !== "") candidates.push(inside);
	}
	const trimmed = text.trim();
	if (trimmed !== "") candidates.push(trimmed);
	const first = trimmed.indexOf("{");
	const last = trimmed.lastIndexOf("}");
	if (first !== -1 && last > first) candidates.push(trimmed.slice(first, last + 1));
	return [...new Set(candidates)];
}

function parseJsonLoose(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		// Models sometimes leave a trailing comma before a closing bracket or brace.
		return JSON.parse(text.replace(/,\s*([}\]])/g, "$1"));
	}
}

/** Reads the extractor's answer: fenced or plain JSON, with a little tolerance for prose around it. */
export function parseExtractionResult(text: string): ExtractionResult | null {
	for (const candidate of jsonCandidates(text)) {
		try {
			const result = toExtractionResult(parseJsonLoose(candidate));
			if (result !== null) return result;
		} catch {
			// Try the next candidate.
		}
	}
	return null;
}

/**
 * The answered questions as one Markdown message. Unanswered questions are left out, so gaps in the numbering mean
 * "skipped"; notes are appended as their own section. Empty when nothing was answered and no note was written.
 */
export function formatAnswers(
	questions: readonly ExtractedQuestion[],
	answers: readonly string[],
	notes: string,
	labels: PromptLabels,
): string {
	const blocks: string[] = [];
	for (let at = 0; at < questions.length; at++) {
		const answer = (answers[at] ?? "").trim();
		if (answer === "") continue;
		const question = questions[at]!;
		const lines = [`### Q${at + 1}: ${question.question}`];
		if (question.context !== undefined && question.context !== "") {
			lines.push(`${labels.context}: ${question.context}`);
		}
		lines.push(`${labels.answer}: ${answer}`);
		blocks.push(lines.join("\n"));
	}
	const trimmed = notes.trim();
	if (trimmed !== "") blocks.push(`### ${labels.notes}\n${trimmed}`);
	return blocks.join("\n\n");
}

/** The complete message sent to the main conversation; empty when there is nothing to send. */
export function buildPrompt(
	questions: readonly ExtractedQuestion[],
	answers: readonly string[],
	notes: string,
	labels: PromptLabels,
): string {
	const body = formatAnswers(questions, answers, notes, labels);
	return body === "" ? "" : `${labels.intro}\n\n${body}`;
}

/** Reads the state kept in the session's page slot; `null` for empty or invalid storage. */
export function parseSavedState(raw: string): SavedAnswerState | null {
	if (raw === "") return null;
	try {
		const record = asRecord(JSON.parse(raw));
		if (record === undefined) return null;
		if (typeof record.conversation !== "string" || record.conversation === "") return null;
		if (!Array.isArray(record.answers) || !record.answers.every((answer) => typeof answer === "string")) {
			return null;
		}
		if (typeof record.notes !== "string") return null;
		const target = record.target === undefined ? 0 : record.target;
		if (typeof target !== "number" || !Number.isInteger(target) || target < 0) return null;
		const targetExcerpt = record.targetExcerpt === undefined ? "" : record.targetExcerpt;
		if (typeof targetExcerpt !== "string") return null;
		return {
			conversation: record.conversation,
			answers: record.answers as string[],
			notes: record.notes,
			target,
			targetExcerpt,
		};
	} catch {
		return null;
	}
}

/** The page slot's JSON for `state`. */
export function serializeSavedState(state: SavedAnswerState): string {
	return JSON.stringify({
		conversation: state.conversation,
		answers: [...state.answers],
		notes: state.notes,
		target: state.target,
		targetExcerpt: state.targetExcerpt,
	});
}
