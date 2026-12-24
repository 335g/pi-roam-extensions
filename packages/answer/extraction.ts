// The extraction conversation's instructions, the prompt wrapping the chosen assistant comment, and how the worker
// finds the assistant comments in a conversation's model context. Pure helpers, shared by the worker facet and tests.

/** The system instructions of the hidden extraction conversation. */
export const EXTRACTOR_INSTRUCTIONS = `You extract the questions, confirmations and decisions that need a person's answer from an AI assistant's comment.

Output only a JSON object with this exact structure:
{
  "questions": [
    {
      "question": "The question or item needing an answer, concise and self-contained",
      "context": "Optional: only the detail from the comment needed to answer it",
      "options": ["Recommended answer", "Another likely answer"]
    }
  ]
}

Rules:
- Extract every question and every item where the assistant asks the person to choose, confirm, approve, or supply missing information.
- Do not extract questions the assistant answered itself, rhetorical questions, or statements that need no answer.
- Keep the assistant's language; never translate the questions or answers.
- Keep the order in which they appear in the comment.
- Give 1 to 4 concise answer options (each under 30 characters when possible) whenever you can suggest a sensible answer, even for an open-ended item.
- Put the best recommended answer first in "options": the option most likely to be right from the comment and its context.
- Omit "options" only when no sensible answer can be suggested and the person must write it from scratch.
- Include "context" only when it helps the person answer; omit it otherwise.
- If there is nothing the person needs to answer, return {"questions": []}.
- Output only the JSON object: no code fences, no headings and no prose.`;

/** The user prompt of the hidden extraction conversation: the chosen assistant comment. */
export function buildExtractionPrompt(comment: string): string {
	return [
		"Extract the questions and decisions that need the person's answer from the assistant's comment below.",
		"",
		"<assistant_comment>",
		comment,
		"</assistant_comment>",
		"",
		"Return only the JSON object described in your instructions.",
	].join("\n");
}

type MessageLike = {
	readonly role?: unknown;
	readonly stopReason?: unknown;
	readonly content?: unknown;
};

function asMessage(value: unknown): MessageLike | undefined {
	return typeof value === "object" && value !== null ? (value as MessageLike) : undefined;
}

function textOf(message: MessageLike): string {
	if (typeof message.content === "string") return message.content.trim();
	if (!Array.isArray(message.content)) return "";
	const parts: string[] = [];
	for (const part of message.content) {
		if (typeof part !== "object" || part === null) continue;
		const block = part as { type?: unknown; text?: unknown };
		if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
	}
	return parts.join("\n").trim();
}

function hasToolCall(message: MessageLike): boolean {
	if (!Array.isArray(message.content)) return false;
	return message.content.some(
		(part) => typeof part === "object" && part !== null && (part as { type?: unknown }).type === "toolCall",
	);
}

function isAnswer(message: MessageLike): boolean {
	if (message.role !== "assistant") return false;
	if (message.stopReason === "error" || message.stopReason === "aborted" || message.stopReason === "toolUse") {
		return false;
	}
	return textOf(message) !== "";
}

/**
 * The assistant comments in a conversation's model context that read as finished answers, newest first: stop or
 * length replies. Intermediate tool-use steps and failed or stopped runs are skipped, so a busy run still yields
 * earlier finished comments. Text beside a tool call is used only when no cleaner answer exists.
 */
export function assistantAnswers(messages: readonly unknown[]): string[] {
	const clean: string[] = [];
	const withCalls: string[] = [];
	for (let at = messages.length - 1; at >= 0; at--) {
		const message = asMessage(messages[at]);
		if (message === undefined || !isAnswer(message)) continue;
		if (hasToolCall(message)) withCalls.push(textOf(message));
		else clean.push(textOf(message));
	}
	return clean.length > 0 ? clean : withCalls;
}

/** The newest finished assistant comment in a conversation's model context, if any. */
export function lastAssistantAnswer(messages: readonly unknown[]): string | undefined {
	return assistantAnswers(messages)[0];
}

/** A one-line excerpt of an assistant comment for the target picker and the pane's target line. */
export function assistantExcerpt(text: string, max = 240): string {
	const flat = text.replace(/\s+/g, " ").trim();
	const chars = [...flat];
	if (chars.length <= max) return flat;
	return `${chars.slice(0, max).join("")}…`;
}
