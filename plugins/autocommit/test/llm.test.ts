import assert from "node:assert";
import { describe, it } from "node:test";
import { completeTextWithModels, isOpencodeModel, parseModelString } from "../src/llm.ts";

void describe("parseModelString", () => {
	void it("splits at the first slash", () => {
		assert.deepStrictEqual(parseModelString("opencode-go/kimi-k2"), { provider: "opencode-go", modelId: "kimi-k2" });
		assert.deepStrictEqual(parseModelString("a/b/c"), { provider: "a", modelId: "b/c" });
		assert.strictEqual(parseModelString("nope"), null);
		assert.strictEqual(parseModelString("/x"), null);
	});
});

void describe("isOpencodeModel", () => {
	void it("matches opencode providers and the opencode host", () => {
		assert.strictEqual(isOpencodeModel({ provider: "opencode" } as never), true);
		assert.strictEqual(isOpencodeModel({ provider: "opencode-go" } as never), true);
		assert.strictEqual(isOpencodeModel({ provider: "x", baseUrl: "https://opencode.ai/zen/go/v1" } as never), true);
		assert.strictEqual(
			isOpencodeModel({ provider: "anthropic", baseUrl: "https://api.anthropic.com" } as never),
			false,
		);
	});
});

void describe("completeTextWithModels", () => {
	const model = {
		id: "kimi-k2",
		provider: "opencode-go",
		baseUrl: "https://opencode.ai/zen/go/v1",
	};
	const models = {
		getModel: (provider: string, id: string) => (provider === "opencode-go" && id === "kimi-k2" ? model : undefined),
		completeSimple: async (_model: unknown, _context: unknown, options: unknown) => {
			captured = options;
			return { role: "assistant", content: [{ type: "text", text: "feat: x" }], stopReason: "stop" };
		},
	};
	let captured: unknown;

	void it("passes the session id and opencode client header for opencode models", async () => {
		const complete = completeTextWithModels(
			models as never,
			{ lang: "en", mergeSimilarPrevious: false },
			{ provider: "opencode-go", modelId: "kimi-k2" },
			{ sessionId: "sess-1" },
		);
		assert.strictEqual(await complete("sys", "user"), "feat: x");
		assert.deepStrictEqual(captured, { sessionId: "sess-1", headers: { "x-opencode-client": "pi" } });
	});

	void it("passes no opencode headers for other providers", async () => {
		const other = { id: "m", provider: "anthropic", baseUrl: "https://api.anthropic.com" };
		const otherModels = {
			getModel: () => other,
			completeSimple: models.completeSimple,
		};
		const complete = completeTextWithModels(
			otherModels as never,
			{ lang: "en", mergeSimilarPrevious: false },
			{ provider: "anthropic", modelId: "m" },
			{ sessionId: "sess-1" },
		);
		await complete("sys", "user");
		assert.deepStrictEqual(captured, { sessionId: "sess-1" });
	});

	void it("reports a provider error stop reason as a readable failure", async () => {
		const failing = {
			getModel: () => model,
			completeSimple: async () => ({
				role: "assistant",
				content: [],
				stopReason: "error",
				errorMessage: '400: {"type":"error","error":{"message":"bad request"}}',
			}),
		};
		const complete = completeTextWithModels(
			failing as never,
			{ lang: "en", mergeSimilarPrevious: false },
			{ provider: "opencode-go", modelId: "kimi-k2" },
			{ sessionId: "sess-1" },
		);
		await assert.rejects(complete("sys", "user"), /LLM request failed: 400: bad request/);
	});
});
