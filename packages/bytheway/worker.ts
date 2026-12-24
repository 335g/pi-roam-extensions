// The plugin on a session's worker: the By the way control (`g335g.bytheway.space`). `open` forks the main
// conversation at its current state into a private, ownerless conversation whose tools are read-only; `shape` turns
// the side conversation into one message for the main agent in a separate, hidden shaping conversation (no tools, no
// prompt sections of the session); `raw` gives the side conversation's own text. None of these conversations is
// registered on the session's agent thing, so no session list, report or main transcript carries them.

import {
	type Context,
	contribute,
	defineFacet,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	until,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	CODEMODE_TOOL_NAME,
	type Conversation,
	defineExtension,
	type EntryId,
	type Extension,
	type Harness,
	hook,
	LiveDoc,
	type ToolRegistration,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type ShapeArgs, Space } from "./contract.ts";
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
	serveSpace(host);
});

/** Serves `Space` on `host`. */
function serveSpace(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, bythewayPlugin.id("side-bash-guard"), (self) => {
		self.contribute(HarnessPlugins, [SIDE_BASH_GUARD]);
	});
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
				shape: async (args, ctx) => shapeSpace(await ready(ctx), args, ctx),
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

type ConversationId = Conversation["id"];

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
	{ open }: { open: OpenHarness; settings: KnownSettings },
	args: ShapeArgs,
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
	return { conversation: conversationKey(shaper.id) };
}
