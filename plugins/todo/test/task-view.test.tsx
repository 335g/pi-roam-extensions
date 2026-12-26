// The task's view on page stand-ins: its notes are drawn as a tree, the status buttons set its status, and a worker
// adds a top-level note, adds a detail under a note and edits a note. Read alone shows the status and notes with no
// controls.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import type { TaskNote, TaskStatus } from "../contract.ts";
import { TaskKind } from "../contract.ts";
import { TaskScreen } from "../task-view.tsx";

const pi = ids.workspace("pi");
const task = ids.thing("t1", TaskKind);
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };
const READ = ["status", "notes"] as const;

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** The task's view, holding the task as its host holds it. */
function TaskPage() {
	const hold = useThing(TaskKind, pi, task, READ);
	return hold.kind === "ready" ? <TaskScreen workspace={pi} thing={task} held={hold.held} route={NO_ROUTE} /> : null;
}

async function opened(ticks: readonly string[]) {
	const status = standInValue<TaskStatus>("todo");
	const notes = standInValue<TaskNote[]>([
		{ note: 1, under: null, text: "Redirects are wrong" },
		{ note: 2, under: 1, text: "Check /login" },
		{ note: 3, under: 2, text: "and /logout" },
	]);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: task, kind: TaskKind.name, name: "Fix login", ticks }],
			},
			serve: [
				standIn(TaskKind, ({ self }) => ({
					status: () => status.watch(self),
					notes: () => notes.watch(self),
					setStatus: async ({ status: next }) => {
						status.set(next);
						return next;
					},
					addNote: async ({ text, under }) => {
						const note = Math.max(0, ...notes.value.map((item) => item.note)) + 1;
						notes.set([...notes.value, { note, under: under ?? null, text }]);
						return note;
					},
					editNote: async ({ note, text }) => {
						notes.set(notes.value.map((item) => (item.note === note ? { ...item, text } : item)));
						return null;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
		},
		context,
	);
	page.render(<TaskPage />);
	return { page, status, notes };
}

const noteOf = (id: number) => document.querySelector<HTMLElement>(`[data-task-note="${id}"]`);

describe("the task view", () => {
	it("draws the notes as a tree and sets the status", async () => {
		const { page, status } = await opened(["read", "work"]);
		await page.screen.findByText("Redirects are wrong");
		const first = noteOf(1);
		const second = noteOf(2);
		const third = noteOf(3);
		assert.ok(first && second && third);
		assert.ok(first.contains(second), "note 2 is under note 1");
		assert.ok(second.contains(third), "note 3 is under note 2");
		await page.user.click(page.screen.getByRole("button", { name: "Doing" }));
		await waitFor(() => assert.equal(status.value, "doing"));
		await waitFor(() =>
			assert.equal(document.querySelector("[data-task-status]")?.getAttribute("data-task-status"), "doing"),
		);
		assert.deepEqual(page.errors, []);
	});

	it("adds a top-level note, adds a detail under a note and edits a note", async () => {
		const { page, notes } = await opened(["read", "work"]);
		await page.screen.findByText("Redirects are wrong");
		const rootField = page.screen.getByLabelText("Background or note");
		await page.user.type(rootField, "New background");
		await page.user.click(page.screen.getByRole("button", { name: "Add note" }));
		await waitFor(() => assert.ok(page.screen.queryByText("New background") !== null));
		assert.deepEqual(notes.value.at(-1), { note: 4, under: null, text: "New background" });

		const first = noteOf(1);
		assert.ok(first);
		const addDetail = first.querySelector<HTMLButtonElement>(`[data-task-note-add-detail="1"]`);
		assert.ok(addDetail);
		await page.user.click(addDetail);
		await page.user.type(within(first).getByLabelText("Detail"), "Check /register");
		await page.user.click(within(first).getByRole("button", { name: "Add" }));
		await waitFor(() =>
			assert.ok(within(first).queryByText("Check /register") !== null, "the detail is under note 1"),
		);
		assert.deepEqual(notes.value.at(-1), { note: 5, under: 1, text: "Check /register" });

		const second = noteOf(2);
		assert.ok(second);
		const edit = second.querySelector<HTMLButtonElement>(`[data-task-note-edit="2"]`);
		assert.ok(edit);
		await page.user.click(edit);
		const editor = within(second).getByLabelText("Edit");
		await page.user.clear(editor);
		await page.user.type(editor, "Check /login again");
		await page.user.click(within(second).getByRole("button", { name: "Save" }));
		await waitFor(() => assert.ok(within(second).queryByText("Check /login again") !== null));
		assert.equal(notes.value.find((note) => note.note === 2)?.text, "Check /login again");
		assert.deepEqual(page.errors, []);
	});

	it("shows a reader the status and notes with no controls", async () => {
		const { page } = await opened(["read"]);
		await page.screen.findByText("Redirects are wrong");
		assert.ok(page.screen.queryByRole("button", { name: "Doing" }) === null);
		assert.ok(page.screen.queryByRole("button", { name: "Add note" }) === null);
		assert.ok(page.screen.queryByRole("button", { name: "Edit" }) === null);
		assert.deepEqual(page.errors, []);
	});
});
