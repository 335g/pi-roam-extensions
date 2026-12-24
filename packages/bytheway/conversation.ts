// What the page reads of a conversation's view (`AgentConversation.view`): whether it is working, how its last run
// failed, and the text of its newest answer. Pure helpers over Durable's view shapes, shared by the pane and its tests.

import { AssistantEntry } from "@earendil-works/pi-roam/v1";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";

/** What the view's `pi.live` document carries that the page reads. */
export type LiveShape = {
	readonly run?: unknown;
	readonly generation?: { readonly message?: unknown };
	readonly runFailure?: { readonly reason?: string; readonly detail?: string };
};

/** The view's `pi.live` document (`undefined` while the conversation has none). */
export function liveOf(view: ConversationView | null | undefined): LiveShape | undefined {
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
export function userTextOf(entry: EntryRecord | undefined): string | undefined {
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
export function streamingTextOf(view: ConversationView | null | undefined): string | undefined {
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
