// Pure extraction helpers: which assistant message is the comment to answer, and the prompt and instructions of the
// hidden extraction conversation.

import assert from "node:assert/strict";
import { it } from "node:test";
import {
	assistantAnswers,
	assistantExcerpt,
	buildExtractionPrompt,
	EXTRACTOR_INSTRUCTIONS,
	lastAssistantAnswer,
} from "../extraction.ts";

function assistant(text: string, extra: { readonly stopReason?: string; readonly toolCall?: boolean } = {}) {
	return {
		role: "assistant",
		stopReason: extra.stopReason ?? "stop",
		content: [
			...(extra.toolCall ? [{ type: "toolCall", id: "t1", name: "read", arguments: {} }] : []),
			{ type: "text", text },
		],
	};
}

it("finds the newest finished assistant comment", () => {
	const messages = [
		{ role: "system", content: "system" },
		{ role: "user", content: "Hi" },
		assistant("First comment."),
		{ role: "user", content: "Next" },
		assistant("Which option do you want?"),
		{ role: "toolResult", content: [{ type: "text", text: "file" }] },
	];
	assert.equal(lastAssistantAnswer(messages), "Which option do you want?");
});

it("skips intermediate tool-use steps, failures and stopped runs", () => {
	const messages = [
		assistant("Earlier finished answer."),
		assistant("Let me check…", { stopReason: "toolUse", toolCall: true }),
		assistant("Partial text beside a tool call.", { toolCall: true }),
		assistant("Failed.", { stopReason: "error" }),
		assistant("Stopped.", { stopReason: "aborted" }),
	];
	assert.equal(lastAssistantAnswer(messages), "Earlier finished answer.");
	assert.equal(lastAssistantAnswer([assistant("Checking", { stopReason: "toolUse", toolCall: true })]), undefined);
	assert.equal(lastAssistantAnswer([]), undefined);
});

it("uses the newest answer with text beside a tool call when no cleaner one exists", () => {
	const messages = [assistant("I will inspect, then ask.", { toolCall: true })];
	assert.equal(lastAssistantAnswer(messages), "I will inspect, then ask.");
});

it("lists finished assistant comments newest first for target selection", () => {
	const messages = [
		assistant("Oldest finished."),
		assistant("Middle finished."),
		{ role: "user", content: "more" },
		assistant("Tool step.", { stopReason: "toolUse", toolCall: true }),
		assistant("Newest finished."),
	];
	assert.deepEqual(assistantAnswers(messages), ["Newest finished.", "Middle finished.", "Oldest finished."]);
	assert.equal(assistantAnswers(messages)[0], lastAssistantAnswer(messages));
});

it("makes a one-line excerpt of a comment for the target picker", () => {
	assert.equal(assistantExcerpt("Hello\n\n  world  "), "Hello world");
	const long = "x".repeat(260);
	assert.equal(assistantExcerpt(long, 240), `${"x".repeat(240)}…`);
});

it("wraps the assistant comment in the extraction prompt", () => {
	const prompt = buildExtractionPrompt("Which option should I use?");
	assert.ok(prompt.includes("<assistant_comment>\nWhich option should I use?\n</assistant_comment>"));
	assert.ok(prompt.includes("Return only the JSON object"));
	assert.ok(EXTRACTOR_INSTRUCTIONS.includes("Recommended answer"));
	assert.ok(EXTRACTOR_INSTRUCTIONS.includes('"questions"'));
});
