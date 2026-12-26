import assert from "node:assert";
import { describe, it } from "node:test";
import { findCheckpointRuns, findNewestCheckpointRun } from "../src/checkpoint-range.ts";

const MARKER = "wip(checkpoint):";

void describe("findNewestCheckpointRun", () => {
	void it("returns the run at HEAD", () => {
		assert.deepStrictEqual(findNewestCheckpointRun([`${MARKER} 2`, `${MARKER} 1`, "feat: x"], MARKER), {
			lo: 0,
			hi: 1,
		});
	});

	void it("finds a run below HEAD, skipping the regular commits above it", () => {
		assert.deepStrictEqual(
			findNewestCheckpointRun(["docs: top", "refactor: x", `${MARKER} 2`, `${MARKER} 1`, "feat: below"], MARKER),
			{ lo: 2, hi: 3 },
		);
	});

	void it("returns the newest run when there are several", () => {
		assert.deepStrictEqual(
			findNewestCheckpointRun(["feat: top", `${MARKER} 2`, `${MARKER} 1`, "feat: mid", `${MARKER} old`], MARKER),
			{ lo: 1, hi: 2 },
		);
	});

	void it("returns null when there is no checkpoint commit", () => {
		assert.strictEqual(findNewestCheckpointRun(["feat: x", "fix: y"], MARKER), null);
		assert.strictEqual(findNewestCheckpointRun([], MARKER), null);
	});
});

void describe("findCheckpointRuns", () => {
	void it("lists every run newest first", () => {
		assert.deepStrictEqual(
			findCheckpointRuns(
				["feat: top", `${MARKER} 2`, `${MARKER} 1`, "feat: mid", `${MARKER} old`, "feat: base"],
				MARKER,
			),
			[
				{ lo: 1, hi: 2 },
				{ lo: 4, hi: 4 },
			],
		);
	});

	void it("returns an empty list when there is no checkpoint commit", () => {
		assert.deepStrictEqual(findCheckpointRuns(["feat: x"], MARKER), []);
	});
});
