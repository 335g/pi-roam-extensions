// The prompt section the tasks kind shapes: active tasks nearest first, one line each, details left to `show`.
// Pure, so the worker and the tests read the very text the agent gets.

import type { TaskStatus } from "./contract.ts";

/** How many active tasks the prompt lists. */
export const PROMPT_LIMIT = 20;

/** One task as the prompt names it. */
export type PromptTask = {
	readonly task: string;
	readonly title: string;
	readonly status: TaskStatus;
	readonly depth: number;
};

/** The order of statuses in a list and in the prompt (done last). */
export function statusRank(status: TaskStatus): number {
	switch (status) {
		case "blocked":
			return 0;
		case "doing":
			return 1;
		case "todo":
			return 2;
		case "done":
			return 3;
	}
}

/** Whether a status is not done. */
export function isActive(status: TaskStatus): boolean {
	return status !== "done";
}

/** A title on one line. */
export function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** The order of tasks in a list and in the prompt: nearest place first, then status, then title. */
export function comparePromptTasks(a: PromptTask, b: PromptTask): number {
	return (
		b.depth - a.depth ||
		statusRank(a.status) - statusRank(b.status) ||
		oneLine(a.title).localeCompare(oneLine(b.title))
	);
}

/** The tool names the prompt names: the kind's agent form and its verbs. */
export type PromptTools = { readonly add: string; readonly show: string; readonly list: string };

/** The prompt section: open tasks here (none: a one-line hint), nearest place first, capped at `PROMPT_LIMIT`. */
export function taskPrompt(tasks: readonly PromptTask[], tools: PromptTools): string {
	const active = tasks.filter((task) => isActive(task.status)).sort(comparePromptTasks);
	if (active.length === 0) {
		return `Tasks here: none open. Record multi-step work with ${tools.add}; ${tools.show} reads a task's background and notes.`;
	}
	const shown = active.slice(0, PROMPT_LIMIT);
	const lines = [`Tasks here (open; details: ${tools.show}):`];
	for (const task of shown) lines.push(`- [${task.status}] ${oneLine(task.title)} (${task.task})`);
	if (active.length > shown.length) {
		lines.push(`(${active.length - shown.length} more; ${tools.list} lists them)`);
	}
	return lines.join("\n");
}
