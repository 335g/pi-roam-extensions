// The Summary worker contract end to end on a real test server: `comments` lists the main conversation's comments
// (AI answers and people's inputs and chat messages) newest first; `find` resolves a comment from selected text or
// the newest comment; `summarize` starts a hidden, tool-less summary conversation covering the start comment through
// the newest one with every speaker labelled, without touching the main transcript.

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
	ChatEntry,
	type SessionSummary,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { SUMMARIZER_INSTRUCTIONS } from "../comments.ts";
import { Summary, type SummaryComment, type SummaryMine } from "../contract.ts";
import { SummaryWorking } from "../own.ts";
import { anchorOfComment } from "../state.ts";
import { assistantTextOf } from "../view.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const SUMMARY = "# Summary\nAnn wants a REST API and Bob wants GraphQL too.";
const FIRST_ANSWER = "Sure, I will do that.";
const ANN_FIRST = "Hi, I am Ann. I want the new API to be REST.";
const BOB_CHAT = "Bob here: let's keep GraphQL too.";
const BOB_INPUT = "Can we support both?";

let t: TestServer;
let folder: FolderPath;
let owner: PagePerson;
let ann: PagePerson;
let bob: PagePerson;
let home: WorkspaceId;
let session: SessionId;

async function setUpHome(
	things: Reference<typeof Things>,
	{ owner: personId, folder: work }: { owner: PersonId; folder: FolderPath },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<WorkspaceId> {
	const pi = await things.pi({}, ctx);
	const { workspace: made } = await makeWorkspace(
		things,
		Project,
		{ workspace: pi, name: "Home", input: { folder: work }, by: { kind: "person", person: personId } },
		ctx,
	);
	return made;
}

async function startSession(
	things: Reference<typeof Things>,
	{ workspace, owner: personId, model }: { workspace: WorkspaceId; owner: PersonId; model: ModelChoice },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<SessionId> {
	const { workspace: made } = await makeWorkspace(
		things,
		SessionWorkspace,
		{ workspace, name: "Errands", input: { model }, by: { kind: "person", person: personId } },
		ctx,
	);
	return sessionOf(made);
}

/** Runs `fn` on a client host signed in as `who`. */
async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

beforeEach(async () => {
	folder = ids.folder(await mkdtemp(join(tmpdir(), "pi-roam-summary-")));
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	home = await t.host.root(
		async (ctx) => setUpHome(await ctx.get(Things, {}), { owner: owner.person, folder }, ctx),
		context,
	);
	// The faux model picks its answer by the number of assistant messages in the conversation: a fresh hidden
	// summary conversation starts at [0] (SUMMARY). The main conversation's first answer is therefore also [0]; its
	// second answer is [1] (FIRST_ANSWER).
	const provider = await testModelProvider(
		t,
		{ workspace: home, by: owner, script: [SUMMARY, FIRST_ANSWER] },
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
	ann = await person(t, { name: "Ann", in: [home], role: "participant" }, context);
	bob = await person(t, { name: "Bob", in: [home], role: "participant" }, context);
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
	return as(owner, async (ctx) => {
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

/** All text the view's user messages carry (the prompts the hidden conversations received, newlines intact). */
function promptTextOf(view: unknown): string {
	const texts: string[] = [];
	for (const entry of entriesOf(view)) {
		for (const message of entry.model ?? []) {
			if ((message as { readonly role?: unknown }).role !== "user") continue;
			const content = (message as { readonly content?: unknown }).content;
			if (typeof content === "string") texts.push(content);
			else if (Array.isArray(content)) {
				for (const part of content) {
					if (
						typeof part === "object" &&
						part !== null &&
						(part as { readonly type?: unknown }).type === "text" &&
						typeof (part as { readonly text?: unknown }).text === "string"
					)
						texts.push((part as { readonly text: string }).text);
				}
			}
		}
	}
	return texts.join("\n");
}

/** The comments the main conversation holds after the scripted turns below. */
async function buildConversation(main: ConversationKey): Promise<void> {
	// Ann sends a message to the agent; the main agent answers (script[0]).
	await as(ann, async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		await withTicks(feed, "send")!.submit({ parts: [ANN_FIRST], whenBusy: "steer", requestId: uuidv7() }, ctx);
		await until(read.view, (now) => hasAssistantText(now, SUMMARY), within("the first main answer", ctx));
	});
	// Bob writes to the people in the session (chat mode: a chat entry, no run).
	await as(bob, async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit(
			{ parts: [BOB_CHAT], whenBusy: "steer", to: "people", requestId: uuidv7() },
			ctx,
		);
		const read = withTicks(feed, "read")!;
		await until(
			read.view,
			(now) => entriesOf(now).some((entry) => entry.kind === ChatEntry.kind),
			within("Bob's chat message", ctx),
		);
	});
	// Bob then sends to the agent; the main agent answers again (script[1]).
	await as(bob, async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		await withTicks(feed, "send")!.submit({ parts: [BOB_INPUT], whenBusy: "steer", requestId: uuidv7() }, ctx);
		await until(read.view, (now) => hasAssistantText(now, FIRST_ANSWER), within("the second main answer", ctx));
	});
}

async function commentsOfMain(args: { limit?: number; before?: number }): Promise<readonly SummaryComment[]> {
	return as(owner, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "read")!.comments(args, ctx);
	});
}

/** `who`'s own summary state once `ready` holds (read alone: every person let in on the session has it). */
async function mineAs(who: PagePerson, ready: (mine: SummaryMine) => boolean = () => true): Promise<SummaryMine> {
	return as(who, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		const read = withTicks(control, "read")!;
		return until(read.mine, ready, within("the summary state", ctx));
	});
}

it("lists comments, finds one by text, and summarizes from a start comment in a hidden conversation", async () => {
	const main = await mainConversation();
	await buildConversation(main);

	// The comment list: the conversation's order (oldest first, newest last), AI answers and both people's messages,
	// each speaker labelled.
	const listed = await commentsOfMain({ limit: 20 });
	assert.equal(listed.length, 5);
	assert.deepEqual(
		listed.map((comment) => ({ speaker: comment.speaker, kind: comment.kind })),
		[
			{ speaker: "Ann", kind: "person" },
			{ speaker: "Agent (AI)", kind: "ai" },
			{ speaker: "Bob", kind: "person" },
			{ speaker: "Bob", kind: "person" },
			{ speaker: "Agent (AI)", kind: "ai" },
		],
	);
	assert.ok(listed[0]?.excerpt.includes("I am Ann"));
	assert.ok(listed[2]?.excerpt.includes("GraphQL"));
	assert.ok(listed[3]?.excerpt.includes("support both"));
	const newestTwo = await commentsOfMain({ limit: 2 });
	assert.deepEqual(
		newestTwo.map((comment) => comment.speaker),
		["Bob", "Agent (AI)"],
	);
	const older = await commentsOfMain({ limit: 10, before: listed[2]!.entry });
	assert.deepEqual(
		older.map((comment) => comment.speaker),
		["Ann", "Agent (AI)"],
	);

	// Finding by selected text: Bob's chat message; the latest comment when no text is given; refusals otherwise.
	const byText = await as(owner, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "read")!.find({ text: "GraphQL" }, ctx);
	});
	assert.equal(byText.entry, listed[2]!.entry);
	const newest = await as(owner, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "read")!.find({}, ctx);
	});
	assert.equal(newest.entry, listed.at(-1)!.entry);
	await assert.rejects(
		() =>
			as(owner, async (ctx) => {
				const control = await ctx.get(Summary, { session });
				return withTicks(control, "read")!.find({ text: "no such words anywhere" }, ctx);
			}),
		(error: unknown) => String(error).includes("not in any comment"),
	);

	// Summarize from the second comment (the agent's first answer) through the newest comment: the caller's own
	// start comment and summary are kept from then on.
	const before = await as(owner, async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		return (await read.entries({ order: "ascending", limit: 100 }, ctx)).items.length;
	});
	const start = listed[1]!;
	const started = await as(owner, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "send")!.summarize({ anchor: start.entry }, ctx);
	});
	assert.notEqual(started.conversation, main);
	assert.equal(started.anchor.entry, start.entry);
	assert.equal(started.anchor.speaker, "Agent (AI)");
	assert.equal(started.through, listed.at(-1)!.entry);
	assert.equal(started.count, 4);
	const ownerState = await mineAs(owner, (value) => value.summary?.conversation === started.conversation);
	assert.deepEqual(ownerState.anchor, anchorOfComment(start));
	assert.equal(ownerState.summary?.through, listed.at(-1)!.entry);
	// Another person's state is untouched.
	const annEmpty = await mineAs(ann);
	assert.deepEqual(annEmpty, { anchor: null, summary: null });

	// The hidden summary conversation: no tools, no session prompt sections, only the summary instructions and the
	// labelled comments from the start comment onward (Ann's earlier message is left out).
	let summaryAnswer: string | undefined;
	await as(owner, async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: started.conversation });
		const read = withTicks(feed, "read")!;
		const view = await until(
			read.view,
			(now) => now !== null && hasAssistantText(now, SUMMARY),
			within("the summary answer", ctx),
		);
		const assistant = entriesOf(view)
			.map((entry) => assistantTextOf(entry))
			.find((text) => text !== undefined);
		summaryAnswer = assistant;
		const agent = (view as ConversationView).docs["pi.agent"] as {
			tools?: string[];
			extensions?: string[];
			instructions?: string;
		};
		assert.deepEqual(agent.tools, [], "the summarizer has no tools");
		assert.deepEqual(agent.extensions, [], "the summarizer has no session prompt sections");
		assert.equal(agent.instructions, SUMMARIZER_INSTRUCTIONS);
		const prompt = promptTextOf(view);
		assert.ok(prompt.includes("[Agent (AI)]"), "the prompt labels the AI");
		assert.ok(prompt.includes("[Bob]"), "the prompt labels Bob");
		assert.ok(prompt.includes("GraphQL"), "Bob's chat message reached the summarizer");
		assert.ok(prompt.includes("Can we support both?"), "Bob's input reached the summarizer");
		assert.ok(prompt.includes(SUMMARY), "the start comment is the AI's answer");
		assert.ok(prompt.includes(FIRST_ANSWER), "the newest comment is covered");
		assert.equal(prompt.includes("I am Ann"), false, "comments before the start comment are left out");
	});
	assert.equal(summaryAnswer, SUMMARY);

	// The main transcript never saw the hidden summary conversation.
	await as(owner, async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		const read = withTicks(feed, "read")!;
		const page = await read.entries({ order: "ascending", limit: 100 }, ctx);
		assert.equal(page.items.length, before, "the hidden summary never enters the main transcript");
		assert.equal(
			page.items.some((entry) => JSON.stringify(entry).includes("<comments>")),
			false,
		);
	});

	// Summarizing again without an explicit anchor uses the caller's own tagged start (the agent's first answer).
	const again = await as(owner, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "send")!.summarize({}, ctx);
	});
	assert.equal(again.anchor.entry, start.entry);
	assert.equal(again.count, 4);
	assert.notEqual(again.conversation, started.conversation);
	const ownerAgain = await mineAs(owner, (value) => value.summary?.conversation === again.conversation);
	assert.equal(ownerAgain.anchor?.entry, start.entry);

	// Ann tags nothing: her summarize with no explicit anchor starts at the newest comment (one comment only) and
	// keeps it as her own start comment; the owner's state is untouched.
	const single = await as(ann, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "send")!.summarize({}, ctx);
	});
	assert.equal(single.anchor.entry, listed.at(-1)!.entry);
	assert.equal(single.count, 1);
	assert.notEqual(single.conversation, started.conversation);
	const annState = await mineAs(ann, (value) => value.summary?.conversation === single.conversation);
	assert.deepEqual(annState.anchor, anchorOfComment(listed.at(-1)!));
	await as(ann, async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: single.conversation });
		const read = withTicks(feed, "read")!;
		const view = await until(
			read.view,
			(now) => now !== null && hasAssistantText(now, SUMMARY),
			within("the newest-only summary answer", ctx),
		);
		const prompt = promptTextOf(view);
		assert.ok(prompt.includes(FIRST_ANSWER));
		assert.equal(prompt.includes("GraphQL"), false, "only the newest comment is covered");
	});
	const ownerKept = await mineAs(owner, (value) => value.summary !== null);
	assert.equal(ownerKept.anchor?.entry, start.entry);
	assert.equal(ownerKept.summary?.conversation, again.conversation);

	// Per person: Bob tags his own start comment in advance (no summary yet); the owner and Ann keep theirs.
	const bobAnchor = anchorOfComment(listed[2]!);
	const bobPinned = await as(bob, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "send")!.setAnchor({ anchor: bobAnchor }, ctx);
	});
	assert.deepEqual(bobPinned, { anchor: bobAnchor, summary: null });
	assert.equal((await mineAs(ann)).anchor?.entry, listed.at(-1)!.entry);
	assert.equal((await mineAs(owner)).anchor?.entry, start.entry);

	// Bob summarizes without an explicit anchor: his tagged comment (the chat message) is the start.
	const bobStarted = await as(bob, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "send")!.summarize({}, ctx);
	});
	assert.equal(bobStarted.anchor.entry, listed[2]!.entry);
	assert.equal(bobStarted.count, 3);
	const bobState = await mineAs(bob, (value) => value.summary?.conversation === bobStarted.conversation);
	assert.deepEqual(bobState.anchor, bobAnchor);

	// Tagging the same start comment again keeps its summary; tagging another drops it.
	const same = await as(bob, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "send")!.setAnchor({ anchor: bobAnchor }, ctx);
	});
	assert.equal(same.summary?.conversation, bobStarted.conversation);
	const moved = await as(bob, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "send")!.setAnchor({ anchor: anchorOfComment(listed[0]!) }, ctx);
	});
	assert.equal(moved.anchor?.entry, listed[0]!.entry);
	assert.equal(moved.summary, null);
	const cleared = await as(bob, async (ctx) => {
		const control = await ctx.get(Summary, { session });
		return withTicks(control, "send")!.setAnchor({ anchor: null }, ctx);
	});
	assert.deepEqual(cleared, { anchor: null, summary: null });
	assert.equal((await mineAs(ann)).anchor?.entry, listed.at(-1)!.entry);

	// An entry that is not a comment is refused as a start, and changes nothing.
	await assert.rejects(
		() =>
			as(owner, async (ctx) => {
				const control = await ctx.get(Summary, { session });
				return withTicks(control, "send")!.summarize({ anchor: 999_999 }, ctx);
			}),
		(error: unknown) => String(error).includes("no comment at the start"),
	);
	assert.equal((await mineAs(owner)).summary?.conversation, again.conversation);
});

it("marks the session row working while Summary extracts, then restores it", async () => {
	assert.equal((await sessionFacts())?.attention, "none");
	await t.host.root(async (ctx) => {
		const working = await ctx.get(SummaryWorking, { session });
		await working.set({ active: true }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "working");
	await t.host.root(async (ctx) => {
		const working = await ctx.get(SummaryWorking, { session });
		await working.set({ active: false }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "none");

	// A session whose own conversation is busy stays working after Summary stops.
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const [row] = await things.factsOf({ rows: [session] }, ctx);
		const current = row!.summary as SessionSummary | null;
		const summary: SessionSummary =
			current === null
				? { run: "idle", busy: 1, answeredAt: NO_TIME, main: "1" as ConversationKey }
				: { ...current, busy: 1 };
		await setRowFacts(things, SessionWorkspace, { row: session, summary }, ctx);
		const working = await ctx.get(SummaryWorking, { session });
		await working.set({ active: true }, ctx);
		await working.set({ active: false }, ctx);
	}, context);
	assert.equal((await sessionFacts())?.attention, "working");
});
