// The plugin on a session's worker: the By the way control (`g335g.bytheway.space`). `open` forks the main
// conversation at its current state into a private, ownerless conversation whose tools are read-only; `shape` turns
// the side conversation into one message for the main agent in a separate, hidden shaping conversation (no tools, no
// prompt sections of the session); `raw` gives the side conversation's own text. None of these conversations is
// registered on the session's agent thing, so no session list, report or main transcript carries them.

import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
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
	CODEMODE_TOOL_NAME,
	type Conversation,
	type ConversationId,
	defineExtension,
	type EntryId,
	type Extension,
	GenerationTask,
	type Harness,
	hook,
	LiveDoc,
	type ToolRegistration,
	ToolTask,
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
import { type ShapeArgs, Space } from "./contract.ts";
import { ByTheWayWorking } from "./own.ts";
import { bythewayPlugin } from "./plugin.ts";
import { buildShapingPrompt, historyText, SHAPER_INSTRUCTIONS, SIDE_INSTRUCTIONS } from "./shaping.ts";
import { sideBashBlock } from "./side-bash.ts";

/**
 * The tools a side conversation may call: `read` and `bash` directly, the rest through code mode, all read-only. Names
 * absent from the registry (a plugin switched off) are simply not given.
 */
const READ_ONLY_TOOLS: readonly string[] = [
	"read",
	"bash",
	CODEMODE_TOOL_NAME,
	"pi__context__tools__search",
	"pi__context__tools__read",
	"pi__docs__tools__list",
	"pi__docs__tools__read",
	"pi__things__workspace__things",
	"pi__things__workspace__workspaces",
];

/**
 * The session-wide bash gate: a bash call in a side conversation (its instructions are `SIDE_INSTRUCTIONS`) runs only
 * a command `sideBashBlock` allows; every other conversation's bash passes untouched. The extension has no tools, so
 * nothing of it reaches a conversation's tool list.
 */
const SIDE_BASH_GUARD = defineExtension({
	name: bythewayPlugin.id("side-bash-guard"),
	hooks: [
		hook(ToolTask, {
			beforeTool: async (call, api, context) => {
				if (call.name !== "bash") return undefined;
				const agent = await api.agent(context);
				if (agent.instructions !== SIDE_INSTRUCTIONS) return undefined;
				const command = (call.arguments as { readonly command?: unknown }).command;
				if (typeof command !== "string") return undefined;
				const blocked = sideBashBlock(command);
				return blocked === undefined ? undefined : { block: blocked };
			},
		}),
	],
});

export default defineFacet((host) => {
	const work = new ByTheWayActivity();
	// Reports a hidden conversation's run: begun before its first request, ended at the run's end (also one started
	// before a facet reload or a worker restart).
	const hiddenRuns = defineExtension({
		name: bythewayPlugin.id("hidden-runs"),
		hooks: [
			hook(GenerationTask, {
				beforeRequest: async (_request, api, context) => {
					const agent = await api.agent(context);
					if (isByTheWayInstructions(agent.instructions)) work.begin(api.conversationId);
					return undefined;
				},
				onRunEnd: async (_end, api, context) => {
					const state = await api.snapshot(AgentDoc, api.conversationId, context);
					if (isByTheWayInstructions(state?.instructions)) work.end(api.conversationId);
				},
			}),
		],
	});
	// The session's row attention the By the way work drives, on the server.
	contribute(host, bythewayPlugin.id("activity"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		const harness = self.registry(SessionHarness);
		const busy = self.writable(0);
		// A report on its way keeps the worker up (an idle stop would drop the call and leave the row working).
		self.contribute(
			WorkerBusy,
			self.derive([busy], ([count]) => count),
		);
		work.link(self.get(ByTheWayWorking, { session }), {
			begin: () => busy.set(busy.value + 1),
			end: () => busy.set(Math.max(0, busy.value - 1)),
		});
		self.contribute(HarnessPlugins, [SIDE_BASH_GUARD, hiddenRuns]);
		self.onLive(async (ctx) => {
			const open = (await until(harness, (value) => value !== undefined, ctx))!;
			// Side or shaping conversations still running from before a reload or restart, then report the state now.
			await work.recover(open, ctx);
			await untilAborted(ctx);
		});
	});
	serveSpace(host, work);
});

/** Serves `Space` on `host`. */
function serveSpace(host: FacetHost<PiRoamPrincipal>, work: ByTheWayActivity): void {
	host.serve(
		Space,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const ready = async (ctx: Context): Promise<{ open: OpenHarness; settings: KnownSettings }> => {
				const open = (await until(harness, (value) => value !== undefined, ctx))!;
				await open.ready(ctx);
				const now = settings.value;
				if (now === undefined || now === null || now.known !== true)
					throw invalid("args", "bytheway: the session has no main conversation");
				if (now.ended) throw forbidden("bytheway: the session's work ended");
				return { open, settings: now };
			};
			return {
				open: async (_args, ctx) => openSpace(await ready(ctx), ctx),
				shape: async (args, ctx) => shapeSpace(await ready(ctx), args, work, ctx),
				raw: async ({ conversation }, ctx) => {
					const { open } = await ready(ctx);
					const source = await open.durable.conversation(conversationId(conversation), ctx);
					if (source === undefined) throw invalid("args", `bytheway: no conversation ${conversation}`);
					const view = await source.context(ctx);
					return { text: historyText(view.messages) };
				},
			};
		},
		{ admit: admitBySessionAccess(Space) },
	);
}

/** Opens a private side conversation forked from the main conversation at its current state, read-only. */
async function openSpace(
	{ open, settings }: { open: OpenHarness; settings: KnownSettings },
	ctx: Context,
): Promise<{ conversation: ConversationKey }> {
	const mainId = conversationId(settings.main);
	const main = await open.durable.conversation(mainId, ctx);
	if (main === undefined) throw invalid("args", "bytheway: the session has no main conversation");
	const at = await forkPoint(open.durable, mainId, ctx);
	const child =
		at === undefined
			? await open.durable.createConversation({ ownership: { kind: "ownerless" } }, ctx)
			: await main.fork(at, { ownership: { kind: "ownerless" } }, ctx);
	await restrictToReadOnly(child, ctx);
	return { conversation: conversationKey(child.id) };
}

/**
 * Where the fork of `main` starts: the newest visible entry before the main agent's current run (`pi.live.run.first`),
 * so a fork never copies a half-done turn; when no run is under way, the newest visible entry; `undefined` (an empty
 * conversation) for a fresh one.
 */
async function forkPoint(durable: Harness, main: ConversationId, ctx: Context): Promise<EntryId | undefined> {
	return durable.commit(async (tx) => {
		const live = await tx.doc(LiveDoc, main);
		const first = live.run?.first;
		if (first === undefined) return tx.latestEntryId(main);
		if (first <= 1) return undefined;
		const page = await tx.scanEntries({ conversationId: main, maxEntryId: (first - 1) as EntryId }, 1);
		return page.items[0]?.id;
	}, ctx);
}

/** Gives `child` its read-only tools and its side-space instructions; its model, history and prompt sections stay. */
async function restrictToReadOnly(child: Conversation, ctx: Context): Promise<void> {
	const agent = await child.agent(ctx);
	const installed = new Map<string, ToolRegistration>();
	for (const extension of agent.extensions as readonly Extension[]) {
		for (const tool of extension.tools ?? []) installed.set(tool.name, tool);
	}
	const tools: ToolRegistration[] = [];
	for (const name of READ_ONLY_TOOLS) {
		const tool = installed.get(name);
		if (tool !== undefined) tools.push(tool);
	}
	await child.configure({ tools, instructions: SIDE_INSTRUCTIONS }, ctx);
}

/** Shapes the side conversation into one message for the main agent, in a fresh hidden conversation with no tools. */
async function shapeSpace(
	{ open }: { readonly open: OpenHarness },
	args: ShapeArgs,
	work: ByTheWayActivity,
	ctx: Context,
): Promise<{ conversation: ConversationKey }> {
	const source = await open.durable.conversation(conversationId(args.conversation), ctx);
	if (source === undefined) throw invalid("args", `bytheway: no conversation ${args.conversation}`);
	const view = await source.context(ctx);
	const history = historyText(view.messages);
	if (history.trim() === "") throw invalid("args", "bytheway: nothing to shape in this side conversation yet");
	const prompt = buildShapingPrompt({
		history,
		perspective: args.perspective,
		perspectiveText: args.perspectiveText,
		note: args.note,
	});
	const shaper = await open.durable.createConversation(
		{
			ownership: { kind: "ownerless" },
			// No tools and no prompt sections of the session: the shaping prompt and its instructions are all it reads.
			agent: { tools: [], extensions: [], instructions: SHAPER_INSTRUCTIONS },
		},
		ctx,
	);
	// Counted from the submit on; the shaper run's end (the hook) or a failed submit ends it.
	work.begin(shaper.id);
	try {
		await open.submit(
			conversationKey(shaper.id),
			{
				text: prompt,
				requestId: `bytheway:shape:${uuidv7()}`,
				author: { kind: "plugin", plugin: bythewayPlugin.name, name: "By the way" },
				whenBusy: "followUp",
			},
			ctx,
		);
	} catch (error) {
		work.end(shaper.id);
		throw error;
	}
	return { conversation: conversationKey(shaper.id) };
}

/** Whether `instructions` is a hidden conversation of this plugin's: a side space or the shaper. */
function isByTheWayInstructions(instructions: string | undefined): boolean {
	return instructions === SIDE_INSTRUCTIONS || instructions === SHAPER_INSTRUCTIONS;
}

/** How an activity report in flight keeps the worker up (`WorkerBusy`). */
type Pending = { begin(): void; end(): void };

/**
 * The session's By the way work as the session row's facts see it: which hidden side or shaping conversations run now,
 * told to the server (`ByTheWayWorking`) whenever that changes. Reports are serialized: the last state goes after the
 * one in flight, so the server never sees an older state last.
 */
class ByTheWayActivity {
	#server: Reference<typeof ByTheWayWorking> | undefined;
	#pending: Pending | undefined;
	readonly #working = new Set<ConversationId>();
	/** What the server answered last (`undefined`: nothing yet this facet). */
	#reported: boolean | undefined;
	/** Whether the first scan (`recover`) ran: before it, the state is not reported (it would misname a running one). */
	#ready = false;
	#sending = false;
	#dirty = false;

	/** The session's server object (`ByTheWayWorking`), held once the worker's facet starts. */
	link(server: Reference<typeof ByTheWayWorking>, pending: Pending): void {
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
				if (isByTheWayInstructions(state?.instructions)) this.#working.add(id);
			}
		} catch (error) {
			if (!open.closing)
				reportError("bytheway: the running side conversations were not read", error, BACKGROUND_CONTEXT);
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
					reportError("bytheway: the session's row attention was not set", error, BACKGROUND_CONTEXT);
				} finally {
					pending?.end();
				}
			}
		} finally {
			this.#sending = false;
		}
	}
}
