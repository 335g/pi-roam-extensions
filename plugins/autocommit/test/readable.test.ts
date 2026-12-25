import assert from "node:assert";
import { describe, it } from "node:test";
import { readableText } from "../src/readable.ts";

void describe("readableText", () => {
	void it("reduces a JSON error body to its own message", () => {
		assert.strictEqual(
			readableText(
				'LLM request failed: 400: {"type":"error","error":{"type":"invalid_request_error","message":"messages: text content blocks must be non-empty"}}',
			),
			"LLM request failed: 400: messages: text content blocks must be non-empty",
		);
	});

	void it("drops a JSON body that carries no message", () => {
		assert.strictEqual(readableText('LLM request failed: {"code":502,"extra":{"a":1}}'), "LLM request failed");
	});

	void it("handles a JSON array of errors and escaped characters", () => {
		assert.strictEqual(
			readableText('Failed: [{"error":{"message":"quota exceeded for \\"model\\""}}]'),
			'Failed: quota exceeded for "model"',
		);
	});

	void it("drops a truncated JSON-looking remainder", () => {
		assert.strictEqual(
			readableText('LLM request failed: 500: {"error":{"message":"cut off here'),
			"LLM request failed: 500",
		);
	});

	void it("leaves non-JSON braces alone", () => {
		assert.strictEqual(readableText("Merge conflict in {src/a.ts}"), "Merge conflict in {src/a.ts}");
	});

	void it("drops the autocommit prefixes and tidies whitespace", () => {
		assert.strictEqual(
			readableText("pi-autocommit: 前回のコミット群（2 件）と統合して再整理しました。"),
			"前回のコミット群（2 件）と統合して再整理しました。",
		);
		assert.strictEqual(readableText("autocommit: reorganisation failed — ok"), "reorganisation failed — ok");
	});

	void it("cuts overly long text with an ellipsis", () => {
		const long = readableText("x".repeat(400));
		assert.ok(long.length <= 321);
		assert.ok(long.endsWith("…"));
	});
});
