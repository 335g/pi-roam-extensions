// The Tasks pane on page stand-ins: open tasks only in their sections (blocked, doing, todo), the Show done switch
// bringing done rows at the bottom, and a status mark stepping a task's status for a worker.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type ThingId } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import {
	type SessionPartProps,
	type SessionSide,
	SessionSideProvider,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { TaskKind, type TaskNote, type TaskStatus } from "../contract.ts";
import { TasksPane } from "../own.web.ts";
import { TasksHeader, TasksPaneContent } from "../tasks-pane.tsx";

const pi = ids.workspace("pi");
const session = pi as unknown as SessionPartProps["session"];
const blocked = ids.thing("blocked", TaskKind);
const doing = ids.thing("doing", TaskKind);
const todo = ids.thing("todo", TaskKind);
const done = ids.thing("done", TaskKind);

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

async function opened() {
	const statuses = new Map<ThingId, ReturnType<typeof standInValue<TaskStatus>>>([
		[blocked, standInValue<TaskStatus>("blocked")],
		[doing, standInValue<TaskStatus>("doing")],
		[todo, standInValue<TaskStatus>("todo")],
		[done, standInValue<TaskStatus>("done")],
	]);
	const notes = standInValue<TaskNote[]>([]);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [
					{ thing: blocked, kind: TaskKind.name, name: "Blocked task", ticks: ["read", "work"] },
					{ thing: doing, kind: TaskKind.name, name: "Doing task", ticks: ["read", "work"] },
					{ thing: todo, kind: TaskKind.name, name: "Todo task", ticks: ["read", "work"] },
					{ thing: done, kind: TaskKind.name, name: "Done task", ticks: ["read", "work"] },
				],
			},
			serve: [
				standIn(TaskKind, ({ self, thing }) => {
					const status = statuses.get(thing);
					if (status === undefined) throw new Error(`no status for ${thing}`);
					return {
						status: () => status.watch(self),
						notes: () => notes.watch(self),
						setStatus: async ({ status: next }) => {
							status.set(next);
							return next;
						},
						addNote: async () => 1,
						editNote: async () => null,
					};
				}),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
		},
		context,
	);
	page.render(<TasksPaneContent session={session} />);
	return { page, statuses };
}

const sections = () =>
	[...document.querySelectorAll("[data-todo-section]")].map((element) => element.getAttribute("data-todo-section"));

describe("the Tasks pane", () => {
	it("lists open tasks in their sections, hides done and shows them on the switch", async () => {
		const { page } = await opened();
		await page.screen.findByText("Blocked task");
		await page.screen.findByText("Doing task");
		await page.screen.findByText("Todo task");
		assert.equal(page.screen.queryByText("Done task"), null);
		await waitFor(() => assert.deepEqual(sections(), ["blocked", "doing", "todo"]));
		await page.user.click(page.screen.getByRole("checkbox", { name: "Show done" }));
		await page.screen.findByText("Done task");
		await waitFor(() => assert.deepEqual(sections(), ["blocked", "doing", "todo", "done"]));
		assert.deepEqual(page.errors, []);
	});

	it("steps a task's status from its mark", async () => {
		const { page, statuses } = await opened();
		await page.screen.findByText("Todo task");
		const mark = document.querySelector<HTMLButtonElement>(`[data-todo-task="${todo}"] [data-todo-mark="todo"]`);
		assert.ok(mark);
		await page.user.click(mark);
		await waitFor(() => assert.equal(statuses.get(todo)?.value, "doing"));
		await waitFor(() =>
			assert.equal(document.querySelector(`[data-todo-task="${todo}"]`)?.getAttribute("data-todo-status"), "doing"),
		);
		assert.deepEqual(page.errors, []);
	});
});

describe("the session header chip", () => {
	it("shows open counts only and opens the Tasks pane", async () => {
		const statuses = new Map<ThingId, ReturnType<typeof standInValue<TaskStatus>>>([
			[blocked, standInValue<TaskStatus>("blocked")],
			[doing, standInValue<TaskStatus>("doing")],
			[todo, standInValue<TaskStatus>("todo")],
			[done, standInValue<TaskStatus>("done")],
		]);
		const notes = standInValue<TaskNote[]>([]);
		const calls: unknown[][] = [];
		const side: SessionSide = {
			area: "a",
			open: ((...args: unknown[]) => {
				calls.push(args);
			}) as SessionSide["open"],
		};
		page = await pageStandIns(
			{
				tree: {
					workspace: pi,
					kind: ids.kind("pi.things.pi"),
					name: "Root",
					things: [
						{ thing: blocked, kind: TaskKind.name, name: "Blocked task", ticks: ["read", "work"] },
						{ thing: doing, kind: TaskKind.name, name: "Doing task", ticks: ["read", "work"] },
						{ thing: todo, kind: TaskKind.name, name: "Todo task", ticks: ["read", "work"] },
						{ thing: done, kind: TaskKind.name, name: "Done task", ticks: ["read", "work"] },
					],
				},
				serve: [
					standIn(TaskKind, ({ self, thing }) => {
						const status = statuses.get(thing);
						if (status === undefined) throw new Error(`no status for ${thing}`);
						return {
							status: () => status.watch(self),
							notes: () => notes.watch(self),
							setStatus: async () => "todo",
							addNote: async () => 1,
							editNote: async () => null,
						};
					}),
				],
				builtIns: ["things", "transcript", "mentions", "preferences"],
			},
			context,
		);
		page.render(
			<SessionSideProvider value={side}>
				<TasksHeader session={session} conversation={undefined as never} />
			</SessionSideProvider>,
		);
		await waitFor(() => assert.ok(document.querySelector("[data-todo-chip]") !== null));
		assert.equal(document.querySelector('[data-todo-count="blocked"]')?.textContent, "!1");
		assert.equal(document.querySelector('[data-todo-count="doing"]')?.textContent, "◐1");
		assert.equal(document.querySelector('[data-todo-count="todo"]')?.textContent, "○1");
		assert.equal(document.querySelector('[data-todo-count="done"]'), null);
		await page.user.click(document.querySelector<HTMLButtonElement>("[data-todo-chip]")!);
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.[0], TasksPane);
		assert.deepEqual(page.errors, []);
	});
});
