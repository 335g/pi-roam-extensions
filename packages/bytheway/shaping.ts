// Pure helpers of a By the way side space: the text a side conversation leaves for shaping and for the raw draft, and
// the prompt that shapes it into one message for the main agent. No host API at runtime, so tests and the worker use
// the same functions.

import type { Message } from "@earendil-works/pi-roam/v1/worker";
import type { Perspective } from "./contract.ts";

/** The extra instructions of a side conversation: its action contract, appended after the session's own prompt sections. */
export const SIDE_INSTRUCTIONS = `You are in a private "By the way" side space of this session: the person's thinking partner, not the one acting.
You can read the session's record and its files, but nothing you do here changes the session, and your replies are not part of the main conversation.
- Never change files, run anything that changes state, or start implementation, fixes, commits or pull requests. If the person asks for work, do not do it here: say what would be needed and leave it for the main conversation.
- Read only as much as the answer needs. Do not resume the work from the record: it is context, not something you did.
- Your tools here are read-only: \`read\`, the lookup and docs tools, and \`bash\` only for the allowlisted read-only programs (rg, fd, grep, find, ls, ...). You cannot write or edit. Do not call anything else.
- A command bash refuses is not allowed here: do not look for another way to run it; state what is needed for the main conversation.
- Quote what you read only as far as it decides the question, not as a file dump.
- Never announce "I will run/check/fix ...". What the record and the files you read cannot answer, say so.
- Do not write tool-call syntax in prose ([bash]-style lines, <tool_call>, <function_calls>, ...). Call the tool instead.
- Answer in the language the person is writing.

This space exists so the person can sort out the thought and decide what to hand to the main conversation.
- Be concrete. No abstractions or generalities: name the object, the condition, the reason, the consequence.
- Quote the specifics of the record (file names, function names, commands, log lines, why a call was made) as evidence.
- For each option, say what happens and where it breaks. Length is fine.
- What the record cannot confirm, mark "not in the record"; label a guess as a guess.
- Do not agree by default; push back when a premise looks shaky.
- No preamble, acknowledgements, or "in summary" filler. Write the substance.`;

/** The instructions of the hidden conversation that shapes a side conversation into one message. */
export const SHAPER_INSTRUCTIONS = [
	"You shape one private side conversation into a single message that a person will send to the main agent of their session.",
	"Follow the request exactly. Output only the body of the message, with no preamble, no labels and no code fences.",
	"Write in the first person, in the same language as the conversation. Do not use tools.",
].join(" ");

/** The instruction of each preset perspective. */
export const PERSPECTIVE_GUIDE: Record<Perspective, string> = {
	conclusion: "State the conclusion and the grounds for it.",
	decision:
		"State the decision reached and the reasons. If what the person wrote is a question to settle, decide it and give the reasons.",
	open: "State the questions that remain open, and for each what is known so far and what would settle it.",
	rejected: "State the options that were rejected and why, and what was chosen instead if anything.",
	custom: "Follow the person's own description of the perspective below.",
};

/** What `shape` keeps of a message: the text of a person's question or an assistant's answer. */
function userText(content: string | readonly { readonly type: string; readonly text?: string }[]): string {
	if (typeof content === "string") return stripSender(content).trim();
	const parts: string[] = [];
	for (const part of content) {
		if (part.type !== "text" || typeof part.text !== "string") continue;
		if (isSenderBlock(part.text)) continue;
		parts.push(part.text);
	}
	return parts.join("\n").trim();
}

function assistantText(content: readonly { readonly type: string; readonly text?: string }[]): string {
	const parts: string[] = [];
	for (const part of content) {
		if (part.type === "text" && typeof part.text === "string") parts.push(part.text);
	}
	return parts.join("").trim();
}

function isSenderBlock(text: string): boolean {
	return /^\s*<sender\b[^>]*\/>\s*$/.test(text);
}

function stripSender(text: string): string {
	return text.replace(/^\s*<sender\b[^>]*\/>\s*/, "");
}

/**
 * The side conversation's content as plain text: the person's questions and the assistant's answers, one after the
 * other. System prompts, tool calls and tool results are left out; the shaping reads what was asked and answered.
 */
export function historyText(messages: readonly Message[]): string {
	const blocks: string[] = [];
	for (const message of messages) {
		if (message.role === "user") {
			const text = userText(message.content);
			if (text !== "") blocks.push(`User:\n${text}`);
		} else if (message.role === "assistant") {
			const text = assistantText(message.content);
			if (text !== "") blocks.push(`Assistant:\n${text}`);
		}
	}
	return blocks.join("\n\n");
}

/** What `buildShapingPrompt` takes. */
export type ShapingInput = {
	readonly history: string;
	readonly perspective: Perspective;
	readonly perspectiveText?: string | undefined;
	readonly note?: string | undefined;
};

/** The prompt of the hidden shaping conversation: the side conversation and how the message should read. */
export function buildShapingPrompt(input: ShapingInput): string {
	const guide =
		input.perspective === "custom"
			? input.perspectiveText?.trim() || "Summarize what the person needs to tell the main agent."
			: PERSPECTIVE_GUIDE[input.perspective];
	const lines = [
		"Shape the side conversation below into ONE message that the person will send to the main agent of their session.",
		"",
		`Perspective: ${guide}`,
	];
	const note = input.note?.trim();
	if (note !== undefined && note !== "") {
		lines.push(
			"",
			"The person's own view. Make it the backbone of the message; where the assistant's replies differ, this wins.",
			"If it is a question to settle, state the decision and its reasons.",
			"<person_view>",
			note,
			"</person_view>",
		);
	}
	lines.push(
		"",
		"Conversation so far:",
		"<conversation>",
		input.history,
		"</conversation>",
		"",
		"Rules:",
		"- Output only the body of the message. No preamble, no headings such as 'Message:', no code fences.",
		"- Write in the first person, in the same language as the conversation.",
		"- Be concrete and as long as needed to decide: name the subject, conditions, reasons and consequences.",
		"- Keep attribution for ideas that came from the assistant (for example, as alternatives).",
	);
	return lines.join("\n");
}
