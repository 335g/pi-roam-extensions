// The LLM call for commit messages through the harness's `Models` (the provider credentials the session's chat models
// use). The settings' `model` is "provider/modelId"; when it is empty or cannot be resolved, the session's own model is
// used. The prompt modules receive a `CompleteText` closure; this module builds it.

import type { Api, Model } from "@earendil-works/pi-roam/v1";
import type { Models, ModelsSimpleStreamOptions } from "@earendil-works/pi-roam/v1/worker";
import type { AutocommitConfig } from "./config.ts";
import { readableText } from "./readable.ts";

/** One one-shot completion: the system prompt and the user content go in, the answer text comes out. */
export type CompleteText = (systemPrompt: string, userContent: string) => Promise<string>;

/** A model reference, as Durable names a conversation's model. */
export type ModelRef = { readonly provider: string; readonly modelId: string };

/**
 * Parse a `provider/modelId` string. The provider is before the first `/`; the model id may itself contain slashes.
 * `null` when the string is not of that form.
 */
export function parseModelString(model: string): ModelRef | null {
	const slash = model.indexOf("/");
	if (slash < 1 || slash >= model.length - 1) return null;
	return { provider: model.slice(0, slash), modelId: model.slice(slash + 1) };
}

/**
 * The chat model to write commit messages with: the configured `provider/modelId` when it resolves in `models`, else
 * the session's model. `undefined` when neither resolves (the heuristic fallback then writes the message).
 */
export function resolveCommitModel(
	models: Models,
	config: AutocommitConfig,
	sessionModel: ModelRef | undefined,
): Model<Api> | undefined {
	if (config.model) {
		const ref = parseModelString(config.model);
		const model = ref ? models.getModel(ref.provider, ref.modelId) : undefined;
		if (model !== undefined) return model;
	}
	if (sessionModel === undefined) return undefined;
	return models.getModel(sessionModel.provider, sessionModel.modelId);
}

/** Extract non-empty text blocks from an assistant message's content. */
export function assistantText(content: ReadonlyArray<unknown>): string {
	const texts: string[] = [];
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		const part = block as { type?: unknown; text?: unknown };
		if (part.type === "text" && typeof part.text === "string" && part.text.length > 0) {
			texts.push(part.text);
		}
	}
	return texts.join("\n").trim();
}

/** Whether `model` is served by opencode (whose requests must carry the session and client headers to be routed). */
export function isOpencodeModel(model: Model<Api>): boolean {
	return (
		model.provider === "opencode" || model.provider === "opencode-go" || (model.baseUrl ?? "").includes("opencode.ai")
	);
}

/**
 * The request options for one completion: the abort signal, the session id (pi-ai sends it as
 * `x-opencode-session` for opencode's routing) and, for opencode, the client attribution header pi sends
 * (`x-opencode-client: pi`). Without the session id opencode answers `400 MissingSessionID`.
 */
export function completionOptions(
	model: Model<Api>,
	sessionId: string | undefined,
	signal?: AbortSignal,
): ModelsSimpleStreamOptions | undefined {
	const options: ModelsSimpleStreamOptions = {};
	if (signal !== undefined) options.signal = signal;
	if (sessionId !== undefined) options.sessionId = sessionId;
	if (isOpencodeModel(model)) options.headers = { "x-opencode-client": "pi" };
	return Object.keys(options).length === 0 ? undefined : options;
}

/**
 * Build the `CompleteText` for one reorganisation: resolve the model per call (the settings may change between runs),
 * call `models.completeSimple`, and turn an error stop or empty answer into a thrown error.
 */
export function completeTextWithModels(
	models: Models,
	config: AutocommitConfig,
	sessionModel: ModelRef | undefined,
	options: { readonly signal?: AbortSignal; readonly sessionId?: string } = {},
): CompleteText {
	return async (systemPrompt, userContent) => {
		const model = resolveCommitModel(models, config, sessionModel);
		if (model === undefined) {
			throw new Error("No model available");
		}
		const message = await models.completeSimple(
			model,
			{
				systemPrompt,
				messages: [{ role: "user", content: userContent, timestamp: Date.now() }],
			},
			completionOptions(model, options.sessionId, options.signal),
		);
		if (message.stopReason === "error" || message.stopReason === "aborted") {
			const raw =
				(message as { errorMessage?: string }).errorMessage ??
				(message.stopReason === "aborted" ? "aborted" : "unknown error");
			const detail = readableText(raw) || "unknown error";
			throw new Error(`LLM request failed: ${detail}`);
		}
		const text = assistantText(message.content);
		if (!text) throw new Error("Empty LLM response");
		return text;
	};
}
