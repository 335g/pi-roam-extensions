// One-line command summaries in request descriptions.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { summarizeCommand } from "../format.ts";

describe("summarizeCommand", () => {
	it("collapses whitespace and keeps short commands whole", () => {
		assert.equal(summarizeCommand("  git   status \n"), "git status");
	});

	it("cuts long commands with an ellipsis at the bound", () => {
		const summary = summarizeCommand(`echo ${"a".repeat(120)}`, 20);
		assert.equal(summary.length <= 20, true);
		assert.equal(summary.endsWith("…"), true);
	});
});
