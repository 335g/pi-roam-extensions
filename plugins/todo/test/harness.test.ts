// The task tools with an agent on a faux model: a script adds a task with a background note, writes a detail note,
// starts it, shows it and lists it. The prompt section of the request after the tools names the open task (and its id),
// not its notes; a done task drops out of the prompt. A script's failure (an unknown parent note) is reported.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

describe("the task tools", () => {
	it("adds, notes, sets, shows and lists a task; the prompt names open tasks and drops done ones", async () => {
		h.respond([fauxAssistantMessage([fauxText("Ready.")])]);
		await h.ask("Hello.", context);
		assert.match(h.sections().get("tasks") ?? "", /none open/);

		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code:
							'const { task } = await tools.g335g__todo__task__add({ title: "Fix login", background: "Redirects are wrong" }); ' +
							'await tools.g335g__todo__task__note({ task, text: "Check /login", under: 1 }); ' +
							'await tools.g335g__todo__task__set({ task, status: "doing" }); ' +
							"const shown = await tools.g335g__todo__task__show({ task }); " +
							"const listed = await tools.g335g__todo__task__list({}); " +
							"return { task, shown, listed };",
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Working on it.")]),
		]);
		await h.ask("Start on the login fix.", context);
		const result = h.results()[0];
		assert.ok(result !== undefined);
		assert.equal(result.isError, false);
		const parsed = JSON.parse(result.text.slice(result.text.indexOf("{")));
		assert.equal(parsed.shown.title, "Fix login");
		assert.equal(parsed.shown.status, "doing");
		assert.deepEqual(parsed.shown.notes, [
			{ note: 1, under: null, text: "Redirects are wrong" },
			{ note: 2, under: 1, text: "Check /login" },
		]);
		assert.deepEqual(parsed.listed.tasks, [{ task: parsed.task, title: "Fix login", status: "doing" }]);
		const section = h.sections().get("tasks") ?? "";
		assert.match(section, /\[doing\] Fix login/);
		assert.ok(section.includes(parsed.task));
		assert.ok(!section.includes("Redirects are wrong"));

		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code:
							'const a = await tools.g335g__todo__task__add({ title: "Temporary" }); ' +
							'await tools.g335g__todo__task__set({ task: a.task, status: "done" }); ' +
							'const b = await tools.g335g__todo__task__add({ title: "Keep me" }); ' +
							"return { done: a.task, open: b.task };",
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Two more.")]),
		]);
		await h.ask("Add two tasks.", context);
		const after = h.sections().get("tasks") ?? "";
		assert.ok(!after.includes("Temporary"));
		assert.match(after, /\[todo\] Keep me/);
		assert.match(after, /\[doing\] Fix login/);
	});

	it("reports a refused note under an unknown parent note", async () => {
		h.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code:
							'const { task } = await tools.g335g__todo__task__add({ title: "Fix login" }); ' +
							'return await tools.g335g__todo__task__note({ task, text: "orphan", under: 99 });',
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Could not add the note.")]),
		]);
		await h.ask("Add an orphan note.", context);
		const result = h.results().at(-1);
		assert.ok(result !== undefined);
		assert.equal(result.isError, true);
		assert.match(result.text, /no such note|parent/i);
	});
});
