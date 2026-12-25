// The plugin on a session's worker: the question-extraction control (`g335g.answer.extraction`). `extract` reads the
// chosen finished assistant comment of the main conversation (index 0, the default, is the newest) and starts a
// private, ownerless conversation with no tools and no session prompt sections whose one job is to return the
// questions and decisions needing the person's answer as JSON. While such a hidden conversation works, the session
// row's attention is reported to the server (`AnswerWorking`), so the session list shows its working mark (spinner).
// `targets` lists the recent finished assistant comments for the picker, fetched only when a person chooses another
// comment. The extraction conversations are not registered on the session's agent thing, so session lists, reports
// and the main transcript never carry them.

import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	type Reference,
	reportError,
	until,
	untilAborted,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentDoc,
	admitBySessionAccess,
	type ConversationId,
	defineExtension,
	GenerationTask,
	hook,
	LiveDoc,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Extraction } from "./contract.ts";
import { assistantAnswers, assistantExcerpt, buildExtractionPrompt, EXTRACTOR_INSTRUCTIONS } from "./extraction.ts";
import { AnswerWorking } from "./own.ts";
import { answerPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	const work = new AnswerActivity();
	// Reports a hidden extraction run: begun before its first request, ended at the run's end (also one started before
	// a facet reload or a worker restart).
	const hiddenRuns = defineExtension({
		name: answerPlugin.id("hidden-runs"),
		hooks: [
			hook(GenerationTask, {
				beforeRequest: async (_request, api, context) => {
					const agent = await api.agent(context);
					if (isAnswerInstructions(agent.instructions)) work.begin(api.conversationId);
					return undefined;
				},
				onRunEnd: async (_end, api, context) => {
					const state = await api.snapshot(AgentDoc, api.conversationId, context);
					if (isAnswerInstructions(state?.instructions)) work.end(api.conversationId);
				},
			}),
		],
	});
	// The session's row attention the Answer work drives, on the server.
	contribute(host, answerPlugin.id("activity"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		const harness = self.registry(SessionHarness);
		const busy = self.writable(0);
		// A report on its way keeps the worker up (an idle stop would drop the call and leave the row working).
		self.contribute(
			WorkerBusy,
			self.derive([busy], ([count]) => count),
		);
		work.link(self.get(AnswerWorking, { session }), {
			begin: () => busy.set(busy.value + 1),
			end: () => busy.set(Math.max(0, busy.value - 1)),
		});
		self.contribute(HarnessPlugins, [hiddenRuns]);
		self.onLive(async (ctx) => {
			const open = (await until(harness, (value) => value !== undefined, ctx))!;
			// Extraction conversations still running from before a reload or restart, then report the state now.
			await work.recover(open, ctx);
			await untilAborted(ctx);
		});
	});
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
				extract: async ({ index }, ctx) => extractQuestions(await ready(ctx), index ?? 0, work, ctx),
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
	work: AnswerActivity,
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
	// Counted from the submit on; the extractor run's end (the hook) or a failed submit ends it.
	work.begin(extractor.id);
	try {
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
	} catch (error) {
		work.end(extractor.id);
		throw error;
	}
	return { conversation: conversationKey(extractor.id), excerpt: assistantExcerpt(comment) };
}

/** Lists up to `limit` recent finished assistant comments as picker targets, newest first. */
async function listTargets(ready: Ready, limit: number, ctx: Context): Promise<{ index: number; excerpt: string }[]> {
	const answers = await mainAnswers(ready, ctx);
	return answers.slice(0, limit).map((text, index) => ({ index, excerpt: assistantExcerpt(text) }));
}

/** Whether `instructions` is a hidden extraction conversation of this plugin's. */
function isAnswerInstructions(instructions: string | undefined): boolean {
	return instructions === EXTRACTOR_INSTRUCTIONS;
}

/** How an activity report in flight keeps the worker up (`WorkerBusy`). */
type Pending = { begin(): void; end(): void };

/**
 * The session's Answer work as the session row's facts see it: which hidden extraction conversations run now, told to
 * the server (`AnswerWorking`) whenever that changes. Reports are serialized: the last state goes after the one in
 * flight, so the server never sees an older state last.
 */
class AnswerActivity {
	#server: Reference<typeof AnswerWorking> | undefined;
	#pending: Pending | undefined;
	readonly #working = new Set<ConversationId>();
	/** What the server answered last (`undefined`: nothing yet this facet). */
	#reported: boolean | undefined;
	/** Whether the first scan (`recover`) ran: before it, the state is not reported (it would misname a running one). */
	#ready = false;
	#sending = false;
	#dirty = false;

	/** The session's server object (`AnswerWorking`), held once the worker's facet starts. */
	link(server: Reference<typeof AnswerWorking>, pending: Pending): void {
		this.#server = server;
		this.#pending = pending;
	}

	/** Hidden conversation `id` started working. */
	begin(id: ConversationId): void {
		this.#working.add(id);
		this.#touch();
	}

	/** Hidden conversation `id` ended (its run's end, or a submit that failed). */
	end(id: ConversationId): void {
		this.#working.delete(id);
		this.#touch();
	}

	/**
	 * Learns the hidden conversations still running from before a facet reload or restart (their run's end reports them
	 * later) and reports the state as it is now, healing anything a stopped facet left.
	 */
	async recover(open: OpenHarness, ctx: Context): Promise<void> {
		try {
			const inspection = await open.durable.inspect(ctx);
			for (const id of new Set(inspection.tasks.map((task) => task.record.conversationId))) {
				const live = await open.durable.snapshot(LiveDoc, id, ctx);
				if (live?.run === undefined) continue;
				const state = await open.durable.snapshot(AgentDoc, id, ctx);
				if (isAnswerInstructions(state?.instructions)) this.#working.add(id);
			}
		} catch (error) {
			if (!open.closing)
				reportError("answer: the running extraction conversations were not read", error, BACKGROUND_CONTEXT);
		}
		this.#ready = true;
		this.#reported = undefined;
		this.#touch();
	}

	#touch(): void {
		if (!this.#ready) return;
		this.#dirty = true;
		if (this.#sending) return;
		this.#sending = true;
		queueMicrotask(() => void this.#send());
	}

	async #send(): Promise<void> {
		try {
			while (this.#dirty) {
				this.#dirty = false;
				const server = this.#server;
				const active = this.#working.size > 0;
				if (server === undefined || this.#reported === active) continue;
				const pending = this.#pending;
				pending?.begin();
				try {
					await server.set({ active }, BACKGROUND_CONTEXT);
					this.#reported = active;
				} catch (error) {
					// Refused once the session's work ended (or while the server was away): a later change tries again.
					reportError("answer: the session's row attention was not set", error, BACKGROUND_CONTEXT);
				} finally {
					pending?.end();
				}
			}
		} finally {
			this.#sending = false;
		}
	}
}
