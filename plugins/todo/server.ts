// The task kind on the server: a value per task (the base stores, versions and retires it with the task), and what a
// task is for one caller: its status and notes (Read), setStatus, addNote and editNote (Work). A task's first background
// note is written by `making` from the make's input, before the commit that makes the task.

import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { NOTES_MAX, TaskKind, type TaskNote, TaskValue } from "./contract.ts";
import { messages } from "./messages.ts";
import { todoPlugin } from "./plugin.ts";

/** A task's status and notes: todo with no notes until written. */
const StoredTask = todoPlugin.thingValue(TaskKind, "state", {
	version: 1,
	schema: TaskValue,
	empty: { status: "todo", notes: [] },
});

export default defineFacet((host) => {
	thingServer(host, TaskKind, {
		values: [StoredTask],
		implement: ({ thing, self }) => {
			const value = StoredTask.at(self, thing);
			const stored = value.value;
			return {
				status: () => self.derive([stored], ([{ status }]) => status),
				notes: () => self.derive([stored], ([{ notes }]) => notes),
				setStatus: async ({ status }, ctx) => {
					await value.update((now) => {
						now.status = status;
						return now;
					}, ctx);
					return status;
				},
				addNote: async ({ text, under }, ctx) => {
					let note = 0;
					await value.update((now) => {
						if (now.notes.length >= NOTES_MAX) {
							throw invalid("args", "todo: the task has too many notes", {
								message: messages.message("notesFull"),
							});
						}
						if (under !== undefined && !now.notes.some((item) => item.note === under)) {
							throw invalid("args", "todo: no such note to put this under", {
								message: messages.message("noParentNote"),
							});
						}
						note = now.notes.reduce((max, item) => Math.max(max, item.note), 0) + 1;
						now.notes.push({ note, under: under ?? null, text });
						return now;
					}, ctx);
					return note;
				},
				editNote: async ({ note, text }, ctx) => {
					await value.update((now) => {
						const found = now.notes.find((item) => item.note === note);
						if (found === undefined) {
							throw invalid("args", "todo: no such note", { message: messages.message("noNote") });
						}
						found.text = text;
						return now;
					}, ctx);
					return null;
				},
			};
		},
		/** A task's first background note, written before the commit that makes it. */
		making: async ({ thing, input }, ctx) => {
			if (input.background === undefined) return;
			const notes: TaskNote[] = [{ note: 1, under: null, text: input.background }];
			await StoredTask.start(thing, { status: "todo", notes }, ctx);
		},
	});
});
