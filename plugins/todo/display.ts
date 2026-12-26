// What the page draws for each status: its glyph, its message key and the next status its mark button sets.

import type { TaskStatus } from "./contract.ts";

/** The glyph on a task's face and in the header chip. */
export const GLYPH: Record<TaskStatus, string> = {
	todo: "○",
	doing: "◐",
	blocked: "!",
	done: "✓",
};

/** The statuses in the task view's buttons and in the core order (done last). */
export const STATUSES: readonly TaskStatus[] = ["todo", "doing", "blocked", "done"];

/** The statuses in the pane's sections (blocked needs attention first, done last). */
export const SECTIONS: readonly TaskStatus[] = ["blocked", "doing", "todo", "done"];

/** The message key of a status's label. */
export function statusKey(status: TaskStatus): "statusTodo" | "statusDoing" | "statusBlocked" | "statusDone" {
	switch (status) {
		case "todo":
			return "statusTodo";
		case "doing":
			return "statusDoing";
		case "blocked":
			return "statusBlocked";
		case "done":
			return "statusDone";
	}
}

/** What pressing a task's status mark sets: todo -> doing -> done -> todo; blocked -> doing -> done -> todo. */
export function nextStatus(status: TaskStatus): TaskStatus {
	switch (status) {
		case "todo":
			return "doing";
		case "doing":
			return "done";
		case "blocked":
			return "doing";
		case "done":
			return "todo";
	}
}
