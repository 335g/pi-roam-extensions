// The task kind on a session's worker: its code-mode tools (`g335g__todo__task__add|show|list|set|note`), the prompt
// section that lists open tasks here (and a one-line hint when none are open), and what a mentioned task expands to
// (its status, title and notes' outline, within the mention's budget).

import {
	agentTool,
	arr,
	defineFacet,
	int,
	obj,
	opt,
	str,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type HeldThing,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingHarness,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import { NOTE_MAX, TaskId, TaskKind, TaskNote, TaskStatus, taskTool } from "./contract.ts";
import { fitText, mentionOutline } from "./notes.ts";
import { comparePromptTasks, isActive, type PromptTask, taskPrompt } from "./prompt.ts";

/** Where a task's id comes from, as the tools' descriptions say it. */
const TASK_FROM = "`task` from " + agentTool(Workspace.name, "things") + " or an add's answer";

/** The installed names of the tools the prompt and mention refer to. */
const ADD_TOOL = taskTool("add");
const SHOW_TOOL = taskTool("show");
const LIST_TOOL = taskTool("list");
const SET_TOOL = taskTool("set");
const NOTE_TOOL = taskTool("note");

/** The kind's namespace how-to, as `api` shows it beside the tools. */
const INSTRUCTIONS = [
	"A task is the unit of work here: its notes hold everything needed for it.",
	"A note without `under` is a top-level background or group; a note with `under` belongs under that note's id, at any depth.",
	"Write background once and put details, findings, blockers and results under it.",
	"`show` reads a task's title, status and notes.",
	"Set `doing` when you start a task, `blocked` (with a note saying what is needed) when you cannot go on, and `done` (with a note of the result when useful) when it is verified.",
	"A task already `doing` may be another session's work: don't start it unless asked.",
	"`add` makes a task in your session, or in `workspace` where you may make one; `list` shows the tasks visible here.",
].join(" ");

export default defineFacet((_host, self) => {
	thingHarness(self, TaskKind, (things, objects) => ({
		description: "Tasks: units of work that live in a place, with a status and notes.",
		instructions: INSTRUCTIONS,
		tools: [add(objects.here), show(), list(things), set(), note()],
		prompt: [
			{
				key: "tasks",
				render: () => taskPrompt(promptTasks(things), { add: ADD_TOOL, show: SHOW_TOOL, list: LIST_TOOL }),
			},
		],
	}));
	// A mentioned task: what the model reads of it, within the mention's budget (its notes are cut with a pointer to show).
	thingMention(self, TaskKind, {
		expand: async (task, budget) => {
			const read = withTicks(task, "read");
			if (read === undefined) return { kind: "unavailable" };
			const text = mentionOutline(read.name.value, read.status.value, read.notes.value);
			const fitted = fitText(text, { bytes: budget.bytes, lines: budget.lines });
			const content = fitted.text.length > 0 ? [{ type: "text" as const, text: fitted.text }] : [];
			return fitted.cut
				? {
						kind: "expanded",
						content,
						cut: "The notes were cut; " + SHOW_TOOL + " gives the whole task.",
					}
				: { kind: "expanded", content };
		},
	});
});

/** The tasks the prompt names, from the held things' live state. */
function promptTasks(things: readonly HeldThing<typeof TaskKind>[]): PromptTask[] {
	const tasks: PromptTask[] = [];
	for (const held of things) {
		const status = held.ref.status?.value;
		if (status === undefined) continue;
		tasks.push({ task: held.thing, title: held.ref.name.value, status, depth: held.depth });
	}
	return tasks;
}

/** The tasks `list` answers: open ones (or those of `status`), nearest place first. */
function listTasks(things: readonly HeldThing<typeof TaskKind>[], status: TaskStatus | undefined) {
	const tasks: PromptTask[] = [];
	for (const held of things) {
		const current = held.ref.status?.value;
		if (current === undefined) continue;
		if (status === undefined ? !isActive(current) : current !== status) continue;
		tasks.push({ task: held.thing, title: held.ref.name.value, status: current, depth: held.depth });
	}
	return tasks.sort(comparePromptTasks).map(({ task, title, status: current }) => ({ task, title, status: current }));
}

/** `g335g__todo__task__add`: a task in the session or in `workspace`. */
function add(here: SessionObjects["here"]) {
	return defineTool({
		name: "add",
		description:
			"Adds a task titled `title` in your session, or in `workspace` (" +
			WORKSPACE_FROM +
			"); `background` becomes its first top-level note. Answers `{ task }`. " +
			MAKER_NOTE,
		parameters: obj({
			title: str({ min: 1, max: 200 }),
			workspace: opt(WorkspaceId),
			background: opt(str({ min: 1, max: NOTE_MAX })),
		}),
		structuredOutputSchema: obj({ task: TaskId }),
		execute: async ({ title, workspace, background }, _api, context) =>
			answered({
				task: await chord(
					(ctx) =>
						makeAsAgents(
							here,
							workspace,
							TaskKind,
							{ name: title, input: background === undefined ? {} : { background } },
							ctx,
						),
					context,
				),
			}),
	});
}

/** `g335g__todo__task__show`: a task's title, status and notes. */
function show() {
	return defineTool({
		name: "show",
		description:
			"Reads a task's `title`, `status` and `notes`, each note `{ note, under, text }` (`under` is its parent's note id, or null for a top-level note) (" +
			TASK_FROM +
			").",
		parameters: obj({ task: TaskId }),
		structuredOutputSchema: obj({ title: str(), status: TaskStatus, notes: arr(TaskNote) }),
		replay: "safe",
		execute: async ({ task }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const read = await getThingWith(TaskKind, task, "read", ctx);
					return {
						title: read.name.value,
						status: read.status.value,
						notes: read.notes.value.map((note) => ({ note: note.note, under: note.under, text: note.text })),
					};
				}, context),
			),
	});
}

/** `g335g__todo__task__list`: the tasks visible here, open by default. */
function list(things: readonly HeldThing<typeof TaskKind>[]) {
	return defineTool({
		name: "list",
		description:
			"Lists the tasks visible here (this session and the places above), open only unless `status` is given. " +
			"Answers `{ tasks: [{ task, title, status }] }`.",
		parameters: obj({ status: opt(TaskStatus) }),
		structuredOutputSchema: obj({
			tasks: arr(obj({ task: TaskId, title: str(), status: TaskStatus })),
		}),
		replay: "safe",
		execute: async ({ status }, _api) => answered({ tasks: listTasks(things, status) }),
	});
}

/** `g335g__todo__task__set`: a task's status. */
function set() {
	return defineTool({
		name: "set",
		description:
			"Sets a task's `status` to todo, doing, blocked or done (" +
			TASK_FROM +
			") — " +
			SET_TOOL +
			". Answers `{ status }`.",
		parameters: obj({ task: TaskId, status: TaskStatus }),
		structuredOutputSchema: obj({ status: TaskStatus }),
		execute: async ({ task, status }, _api, context) =>
			answered({
				status: await chord(
					async (ctx) => (await getThingWith(TaskKind, task, "work", ctx)).setStatus({ status }, ctx),
					context,
				),
			}),
	});
}

/** `g335g__todo__task__note`: a task's note added, or one edited. */
function note() {
	return defineTool({
		name: "note",
		description:
			"Adds a note to a task, or edits one: with `note`, replaces that note's text; without it, adds a note under the note `under` when given, else a top-level note (" +
			TASK_FROM +
			") — " +
			NOTE_TOOL +
			". Answers `{ note }`, the note's id.",
		parameters: obj({
			task: TaskId,
			text: str({ min: 1, max: NOTE_MAX }),
			under: opt(int({ min: 1 })),
			note: opt(int({ min: 1 })),
		}),
		structuredOutputSchema: obj({ note: int() }),
		execute: async ({ task, text, under, note: editing }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const work = await getThingWith(TaskKind, task, "work", ctx);
					if (editing !== undefined) {
						await work.editNote({ note: editing, text }, ctx);
						return { note: editing };
					}
					const made = await work.addNote({ text, ...(under === undefined ? {} : { under }) }, ctx);
					return { note: made };
				}, context),
			),
	});
}
