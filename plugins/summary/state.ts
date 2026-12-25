// What the Summary pane keeps per session in browser storage: the start comment (anchor) and the summary conversation
// that covered it. Pure helpers over JSON text, shared by the page and tests.

/** The start comment: the comment the summary begins at, by its stable entry id and its display data. */
export type SummaryAnchor = {
	/** The comment's entry id in the main conversation. */
	readonly entry: number;
	/** Who wrote it, as the pane and the composer chip label them ("Alice", "Agent (AI)", …). */
	readonly speaker: string;
	/** A one-line excerpt of the comment, to show what the start is without loading the conversation. */
	readonly excerpt: string;
};

/** The hidden summary conversation and what it covered. */
export type SavedSummary = {
	/** The hidden summarizer conversation's key (`ConversationKey` as text). */
	readonly conversation: string;
	/** The start comment's entry id it was made for. */
	readonly anchor: number;
	/** The newest comment's entry id it covered. */
	readonly through: number;
};

/** What one session's Summary state holds. */
export type SummaryState = {
	readonly anchor?: SummaryAnchor;
	readonly summary?: SavedSummary;
};

/** The empty state, `""` in the slot. */
export const EMPTY_STATE: SummaryState = {};

const EMPTY_TEXT = "";

/** Whether `value` is a plain object. */
function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A non-empty string, at most `max` long; else `undefined`. */
function textOf(value: unknown, max: number): string | undefined {
	return typeof value === "string" && value !== "" && value.length <= max ? value : undefined;
}

/** A positive safe integer; else `undefined`. */
function entryOf(value: unknown): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : undefined;
}

/** Reads one anchor from parsed JSON; `undefined` when it doesn't check (a trust boundary). */
function parseAnchor(value: unknown): SummaryAnchor | undefined {
	if (!isObject(value)) return undefined;
	const entry = entryOf(value.entry);
	const speaker = textOf(value.speaker, 200);
	const excerpt = textOf(value.excerpt, 500);
	if (entry === undefined || speaker === undefined || excerpt === undefined) return undefined;
	return { entry, speaker, excerpt };
}

/** Reads one saved summary from parsed JSON; `undefined` when it doesn't check (a trust boundary). */
function parseSummary(value: unknown): SavedSummary | undefined {
	if (!isObject(value)) return undefined;
	const conversation = textOf(value.conversation, 200);
	const anchor = entryOf(value.anchor);
	const through = entryOf(value.through);
	if (conversation === undefined || anchor === undefined || through === undefined) return undefined;
	return { conversation, anchor, through };
}

/** Parses the slot's text; `""` (or anything that doesn't check) is the empty state. */
export function parseSummaryState(raw: string): SummaryState {
	if (raw === EMPTY_TEXT) return EMPTY_STATE;
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return EMPTY_STATE;
	}
	if (!isObject(value)) return EMPTY_STATE;
	const anchor = parseAnchor(value.anchor);
	const summary = parseSummary(value.summary);
	return {
		...(anchor === undefined ? {} : { anchor }),
		...(summary === undefined ? {} : { summary }),
	};
}

/** Writes the state as the slot's text; the empty state is `""`. */
export function serializeSummaryState(state: SummaryState): string {
	if (state.anchor === undefined && state.summary === undefined) return EMPTY_TEXT;
	return JSON.stringify({
		...(state.anchor === undefined ? {} : { anchor: state.anchor }),
		...(state.summary === undefined ? {} : { summary: state.summary }),
	});
}

/** The state with `anchor` as its start comment; a summary of another start is dropped. */
export function withAnchor(state: SummaryState, anchor: SummaryAnchor): SummaryState {
	const keep = state.summary !== undefined && state.summary.anchor === anchor.entry ? state.summary : undefined;
	return { anchor, ...(keep === undefined ? {} : { summary: keep }) };
}

/** The state without a start comment (and no summary of it). */
export function withoutAnchor(): SummaryState {
	return EMPTY_STATE;
}
