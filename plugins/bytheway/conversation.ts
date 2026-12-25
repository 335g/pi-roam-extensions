// What the page reads of a conversation's view (`AgentConversation.view`): whether it is working, how its last run
// failed, the messages it shows, and the steps and thoughts of its current turn. Pure helpers over Durable's view
// shapes, shared by the pane and its tests.

import { AssistantEntry } from "@earendil-works/pi-roam/v1";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";

/** One tool slot of the current round, as `pi.live.tools` publishes it (the fields the pane reads). */
type LiveTool = {
	readonly callId?: unknown;
	readonly name?: unknown;
};

/** What the view's `pi.live` document carries that the page reads. */
type LiveShape = {
	readonly run?: unknown;
	readonly generation?: { readonly message?: unknown };
	readonly tools?: readonly LiveTool[];
	readonly runFailure?: { readonly reason?: string; readonly detail?: string };
};

/** The view's `pi.live` document (`undefined` while the conversation has none). */
function liveOf(view: ConversationView | null | undefined): LiveShape | undefined {
	const docs = view?.docs as Readonly<Record<string, unknown>> | undefined;
	const live = docs?.["pi.live"];
	return typeof live === "object" && live !== null ? (live as LiveShape) : undefined;
}

/** Whether the conversation has a run under way (or work that keeps it active). */
export function busyOf(view: ConversationView | null | undefined): boolean {
	return liveOf(view)?.run !== undefined;
}

/** Why the newest run failed, as words; `undefined` while idle without a failure or while working. */
export function failureOf(view: ConversationView | null | undefined): string | undefined {
	if (busyOf(view)) return undefined;
	const failure = liveOf(view)?.runFailure;
	if (failure === undefined) return undefined;
	const parts = [failure.reason, failure.detail].filter((part): part is string => part !== undefined && part !== "");
	return parts.length === 0 ? undefined : parts.join(": ");
}

/** The text of an assistant entry's message: its text parts joined; `undefined` for another kind of entry. */
export function assistantTextOf(entry: EntryRecord | undefined): string | undefined {
	if (entry === undefined || !AssistantEntry.is(entry)) return undefined;
	const message = entry.model?.[0];
	if (message?.role !== "assistant") return undefined;
	const parts: string[] = [];
	for (const part of message.content) {
		if (part.type === "text") parts.push(part.text);
	}
	const text = parts.join("").trim();
	return text === "" ? undefined : text;
}

/** Whether `part` is a text content part with its text. */
function isTextPart(part: unknown): part is { readonly type: "text"; readonly text: string } {
	if (typeof part !== "object" || part === null) return false;
	const typed = part as { readonly type?: unknown; readonly text?: unknown };
	return typed.type === "text" && typeof typed.text === "string";
}

/** Whether `text` is the harness's sender-block part, which is not words the person wrote. */
function isSenderBlock(text: string): boolean {
	return /^\s*<sender\b[^>]*\/>\s*$/.test(text);
}

/** The person's words in a user entry: its text parts without the sender block; `undefined` for another kind of entry. */
function userTextOf(entry: EntryRecord | undefined): string | undefined {
	if (entry === undefined) return undefined;
	const message = entry.model?.[0];
	if (message?.role !== "user") return undefined;
	const content = message.content;
	const parts: string[] = [];
	if (typeof content === "string") {
		parts.push(content);
	} else if (Array.isArray(content)) {
		for (const part of content) {
			if (!isTextPart(part) || isSenderBlock(part.text)) continue;
			parts.push(part.text);
		}
	}
	const text = parts.join("\n").trim();
	return text === "" ? undefined : text;
}

/** The in-flight generation's text, as the live document has it; `undefined` while there is none or it has no words yet. */
function streamingTextOf(view: ConversationView | null | undefined): string | undefined {
	const message = liveOf(view)?.generation?.message;
	if (typeof message !== "object" || message === null) return undefined;
	const shown = message as { readonly role?: unknown; readonly content?: unknown };
	if (shown.role !== "assistant" || !Array.isArray(shown.content)) return undefined;
	const parts: string[] = [];
	for (const part of shown.content) if (isTextPart(part)) parts.push(part.text);
	const text = parts.join("").trim();
	return text === "" ? undefined : text;
}

/** One message the side pane shows: the person's question or the assistant's answer. */
export type SideMessage = {
	/** The entry's key, or `live` for the answer still streaming. */
	readonly key: string;
	readonly role: "user" | "assistant";
	readonly text: string;
	readonly streaming?: true;
};

/**
 * What the side pane shows of the side conversation: its own questions and answers, in order, with the streaming answer
 * at the end. Entries inherited from the conversation it was forked from stay in the model's context but are not shown.
 */
export function sideMessagesOf(view: ConversationView | null | undefined): readonly SideMessage[] {
	if (view === null || view === undefined) return [];
	const own = view.conversation.id;
	const messages: SideMessage[] = [];
	for (const entry of view.entries) {
		if (entry.conversationId !== own) continue;
		const user = userTextOf(entry);
		if (user !== undefined) {
			messages.push({ key: `e:${entry.id}`, role: "user", text: user });
			continue;
		}
		const assistant = assistantTextOf(entry);
		if (assistant !== undefined) messages.push({ key: `e:${entry.id}`, role: "assistant", text: assistant });
	}
	const streaming = streamingTextOf(view);
	if (streaming !== undefined) {
		const last = messages.at(-1);
		if (last?.role !== "assistant" || last.text !== streaming) {
			messages.push({ key: "live", role: "assistant", text: streaming, streaming: true });
		}
	}
	return messages;
}

/** What the assistant is doing in the current turn: a thought, or a tool it calls. */
type SideStep =
	| { readonly kind: "thought"; readonly id: string; readonly text: string; readonly streaming: boolean }
	| { readonly kind: "call"; readonly id: string; readonly name: string; readonly argument?: string };

/** What the side pane's activity line shows while the side conversation works: the turn's steps and its newest thought. */
export type SideActivity = {
	readonly steps: readonly SideStep[];
	readonly thought?: { readonly text: string; readonly streaming: boolean };
};

/** The argument keys a tool call names its subject with, first when given. */
const ARGUMENT_KEYS = ["path", "file_path", "command", "pattern", "query", "url", "id", "name", "code"];

/** The short text a tool call's arguments name it by: its first string argument, flattened and cut. */
function argumentOf(args: unknown): string | undefined {
	if (typeof args !== "object" || args === null) return undefined;
	const record = args as Record<string, unknown>;
	const values = [
		...ARGUMENT_KEYS.flatMap((key) => (typeof record[key] === "string" ? [record[key]] : [])),
		...Object.values(record),
	];
	for (const value of values) {
		if (typeof value !== "string") continue;
		const flat = value.replace(/\s+/g, " ").trim();
		if (flat === "") continue;
		const chars = [...flat];
		return chars.length <= 80 ? flat : `${chars.slice(0, 80).join("")}…`;
	}
	return undefined;
}

/** A content part of an assistant message, as far as the pane reads it. */
type AssistantPart = {
	readonly type?: unknown;
	readonly thinking?: unknown;
	readonly id?: unknown;
	readonly name?: unknown;
	readonly arguments?: unknown;
};

/** An assistant message's content parts; `undefined` for another message or one without parts. */
function assistantContent(message: unknown): readonly (AssistantPart | null)[] | undefined {
	if (typeof message !== "object" || message === null) return undefined;
	const shown = message as { readonly role?: unknown; readonly content?: unknown };
	if (shown.role !== "assistant" || !Array.isArray(shown.content)) return undefined;
	return shown.content as readonly (AssistantPart | null)[];
}

/**
 * The current turn's steps in the side conversation: its committed thoughts and tool calls since the newest question,
 * then the streaming answer's thoughts and calls and the round's live tool slots. A forked conversation's inherited
 * history is left out, as `sideMessagesOf` leaves it out. `thought`: its newest thought, which the line shows below.
 */
export function sideActivityOf(view: ConversationView | null | undefined): SideActivity {
	const steps: SideStep[] = [];
	if (view === null || view === undefined) return { steps };
	const own = view.conversation.id;
	const entries = view.entries.filter((entry) => entry.conversationId === own);
	let start = 0;
	for (let at = entries.length - 1; at >= 0; at--) {
		if (entries[at]?.model?.[0]?.role === "user") {
			start = at + 1;
			break;
		}
	}
	const calls = new Set<string>();
	const call = (id: string, name: string, argument: string | undefined) => {
		if (calls.has(id)) return;
		calls.add(id);
		steps.push(argument === undefined ? { kind: "call", id, name } : { kind: "call", id, name, argument });
	};
	const addParts = (parts: readonly (AssistantPart | null)[], id: (at: number) => string, streamingAt = -1) => {
		for (let at = 0; at < parts.length; at++) {
			const part = parts[at];
			if (typeof part !== "object" || part === null) continue;
			if (part.type === "thinking" && typeof part.thinking === "string" && part.thinking.trim() !== "") {
				steps.push({ kind: "thought", id: id(at), text: part.thinking, streaming: at === streamingAt });
			} else if (part.type === "toolCall" && typeof part.id === "string" && typeof part.name === "string") {
				call(part.id, part.name, argumentOf(part.arguments));
			}
		}
	};
	for (const entry of entries.slice(start)) {
		const parts = assistantContent(entry.model?.[0]);
		if (parts !== undefined) addParts(parts, (at) => `entry:${entry.id}:${at}`);
	}
	const live = liveOf(view);
	const message = live?.generation?.message;
	const shown =
		typeof message === "object" && message !== null ? (message as { readonly timestamp?: unknown }) : undefined;
	const parts = assistantContent(message);
	if (parts !== undefined) {
		const timestamp = typeof shown?.timestamp === "number" ? shown.timestamp : 0;
		const streamingAt = parts.at(-1)?.type === "thinking" ? parts.length - 1 : -1;
		addParts(parts, (at) => `live:${timestamp}:${at}`, streamingAt);
	}
	if (Array.isArray(live?.tools)) {
		for (const slot of live.tools) {
			if (typeof slot?.callId === "string" && typeof slot.name === "string") call(slot.callId, slot.name, undefined);
		}
	}
	const newest = steps.findLast(
		(step): step is Extract<SideStep, { readonly kind: "thought" }> => step.kind === "thought",
	);
	return newest === undefined ? { steps } : { steps, thought: { text: newest.text, streaming: newest.streaming } };
}

/**
 * A thought's words as the detail below the activity line shows them: Markdown emphasis and code markers taken out,
 * blank lines gone, line breaks kept.
 */
export function thoughtWords(thinking: string): string {
	const lines: string[] = [];
	for (const line of thinking.split("\n")) {
		const plain = line.replace(/\*\*|__|~~|`+/g, "");
		if (plain.trim() !== "") lines.push(plain);
	}
	return lines.join("\n");
}

/** The text of the newest assistant answer in the view's window, if any. */
export function lastAnswerText(view: ConversationView | null | undefined): string | undefined {
	const entries = view?.entries;
	if (entries === undefined) return undefined;
	for (let at = entries.length - 1; at >= 0; at--) {
		const text = assistantTextOf(entries[at]);
		if (text !== undefined) return text;
	}
	return undefined;
}
