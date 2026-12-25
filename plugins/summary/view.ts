// What the page reads of a conversation's view (`AgentConversation.view`): whether it is working, how its last run
// failed, the text of its newest answer, and its newest entry. Pure helpers over Durable's view shapes, shared by the
// pane and tests.

import { AssistantEntry } from "@earendil-works/pi-roam/v1";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";

/** What the view's `pi.live` document carries that the page reads. */
type LiveShape = {
	readonly run?: unknown;
	readonly runFailure?: { readonly reason?: string; readonly detail?: string };
};

/** The view's `pi.live` document (`undefined` while it has none). */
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

/** The newest entry id in the view's window, if any. */
export function newestEntryOf(view: ConversationView | null | undefined): number | undefined {
	const entries = view?.entries;
	if (entries === undefined || entries.length === 0) return undefined;
	let newest: number | undefined;
	for (const entry of entries) {
		if (newest === undefined || entry.id > newest) newest = entry.id;
	}
	return newest;
}
