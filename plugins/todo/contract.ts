// The task kind (`g335g.todo.task`): a unit of work living in a place (a session, a project, or Global), with a status
// and notes that form a tree. A task's name is its title. Anyone at a place (Participant and above) may make one and
// work one: change its status and add or edit notes (the agent tools in the session worker's code-mode namespace).
// Reading is Viewer's. Renaming, moving and removing are the things layer's own (Editor of the place); notes live in
// the task's value, so they move, archive and obey its access with it. Data only: every facet imports it.

import {
	agentTool,
	arr,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { todoPlugin } from "./plugin.ts";

/** The limits of a task's notes: each note's text and how many notes one task may hold. */
export const NOTE_MAX = 4_000;
export const NOTES_MAX = 50;

/** A task's status. */
export const TaskStatus = oneOf("todo", "doing", "blocked", "done");
/** A task's status (see `TaskStatus`). */
export type TaskStatus = Static<typeof TaskStatus>;

/** One note of a task: `under` is the parent note's id, or null for a top-level note. */
export const TaskNote = obj({
	note: int({ min: 1 }),
	under: union([int({ min: 1 }), nul()]),
	text: str({ min: 1, max: NOTE_MAX }),
});
/** One note of a task (see `TaskNote`). */
export type TaskNote = Static<typeof TaskNote>;

/** A task's stored state: its status and its notes (a tree: each note under at most one parent). */
export const TaskValue = obj({ status: TaskStatus, notes: arr(TaskNote) });

/** A task's one view (`g335g.todo.task`): the token other plugins name it by. */
export const TaskView = todoPlugin.view("task");

/** A task: its status, its notes, and a method per change. */
export const TaskKind = todoPlugin.thing("task", {
	version: 1,
	make: { atLeast: participant },
	state: { status: TaskStatus, notes: arr(TaskNote) },
	methods: {
		/** Sets the status; answers it. */
		setStatus: method(obj({ status: TaskStatus }), TaskStatus),
		/**
		 * Adds a note; `under` is the parent note's id (none: a top-level note). Answers the new note's id. Refused
		 * when the task already has `NOTES_MAX` notes or `under` names no note of this task.
		 */
		addNote: method(obj({ text: str({ min: 1, max: NOTE_MAX }), under: opt(int({ min: 1 })) }), int()),
		/** Replaces the text of note `note` (its parent stays). Refused when no such note exists. */
		editNote: method(obj({ note: int({ min: 1 }), text: str({ min: 1, max: NOTE_MAX }) })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["status", "notes"], atLeast: viewer },
		work: {
			label: messages.message("tickWork"),
			gives: ["read", "setStatus", "addNote", "editNote"],
			atLeast: participant,
		},
	},
	input: obj({ background: opt(str({ min: 1, max: NOTE_MAX })) }),
});

/** A task's id. */
export type TaskId = IdOf<typeof TaskKind>;
export const TaskId = str<TaskId>();

/** A task tool's installed name: `agentTool(TaskKind.name, verb)` (`g335g__todo__task__<verb>`). */
export const taskTool = (verb: "add" | "show" | "list" | "set" | "note") => agentTool(TaskKind.name, verb);
