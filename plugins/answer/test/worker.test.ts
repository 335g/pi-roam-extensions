// The Answer worker contract end to end on a real test server: `extract` reads the newest finished assistant comment
// of the main conversation and starts a hidden, tool-less extraction conversation without touching the main
// transcript; the extracted questions parse, build a prompt from answers, and the prompt goes to the main conversation.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
import { Extraction } from "../contract.ts";
import { assistantTextOf } from "../conversation.ts";
import { EXTRACTOR_INSTRUCTIONS } from "../extraction.ts";
import { AnswerWorking } from "../own.ts";
import { buildPrompt, type ExtractedQuestion, parseExtractionResult } from "../questions.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const EXTRACTED: readonly ExtractedQuestion[] = [
	{
		question: "Should I proceed with the migration?",
		context: "The schema change drops one unused column.",
		options: ["Yes, proceed", "No, stop first"],
	},
	{
		question: "Which branch should I target?",
		options: ["main", "release/1.2"],
	},
];
const EXTRACTION_JSON = JSON.stringify({ questions: EXTRACTED });
const COMMENT =
	"I can proceed, but I need your answer first.\n\n1. Should I proceed with the migration?\n2. Which branch should I target?";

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
	folder = ids.folder(await mkdtemp(join(tmpdir(), "pi-roam-answer-")));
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
			// The faux model picks its answer by the number of assistant messages in the conversation: a fresh hidden
			// extraction conversation starts at [0] (the JSON result). The main conversation's first answer is therefore
			// also [0]; its second answer, the comment to extract from, is [1]; the reply after the prompt is [2].
			script: [EXTRACTION_JSON, COMMENT, "Got it."],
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

function containsText(view: unknown, text: string): boolean {
	return entriesOf(view).some((entry) =>
		(entry.model ?? []).some((message) => JSON.stringify(message.content).includes(text)),
	);
}

it("extracts questions into a hidden conversation and sends the composed prompt to main", async () => {
	const main = await mainConversation();

	// No assistant comment yet: extraction is refused with a clear reason.
	await assert.rejects(
		() =>
			asOwner(async (ctx) => {
				const control = await ctx.get(Extraction, { session });
				return withTicks(control, "send")!.extract({}, ctx);
			}),
		(error: unknown) => String(error).includes("no assistant comment"),
	);

	// The main conversation: two turns, so its newest finished comment is the second scripted answer.
	let mainCount: number;
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		await withTicks(feed, "send")!.submit({ parts: ["Hi"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		await until(read.view, (now) => hasAssistantText(now, EXTRACTION_JSON), within("the first main answer", ctx));
		await withTicks(feed, "send")!.submit(
			{ parts: ["Please ask me before proceeding."], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		);
		const view = await until(read.view, (now) => hasAssistantText(now, COMMENT), within("the main comment", ctx));
		mainCount = entriesOf(view).length;
	});

	// Extract: a hidden conversation, not the main one; with no index it picks the newest comment.
	const extracted = await asOwner(async (ctx) => {
		const control = await ctx.get(Extraction, { session });
		return withTicks(control, "send")!.extract({}, ctx);
	});
	const extractor = extracted.conversation;
	assert.notEqual(extractor, main);
	assert.ok(extracted.excerpt.includes("I can proceed, but I need your answer first."));

	let extractorCount = 0;
	let extractorAnswer: string | undefined;
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: extractor });
		const read = withTicks(feed, "read")!;
		const view = await until(
			read.view,
			(now) => now !== null && hasAssistantText(now, EXTRACTION_JSON),
			within("the extraction answer", ctx),
		);
		extractorCount = entriesOf(view).length;
		extractorAnswer = entriesOf(view)
			.map((entry) => assistantTextOf(entry))
			.find((text) => text !== undefined);
		// The hidden conversation has no tools, no session prompt sections and the extraction instructions only.
		const agent = (view as ConversationView).docs["pi.agent"] as {
			tools?: string[];
			extensions?: string[];
			instructions?: string;
		};
		assert.deepEqual(agent.tools, [], "the extractor has no tools");
		assert.deepEqual(agent.extensions, [], "the extractor has no session prompt sections");
		assert.equal(agent.instructions, EXTRACTOR_INSTRUCTIONS);
		// It received the comment to extract from, not the system prompt of the session.
		const prompt = entriesOf(view)
			.map((entry) => JSON.stringify(entry.model ?? null))
			.join("\n");
		assert.ok(
			prompt.includes("I can proceed, but I need your answer first."),
			"the main comment reached the extractor",
		);
		assert.ok(prompt.includes("<assistant_comment>"), "the prompt wraps the comment");
	});

	// The main transcript never saw the extraction conversation.
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		const page = await read.entries({ order: "ascending", limit: 100 }, ctx);
		assert.equal(page.items.length, mainCount, "the hidden extraction never enters the main transcript");
		assert.equal(
			page.items.some((entry) => JSON.stringify(entry).includes("<assistant_comment>")),
			false,
		);
	});

	// Target list and older-comment selection: only fetched on demand, newest first, with the chosen index answered.
	const listed = await asOwner(async (ctx) => {
		const control = await ctx.get(Extraction, { session });
		return withTicks(control, "send")!.targets({ limit: 10 }, ctx);
	});
	assert.equal(listed.length, 2);
	assert.equal(listed[0]?.index, 0);
	assert.ok(listed[0]?.excerpt.includes("I can proceed, but I need your answer first."));
	assert.equal(listed[1]?.index, 1);
	assert.ok(listed[1]?.excerpt.includes('"questions"'));
	const older = await asOwner(async (ctx) => {
		const control = await ctx.get(Extraction, { session });
		return withTicks(control, "send")!.extract({ index: 1 }, ctx);
	});
	assert.notEqual(older.conversation, extractor);
	assert.notEqual(older.conversation, main);
	assert.ok(older.excerpt.includes('"questions"'));
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: older.conversation });
		const read = withTicks(feed, "read")!;
		await until(
			read.view,
			(now) => now !== null && hasAssistantText(now, EXTRACTION_JSON),
			within("the older extraction answer", ctx),
		);
	});
	await assert.rejects(
		() =>
			asOwner(async (ctx) => {
				const control = await ctx.get(Extraction, { session });
				return withTicks(control, "send")!.extract({ index: 5 }, ctx);
			}),
		(error: unknown) => String(error).includes("no assistant comment 6 back"),
	);

	// The extractor's answer parses and the answers build one prompt for the main conversation.
	const parsed = parseExtractionResult(extractorAnswer ?? "");
	assert.deepEqual(parsed, { questions: EXTRACTED });
	const prompt = buildPrompt(parsed?.questions ?? [], ["Yes, proceed", "release/1.2"], "After the tests pass.", {
		intro: "I answered your questions as follows:",
		context: "Context",
		answer: "Answer",
		notes: "Notes",
	});
	assert.ok(prompt.includes("Answer: Yes, proceed"));
	assert.ok(prompt.includes("Answer: release/1.2"));
	assert.ok(prompt.endsWith("### Notes\nAfter the tests pass."));

	// Sending it to main starts the next turn and the main agent reads it (third scripted answer).
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: [prompt], whenBusy: "followUp", requestId: uuidv7() }, ctx);
		const read = withTicks(feed, "read")!;
		const view = await until(read.view, (now) => hasAssistantText(now, "Got it."), within("the main reply", ctx));
		assert.ok(containsText(view, "Yes, proceed"));
		assert.ok(containsText(view, "After the tests pass."));
	});

	assert.ok(extractorCount >= 2, "the extractor conversation kept its prompt and answer");
});

it("marks the session row working while Answer extracts, then restores it", async () => {
	assert.equal((await sessionFacts())?.attention, "none");
	await t.host.root(async (ctx) => {
		const working = await ctx.get(AnswerWorking, { session });
		await working.set({ active: true }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "working");
	await t.host.root(async (ctx) => {
		const working = await ctx.get(AnswerWorking, { session });
		await working.set({ active: false }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "none");

	// A session whose own conversation is busy stays working after Answer stops.
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const [row] = await things.factsOf({ rows: [session] }, ctx);
		const current = row!.summary as SessionSummary | null;
		const summary: SessionSummary =
			current === null
				? { run: "idle", busy: 1, answeredAt: NO_TIME, main: "1" as ConversationKey }
				: { ...current, busy: 1 };
		await setRowFacts(things, SessionWorkspace, { row: session, summary }, ctx);
		const working = await ctx.get(AnswerWorking, { session });
		await working.set({ active: true }, ctx);
		await working.set({ active: false }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "working");

	// Restore the row to idle before the extraction test below.
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const [row] = await things.factsOf({ rows: [session] }, ctx);
		const summary = { ...(row!.summary as SessionSummary), busy: 0 };
		await setRowFacts(things, SessionWorkspace, { row: session, summary, attention: "none" }, ctx);
	}, context);

	const main = await mainConversation();
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		await withTicks(feed, "send")!.submit({ parts: ["Hi"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		await until(read.view, (now) => hasAssistantText(now, EXTRACTION_JSON), within("the first main answer", ctx));
		await withTicks(feed, "send")!.submit(
			{ parts: ["Please ask me before proceeding."], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		);
		await until(read.view, (now) => hasAssistantText(now, COMMENT), within("the main comment", ctx));
	});
	for (let at = 0; at < 200; at++) {
		if ((await sessionFacts())?.attention === "none") break;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	assert.equal((await sessionFacts())?.attention, "none", "the row was idle before the extraction");

	// Left working as the extraction begins would leave it (only the worker's end report puts it back): the
	// before-request begin and the run-end hook together restore the row once the extraction ends.
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		await setRowFacts(things, SessionWorkspace, { row: session, attention: "working" }, ctx);
	}, context);
	const extracted = await asOwner(async (ctx) => {
		const control = await ctx.get(Extraction, { session });
		return withTicks(control, "send")!.extract({}, ctx);
	});
	await asOwner(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: extracted.conversation });
		const read = withTicks(feed, "read")!;
		await until(
			read.view,
			(now) => now !== null && hasAssistantText(now, EXTRACTION_JSON),
			within("the extraction answer", ctx),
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
	assert.equal(idle, true, "the session row went idle after the extraction ended");
});
