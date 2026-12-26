// The pure helpers: a task's notes as a forest of any depth, the mention outline, fitting text into a mention's budget,
// and the prompt section (nearest place first, statuses in order, open only, capped at 20).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TaskNote } from "../contract.ts";
import { expandTaskMention } from "../mention.ts";
import { fitText, mentionOutline, noteTree, outlineLines } from "../notes.ts";
import { PROMPT_LIMIT, type PromptTask, taskPrompt } from "../prompt.ts";

const note = (id: number, under: number | null, text: string): TaskNote => ({ note: id, under, text });

describe("a task's notes as a tree", () => {
	it("nests notes under their parent at any depth and keeps insertion order", () => {
		const notes = [
			note(1, null, "Background"),
			note(2, 1, "Detail A"),
			note(3, 2, "Detail A.1"),
			note(4, 1, "Detail B"),
			note(5, null, "Second background"),
		];
		const tree = noteTree(notes);
		assert.deepEqual(
			tree.map((node) => node.note.note),
			[1, 5],
		);
		assert.deepEqual(
			tree[0]?.children.map((node) => node.note.note),
			[2, 4],
		);
		assert.equal(tree[0]?.children[0]?.children[0]?.note.note, 3);
	});

	it("treats a note whose parent is missing as a root", () => {
		const tree = noteTree([note(1, null, "Root"), note(2, 99, "Orphan")]);
		assert.deepEqual(
			tree.map((node) => node.note.note),
			[1, 2],
		);
	});

	it("outlines notes with indentation and note ids", () => {
		const notes = [note(1, null, "Background"), note(2, 1, "Detail"), note(3, 2, "Deeper")];
		assert.deepEqual(outlineLines(notes), ["#1 Background", "  #2 Detail", "    #3 Deeper"]);
		assert.equal(
			mentionOutline("Fix login", "doing", notes),
			"[doing] Fix login\n#1 Background\n  #2 Detail\n    #3 Deeper",
		);
	});
});

describe("fitting mention text", () => {
	it("keeps everything within the budget", () => {
		assert.deepEqual(fitText("one\ntwo", { bytes: 100, lines: 10 }), { text: "one\ntwo", cut: false });
	});

	it("cuts by lines and says so", () => {
		assert.deepEqual(fitText("one\ntwo\nthree", { bytes: 100, lines: 2 }), { text: "one\ntwo", cut: true });
	});

	it("cuts by bytes, including a part of the first line", () => {
		assert.deepEqual(fitText("abcdef\nsecond", { bytes: 4, lines: 10 }), { text: "abcd", cut: true });
		assert.deepEqual(fitText("one\ntwo", { bytes: 3, lines: 10 }), { text: "one", cut: true });
	});
});

describe("the prompt section", () => {
	const tools = {
		add: "g335g__todo__task__add",
		show: "g335g__todo__task__show",
		list: "g335g__todo__task__list",
	};
	const task = (id: string, status: PromptTask["status"], depth = 0, title = id): PromptTask => ({
		task: id,
		title,
		status,
		depth,
	});

	it("names the tools when no task is open", () => {
		const text = taskPrompt([task("a", "done")], tools);
		assert.match(text, /none open/);
		assert.match(text, /g335g__todo__task__add/);
		assert.match(text, /g335g__todo__task__show/);
	});

	it("lists open tasks nearest first, then status, excludes done and leaves notes to show", () => {
		const text = taskPrompt(
			[
				task("global", "doing", 0, "Global item"),
				task("session", "doing", 2, "In session"),
				task("project", "blocked", 1, "Blocked item"),
				task("done", "done", 2, "Finished"),
				task("todo", "todo", 2, "Next item"),
			],
			tools,
		);
		const lines = text.split("\n");
		assert.equal(lines[0], "Tasks here (open; details: g335g__todo__task__show):");
		assert.deepEqual(lines.slice(1), [
			"- [doing] In session (session)",
			"- [todo] Next item (todo)",
			"- [blocked] Blocked item (project)",
			"- [doing] Global item (global)",
		]);
		assert.ok(!text.includes("Finished"));
	});

	it("caps the list at 20 and counts the rest", () => {
		const many = Array.from({ length: PROMPT_LIMIT + 3 }, (_, index) =>
			task(`t${String(index).padStart(2, "0")}`, "todo", 0, `Task ${index}`),
		);
		const text = taskPrompt(many, tools);
		const lines = text.split("\n");
		assert.equal(lines.length, 1 + PROMPT_LIMIT + 1);
		assert.equal(lines.at(-1), "(3 more; g335g__todo__task__list lists them)");
	});
});

describe("a task's mention", () => {
	it("expands to its status, title and notes, cut to the budget with a pointer to show", () => {
		const notes = [note(1, null, "Background"), note(2, 1, "Detail")];
		assert.deepEqual(
			expandTaskMention({ title: "Fix login", status: "doing", notes }, { bytes: 1000, lines: 10 }, "show-task"),
			{ kind: "expanded", content: [{ type: "text", text: "[doing] Fix login\n#1 Background\n  #2 Detail" }] },
		);
		const cut = expandTaskMention(
			{ title: "Fix login", status: "doing", notes },
			{ bytes: 1000, lines: 2 },
			"show-task",
		);
		assert.equal(cut.kind, "expanded");
		assert.equal(cut.content[0]?.text, "[doing] Fix login\n#1 Background");
		assert.match(cut.cut ?? "", /show-task/);
	});
});
