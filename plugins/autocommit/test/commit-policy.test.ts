import assert from "node:assert";
import { describe, it } from "node:test";
import {
	BACKSTOP_REORGANISE_AT,
	buildBlockReason,
	isGitPushCommand,
	isMutatingTool,
	shouldBlockGitCommit,
	shouldBlockGitHardReset,
	shouldCreateCheckpoint,
} from "../src/commit-policy.ts";

void describe("shouldCreateCheckpoint", () => {
	void it("is false for no tools", () => {
		assert.strictEqual(shouldCreateCheckpoint([]), false);
	});

	void it("is true when a mutating tool ran", () => {
		assert.strictEqual(shouldCreateCheckpoint(["write"]), true);
		assert.strictEqual(shouldCreateCheckpoint(["edit"]), true);
		assert.strictEqual(shouldCreateCheckpoint(["bash", "read"]), true);
	});

	void it("is false for read-only tools", () => {
		assert.strictEqual(shouldCreateCheckpoint(["read", "grep", "find", "ls"]), false);
		assert.strictEqual(isMutatingTool("read"), false);
	});
});

void describe("shouldBlockGitCommit", () => {
	void it("blocks a plain git commit", () => {
		assert.strictEqual(shouldBlockGitCommit('git commit -m "x"'), true);
	});

	void it("blocks git commit with global options", () => {
		assert.strictEqual(shouldBlockGitCommit("git -C /path commit -m x"), true);
	});

	void it("blocks a commit inside a chained or quoted command", () => {
		assert.strictEqual(shouldBlockGitCommit("git add -A && git commit -m x"), true);
		assert.strictEqual(shouldBlockGitCommit('sh -c "git commit -m x"'), true);
	});

	void it("does not block a filename containing commit", () => {
		assert.strictEqual(shouldBlockGitCommit("cat commit-message.txt"), false);
		assert.strictEqual(shouldBlockGitCommit("git status"), false);
	});
});

void describe("shouldBlockGitHardReset", () => {
	void it("blocks git reset --hard", () => {
		assert.strictEqual(shouldBlockGitHardReset("git reset --hard HEAD~1"), true);
		assert.strictEqual(shouldBlockGitHardReset("git reset --hard"), true);
	});

	void it("allows soft and mixed reset", () => {
		assert.strictEqual(shouldBlockGitHardReset("git reset --soft HEAD~1"), false);
		assert.strictEqual(shouldBlockGitHardReset("git reset HEAD --"), false);
	});
});

void describe("isGitPushCommand", () => {
	void it("detects git push in any segment", () => {
		assert.strictEqual(isGitPushCommand("git push"), true);
		assert.strictEqual(isGitPushCommand("git push origin main"), true);
		assert.strictEqual(isGitPushCommand("git add -A && git push"), true);
		assert.strictEqual(isGitPushCommand("git status"), false);
	});
});

void describe("buildBlockReason", () => {
	void it("follows the commit message language and names how to disable the guard", () => {
		const ja = buildBlockReason("commit", true);
		assert.match(ja, /git commit/);
		assert.match(ja, /Settings/);
		const en = buildBlockReason("commit", false);
		assert.match(en, /git commit/);
		assert.match(en, /Settings/);
	});

	void it("explains each blocked operation", () => {
		assert.match(buildBlockReason("push", false), /Organise checkpoint commits/);
		assert.match(buildBlockReason("reset --hard", false), /reset --soft/);
		assert.match(buildBlockReason("push", true), /チェックポイントを整理/);
	});
});

void describe("backstop", () => {
	void it("is a positive count", () => {
		assert.ok(Number.isInteger(BACKSTOP_REORGANISE_AT));
		assert.ok(BACKSTOP_REORGANISE_AT >= 1);
	});
});
