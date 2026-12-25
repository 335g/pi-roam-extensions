// What the pane reads of a conversation's view: busy, failure, the newest answer text and the newest entry id.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { assistantTextOf, busyOf, failureOf, lastAnswerText, newestEntryOf } from "../view.ts";

function viewOf(input: { readonly live?: unknown; readonly entries?: readonly unknown[] }): ConversationView {
	return {
		conversation: { id: 1 },
		entries: (input.entries ?? []) as EntryRecord[],
		docs: input.live === undefined ? {} : { "pi.live": input.live as never },
	} as unknown as ConversationView;
}

function assistantEntry(id: number, text: string): unknown {
	return {
		id,
		conversationId: 1,
		kind: "pi.assistant",
		model: [{ role: "assistant", content: [{ type: "text", text }] }],
	};
}

it("reads busy, failure and the newest answer from a conversation view", () => {
	const working = viewOf({ live: { run: { startedAt: 1 } }, entries: [] });
	assert.equal(busyOf(working), true);
	assert.equal(failureOf(working), undefined);

	const failed = viewOf({ live: { runFailure: { reason: "error", detail: "boom" } }, entries: [] });
	assert.equal(busyOf(failed), false);
	assert.equal(failureOf(failed), "error: boom");

	const idle = viewOf({ live: {}, entries: [] });
	assert.equal(busyOf(idle), false);
	assert.equal(failureOf(idle), undefined);

	const withAnswers = viewOf({ entries: [assistantEntry(3, "first"), assistantEntry(5, "second")] });
	assert.equal(lastAnswerText(withAnswers), "second");
	assert.equal(assistantTextOf(withAnswers.entries[1]), "second");
	assert.equal(lastAnswerText(viewOf({ entries: [] })), undefined);
	assert.equal(newestEntryOf(withAnswers), 5);
	assert.equal(newestEntryOf(viewOf({ entries: [] })), undefined);
});
