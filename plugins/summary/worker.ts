// The plugin on a session's worker: the summary control (`g335g.summary.summary`). Each person of the session has
// their own start comment and summary conversation, kept in the session's `SummaryDoc` (a Session-scoped document) and
// exposed on the remote as `mine` for the calling person only. `comments` lists the main conversation's recent
// comments (AI answers, people's messages and chat messages, other senders) for the picker; `find` resolves a comment
// from selected text or the newest comment; `setAnchor` tags the caller's start comment in advance (or clears it);
// `summarize` reads the comments from a start comment — the one given, else the caller's tagged one, else the newest —
// through the newest one and starts a private, ownerless conversation with no tools and no session prompt sections
// whose one job is to return their summary as Markdown, keeping every speaker apart. While such a hidden conversation
// works, the session row's attention is reported to the server (`SummaryWorking`), so the session list shows its
// working mark (spinner). None of the hidden conversations is registered on the session's agent thing, so session
// lists, reports and the main transcript never carry them.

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
	type Conversation,
	type ConversationId,
	defineExtension,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	LiveDoc,
	type Observation,
	type Observer,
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
import {
	buildSummaryPrompt,
	type Comment,
	commentByText,
	excerptOf,
	labelComments,
	type RawComment,
	rawCommentOf,
	SUMMARIZER_INSTRUCTIONS,
} from "./comments.ts";
import { Summary, type SummaryComment, type SummaryMine, type SummaryStarted } from "./contract.ts";
import { SummaryWorking } from "./own.ts";
import { summaryPlugin } from "./plugin.ts";
import { mineOf, Store, SummaryDoc, type SummaryStore, sameMine } from "./store.ts";

/** How many entries one read of the conversation asks for (Durable's own page size). */
const PAGE = 100;
/** How many comments one scan reads at most (the picker's and `find`'s bounded lookback). */
const SCAN_COMMENTS = 300;
/** How many entries one scan reads at most (the picker's and `find`'s bounded lookback). */
const SCAN_ENTRIES = 5_000;
/** How many pages one summary walks at most (entries from the start comment onward). */
const SUMMARY_PAGES = 500;

/** One cursor of Durable's entry pages, as `Conversation.entries` hands it back. */
type EntryCursor = Parameters<Conversation["entries"]>[2];

export default defineFacet((host) => {
	const work = new SummaryActivity();
	// Reports a hidden summary run: begun before its first request, ended at the run's end (also one started before a
	// facet reload or a worker restart).
	const hiddenRuns = defineExtension({
		name: summaryPlugin.id("hidden-runs"),
		hooks: [
			hook(GenerationTask, {
				beforeRequest: async (_request, api, context) => {
					const agent = await api.agent(context);
					if (isSummaryInstructions(agent.instructions)) work.begin(api.conversationId);
					return undefined;
				},
				onRunEnd: async (_end, api, context) => {
					const state = await api.snapshot(AgentDoc, api.conversationId, context);
					if (isSummaryInstructions(state?.instructions)) work.end(api.conversationId);
				},
			}),
		],
	});
	// The session's row attention the Summary work drives, on the server.
	contribute(host, summaryPlugin.id("activity"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		const harness = self.registry(SessionHarness);
		const busy = self.writable(0);
		// A report on its way keeps the worker up (an idle stop would drop the call and leave the row working).
		self.contribute(
			WorkerBusy,
			self.derive([busy], ([count]) => count),
		);
		work.link(self.get(SummaryWorking, { session }), {
			begin: () => busy.set(busy.value + 1),
			end: () => busy.set(Math.max(0, busy.value - 1)),
		});
		self.contribute(HarnessPlugins, [hiddenRuns]);
		self.onLive(async (ctx) => {
			const open = (await until(harness, (value) => value !== undefined, ctx))!;
			// Summary conversations still running from before a reload or restart, then report the state now.
			await work.recover(open, ctx);
			await untilAborted(ctx);
		});
	});
	// One follower of the session's Summary document, shared by every person's Summary view.
	host.serve(Store, (_params, self) => {
		const harness = self.registry(SessionHarness);
		const value = self.follow(harness, async (open: OpenHarness, observer: Observer<Readonly<SummaryStore>>, ctx) =>
			observeSummaryStore(open, observer, ctx),
		);
		return { value };
	});
	host.serve(
		Summary,
		(_params, principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const person = principal?.kind === "person" ? principal.person : undefined;
			const stored = self.get(Store, {});
			// The caller's own row of the session's document: another person's change keeps this person's value.
			const mine = () => {
				let shown: SummaryMine | undefined;
				return self.derive([stored.value], ([value]) => {
					const next = mineOf(value as Readonly<SummaryStore> | undefined, person);
					if (shown !== undefined && sameMine(shown, next)) return shown;
					shown = next;
					return next;
				});
			};
			const ready = async (ctx: Context): Promise<{ open: OpenHarness; settings: KnownSettings }> => {
				const open = (await until(harness, (value) => value !== undefined, ctx))!;
				await open.ready(ctx);
				const now = settings.value;
				if (now === undefined || now === null || now.known !== true) {
					throw invalid("args", "summary: the session has no main conversation");
				}
				if (now.ended) throw forbidden("summary: the session's work ended");
				return { open, settings: now };
			};
			return {
				mine,
				comments: async ({ limit, before }, ctx) => {
					const prepared = await ready(ctx);
					return listComments(await mainConversation(prepared, ctx), limit ?? 30, before, ctx);
				},
				find: async ({ text }, ctx) => {
					const prepared = await ready(ctx);
					return findComment(await mainConversation(prepared, ctx), text, ctx);
				},
				setAnchor: async ({ anchor }, ctx) => {
					if (person === undefined) throw forbidden("summary: only a person has a start comment");
					const prepared = await ready(ctx);
					let row: SummaryMine = { anchor: null, summary: null };
					await prepared.open.durable.commit(async (tx) => {
						const doc = await tx.doc(SummaryDoc);
						const current = Object.hasOwn(doc.users, person) ? doc.users[person] : undefined;
						const existing = current?.summary ?? null;
						// The same start keeps its summary; another (or none) drops it. Copy the fields out of the draft, so
						// the value answered after the commit holds no settled overlay.
						const keep = anchor !== null && existing !== null && existing.anchor === anchor.entry;
						row = {
							anchor:
								anchor === null
									? null
									: { entry: anchor.entry, speaker: anchor.speaker, excerpt: anchor.excerpt },
							summary:
								keep && existing !== null
									? {
											conversation: existing.conversation,
											anchor: existing.anchor,
											through: existing.through,
										}
									: null,
						};
						doc.users[person] = row;
					}, ctx);
					return row;
				},
				summarize: async ({ anchor }, ctx) => {
					if (person === undefined) throw forbidden("summary: only a person summarizes");
					const prepared = await ready(ctx);
					const main = await mainConversation(prepared, ctx);
					// The start: the one given, else the caller's own tagged one, else the newest comment.
					let from = anchor;
					if (from === undefined) {
						const doc = await prepared.open.durable.snapshot(SummaryDoc, ctx);
						from = mineOf(doc, person).anchor?.entry;
					}
					const started = await summarizeFrom(prepared, main, from, work, ctx);
					const row: SummaryMine = {
						anchor: {
							entry: started.anchor.entry,
							speaker: started.anchor.speaker,
							excerpt: started.anchor.excerpt,
						},
						summary: {
							conversation: started.conversation,
							anchor: started.anchor.entry,
							through: started.through,
						},
					};
					await prepared.open.durable.commit(async (tx) => {
						const doc = await tx.doc(SummaryDoc);
						doc.users[person] = row;
					}, ctx);
					return started;
				},
			};
		},
		{ admit: admitBySessionAccess(Summary) },
	);
});

/**
 * Observes the session's `SummaryDoc` with `observer`, making the document first when the session has none yet:
 * Durable observes only a document that is there.
 */
async function observeSummaryStore(
	open: OpenHarness,
	observer: Observer<Readonly<SummaryStore>>,
	ctx: Context,
): Promise<Observation<Readonly<SummaryStore>>> {
	const observed = await open.durable.observeDoc(SummaryDoc, observer, ctx);
	if (observed !== undefined) return observed;
	await open.durable.commit(async (tx) => {
		await tx.doc(SummaryDoc);
	}, ctx);
	return (await open.durable.observeDoc(SummaryDoc, observer, ctx))!;
}

type Ready = { open: OpenHarness; settings: KnownSettings };

/** The session's main conversation, or an error when the session has none. */
async function mainConversation({ open, settings }: Ready, ctx: Context): Promise<Conversation> {
	const main = await open.durable.conversation(conversationId(settings.main), ctx);
	if (main === undefined) throw invalid("args", "summary: the session has no main conversation");
	return main;
}

/** One comment as the contract answers it. */
function shownComment(comment: Comment): SummaryComment {
	return {
		entry: comment.entry,
		speaker: comment.speaker,
		kind: comment.kind,
		excerpt: excerptOf(comment.text),
	};
}

/**
 * Scans `conversation`'s entries newest first (older than `before` when given), up to `SCAN_COMMENTS` comments and
 * `SCAN_ENTRIES` entries, and answers the comments found in chronological order with their speaker labels.
 */
async function scanCommentsDescending(
	conversation: Conversation,
	before: number | undefined,
	ctx: Context,
): Promise<Comment[]> {
	const raw: RawComment[] = [];
	let cursor: EntryCursor | undefined;
	let scanned = 0;
	for (let pages = 0; pages < Math.ceil(SCAN_ENTRIES / PAGE) && scanned < SCAN_ENTRIES; pages++) {
		const page = await conversation.entries(
			{
				order: "descending",
				...(before === undefined ? {} : { maxEntryId: (before - 1) as EntryId }),
			},
			PAGE,
			cursor,
			ctx,
		);
		for (const entry of page.items) {
			scanned++;
			const comment = rawCommentOf(entry as EntryRecord);
			if (comment !== undefined) raw.push(comment);
			if (raw.length >= SCAN_COMMENTS) break;
		}
		if (raw.length >= SCAN_COMMENTS || page.next === undefined) break;
		cursor = page.next;
	}
	return labelComments(raw.reverse());
}

/**
 * Lists up to `limit` recent comments of the main conversation in the conversation's order (oldest first, newest
 * last, like the transcript); `before` lists those older than that entry.
 */
async function listComments(
	conversation: Conversation,
	limit: number,
	before: number | undefined,
	ctx: Context,
): Promise<SummaryComment[]> {
	const comments = await scanCommentsDescending(conversation, before, ctx);
	return comments.slice(-limit).map(shownComment);
}

/** Finds the comment containing `text` (the newest match), or the newest comment when no text is given. */
async function findComment(
	conversation: Conversation,
	text: string | undefined,
	ctx: Context,
): Promise<SummaryComment> {
	const comments = await scanCommentsDescending(conversation, undefined, ctx);
	if (text === undefined || text.trim() === "") {
		const newest = comments.at(-1);
		if (newest === undefined) throw invalid("args", "summary: there are no comments yet");
		return shownComment(newest);
	}
	const found = commentByText(comments, text);
	if (found === undefined) throw invalid("args", "summary: the selected text is not in any comment");
	return shownComment(found);
}

/**
 * Reads the main conversation's comments from `anchor` (default: the newest comment) through the newest comment and
 * starts a hidden summary conversation for them.
 */
async function summarizeFrom(
	ready: Ready,
	main: Conversation,
	anchor: number | undefined,
	work: SummaryActivity,
	ctx: Context,
): Promise<SummaryStarted> {
	let from = anchor;
	if (from === undefined) {
		const newest = (await scanCommentsDescending(main, undefined, ctx)).at(-1);
		if (newest === undefined) throw invalid("args", "summary: there are no comments to summarize yet");
		from = newest.entry;
	}
	const comments = await commentsFrom(main, from, ctx);
	const start = comments.findIndex((comment) => comment.entry === from);
	if (start === -1) {
		throw invalid(
			"args",
			anchor === undefined ? "summary: there are no comments yet" : "summary: there is no comment at the start",
		);
	}
	const covered = comments.slice(start);
	const first = covered[0]!;
	const last = covered.at(-1)!;
	const summarizer = await ready.open.durable.createConversation(
		{
			ownership: { kind: "ownerless" },
			// No tools and no prompt sections of the session: the summary instructions are all it reads.
			agent: { tools: [], extensions: [], instructions: SUMMARIZER_INSTRUCTIONS },
		},
		ctx,
	);
	// Counted from the submit on; the summarizer run's end (the hook) or a failed submit ends it.
	work.begin(summarizer.id);
	try {
		await ready.open.submit(
			conversationKey(summarizer.id),
			{
				text: buildSummaryPrompt(covered),
				requestId: `summary:${uuidv7()}`,
				author: { kind: "plugin", plugin: summaryPlugin.name, name: "Summary" },
				whenBusy: "followUp",
			},
			ctx,
		);
	} catch (error) {
		work.end(summarizer.id);
		throw error;
	}
	return {
		conversation: conversationKey(summarizer.id) as ConversationKey,
		anchor: shownComment(first),
		through: last.entry,
		count: covered.length,
	};
}

/** The main conversation's comments from `anchor` (inclusive) through its newest entry, in chronological order. */
async function commentsFrom(conversation: Conversation, anchor: number, ctx: Context): Promise<Comment[]> {
	const raw: RawComment[] = [];
	let cursor: EntryCursor | undefined;
	for (let pages = 0; pages < SUMMARY_PAGES; pages++) {
		const page = await conversation.entries({ order: "ascending", minEntryId: anchor as EntryId }, PAGE, cursor, ctx);
		for (const entry of page.items) {
			const comment = rawCommentOf(entry as EntryRecord);
			if (comment !== undefined) raw.push(comment);
		}
		if (page.next === undefined) break;
		cursor = page.next;
	}
	return labelComments(raw);
}

/** Whether `instructions` is a hidden summary conversation of this plugin's. */
function isSummaryInstructions(instructions: string | undefined): boolean {
	return instructions === SUMMARIZER_INSTRUCTIONS;
}

/** How an activity report in flight keeps the worker up (`WorkerBusy`). */
type Pending = { begin(): void; end(): void };

/**
 * The session's Summary work as the session row's facts see it: which hidden summary conversations run now, told to
 * the server (`SummaryWorking`) whenever that changes. Reports are serialized: the last state goes after the one in
 * flight, so the server never sees an older state last.
 */
class SummaryActivity {
	#server: Reference<typeof SummaryWorking> | undefined;
	#pending: Pending | undefined;
	readonly #working = new Set<ConversationId>();
	/** What the server answered last (`undefined`: nothing yet this facet). */
	#reported: boolean | undefined;
	/** Whether the first scan (`recover`) ran: before it, the state is not reported (it would misname a running one). */
	#ready = false;
	#sending = false;
	#dirty = false;

	/** The session's server object (`SummaryWorking`), held once the worker's facet starts. */
	link(server: Reference<typeof SummaryWorking>, pending: Pending): void {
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
				if (isSummaryInstructions(state?.instructions)) this.#working.add(id);
			}
		} catch (error) {
			if (!open.closing)
				reportError("summary: the running summary conversations were not read", error, BACKGROUND_CONTEXT);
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
					reportError("summary: the session's row attention was not set", error, BACKGROUND_CONTEXT);
				} finally {
					pending?.end();
				}
			}
		} finally {
			this.#sending = false;
		}
	}
}
