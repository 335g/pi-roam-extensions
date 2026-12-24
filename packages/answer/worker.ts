// The plugin on a session's worker: the question-extraction control (`g335g.answer.extraction`). `extract` reads the
// chosen finished assistant comment of the main conversation (index 0, the default, is the newest) and starts a
// private, ownerless conversation with no tools and no session prompt sections whose one job is to return the
// questions and decisions needing the person's answer as JSON. `targets` lists the recent finished assistant comments
// for the picker, fetched only when a person chooses another comment. The extraction conversations are not registered
// on the session's agent thing, so session lists, reports and the main transcript never carry them.

import { type Context, defineFacet, forbidden, invalid, until, uuidv7 } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess } from "@earendil-works/pi-roam/v1/worker";
import {
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Extraction } from "./contract.ts";
import { assistantAnswers, assistantExcerpt, buildExtractionPrompt, EXTRACTOR_INSTRUCTIONS } from "./extraction.ts";
import { answerPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	host.serve(
		Extraction,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const ready = async (ctx: Context): Promise<{ open: OpenHarness; settings: KnownSettings }> => {
				const open = (await until(harness, (value) => value !== undefined, ctx))!;
				await open.ready(ctx);
				const now = settings.value;
				if (now === undefined || now === null || now.known !== true) {
					throw invalid("args", "answer: the session has no main conversation");
				}
				if (now.ended) throw forbidden("answer: the session's work ended");
				return { open, settings: now };
			};
			return {
				extract: async ({ index }, ctx) => extractQuestions(await ready(ctx), index ?? 0, ctx),
				targets: async ({ limit }, ctx) => listTargets(await ready(ctx), limit ?? 10, ctx),
			};
		},
		{ admit: admitBySessionAccess(Extraction) },
	);
});

type Ready = { open: OpenHarness; settings: KnownSettings };

/** The finished assistant comments of the main conversation, newest first. */
async function mainAnswers({ open, settings }: Ready, ctx: Context): Promise<string[]> {
	const mainId = conversationId(settings.main);
	const main = await open.durable.conversation(mainId, ctx);
	if (main === undefined) throw invalid("args", "answer: the session has no main conversation");
	const view = await main.context(ctx);
	return assistantAnswers(view.messages);
}

/** Reads the selected assistant comment and starts a hidden extraction conversation for it. */
async function extractQuestions(
	ready: Ready,
	index: number,
	ctx: Context,
): Promise<{ conversation: ConversationKey; excerpt: string }> {
	const comment = (await mainAnswers(ready, ctx))[index];
	if (comment === undefined) {
		throw invalid(
			"args",
			index === 0
				? "answer: there is no assistant comment to answer yet"
				: `answer: there is no assistant comment ${index + 1} back`,
		);
	}
	const extractor = await ready.open.durable.createConversation(
		{
			ownership: { kind: "ownerless" },
			// No tools and no prompt sections of the session: the extraction instructions are all it reads.
			agent: { tools: [], extensions: [], instructions: EXTRACTOR_INSTRUCTIONS },
		},
		ctx,
	);
	await ready.open.submit(
		conversationKey(extractor.id),
		{
			text: buildExtractionPrompt(comment),
			requestId: `answer:extract:${uuidv7()}`,
			author: { kind: "plugin", plugin: answerPlugin.name, name: "Answer" },
			whenBusy: "followUp",
		},
		ctx,
	);
	return { conversation: conversationKey(extractor.id), excerpt: assistantExcerpt(comment) };
}

/** Lists up to `limit` recent finished assistant comments as picker targets, newest first. */
async function listTargets(ready: Ready, limit: number, ctx: Context): Promise<{ index: number; excerpt: string }[]> {
	const answers = await mainAnswers(ready, ctx);
	return answers.slice(0, limit).map((text, index) => ({ index, excerpt: assistantExcerpt(text) }));
}
