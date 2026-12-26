// What a mention of a task expands to, as text: its status and title, then its notes' outline, fitted into the mention's
// budget. A cut says the whole task is read with the show tool. Pure, so the worker and the tests share one answer.

import type { TaskNote, TaskStatus } from "./contract.ts";
import { fitText, mentionOutline } from "./notes.ts";

/** A mention's answer for a task the agents may read. */
export type TaskMentionAnswer = {
	readonly kind: "expanded";
	readonly content: readonly { readonly type: "text"; readonly text: string }[];
	readonly cut?: string;
};

/** Expands `task` within `budget` (bytes and lines), naming `showTool` in `cut` when the notes were cut. */
export function expandTaskMention(
	task: { readonly title: string; readonly status: TaskStatus; readonly notes: readonly TaskNote[] },
	budget: { readonly bytes: number; readonly lines: number },
	showTool: string,
): TaskMentionAnswer {
	const fitted = fitText(mentionOutline(task.title, task.status, task.notes), budget);
	const content = fitted.text.length > 0 ? [{ type: "text" as const, text: fitted.text }] : [];
	return fitted.cut
		? { kind: "expanded", content, cut: "The notes were cut; " + showTool + " gives the whole task." }
		: { kind: "expanded", content };
}
