// Turns the reorganisation's technical messages (provider errors, JSON error bodies, raw prefixes) into short readable
// text for the transcript notice: never shows a JSON body as it came; a JSON body's own message (if any) is used instead.

/** The longest notice line kept; longer ones are cut with an ellipsis. */
const MAX_LENGTH = 320;

/** Finds the most human message in a parsed JSON value: a string under a known message field, depth-first. */
function messageIn(value: unknown, depth = 0): string | undefined {
	if (depth > 5 || value === null || value === undefined || typeof value === "string") return undefined;
	if (Array.isArray(value)) {
		for (const item of value) {
			const message = messageIn(item, depth + 1);
			if (message !== undefined) return message;
		}
		return undefined;
	}
	if (typeof value !== "object") return undefined;
	const record = value as Record<string, unknown>;
	for (const key of ["message", "detail", "reason", "error_description", "description"]) {
		const entry = record[key];
		if (typeof entry === "string" && entry.trim() !== "") return entry.trim();
	}
	for (const key of ["error", "errors", "details", "data"]) {
		if (key in record) {
			const message = messageIn(record[key], depth + 1);
			if (message !== undefined) return message;
		}
	}
	return undefined;
}

/** The index of the bracket closing the JSON value starting at `start`, or `undefined` when it never closes. */
function jsonEnd(text: string, start: number): number | undefined {
	const opening = text[start];
	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let i = start; i < text.length; i++) {
		const ch = text[i];
		if (inString) {
			if (escaped) escaped = false;
			else if (ch === "\\") escaped = true;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') {
			inString = true;
			continue;
		}
		if (ch === "{" || ch === "[") depth++;
		else if (ch === "}" || ch === "]") {
			depth--;
			if (depth === 0) return ch === (opening === "{" ? "}" : "]") ? i : undefined;
			if (depth < 0) return undefined;
		}
	}
	return undefined;
}

/** Replaces each JSON object/array embedded in `text` by its own message (or nothing when it has none). */
function stripJsonBodies(text: string): string {
	let out = "";
	let at = 0;
	while (at < text.length) {
		const ch = text[at];
		if (ch === "{" || ch === "[") {
			const end = jsonEnd(text, at);
			const candidate = end === undefined ? text.slice(at) : text.slice(at, end + 1);
			let parsed: unknown;
			let parsedOk = false;
			try {
				parsed = JSON.parse(candidate);
				parsedOk = true;
			} catch {
				// Not JSON: keep the text as it is (unless it is a truncated JSON-looking body, dropped below).
			}
			if (parsedOk) {
				const message = messageIn(parsed);
				out += message ?? "";
				at = end === undefined ? text.length : end + 1;
				continue;
			}
			if (end === undefined && /^[[{]\s*"/.test(candidate)) {
				// A truncated JSON body (an error cut off mid-way): drop the remainder.
				break;
			}
		}
		out += ch;
		at++;
	}
	return out;
}

/**
 * A readable form of one technical message: JSON error bodies reduced to their message, the plugin's own prefixes
 * dropped, whitespace tidied, and overly long text cut with an ellipsis. Intended for people reading the transcript
 * notice; the reorganisation log keeps the raw text.
 */
export function readableText(input: string): string {
	let text = stripJsonBodies(input);
	// The plugin's own prefixes ("pi-autocommit:", "autocommit:") at the start of any line.
	text = text.replace(/(^|\n)[ \t]*(?:pi-)?autocommit[ \t]*:[ \t]*/gi, "$1");
	text = text
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/[ \t]{2,}/g, " ")
		// A separator left hanging after a removed JSON body ("LLM call failed — ").
		.replace(/[ \t]*[—–-][ \t]*(?=$|\n|\)|。)/g, " ")
		.replace(/\([ \t]*\)/g, "")
		.replace(/[ \t]+([。、.,)])/g, "$1")
		.replace(/[ \t]{2,}/g, " ")
		.replace(/[ \t]*[:：][ \t]*$/, "")
		.trim();
	const chars = [...text];
	if (chars.length > MAX_LENGTH) text = `${chars.slice(0, MAX_LENGTH).join("").trimEnd()}…`;
	return text;
}
