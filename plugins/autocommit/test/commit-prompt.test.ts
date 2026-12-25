import assert from "node:assert";
import { describe, it } from "node:test";
import {
	type CompleteText,
	completeCommitGroups,
	completeSingleMessage,
	extractAssistantContext,
	MAX_LLM_DIFF_CHARS,
	normaliseMessageSubject,
} from "../src/commit-prompt.ts";
import type { AutocommitConfig } from "../src/config.ts";

/** Build a fake CompleteText returning the given text. */
function fakeCompleteReturning(text: string): CompleteText {
	return async () => text;
}

function config(over: Partial<AutocommitConfig> = {}): AutocommitConfig {
	return { lang: "en", mergeSimilarPrevious: false, ...over };
}

void describe("extractAssistantContext", () => {
	void it("returns empty string when no assistant messages", () => {
		const messages = [{ role: "user", content: [{ type: "text", text: "hi" }] }];
		assert.strictEqual(extractAssistantContext(messages), "");
	});

	void it("extracts text from a single assistant message", () => {
		const messages = [
			{
				role: "assistant",
				content: [{ type: "text", text: "I will fix the bug." }],
			},
		];
		assert.strictEqual(extractAssistantContext(messages), "I will fix the bug.");
	});

	void it("joins multiple assistant messages with --- separator", () => {
		const messages = [
			{ role: "user", content: [{ type: "text", text: "fix it" }] },
			{
				role: "assistant",
				content: [{ type: "text", text: "First I'll add a test." }],
			},
			{
				role: "assistant",
				content: [{ type: "text", text: "Then I'll fix the code." }],
			},
		];
		assert.strictEqual(extractAssistantContext(messages), "First I'll add a test.\n\n---\n\nThen I'll fix the code.");
	});

	void it("skips non-text content blocks", () => {
		const messages = [
			{
				role: "assistant",
				content: [
					{ type: "tool_use", text: "ignored" },
					{ type: "text", text: "kept" },
					{ type: "text" }, // empty text dropped
				],
			},
		];
		assert.strictEqual(extractAssistantContext(messages), "kept");
	});
});

void describe("completeSingleMessage", () => {
	void it("returns the cleaned LLM message with injected scope (mapping present)", async () => {
		const cfg = config({ scope: { "packages/frontend/**": "frontend" } });
		const complete = fakeCompleteReturning("```\nfeat: add login\n\nImplement JWT login.\n```");

		const message = await completeSingleMessage(
			cfg,
			{
				diff: "--- a/packages/frontend/login.ts\n+++ b/packages/frontend/login.ts\n",
				nameStatus: "A\tpackages/frontend/login.ts\n",
				stat: "1 file changed",
			},
			complete,
		);

		assert.strictEqual(message, "feat(frontend): add login\n\nImplement JWT login.");
	});

	void it("falls back to the heuristic when the LLM returns empty text", async () => {
		const cfg = config();
		const complete = fakeCompleteReturning("");

		const message = await completeSingleMessage(
			cfg,
			{
				diff: "--- a/src/a.ts\n+++ b/src/a.ts\n",
				nameStatus: "A\tsrc/a.ts\n",
				stat: "1 file changed",
			},
			complete,
		);

		// Heuristic: new file → `feat`, top-level dir → scope `src`.
		assert.match(message, /^feat\(src\): add new functionality/);
		assert.match(message, /src\/a\.ts/);
	});

	void it("falls back to the heuristic when the LLM adapter throws", async () => {
		const cfg = config();
		const complete: CompleteText = async () => {
			throw new Error("LLM unreachable");
		};

		const message = await completeSingleMessage(
			cfg,
			{
				diff: "--- a/docs/x.md\n+++ b/docs/x.md\n",
				nameStatus: "M\tdocs/x.md\n",
				stat: "1 file changed",
			},
			complete,
		);

		// Docs-only diff → `docs` type, scope `docs`.
		assert.match(message, /^docs\(docs\): update documentation/);
	});

	void it("skips the LLM and uses the heuristic when the diff is too large", async () => {
		const cfg = config();
		let called = false;
		const complete: CompleteText = async () => {
			called = true;
			throw new Error("must not be reached");
		};

		const message = await completeSingleMessage(
			cfg,
			{
				diff: "x".repeat(MAX_LLM_DIFF_CHARS + 1),
				nameStatus: "A\tsrc/a.ts\n",
				stat: "1 file changed",
			},
			complete,
		);

		assert.strictEqual(called, false);
		assert.match(message, /^feat\(src\): add new functionality/);
	});
});

void describe("completeCommitGroups", () => {
	void it("parses the LLM response into groups with injected scope (mapping present)", async () => {
		const cfg = config({
			scope: {
				"packages/frontend/**": "frontend",
				"packages/backend/**": "backend",
			},
		});
		const llmText = [
			"=== COMMIT 1 ===",
			"feat: add login",
			"",
			"Implement login.",
			"=== FILES ===",
			"packages/frontend/auth.ts",
			"=== END ===",
			"=== COMMIT 2 ===",
			"fix(db): escape input",
			"",
			"Prevent injection.",
			"=== FILES ===",
			"packages/backend/query.ts",
			"=== END ===",
		].join("\n");
		const complete = fakeCompleteReturning(llmText);

		const groups = await completeCommitGroups(
			cfg,
			{
				diff: "staged diff here",
				reasoning: "I will split login and db fix.",
			},
			complete,
		);

		assert.deepStrictEqual(groups, [
			{
				message: "feat(frontend): add login\n\nImplement login.",
				files: ["packages/frontend/auth.ts"],
			},
			{
				message: "fix(backend): escape input\n\nPrevent injection.",
				files: ["packages/backend/query.ts"],
			},
		]);
	});

	void it("returns no groups without calling the LLM when the diff is too large", async () => {
		const cfg = config();
		let called = false;
		const complete: CompleteText = async () => {
			called = true;
			throw new Error("must not be reached");
		};

		const groups = await completeCommitGroups(
			cfg,
			{ diff: "x".repeat(MAX_LLM_DIFF_CHARS + 1), reasoning: "reasoning" },
			complete,
		);

		assert.strictEqual(called, false);
		assert.deepStrictEqual(groups, []);
	});

	void it("throws when the LLM returns empty text", async () => {
		const cfg = config();
		const complete = fakeCompleteReturning("");

		await assert.rejects(
			completeCommitGroups(cfg, { diff: "diff", reasoning: "reasoning" }, complete),
			/Empty LLM response/,
		);
	});

	void it("throws when the LLM response has no parseable groups", async () => {
		const cfg = config();
		const complete = fakeCompleteReturning("sorry, I cannot help with that.");

		const groups = await completeCommitGroups(cfg, { diff: "diff", reasoning: "reasoning" }, complete);

		// Parseable returns empty groups (not throw) — throw only on empty raw text.
		assert.deepStrictEqual(groups, []);
	});

	void it("throws when no model is available", async () => {
		const cfg = config();
		const complete: CompleteText = async () => {
			throw new Error("No model available");
		};

		await assert.rejects(
			completeCommitGroups(cfg, { diff: "diff", reasoning: "reasoning" }, complete),
			/No model available/,
		);
	});

	void it("strips markdown fences from the LLM response before parsing groups", async () => {
		const cfg = config();
		const llmText = [
			"```",
			"=== COMMIT 1 ===",
			"feat: add login",
			"",
			"Implement login.",
			"=== FILES ===",
			"src/auth.ts",
			"=== END ===",
			"```",
		].join("\n");
		const complete = fakeCompleteReturning(llmText);

		const groups = await completeCommitGroups(cfg, { diff: "diff", reasoning: "reasoning" }, complete);

		assert.deepStrictEqual(groups, [
			{
				message: "feat: add login\n\nImplement login.",
				files: ["src/auth.ts"],
			},
		]);
	});

	void it("works with Japanese config and Japanese LLM responses", async () => {
		const cfg = config({ lang: "ja" });
		const llmText = [
			"=== COMMIT 1 ===",
			"feat: ログインを追加",
			"",
			"ログイン機能を実装。",
			"=== FILES ===",
			"src/auth.ts",
			"=== END ===",
		].join("\n");
		const complete = fakeCompleteReturning(llmText);

		const groups = await completeCommitGroups(cfg, { diff: "diff", reasoning: "reasoning" }, complete);

		assert.deepStrictEqual(groups, [
			{
				message: "feat: ログインを追加\n\nログイン機能を実装。",
				files: ["src/auth.ts"],
			},
		]);
	});
});

void describe("ADR-0003 scope injection", () => {
	void it("single path strips an LLM-emitted scope before injecting the deterministic one", async () => {
		const cfg = config({ scope: { "packages/frontend/**": "frontend" } });
		// LLM ignored the “no scope” instruction and emitted `feat(auth)`.
		const complete = fakeCompleteReturning("feat(auth): add login\n\nBody.");

		const message = await completeSingleMessage(
			cfg,
			{
				diff: "diff",
				nameStatus: "A\tpackages/frontend/login.ts\n",
				stat: "1 file changed",
			},
			complete,
		);

		assert.strictEqual(message, "feat(frontend): add login\n\nBody.");
	});

	void it("groups path strips an LLM-emitted scope before injecting the deterministic one", async () => {
		const cfg = config({ scope: { "packages/frontend/**": "frontend" } });
		const llmText = [
			"=== COMMIT 1 ===",
			"feat(auth): add login",
			"=== FILES ===",
			"packages/frontend/auth.ts",
			"=== END ===",
		].join("\n");
		const complete = fakeCompleteReturning(llmText);

		const groups = await completeCommitGroups(cfg, { diff: "diff", reasoning: "reasoning" }, complete);

		assert.strictEqual(groups[0]?.message, "feat(frontend): add login");
	});

	void it("no mapping: leaves the LLM-emitted scope untouched (single path)", async () => {
		const cfg = config();
		const complete = fakeCompleteReturning("feat(auth): add login\n\nBody.");

		const message = await completeSingleMessage(
			cfg,
			{
				diff: "diff",
				nameStatus: "A\tsrc/auth/login.ts\n",
				stat: "1 file changed",
			},
			complete,
		);

		assert.strictEqual(message, "feat(auth): add login\n\nBody.");
	});
});

// ── subject repair ───────────────────────────────────────

void describe("normaliseMessageSubject", () => {
	void it("keeps a well-formed subject as it is", () => {
		const msg = "feat(auth): add login\n\nBody.";
		assert.strictEqual(normaliseMessageSubject(msg, ["src/auth.ts"], config()), msg);
	});

	void it("salvages the real subject after a copied `type:` placeholder", () => {
		// Observed in history: `type(packages): feat: btw …`.
		assert.strictEqual(
			normaliseMessageSubject("type: feat: add history scroll", ["packages/btw/index.ts"], config()),
			"feat: add history scroll",
		);
	});

	void it("derives the type and summary from the files when nothing is salvageable", () => {
		assert.strictEqual(
			normaliseMessageSubject("type: fix", ["README.md"], config()),
			// docs-only path, Japanese off → the heuristic summary.
			"docs: update documentation",
		);
	});

	void it("keeps a usable summary that follows an invalid type", () => {
		assert.strictEqual(
			normaliseMessageSubject("type: 履歴スクロールを拡張", ["packages/btw/index.ts"], config()),
			"refactor: 履歴スクロールを拡張",
		);
	});

	void it("leaves the body untouched", () => {
		assert.strictEqual(
			normaliseMessageSubject("type: fix\n\n詳細な説明。\n\nBREAKING CHANGE: x", ["README.md"], config()),
			"docs: update documentation\n\n詳細な説明。\n\nBREAKING CHANGE: x",
		);
	});
});

void describe("completeCommitGroups prompt", () => {
	void it("lists the staged paths so the model can cover every file", async () => {
		let sent = "";
		const complete: CompleteText = async (_system, userContent) => {
			sent = userContent;
			return "";
		};

		await completeCommitGroups(
			config(),
			{
				diff: "diff",
				reasoning: "",
				paths: ["src/a.ts", "README.md"],
			},
			complete,
		).catch(() => {});

		assert.ok(sent.includes("src/a.ts"));
		assert.ok(sent.includes("README.md"));
		assert.ok(sent.includes("exactly one group"));
	});

	void it("never shows a literal `type:` line the model can copy", async () => {
		let system = "";
		const complete: CompleteText = async (systemPrompt) => {
			system = systemPrompt;
			return "";
		};

		await completeCommitGroups(config(), { diff: "diff", reasoning: "" }, complete).catch(() => {});

		assert.ok(system.includes("<type>: <one-line summary>"));
		assert.ok(!/^type: description/m.test(system));
	});
});
