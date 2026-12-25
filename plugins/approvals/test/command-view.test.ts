// How the approval form splits a command into lines and folds leading `cd` commands into the working folder.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commandView, relativeToProject } from "../command-view.ts";

describe("commandView", () => {
	it("splits &&-chained commands into one line each", () => {
		assert.deepEqual(commandView("npm test && git push origin main && ls", "/work"), {
			folder: "/work",
			commands: ["npm test", "git push origin main", "ls"],
			folded: 0,
		});
	});

	it("does not split && inside quotes, and splits line breaks too", () => {
		assert.deepEqual(commandView("echo 'a && b' && ls\npwd", "/work").commands, ["echo 'a && b'", "ls", "pwd"]);
	});

	it("folds a leading relative cd into the working folder", () => {
		assert.deepEqual(commandView("cd sub && npm test && git push", "/Users/me/project"), {
			folder: "/Users/me/project/sub",
			commands: ["npm test", "git push"],
			folded: 1,
		});
	});

	it("folds an absolute cd and several leading cds in order", () => {
		assert.deepEqual(commandView("cd /tmp/build && make", "/work"), {
			folder: "/tmp/build",
			commands: ["make"],
			folded: 1,
		});
		assert.deepEqual(commandView("cd a && cd ../b && ls", "/work/x"), {
			folder: "/work/x/b",
			commands: ["ls"],
			folded: 2,
		});
	});

	it("handles quoted folders, options and Windows separators", () => {
		assert.deepEqual(commandView('cd "my folder" && ls', "/work"), {
			folder: "/work/my folder",
			commands: ["ls"],
			folded: 1,
		});
		assert.deepEqual(commandView("cd -P ../other && ls", "/work/sub"), {
			folder: "/work/other",
			commands: ["ls"],
			folded: 1,
		});
		assert.deepEqual(commandView("cd ..\\x && ls", "C:\\work\\app"), {
			folder: "C:\\work\\x",
			commands: ["ls"],
			folded: 1,
		});
	});

	it("leaves a lone cd, a non-leading cd and an unresolvable cd in the command list", () => {
		assert.deepEqual(commandView("cd sub", "/work"), {
			folder: "/work",
			commands: ["cd sub"],
			folded: 0,
		});
		assert.deepEqual(commandView("npm test && cd dist && ls", "/work"), {
			folder: "/work",
			commands: ["npm test", "cd dist", "ls"],
			folded: 0,
		});
		assert.deepEqual(commandView("cd - && ls", "/work"), {
			folder: "/work",
			commands: ["cd -", "ls"],
			folded: 0,
		});
		assert.deepEqual(commandView("cd sub; ls && pwd", "/work"), {
			folder: "/work",
			commands: ["cd sub; ls", "pwd"],
			folded: 0,
		});
	});

	it("handles an empty command", () => {
		assert.deepEqual(commandView("   ", undefined), { folder: undefined, commands: [], folded: 0 });
	});
});

describe("relativeToProject", () => {
	it("returns the relative path with a ./ prefix when the folder is inside the project", () => {
		assert.equal(relativeToProject("/work/app", "/work/app"), "./");
		assert.equal(relativeToProject("/work/app/packages/ui", "/work/app"), "./packages/ui");
		assert.equal(relativeToProject("/work/app/packages/ui/", "/work/app/"), "./packages/ui");
		assert.equal(relativeToProject("/work/app/../app/sub", "/work/app"), "./sub");
		assert.equal(relativeToProject("C:\\work\\app\\src", "C:/work/app/"), "./src");
		assert.equal(relativeToProject("/work/other", "/work/app"), undefined);
		assert.equal(relativeToProject("/work/app2/sub", "/work/app"), undefined);
		assert.equal(relativeToProject(undefined, "/work/app"), undefined);
	});
});
