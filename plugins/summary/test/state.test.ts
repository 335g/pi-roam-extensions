// The helpers over the caller's own summary state: the anchor a comment makes and the summary that covers it.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SavedSummary } from "../contract.ts";
import { anchorOf, anchorOfComment, savedSummaryOf } from "../state.ts";

const comment = { entry: 12, speaker: "Alice", kind: "person" as const, excerpt: "Ship the API first." };
const anchor = { entry: 12, speaker: "Alice", excerpt: "Ship the API first." };
const summary: SavedSummary = { conversation: "77" as ConversationKey, anchor: 12, through: 20 };

it("makes the anchor a picked comment carries", () => {
	assert.deepEqual(anchorOfComment(comment), anchor);
	assert.equal(anchorOf(undefined), undefined);
	assert.equal(anchorOf({ anchor: null, summary: null }), undefined);
});

it("keeps a summary only while the start comment stays the same", () => {
	assert.deepEqual(savedSummaryOf({ anchor, summary }), summary);
	// A summary of another start (a stale row) is not shown; one without a start neither.
	assert.equal(savedSummaryOf({ anchor: { ...anchor, entry: 15 }, summary }), undefined);
	assert.equal(savedSummaryOf({ anchor, summary: null }), undefined);
	assert.equal(savedSummaryOf(undefined), undefined);
});
