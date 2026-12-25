import assert from "node:assert";
import { describe, it } from "node:test";
import { DEFAULT_SETTINGS } from "../contract.ts";
import { configFromSettings, isJapanese, resolvedLanguageName } from "../src/config.ts";

void describe("configFromSettings", () => {
	void it("maps the defaults to the auto language and the session model", () => {
		const config = configFromSettings(DEFAULT_SETTINGS);
		assert.strictEqual(config.lang, "auto");
		assert.strictEqual(config.model, undefined);
		assert.strictEqual(config.scope, undefined);
		assert.strictEqual(config.mergeSimilarPrevious, true);
	});

	void it("keeps a configured model, language and scope mapping", () => {
		const config = configFromSettings({
			...DEFAULT_SETTINGS,
			model: " anthropic/claude-sonnet-4 ",
			lang: "ja",
			scope: { "packages/**": "packages" },
			mergeSimilarPrevious: false,
		});
		assert.strictEqual(config.model, "anthropic/claude-sonnet-4");
		assert.strictEqual(config.lang, "ja");
		assert.deepStrictEqual(config.scope, { "packages/**": "packages" });
		assert.strictEqual(config.mergeSimilarPrevious, false);
	});

	void it("treats blank lang and model as unset", () => {
		const config = configFromSettings({ ...DEFAULT_SETTINGS, lang: "  ", model: "  " });
		assert.strictEqual(config.lang, "auto");
		assert.strictEqual(config.model, undefined);
	});

	void it("drops an empty scope mapping", () => {
		const config = configFromSettings({ ...DEFAULT_SETTINGS, scope: {} });
		assert.strictEqual(config.scope, undefined);
	});
});

void describe("resolvedLanguageName and isJapanese", () => {
	void it("prefers a fixed language and falls back to English", () => {
		assert.strictEqual(resolvedLanguageName({ lang: "ja", mergeSimilarPrevious: false }), "Japanese");
		assert.strictEqual(
			resolvedLanguageName({ lang: "auto", langName: "Japanese", mergeSimilarPrevious: false }),
			"Japanese",
		);
		assert.strictEqual(resolvedLanguageName({ lang: "auto", mergeSimilarPrevious: false }), "English");
		assert.strictEqual(isJapanese({ lang: "ja", mergeSimilarPrevious: false }), true);
		assert.strictEqual(isJapanese({ lang: "en", mergeSimilarPrevious: false }), false);
	});
});
