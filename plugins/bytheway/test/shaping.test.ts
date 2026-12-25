// The pure helpers of By the way: how a side conversation becomes shaping text, the shaping prompt, and what the page
// reads of a conversation's view (busy, failure, newest answer).

import assert from "node:assert/strict";
import { it } from "node:test";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { busyOf, failureOf, lastAnswerText, sideActivityOf, sideMessagesOf, thoughtWords } from "../conversation.ts";
import { buildShapingPrompt, historyText, PERSPECTIVE_GUIDE } from "../shaping.ts";

const messages: readonly Message[] = [
	{
		role: "system",
		content: "system prompt",
		timestamp: 1,
	},
	{
		role: "user",
		content: [
			{ type: "text", text: '<sender kind="person" person="p1" name="Ann"/>' },
			{ type: "text", text: "Why does the build fail?" },
		],
		timestamp: 2,
	},
	{
		role: "assistant",
		content: [
			{ type: "thinking", thinking: "hidden" },
			{ type: "text", text: "Because the cache is stale." },
		],
		api: "openai-completions",
		provider: "faux",
		model: "faux",
		usage: { inputTokens: 0, outputTokens: 0 },
		stopReason: "stop",
		timestamp: 3,
	},
	{
		role: "toolResult",
		toolCallId: "t1",
		toolName: "read",
		content: [{ type: "text", text: "file contents" }],
		isError: false,
		timestamp: 4,
	},
] as unknown as readonly Message[];

it("keeps only what was asked and answered, without sender blocks", () => {
	assert.equal(historyText(messages), "User:\nWhy does the build fail?\n\nAssistant:\nBecause the cache is stale.");
});

it("builds the shaping prompt with the perspective, the person's view and the conversation", () => {
	const prompt = buildShapingPrompt({
		history: "User:\nWhy?\n\nAssistant:\nBecause.",
		perspective: "decision",
		note: "I will pin the cache key.",
	});
	assert.ok(prompt.includes(PERSPECTIVE_GUIDE.decision));
	assert.ok(prompt.includes("<person_view>\nI will pin the cache key.\n</person_view>"));
	assert.ok(prompt.includes("<conversation>\nUser:\nWhy?\n\nAssistant:\nBecause.\n</conversation>"));
	assert.ok(prompt.includes("Output only the body of the message."));
});

it("uses the person's own description for a custom perspective", () => {
	const prompt = buildShapingPrompt({
		history: "User:\nHi\n\nAssistant:\nHello",
		perspective: "custom",
		perspectiveText: "List the risks only.",
	});
	assert.ok(prompt.includes("Perspective: List the risks only."));
});

function viewOf(input: {
	readonly live?: unknown;
	readonly entries?: readonly unknown[];
	readonly id?: number;
}): ConversationView {
	return {
		conversation: { id: input.id ?? 1 },
		entries: (input.entries ?? []) as EntryRecord[],
		docs: input.live === undefined ? {} : { "pi.live": input.live as never },
	} as unknown as ConversationView;
}

function assistantEntry(text: string): unknown {
	return {
		id: 1,
		conversationId: 1,
		kind: "pi.assistant",
		model: [
			{
				role: "assistant",
				content: [{ type: "text", text }],
			},
		],
	};
}

it("shows only the side conversation's own questions and answers, with the streaming answer at the end", () => {
	const sender = '<sender kind="person" person="p1" name="Ann"/>';
	const entries = [
		{
			id: 1,
			conversationId: 99,
			kind: "pi.harness.input",
			model: [
				{
					role: "user",
					content: [
						{ type: "text", text: sender },
						{ type: "text", text: "Hi" },
					],
				},
			],
		},
		assistantEntry("Main answer."),
		{
			id: 3,
			conversationId: 7,
			kind: "pi.harness.input",
			model: [
				{
					role: "user",
					content: [
						{ type: "text", text: sender },
						{ type: "text", text: "Why?" },
					],
				},
			],
		},
		{
			id: 4,
			conversationId: 7,
			kind: "pi.assistant",
			model: [{ role: "assistant", content: [{ type: "text", text: "Because." }] }],
		},
	];
	const shown = sideMessagesOf(viewOf({ entries, id: 7 }));
	assert.deepEqual(shown, [
		{ key: "e:3", role: "user", text: "Why?" },
		{ key: "e:4", role: "assistant", text: "Because." },
	]);

	const streaming = sideMessagesOf(
		viewOf({
			entries,
			id: 7,
			live: {
				generation: {
					message: { role: "assistant", content: [{ type: "text", text: "Still writ" }] },
				},
			},
		}),
	);
	assert.deepEqual(streaming.at(-1), { key: "live", role: "assistant", text: "Still writ", streaming: true });
});

it("shows the turn's thoughts and tool calls, live and committed, leaving the forked history out", () => {
	const sender = '<sender kind="person" person="p1" name="Ann"/>';
	const entries = [
		{
			id: 1,
			conversationId: 99,
			kind: "pi.assistant",
			model: [
				{
					role: "assistant",
					content: [
						{ type: "thinking", thinking: "Inherited thought." },
						{ type: "toolCall", id: "old", name: "read", arguments: { path: "old.ts" } },
					],
				},
			],
		},
		{
			id: 2,
			conversationId: 7,
			kind: "pi.harness.input",
			model: [
				{
					role: "user",
					content: [
						{ type: "text", text: sender },
						{ type: "text", text: "Why does it fail?" },
					],
				},
			],
		},
		{
			id: 3,
			conversationId: 7,
			kind: "pi.assistant",
			model: [
				{
					role: "assistant",
					content: [
						{ type: "thinking", thinking: "**Need** the file." },
						{ type: "toolCall", id: "c1", name: "read", arguments: { path: "src/app.ts" } },
					],
				},
			],
		},
	];
	const live = {
		run: {},
		generation: {
			message: {
				role: "assistant",
				timestamp: 50,
				content: [
					{ type: "thinking", thinking: "Now compare." },
					{ type: "toolCall", id: "c2", name: "bash", arguments: { command: "cat  src/app.ts" } },
				],
			},
		},
		tools: [
			{ callId: "c2", name: "bash" },
			{ callId: "c3", name: "read" },
		],
	};
	const activity = sideActivityOf(viewOf({ entries, id: 7, live }));
	assert.deepEqual(activity.steps, [
		{ kind: "thought", id: "entry:3:0", text: "**Need** the file.", streaming: false },
		{ kind: "call", id: "c1", name: "read", argument: "src/app.ts" },
		{ kind: "thought", id: "live:50:0", text: "Now compare.", streaming: false },
		{ kind: "call", id: "c2", name: "bash", argument: "cat src/app.ts" },
		{ kind: "call", id: "c3", name: "read" },
	]);
	assert.deepEqual(activity.thought, { text: "Now compare.", streaming: false });

	const streaming = sideActivityOf(
		viewOf({
			entries: entries.slice(1, 2),
			id: 7,
			live: {
				run: {},
				generation: {
					message: {
						role: "assistant",
						timestamp: 60,
						content: [{ type: "thinking", thinking: "Still thinking" }],
					},
				},
			},
		}),
	);
	assert.deepEqual(streaming.thought, { text: "Still thinking", streaming: true });

	// The forked history alone shows nothing of the side conversation's activity.
	assert.deepEqual(sideActivityOf(viewOf({ entries: entries.slice(0, 1), id: 7, live: { run: {} } })).steps, []);
	assert.equal(thoughtWords("**Bold** and `code`\n\nNext line"), "Bold and code\nNext line");
});

it("reads busy, failure and the newest answer from a conversation view", () => {
	const working = viewOf({ live: { run: { startedAt: 1 } }, entries: [] });
	assert.equal(busyOf(working), true);
	assert.equal(failureOf(working), undefined);

	const failed = viewOf({ live: { runFailure: { reason: "error", detail: "boom" } }, entries: [] });
	assert.equal(busyOf(failed), false);
	assert.equal(failureOf(failed), "error: boom");

	const answered = viewOf({
		live: {},
		entries: [
			{ id: 1, conversationId: 1, kind: "pi.user", model: [{ role: "user", content: "Hi" }] },
			assistantEntry("First"),
			assistantEntry("Second"),
		],
	});
	assert.equal(busyOf(answered), false);
	assert.equal(lastAnswerText(answered), "Second");
	assert.equal(lastAnswerText(viewOf({})), undefined);
});
