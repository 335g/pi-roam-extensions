// The side space's bash allowlist: read-only programs pass, chained commands, writes, substitutions and programs
// that run other programs are refused.

import assert from "node:assert/strict";
import { it } from "node:test";
import { SIDE_BASH_ALLOW, sideBashBlock } from "../side-bash.ts";

it("allows one simple command of an allowlisted read-only program", () => {
	for (const command of [
		'rg -n "cache" src',
		"rg --files -g '*.ts'",
		"fd -e ts src",
		"grep -rn TODO .",
		"find . -name '*.ts'",
		"ls -la",
		"ls",
		"cat package.json",
		"head -n 40 README.md",
		"tail -n 20 README.md",
		"jq -r '.name' package.json",
		"git status",
		"git log --oneline -5",
		"git diff",
		"git show HEAD:README.md",
		"git blame src/app.ts",
		"git branch --list",
		"git branch --show-current",
		"git tag -l 'v*'",
		"git stash list",
		"git remote -v",
		"git -C sub status",
		"git --no-pager log -n 3",
		"git grep -n TODO",
	]) {
		assert.equal(sideBashBlock(command), undefined, command);
	}
});

it("refuses a program outside the allowlist", () => {
	for (const command of ["rm -rf .", "node script.js", "sh -c ls", "sudo ls", "/bin/ls", "./ls", "cd .."]) {
		const blocked = sideBashBlock(command);
		assert.ok(blocked?.includes("allowlist"), `${command}: ${blocked}`);
	}
});

it("refuses shell chaining, redirection and substitution", () => {
	for (const command of [
		"rg foo; rm -rf .",
		"ls && ls",
		"ls || ls",
		"ls | sh",
		"cat package.json > out.txt",
		"cat < package.json",
		"ls $(pwd)",
		"ls `pwd`",
		"ls (pwd)",
		"ls\nrm -rf .",
		"rg foo & ls",
		'ls "$(pwd)"',
		"ls 'unterminated",
		"",
	]) {
		assert.notEqual(sideBashBlock(command), undefined, JSON.stringify(command));
	}
});

it("refuses flags that run another program or write a file", () => {
	for (const command of [
		"rg --pre cat foo",
		"rg --pre=cat foo",
		"rg -z foo",
		"rg -nz foo",
		"fd -x rm",
		"fd -H -X rm",
		"find . -delete",
		"find . -exec rm {} \\;",
		"find . -execdir rm {} \\;",
		"find . -fprint out.txt",
		"git commit -m x",
		"git push",
		"git branch new-branch",
		"git branch -D old",
		"git tag v1",
		"git stash",
		"git remote add origin x",
		"git diff --output=out.txt",
		"git show --output out.txt HEAD",
		"git diff --ext-diff",
		"git grep -O foo",
		"git -c core.pager=less log",
	]) {
		assert.notEqual(sideBashBlock(command), undefined, command);
	}
});

it("lists every allowed program in the refusal message", () => {
	const blocked = sideBashBlock("rm -rf .") ?? "";
	for (const program of SIDE_BASH_ALLOW) assert.ok(blocked.includes(program), program);
});
