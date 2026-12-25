// The pane's stored state: the start comment and the summary conversation, as JSON text the browser storage keeps.

import assert from "node:assert/strict";
import { it } from "node:test";
import {
	parseSummaryState,
	serializeSummaryState,
	withAnchor,
	withoutAnchor,
} from "../state.ts";

const anchor = { entry: 12, speaker: "Alice", excerpt: "Ship the API first." };
const summary = { conversation: "77", anchor: 12, through: 20 };

it("round-trips the start comment and its summary", () => {
	const state = { anchor, summary };
	const text = serializeSummaryState(state);
	assert.deepEqual(parseSummaryState(text), state);
	assert.equal(serializeSummaryState(withoutAnchor()), "");
	assert.deepEqual(parseSummaryState(""), {});
});

it("treats malformed or refused storage text as the empty state", () => {
	assert.deepEqual(parseSummaryState("not json"), {});
	assert.deepEqual(parseSummaryState("[]"), {});
	assert.deepEqual(parseSummaryState(JSON.stringify({ anchor: { entry: 0, speaker: "A", excerpt: "x" } })), {});
	assert.deepEqual(
		parseSummaryState(JSON.stringify({ anchor, summary: { conversation: "", anchor: 12, through: 20 } })),
		{ anchor },
	);
});

it("keeps a summary only while the start comment stays the same", () => {
	const state = { anchor, summary };
	assert.deepEqual(withAnchor(state, anchor), state);
	assert.deepEqual(withAnchor(state, { ...anchor, entry: 15 }), {
		anchor: { ...anchor, entry: 15 },
	});
});
