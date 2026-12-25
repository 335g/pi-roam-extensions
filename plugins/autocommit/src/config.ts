// The autocommit settings the pure logic reads: resolved from the settings thing's values (contract.ts). The
// conversation-derived language name (`langName`) is runtime-only: set by the reorganiser when `lang` is "auto".

import type { SettingsValues } from "../contract.ts";
import { languageName } from "./language.ts";

/** Normalised settings for the reorganisation logic. */
export interface AutocommitConfig {
	/**
	 * Language for the commit message (subject and body). `"auto"` resolves from the conversation; any language name
	 * or code (e.g. `"ja"`, `"Korean"`) is passed to the LLM prompt as-is.
	 */
	lang: string;
	/**
	 * Resolved commit message language display name (e.g. "Japanese"), set by the reorganiser from conversation
	 * auto-detection when `lang` is "auto". Runtime-only — never persisted.
	 */
	langName?: string;
	/**
	 * LLM model for commit message generation, in `"provider/modelId"` format. When omitted or empty, the session's
	 * current model is used.
	 */
	model?: string;
	/**
	 * Path-to-scope mapping that fixes the Conventional Commits scope deterministically. Keys are picomatch globs
	 * evaluated against changed file paths; values are the scope to apply. When set, the LLM is told to omit scope and
	 * the scope is injected by `scope-resolver.ts`.
	 */
	scope?: Record<string, string>;
	/**
	 * Merge reorganisation into the previous commit group when it is a similar commit (same changed files, same
	 * Conventional Commit `type`/`scope`) and is not yet pushed.
	 */
	mergeSimilarPrevious: boolean;
}

/** The config the reorganisation logic reads, from a settings thing's values. */
export function configFromSettings(values: SettingsValues): AutocommitConfig {
	const model = values.model.trim();
	return {
		lang: values.lang.trim() === "" ? "auto" : values.lang.trim(),
		...(model === "" ? {} : { model }),
		...(Object.keys(values.scope).length === 0 ? {} : { scope: { ...values.scope } }),
		mergeSimilarPrevious: values.mergeSimilarPrevious,
	};
}

/**
 * The language name the commit message is written in: the configured value when set (a fixed language wins over
 * detection), else the conversation-detected name, else English.
 */
export function resolvedLanguageName(config: AutocommitConfig): string {
	if (config.lang && config.lang !== "auto") {
		return languageName(config.lang);
	}
	return config.langName ?? "English";
}

/** Whether the commit message should be written in Japanese. */
export function isJapanese(config: AutocommitConfig): boolean {
	return resolvedLanguageName(config) === "Japanese";
}
