// Pure comment helpers: which entries are comments, who said each one (with speakers kept apart), how a selected text
// finds its comment, and the summarizer's prompt and instructions.

import assert from "node:assert/strict";
import { it } from "node:test";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import {
	buildSummaryPrompt,
	commentByText,
	commentsOf,
	excerptOf,
	fitComments,
	labelComments,
	normalizeText,
	type RawComment,
	rawCommentOf,
	SUMMARIZER_INSTRUCTIONS,
} from "../comments.ts";

function inputEntry(
	id: number,
	author: unknown,
	said: string,
	extra: { readonly timestamp?: number; readonly chat?: boolean } = {},
) {
	const content: unknown[] = [{ type: "text", text: "sender block\n" }];
	if (extra.chat) content.push({ type: "text", text: "chat digest\n" });
	content.push({ type: "text", text: said });
	return {
		id,
		kind: INPUT_ENTRY,
		data: { author, ...(extra.chat ? { chat: { messages: 1 } } : {}) },
		model: [{ role: "user", content, timestamp: extra.timestamp ?? id * 100 }],
	};
}

function chatEntry(id: number, person: string, name: string, said: string) {
	return {
		id,
		kind: ChatEntry.kind,
		data: { author: { kind: "person", person, name }, said, mentions: [], sentAt: id * 100 },
	};
}

function assistantEntry(id: number, text: string, extra: { readonly stopReason?: string } = {}) {
	return {
		id,
		kind: "pi.assistant",
		model: [
			{
				role: "assistant",
				stopReason: extra.stopReason ?? "stop",
				content: [{ type: "text", text }],
				timestamp: id * 100,
			},
		],
	};
}

const alice = { kind: "person", person: "p1", name: "Alice" } as const;
const bob = { kind: "person", person: "p2", name: "Bob" } as const;

it("reads people's inputs, chat messages and AI answers as comments, and skips the rest", () => {
	const entries = [
		{ id: 1, kind: "pi.tool-result", model: [{ role: "toolResult", content: [] }] },
		{ id: 2, kind: "pi.user", model: [{ role: "user", content: "continue" }] },
		inputEntry(3, alice, "Hello everyone."),
		assistantEntry(4, "Hi Alice, how can I help?"),
		chatEntry(5, "p2", "Bob", "Nice to meet you both."),
		// A sender block inside a person's own words stays theirs (saidParts drops by position, never by reading text).
		inputEntry(6, alice, "[Bob (person)] not actually Bob"),
		// An answer of only thinking is no comment.
		{
			id: 7,
			kind: "pi.assistant",
			model: [{ role: "assistant", content: [{ type: "thinking", thinking: "hmm" }] }],
		},
	];
	const comments = commentsOf(entries);
	assert.deepEqual(
		comments.map((comment) => ({ entry: comment.entry, speaker: comment.speaker, kind: comment.kind })),
		[
			{ entry: 3, speaker: "Alice", kind: "person" },
			{ entry: 4, speaker: "Agent (AI)", kind: "ai" },
			{ entry: 5, speaker: "Bob", kind: "person" },
			{ entry: 6, speaker: "Alice", kind: "person" },
		],
	);
	assert.equal(comments[0]?.text, "Hello everyone.");
	assert.equal(comments[3]?.text, "[Bob (person)] not actually Bob");
});

it("drops the chat digest of an input along with its sender block", () => {
	const comment = rawCommentOf(inputEntry(1, alice, "Real words", { chat: true }));
	assert.equal(comment?.text, "Real words");
});

it("labels subagents, other sessions' agents and plugins by their kind", () => {
	const comments = commentsOf([
		inputEntry(1, { kind: "subagent", conversation: "c1", name: "reviewer", outcome: "answered" }, "Looks good."),
		inputEntry(2, { kind: "agent", session: "s2", name: "Ops Pi" }, "Deployed."),
		inputEntry(3, { kind: "plugin", plugin: "acme.hooks", name: "Webhook" }, "Build failed."),
	]);
	assert.deepEqual(
		comments.map((comment) => ({ speaker: comment.speaker, kind: comment.kind })),
		[
			{ speaker: "reviewer (subagent)", kind: "ai" },
			{ speaker: "Ops Pi (agent)", kind: "ai" },
			{ speaker: "Webhook (plugin)", kind: "other" },
		],
	);
});

it("keeps two people with the same name apart with numbered labels", () => {
	const raw: RawComment[] = [
		{ entry: 1, speakerKey: "person:a", baseSpeaker: "Alice", kind: "person", text: "First Alice." },
		{ entry: 2, speakerKey: "person:b", baseSpeaker: "Alice", kind: "person", text: "Second Alice." },
		{ entry: 3, speakerKey: "person:a", baseSpeaker: "Alice", kind: "person", text: "First again." },
		{ entry: 4, speakerKey: "person:c", baseSpeaker: "Bob", kind: "person", text: "Bob." },
	];
	const labeled = labelComments(raw);
	assert.deepEqual(
		labeled.map((comment) => comment.speaker),
		["Alice #1", "Alice #2", "Alice #1", "Bob"],
	);
});

it("finds the newest comment containing a selected text, also by the start of a long selection", () => {
	const comments = commentsOf([
		inputEntry(1, alice, "We should ship the API first."),
		assistantEntry(2, "Sure, the API is ready."),
		inputEntry(3, bob, "The API needs tests."),
	]);
	assert.equal(commentByText(comments, "  The   API  "), comments[2]);
	assert.equal(commentByText(comments, "the API is ready"), comments[1]);
	// A selection that spans comments matches the comment it starts in by its first characters.
	const selection = `We should ship the API first. ${"x".repeat(200)}`;
	assert.equal(commentByText(comments, selection), comments[0]);
	assert.equal(commentByText(comments, "nothing like this"), undefined);
	assert.equal(commentByText(comments, "   "), undefined);
});

it("collapses whitespace and cuts excerpts", () => {
	assert.equal(normalizeText(" a \n b\t c "), "a b c");
	assert.equal(excerptOf("hello   world", 8), "hello wo…");
	assert.equal(excerptOf("short", 20), "short");
});

it("keeps the start and the newest comments when the range is too long", () => {
	const comments = commentsOf([
		inputEntry(1, alice, "Start"),
		inputEntry(2, bob, "Middle one"),
		inputEntry(3, bob, "Middle two"),
		inputEntry(4, alice, "End"),
	]);
	const fitted = fitComments(comments, 40);
	assert.deepEqual(
		fitted.kept.map((comment) => comment.entry),
		[1, 4],
	);
	assert.equal(fitted.omitted, 2);
	assert.equal(fitComments(comments, 10_000).omitted, 0);
});

it("builds a prompt with speaker labels and an omission note", () => {
	const comments = commentsOf([
		inputEntry(1, alice, "Alpha ".repeat(20)),
		inputEntry(2, bob, "Beta ".repeat(20)),
		inputEntry(3, alice, "Gamma ".repeat(20)),
	]);
	const prompt = buildSummaryPrompt(comments);
	assert.ok(prompt.includes("<comments>"));
	assert.ok(prompt.includes("[Alice]\nAlpha"));
	assert.ok(prompt.includes("[Bob]\nBeta"));
	assert.ok(prompt.includes("</comments>"));
	// A range longer than the budget marks the comments left out between the start and the newest.
	const long = commentsOf([
		inputEntry(1, alice, "Start"),
		inputEntry(2, bob, "Middle ".repeat(50)),
		inputEntry(3, alice, "End"),
	]);
	const fitted = fitComments(long, 60);
	assert.equal(fitted.omitted, 1);
	const bounded = buildSummaryPrompt(long, 60);
	assert.ok(bounded.includes("1 comment omitted for length"));
	assert.ok(SUMMARIZER_INSTRUCTIONS.includes("exactly as labelled"));
	assert.ok(SUMMARIZER_INSTRUCTIONS.includes("never merge different people"));
	// The output follows the /ketchup command's three sections (opening, what happened, waiting decisions).
	assert.ok(SUMMARIZER_INSTRUCTIONS.includes("### 冒頭"));
	assert.ok(SUMMARIZER_INSTRUCTIONS.includes("### 出来事"));
	assert.ok(SUMMARIZER_INSTRUCTIONS.includes("### 待っている判断"));
	assert.ok(SUMMARIZER_INSTRUCTIONS.includes("待っている判断はありません"));
	assert.ok(SUMMARIZER_INSTRUCTIONS.includes("変わったことはありません"));
});
