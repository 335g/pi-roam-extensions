// The autocommit plugin on a session's worker: the settings thing's harness part (hooks on the agent's tools and runs,
// and the two durable tasks that do the git work), and the manual "Organise checkpoint commits" command's remote.
//
// - `SettingsKind` (an `override` kind; the nearest held applies): while a thing is held its hooks are installed. The
//   hooks read the live values at each call, so flipping Auto-commit or editing the settings takes effect at the next
//   round without reinstalling anything.
// - `ToolTask.beforeTool`: blocks `git commit` and `git reset --hard` while enabled; a `git push` reorganises the
//   pending checkpoints first and is blocked when that fails.
// - `GenerationTask.afterTools`: after a round of tools, asks for `CheckpointTask`, which commits the working tree as a
//   checkpoint (`wip(checkpoint): ...`, with a `Checkpoint-Session` trailer) and reorganises when enough checkpoints
//   have piled up (the backstop for a run that never ends).
// - `GenerationTask.afterRun`: asks for `ReorganiseTask`, which soft-resets the pending checkpoints and reorganises
//   them into logical Conventional Commits with the model (`completeSimple` through the harness's `Models`).
// - The manual remote creates the same reorganisation for the session's main conversation.

import {
	type Context,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type ConversationId,
	type Cursor,
	defineTask,
	type EntryId,
	type EntryQuery,
	type EntryRecord,
	GenerationTask,
	hook,
	hookTask,
	type Models,
	type Page,
	ToolTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	type HeldThing,
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { DEFAULT_SETTINGS, type OrganiseAnswer, Organiser, SettingsKind, type SettingsValues } from "./contract.ts";
import { autocommitPlugin } from "./plugin.ts";
import {
	buildBlockReason,
	isGitPushCommand,
	shouldBlockGitCommit,
	shouldBlockGitHardReset,
} from "./src/commit-policy.ts";
import { configFromSettings, isJapanese } from "./src/config.ts";
import type { ModelRef } from "./src/llm.ts";
import {
	checkpointRound,
	clearPushLeaseFor,
	type EntryRead,
	readMessages,
	reorganiseForPush,
	reorganisePending,
	type SessionState,
	type WorkDeps,
} from "./src/work.ts";

/** What the `afterRun` hook hands the reorganisation task: the run's entry range (omitted: recent entries). */
type ReorganiseInput = { readonly mode: "afterRun"; readonly from: number; readonly to: number } | null;

/** A task's own runtime or a hook's `HookApi`: both expose `entries` and `models`. */
type EntrySource = {
	entries(
		query: Omit<EntryQuery, "conversationId">,
		limit: number,
		cursor: Cursor | undefined,
		context: Context,
	): Promise<Page<EntryRecord, Cursor>>;
};

export default defineFacet((host) => {
	// Shared by the facet's part and its remote: the live settings reader (set by the part whenever the held things
	// change), the models most recently handed to a hook (the remote has no hook call of its own) and the work queue
	// that keeps git operations off each other's toes.
	let currentSettings: () => SettingsValues = () => DEFAULT_SETTINGS;
	let modelsSeen: Models | undefined;
	let modelRefSeen: ModelRef | undefined;
	const sessionState: SessionState = {};
	let tail: Promise<unknown> = Promise.resolve();

	/** Runs `work` after whatever git work is already under way (one at a time per worker). */
	function exclusive<T>(work: () => Promise<T>): Promise<T> {
		const next = tail.then(work, work);
		tail = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}

	contribute(host, autocommitPlugin.id("part"), (self) => {
		const harness = self.registry(SessionHarness);
		const session = self.registry(WorkerRuntime).value.session;

		/** Builds the work dependencies for `conversationId`; `undefined` when no harness is open. */
		const depsFor = (
			open: OpenHarness,
			conversationId: ConversationId,
			context: Context,
			models: Models | undefined,
			sessionModel: ModelRef | undefined,
			read: EntryRead,
			range?: { readonly from?: EntryId; readonly to?: EntryId },
		): WorkDeps => ({
			open,
			sessionId: session,
			conversationId,
			context,
			settings: currentSettings(),
			models,
			sessionModel,
			messages: () => readMessages(read, range),
			sessionState,
		});

		const capture = (models: Models, sessionModel: ModelRef | undefined): void => {
			modelsSeen = models;
			modelRefSeen = sessionModel;
		};

		/** The task that commits the working tree as a checkpoint and runs the backstop reorganisation. */
		const CheckpointTask = defineTask<null, { phase: "run" }, null>({
			name: autocommitPlugin.id("checkpoint"),
			version: 1,
			initial: () => ({ phase: "run" }),
			phases: {
				run: async (_task, runtime, context) => {
					const open = harness.value;
					if (open !== undefined && !open.closing) {
						const deps = depsFor(
							open,
							runtime.conversationId,
							context,
							runtime.models,
							(await runtime.agent(context)).model,
							entriesOf(runtime, context),
						);
						await exclusive(() => checkpointRound(deps));
					}
					await runtime.commit(
						() => ({ status: "terminal", outcome: { status: "completed", result: null } }),
						context,
					);
				},
			},
			abort: (_task, runtime, context) =>
				runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
		});

		/** The task that reorganises the pending checkpoints at the end of a run. */
		const ReorganiseTask = defineTask<ReorganiseInput, { phase: "run" }, OrganiseAnswer | null>({
			name: autocommitPlugin.id("reorganise"),
			version: 1,
			initial: () => ({ phase: "run" }),
			phases: {
				run: async (task, runtime, context) => {
					const open = harness.value;
					let result: OrganiseAnswer | null = null;
					if (open !== undefined && !open.closing) {
						const input = task.input;
						const range = input === null ? undefined : { from: input.from as EntryId, to: input.to as EntryId };
						const deps = depsFor(
							open,
							runtime.conversationId,
							context,
							runtime.models,
							(await runtime.agent(context)).model,
							entriesOf(runtime, context),
							range,
						);
						result = await exclusive(() => reorganisePending(deps, "afterRun"));
					}
					await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result } }), context);
				},
			},
			abort: (_task, runtime, context) =>
				runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
		});

		thingHarness(self, SettingsKind, (things) => {
			// An `override` kind: the nearest held applies (held nearest last), the ones above it don't.
			const held = things.at(-1);
			currentSettings = readerFor(held);
			return {
				hooks: [
					hook(ToolTask, {
						afterTool: async (call, _result, api, context) => {
							if (call.name !== "bash" || !currentSettings().enable) return undefined;
							const command = typeof call.arguments.command === "string" ? call.arguments.command : "";
							if (!isGitPushCommand(command)) return undefined;
							const open = harness.value;
							if (open === undefined || open.closing) return undefined;
							await clearPushLeaseFor(open, api.conversationId, context).catch(() => {});
							return undefined;
						},
						beforeTool: async (call, api, context) => {
							if (call.name !== "bash") return undefined;
							const settings = currentSettings();
							if (!settings.enable) return undefined;
							const command = typeof call.arguments.command === "string" ? call.arguments.command : "";
							const push = isGitPushCommand(command);
							const blocked = push
								? null
								: shouldBlockGitCommit(command)
									? "commit"
									: shouldBlockGitHardReset(command)
										? "reset --hard"
										: null;
							if (!push && blocked === null) return undefined;

							const config = configFromSettings(settings);
							const sessionModel = (await api.agent(context)).model;
							capture(api.models, sessionModel);
							if (!push) return { block: buildBlockReason(blocked!, isJapanese(config)) };

							const open = harness.value;
							if (open === undefined || open.closing) return undefined;
							const deps = depsFor(
								open,
								api.conversationId,
								context,
								api.models,
								sessionModel,
								entriesOf(api, context),
							);
							const outcome = await exclusive(() => reorganiseForPush(deps));
							return outcome === "failed" ? { block: buildBlockReason("push", isJapanese(config)) } : undefined;
						},
					}),
					hook(GenerationTask, {
						afterTools: async (_assistant, _results, api, context) => {
							if (!currentSettings().enable) return undefined;
							capture(api.models, (await api.agent(context)).model);
							return { tasks: [hookTask(CheckpointTask, null)] };
						},
						afterRun: async (run, api, context) => {
							if (!currentSettings().enable) return undefined;
							capture(api.models, (await api.agent(context)).model);
							return {
								tasks: [hookTask(ReorganiseTask, { mode: "afterRun", from: run.first, to: run.last })],
							};
						},
					}),
				],
				tasks: [CheckpointTask, ReorganiseTask],
			};
		});
	});

	host.serve(
		Organiser,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const session = self.registry(WorkerRuntime).value.session;
			const ready = async (ctx: Context): Promise<{ open: OpenHarness; settings: KnownSettings }> => {
				const open = (await until(harness, (value) => value !== undefined, ctx))!;
				await open.ready(ctx);
				const now = settings.value;
				if (now === undefined || now === null || now.known !== true) {
					throw invalid("args", "autocommit: the session has no main conversation");
				}
				if (now.ended) throw forbidden("autocommit: the session's work ended");
				return { open, settings: now };
			};
			return {
				organise: async (_args, ctx) => {
					const { open, settings: now } = await ready(ctx);
					const main = conversationId(now.main);
					const conversation = await open.durable.conversation(main, ctx);
					if (conversation === undefined)
						throw invalid("args", "autocommit: the session has no main conversation");
					const deps: WorkDeps = {
						open,
						sessionId: session,
						conversationId: main,
						context: ctx,
						settings: currentSettings(),
						models: modelsSeen,
						sessionModel: modelRefSeen,
						messages: (range) =>
							readMessages((query, limit, cursor) => conversation.entries(query, limit, cursor, ctx), range),
						sessionState,
					};
					return exclusive(() => reorganisePending(deps, "manual"));
				},
			};
		},
		{ admit: admitBySessionAccess(Organiser) },
	);
});

/** A settings thing's live values reader; `undefined` (nothing held or no Read) reads the defaults. */
function readerFor(held: HeldThing<typeof SettingsKind> | undefined): () => SettingsValues {
	if (held === undefined) return () => DEFAULT_SETTINGS;
	const read = withTicks(held.ref, "read");
	if (read === undefined) return () => DEFAULT_SETTINGS;
	return () => ({
		enable: read.enable.value,
		model: read.model.value,
		lang: read.lang.value,
		scope: read.scope.value,
		mergeSimilarPrevious: read.mergeSimilarPrevious.value,
	});
}

/** The entries reader of a task runtime or a hook's API. */
function entriesOf(source: EntrySource, context: Context): EntryRead {
	return (query, limit, cursor) => source.entries(query, limit, cursor, context);
}
