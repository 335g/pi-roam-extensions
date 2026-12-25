// The By the way worker contract end to end on a real test server: open forks the main conversation read-only without
// touching it; a question and its answer stay out of the main transcript; shape runs in a separate hidden conversation
// so the side conversation's own transcript stays clean; the draft goes to the main conversation as the person's message.

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	NO_TIME,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	AgentKind,
	type SessionSummary,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { Space } from "../contract.ts";
import { assistantTextOf } from "../conversation.ts";
import { ByTheWayWorking } from "../own.ts";
import { SIDE_INSTRUCTIONS } from "../shaping.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

let t: TestServer;
let folder: FolderPath;
let owner: PagePerson;
let session: SessionId;

async function setUpHome(
	things: Reference<typeof Things>,
	{ owner: person, folder: work }: { owner: PersonId; folder: FolderPath },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<WorkspaceId> {
	const pi = await things.pi({}, ctx);
	const { workspace: home } = await makeWorkspace(
		things,
		Project,
		{ workspace: pi, name: "Home", input: { folder: work }, by: { kind: "person", person } },
		ctx,
	);
	return home;
}

async function startSession(
	things: Reference<typeof Things>,
	{
		workspace,
		owner: person,
		model,
	}: {
		workspace: WorkspaceId;
		owner: PersonId;
		model: ModelChoice;
	},
	ctx: Ctx<PiRoamPrincipal>,
): Promise<SessionId> {
	const { workspace: made } = await makeWorkspace(
		things,
		SessionWorkspace,
		{ workspace, name: "Errands", input: { model }, by: { kind: "person", person } },
		ctx,
	);
	return sessionOf(made);
}

/** Runs `fn` on a client host signed in as the owner. */
async function asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(owner, context)).root(fn, context);
}

beforeEach(async () => {
	folder = ids.folder(await mkdtemp(join(tmpdir(), "pi-roam-bytheway-")));
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	const home = await t.host.root(
		async (ctx) => setUpHome(await ctx.get(Things, {}), { owner: owner.person, folder }, ctx),
		context,
	);
	const provider = await testModelProvider(
		t,
		{
			workspace: home,
			by: owner,
			// The faux model picks its answer by the number of assistant messages in the conversation: the main
			// conversation's first answer is [0]; the fork inherits one, so its answer is [1]; a fresh shaping
			// conversation starts at [0] again. The last four script answers are the side bash-gate test's: two main
			// answers first, then the side conversation's blocked `rm`, its reply, its allowed `cat` and its reply.
			script: [
				"Main answer.",
				"Because the cache is stale.",
				callAnswer("bash", { command: "rm hello.txt" }),
				"Refused.",
				callAnswer("bash", { command: "cat hello.txt" }),
				"Read it.",
			],
		},
		context,
	);
	session = await t.host.root(
		async (ctx) =>
			startSession(
				await ctx.get(Things, {}),
				{
					workspace: home,
					owner: owner.person,
					model: { provider, model: ids.model("faux-1"), thinking: "off" },
				},
				ctx,
			),
		context,
	);
});

afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

/** The session's World row facts (attention and summary) as the server reads them. */
async function sessionFacts(): Promise<{ attention: string; summary: SessionSummary | null } | undefined> {
	return t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const [row] = await things.factsOf({ rows: [session] }, ctx);
		return row === undefined
			? undefined
			: { attention: row.attention, summary: row.summary as SessionSummary | null };
	}, context);
}

/** The session's main conversation key, read from its agent thing as the owner. */
function mainConversation(): Promise<ConversationKey> {
	return asOwner(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const list = await until(things.list, (now) => now.rows.length > 0, within("the agent thing", ctx));
		const row = list.rows[0]!;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row)! });
		return (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	});
}

function entriesOf(view: unknown): readonly EntryRecord[] {
	return (view as ConversationView | null)?.entries ?? [];
}

function hasAssistantText(view: unknown, text: string): boolean {
	return entriesOf(view).some((entry) => assistantTextOf(entry) === text);
}

/** The tool results in `view`'s entries: each tool's name, whether it failed, and its text. */
function toolResultsOf(view: unknown): readonly { tool: string; isError: boolean; text: string }[] {
	const results: { tool: string; isError: boolean; text: string }[] = [];
	for (const entry of entriesOf(view)) {
		for (const message of entry.model ?? []) {
			const shown = message as {
				role?: string;
				toolName?: string;
				isError?: boolean;
				content?: string | readonly { text?: string }[];
			};
			if (shown.role !== "toolResult") continue;
			const text =
				typeof shown.content === "string"
					? shown.content
					: (shown.content ?? []).map((part) => part.text ?? "").join("");
			results.push({ tool: shown.toolName ?? "", isError: shown.isError === true, text });
		}
	}
	return results;
}

function containsText(view: unknown, text: string): boolean {
	return entriesOf(view).some((entry) =>
		(entry.model ?? []).some((message) => JSON.stringify(message.content).includes(text)),
	);
}

it("keeps the session row working while By the way works and restores its own state after", async () => {
	assert.equal((await sessionFacts())?.attention, "none");
	await t.host.root(async (ctx) => {
		const working = await ctx.get(ByTheWayWorking, { session });
		await working.set({ active: true }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "working");
	await t.host.root(async (ctx) => {
		const working = await ctx.get(ByTheWayWorking, { session });
		await working.set({ active: false }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "none");

	// A session whose own conversation is busy stays working after By the way stops.
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const [row] = await things.factsOf({ rows: [session] }, ctx);
		const current = row!.summary as SessionSummary | null;
		const summary: SessionSummary =
			current === null
				? { run: "idle", busy: 1, answeredAt: NO_TIME, main: "1" as ConversationKey }
				: { ...current, busy: 1 };
		await setRowFacts(things, SessionWorkspace, { row: session, summary }, ctx);
		const working = await ctx.get(ByTheWayWorking, { session });
		await working.set({ active: true }, ctx);
		await working.set({ active: false }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "working");
});

it("marks the session row working while a side answer runs, then idle again", async () => {
	const main = await mainConversation();
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: ["Hi"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const read = withTicks(feed, "read")!;
		await until(read.view, (now) => hasAssistantText(now, "Main answer."), within("the main answer", ctx));
	});
	for (let at = 0; at < 200; at++) {
		if ((await sessionFacts())?.attention === "none") break;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	assert.equal((await sessionFacts())?.attention, "none", "the row was idle before the side question");
	const btw = await asOwner(async (ctx) => {
		const space = await ctx.get(Space, { session });
		return (await withTicks(space, "send")!.open({}, ctx)).conversation;
	});
	// Left working as the side answer begins would leave it (only the worker's end report puts it back): the
	// before-request begin and the run-end hook together restore the row once the side answer ends.
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		await setRowFacts(things, SessionWorkspace, { row: session, attention: "working" }, ctx);
	}, context);
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: btw });
		const read = withTicks(feed, "read")!;
		await withTicks(feed, "send")!.submit(
			{ parts: ["Why does the build fail?"], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		);
		await until(
			read.view,
			(now) => hasAssistantText(now, "Because the cache is stale."),
			within("the side answer", ctx),
		);
	});
	let idle = false;
	for (let at = 0; at < 200; at++) {
		if ((await sessionFacts())?.attention === "none") {
			idle = true;
			break;
		}
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	assert.equal(idle, true, "the session row went idle after the side answer ended");
});

it("runs side bash only for allowlisted read-only commands", async () => {
	await writeFile(join(folder, "hello.txt"), "hello from the side\n");
	const main = await mainConversation();
	// Two main answers, so the fork inherits two assistant messages and the side's next script answer is index 2.
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		await withTicks(feed, "send")!.submit({ parts: ["Hi"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		await until(read.view, (now) => hasAssistantText(now, "Main answer."), within("the main answer", ctx));
		await withTicks(feed, "send")!.submit({ parts: ["Again"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		await until(
			read.view,
			(now) => hasAssistantText(now, "Because the cache is stale."),
			within("the main's second answer", ctx),
		);
	});

	const btw = await asOwner(async (ctx) => {
		const space = await ctx.get(Space, { session });
		return (await withTicks(space, "send")!.open({}, ctx)).conversation;
	});

	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: btw });
		const read = withTicks(feed, "read")!;
		await until(read.view, (now) => now !== null, within("the side view", ctx));

		await withTicks(feed, "send")!.submit({ parts: ["Try rm"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const refused = await until(
			read.view,
			(now) => hasAssistantText(now, "Refused."),
			within("the refused answer", ctx),
		);
		const blocked = toolResultsOf(refused).find((result) => result.tool === "bash");
		assert.ok(blocked, "the refused bash call has a result");
		assert.equal(blocked.isError, true, "the refused command is an error result");
		assert.ok(blocked.text.includes("allowlist"), blocked.text);
		assert.equal(
			(await readFile(join(folder, "hello.txt"), "utf8")).includes("hello from the side"),
			true,
			"the refused rm did not run",
		);

		await withTicks(feed, "send")!.submit({ parts: ["Try cat"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const allowed = await until(
			read.view,
			(now) => hasAssistantText(now, "Read it."),
			within("the allowed answer", ctx),
		);
		const bashResults = toolResultsOf(allowed).filter((result) => result.tool === "bash");
		assert.equal(bashResults.length, 2, "both bash calls have results");
		const cat = bashResults[1]!;
		assert.equal(cat.isError, false, cat.text);
		assert.ok(cat.text.includes("hello from the side"), cat.text);
	});
});

it("keeps the side conversation out of the main one, shapes it separately, and sends the draft to main", async () => {
	const main = await mainConversation();

	// The main conversation: the person says Hi, the agent answers (first scripted answer).
	let mainCount: number;
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: ["Hi"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const read = withTicks(feed, "read")!;
		const view = await until(
			read.view,
			(now) => hasAssistantText(now, "Main answer."),
			within("the main answer", ctx),
		);
		mainCount = entriesOf(view).length;
	});

	// Open a side conversation and ask a question (second scripted answer).
	const btw = await asOwner(async (ctx) => {
		const space = await ctx.get(Space, { session });
		return (await withTicks(space, "send")!.open({}, ctx)).conversation;
	});
	assert.notEqual(btw, main);

	let btwCountAfterAnswer: number;
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: btw });
		const read = withTicks(feed, "read")!;
		const forked = await until(read.view, (now) => now !== null, within("the side view", ctx));
		assert.ok(containsText(forked, "Hi"), "the side conversation starts from the main conversation's context");
		const sideAgent = (forked as ConversationView).docs["pi.agent"] as { tools?: string[]; instructions?: string };
		assert.ok(sideAgent.tools?.includes("read"), "read is given");
		assert.ok(sideAgent.tools?.includes("bash"), "bash is given, gated by the side bash guard");
		assert.ok(sideAgent.tools?.includes("pi__docs__tools__read"), "read-only Pi tools are given");
		assert.equal(sideAgent.instructions, SIDE_INSTRUCTIONS, "the side instructions are the side space's own");
		for (const forbidden of ["write", "edit", "handoff", "pi__things__workspace__remove"])
			assert.equal(sideAgent.tools?.includes(forbidden), false, `${forbidden} is not given`);
		await withTicks(feed, "send")!.submit(
			{ parts: ["Why does the build fail?"], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		);
		const view = await until(
			read.view,
			(now) => hasAssistantText(now, "Because the cache is stale."),
			within("the side answer", ctx),
		);
		btwCountAfterAnswer = entriesOf(view).length;
	});

	// The main conversation stayed as it was.
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		const page = await read.entries({ order: "ascending", limit: 100 }, ctx);
		assert.equal(page.items.length, mainCount, "the side question and answer never enter the main transcript");
		assert.equal(
			page.items.some((entry) => JSON.stringify(entry).includes("Why does the build fail?")),
			false,
		);
	});

	// The raw draft is the side conversation's own text.
	const raw = await asOwner(async (ctx) => {
		const space = await ctx.get(Space, { session });
		return (await withTicks(space, "send")!.raw({ conversation: btw }, ctx)).text;
	});
	assert.ok(raw.includes("Why does the build fail?"));
	assert.ok(raw.includes("Because the cache is stale."));

	// Shape into one message: a separate hidden conversation, with the third scripted answer.
	const shaped = await asOwner(async (ctx) => {
		const space = await ctx.get(Space, { session });
		return (
			await withTicks(space, "send")!.shape(
				{ conversation: btw, perspective: "decision", note: "I will pin the cache key." },
				ctx,
			)
		).conversation;
	});
	assert.notEqual(shaped, btw);
	assert.notEqual(shaped, main);
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: shaped });
		const read = withTicks(feed, "read")!;
		const view = await until(
			read.view,
			(now) => hasAssistantText(now, "Main answer."),
			within("the shaped message", ctx),
		);
		// The hidden shaping conversation carries the shaping prompt and the person's own view, not the side
		// conversation itself.
		const prompt = entriesOf(view)
			.map((entry) => JSON.stringify(entry.model ?? null))
			.join("\n");
		assert.ok(prompt.includes("Shape the side conversation"));
		assert.ok(prompt.includes("I will pin the cache key."));
		const shaperAgent = (view as ConversationView).docs["pi.agent"] as {
			tools?: string[];
			extensions?: string[];
		};
		assert.deepEqual(shaperAgent.tools, [], "the shaping conversation has no tools");
		assert.deepEqual(shaperAgent.extensions, [], "the shaping conversation has no session prompt sections");
	});

	// The side conversation's transcript never saw the shaping prompt or its answer.
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: btw });
		const read = withTicks(feed, "read")!;
		const page = await read.entries({ order: "ascending", limit: 100 }, ctx);
		assert.equal(page.items.length, btwCountAfterAnswer);
		assert.equal(
			page.items.some((entry) => JSON.stringify(entry).includes("Shape the side conversation")),
			false,
		);
	});

	// Send the shaped draft to the main conversation as the person's message (fourth scripted answer).
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit(
			{
				parts: ["I will pin the cache key and watch the build."],
				whenBusy: "followUp",
				requestId: uuidv7(),
			},
			ctx,
		);
		const read = withTicks(feed, "read")!;
		const view = await until(
			read.view,
			(now) => hasAssistantText(now, "Because the cache is stale."),
			within("the main reply", ctx),
		);
		assert.ok(containsText(view, "I will pin the cache key and watch the build."));
	});
});
