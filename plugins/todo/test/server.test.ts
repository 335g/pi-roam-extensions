// The task kind on the server: defaults and a maker's background note, Read and Work, a note tree of any depth,
// refusals for a missing parent or note and the note limit, and a viewer who only reads.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, Workspace } from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { NOTES_MAX, TaskKind } from "../contract.ts";
import { todoPlugin } from "../plugin.ts";
import todoServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof TaskKind>;
beforeEach(async () => {
	k = await kindServer({ name: todoPlugin.name, root: ROOT, server: todoServer }, TaskKind, context);
});
afterEach(() => k.close());

describe("a task's value", () => {
	it("starts todo with no notes until written", async () => {
		const ann = await k.person("Ann");
		const task = await k.thingIn(k.pi, "Plain task");
		await k.role(k.pi, task, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, task, async (ref, ctx) => {
			await until(ref.status!, (status) => status === "todo", within("the status", ctx));
			assert.deepEqual(ref.notes!.value, []);
		});
	});

	it("takes its first background note from the make's input", async () => {
		const ann = await k.person("Ann");
		const task = await k.thingIn(k.pi, "Fix login", { background: "Redirects are wrong" });
		await k.role(k.pi, task, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, task, async (ref, ctx) => {
			await until(
				ref.notes!,
				(notes) => notes.length === 1 && notes[0]?.text === "Redirects are wrong",
				within("the first note", ctx),
			);
			assert.deepEqual(ref.notes!.value, [{ note: 1, under: null, text: "Redirects are wrong" }]);
		});
	});
});

describe("working a task", () => {
	it("lets a Participant set the status and build a tree of notes of any depth", async () => {
		const ann = await k.person("Ann");
		const task = await k.thingIn(k.pi, "Fix login", { background: "Redirects are wrong" });
		await k.role(k.pi, task, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, task, async (ref, ctx) => {
			await until(ref.status!, (status) => status === "todo", within("the status", ctx));
			assert.equal(await ref.setStatus!({ status: "doing" }, ctx), "doing");
			await until(ref.status!, (status) => status === "doing", within("the new status", ctx));
			assert.equal(await ref.addNote!({ text: "Check /login", under: 1 }, ctx), 2);
			assert.equal(await ref.addNote!({ text: "and /logout", under: 2 }, ctx), 3);
			await ref.editNote!({ note: 2, text: "Check /login and /logout" }, ctx);
			await until(
				ref.notes!,
				(notes) => notes.some((note) => note.note === 2 && note.text === "Check /login and /logout"),
				within("the edited note", ctx),
			);
			assert.deepEqual(ref.notes!.value, [
				{ note: 1, under: null, text: "Redirects are wrong" },
				{ note: 2, under: 1, text: "Check /login and /logout" },
				{ note: 3, under: 2, text: "and /logout" },
			]);
			await refused(ref.addNote!({ text: "orphan", under: 99 }, ctx), "invalid", "noParentNote");
			await refused(ref.editNote!({ note: 99, text: "missing" }, ctx), "invalid", "noNote");
		});
	});

	it("refuses more than the note limit", async () => {
		const ann = await k.person("Ann");
		const task = await k.thingIn(k.pi, "Many notes");
		await k.role(k.pi, task, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, task, async (ref, ctx) => {
			for (let i = 0; i < NOTES_MAX; i += 1) await ref.addNote!({ text: `note ${i}` }, ctx);
			await until(ref.notes!, (notes) => notes.length === NOTES_MAX, within("the notes", ctx));
			await refused(ref.addNote!({ text: "one more" }, ctx), "invalid", "notesFull");
		});
	});

	it("leaves a Viewer only reading", async () => {
		const ann = await k.person("Ann");
		const task = await k.thingIn(k.pi, "Read me", { background: "Context" });
		await k.role(k.pi, task, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, task, async (ref, ctx) => {
			await until(ref.notes!, (notes) => notes.length === 1, within("the notes", ctx));
			assert.equal(ref.setStatus, undefined);
			assert.equal(ref.addNote, undefined);
			assert.equal(ref.editNote, undefined);
			assert.equal(ref.status!.value, "todo");
		});
	});
});

describe("making a task", () => {
	it("is Participant's: a Participant makes one in a place, a Viewer cannot", async () => {
		const place = await k.workspace(ids.session("s1"));
		const ann = await k.person("Ann", place);
		await k.role(place, place, { kind: "person", person: ann.person }, "participant");
		const task = await k.host.root(
			async (ctx) => {
				const ws = await ctx.get(Workspace, { workspace: place });
				return (await ws.makeThing!({ kind: TaskKind.name, name: "By a participant", input: {} }, ctx)).thing;
			},
			context,
			{ principal: ann },
		);
		await k.holding(ann, place, task, async (ref, ctx) => {
			await until(ref.status!, (status) => status === "todo", within("the status", ctx));
		});
		const ben = await k.person("Ben", place);
		await k.role(place, place, { kind: "person", person: ben.person }, "viewer");
		const canMake = await k.host.root(
			async (ctx) => (await ctx.get(Workspace, { workspace: place })).makeThing !== undefined,
			context,
			{ principal: ben },
		);
		assert.equal(canMake, false);
	});
});
