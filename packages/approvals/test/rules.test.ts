// The rules: parsing a text, scoped folder blocks, inheritance between places, and the verdict for a command line.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_RULES, decide, explain, parseRules, setInherit, simpleCommands, statsOf } from "../rules.ts";

const rules = parseRules(`
# a comment
allow git *
allow ls *
allow npm test *
ask git push *
deny rm -rf *
otherwise ask
`);

const verdict = (command: string, layers = [rules], cwd?: string) =>
	decide(layers, command, cwd === undefined ? {} : { cwd }).verdict;

describe("parsing", () => {
	it("reads the rules in order, `otherwise`, and names the lines it can't read", () => {
		const parsed = parseRules("allow ls *\nnonsense here\nallow\notherwise deny\n");
		assert.deepEqual(
			parsed.blocks[0]!.rules.map(({ verdict, pattern }) => [verdict, pattern]),
			[["allow", "ls *"]],
		);
		assert.equal(parsed.blocks[0]!.otherwise, "deny");
		assert.deepEqual(parsed.problems, [
			{ line: 2, text: "nonsense here" },
			{ line: 3, text: "allow" },
		]);
	});

	it("asks for an unmatched command without an `otherwise` line", () => {
		assert.equal(parseRules("allow ls").blocks[0]!.otherwise, "ask");
	});

	it("knows `inherit strictest` (default) and `inherit replace`", () => {
		assert.equal(parseRules("allow ls").inherit, "strictest");
		assert.equal(parseRules("inherit replace\nallow ls").inherit, "replace");
		assert.equal(parseRules("inherit strictest\nallow ls").inherit, "strictest");
		assert.deepEqual(parseRules("inherit sometimes\n").problems, [{ line: 1, text: "inherit sometimes" }]);
	});

	it("reads the default rules without a problem", () => {
		assert.deepEqual(parseRules(DEFAULT_RULES).problems, []);
	});

	it("sets and removes the inherit directive without touching the other lines", () => {
		assert.equal(setInherit("allow ls\n", "replace"), "inherit replace\nallow ls\n");
		assert.equal(setInherit("allow ls\n", "strictest"), "allow ls\n");
		assert.equal(setInherit("inherit replace\nallow ls\n", "strictest"), "allow ls\n");
		assert.equal(setInherit("allow ls\ninherit replace\n", "replace"), "allow ls\ninherit replace\n");
	});
});

describe("a pattern", () => {
	it("matches the whole command; a trailing ` *` also matches it without arguments", () => {
		assert.equal(verdict("git"), "allow", "`git *` with no arguments");
		assert.equal(verdict("git status"), "allow");
		assert.equal(verdict("gitk"), "ask");
		assert.equal(verdict("ls"), "allow");
		assert.equal(verdict("ls -la src"), "allow");
	});

	it("compares words with whitespace collapsed", () => {
		assert.equal(verdict("  git    status  "), "allow");
		assert.equal(verdict("npm\ttest   --watch"), "allow");
	});

	it("takes `*` in the middle as any text", () => {
		assert.equal(verdict("cat a.txt", [parseRules("allow cat *.txt")]), "allow");
		assert.equal(verdict("cat a.md", [parseRules("allow cat *.txt")]), "ask");
	});

	it("matches special characters literally", () => {
		assert.equal(verdict("echo a+b", [parseRules("allow echo a+b")]), "allow");
		assert.equal(verdict("echo aab", [parseRules("allow echo a+b")]), "ask");
	});
});

describe("the verdict", () => {
	it("prefers deny over ask over allow within a command", () => {
		assert.equal(verdict("git push origin main"), "ask", "ask git push * over allow git *");
		assert.equal(verdict("rm -rf build"), "deny");
	});

	it("checks every simple command of a line and takes the strictest", () => {
		assert.equal(verdict("git status && ls"), "allow");
		assert.equal(verdict("git status && git push"), "ask");
		assert.equal(verdict("ls; rm -rf /"), "deny");
		assert.equal(verdict("ls | head"), "ask", "head has no rule: otherwise ask");
		assert.equal(verdict("ls\nrm -rf x"), "deny");
		assert.equal(verdict("ls & rm -rf x"), "deny");
		assert.equal(verdict("ls || rm -rf x"), "deny");
	});

	it("asks at least for a command it can't see into", () => {
		assert.equal(verdict("ls $(rm -rf x)"), "ask", "not matched inside: asked");
		assert.equal(verdict("ls $(whoami)", [parseRules("allow ls *\notherwise deny")]), "deny", "otherwise deny");
		assert.equal(verdict("ls $(whoami)"), "ask");
		assert.equal(verdict("ls `whoami`"), "ask");
		assert.equal(verdict("diff <(ls a) <(ls b)", [parseRules("allow diff *\nallow ls *")]), "ask");
	});

	it("skips assignments and grouping in front of a command", () => {
		assert.equal(verdict("CI=1 FOO=bar npm test"), "allow");
		assert.equal(verdict("(git status)"), "allow");
		assert.equal(verdict("{ ls; }"), "allow");
	});

	it("is the strictest of several rules texts", () => {
		const lenient = parseRules("allow *");
		assert.equal(verdict("git push", [lenient]), "allow");
		assert.equal(verdict("git push", [lenient, rules]), "ask");
		assert.equal(verdict("rm -rf x", [rules, lenient]), "deny");
	});

	it("lets a nearer rules item with `inherit replace` drop the ones above it", () => {
		const global = parseRules("deny git *\ndeny rm *\notherwise ask\n");
		const project = parseRules("inherit replace\nallow *\notherwise ask\n");
		// Sessions below the project hold the project's rules first, the global ones after.
		assert.equal(verdict("git push origin main", [project, global]), "allow");
		assert.equal(verdict("rm -rf build", [project, global]), "allow");
		// Still strictest without `inherit replace`.
		const projectStrict = parseRules("allow *\notherwise allow\n");
		assert.equal(verdict("git push origin main", [projectStrict, global]), "deny");
		// A replace item in the middle stops the ones above it, but not a nearer item below it.
		const middle = parseRules("inherit replace\nask npm *\notherwise ask\n");
		assert.equal(verdict("npm test", [projectStrict, middle, global]), "ask");
		assert.equal(
			verdict("git push", [projectStrict, middle, global]),
			"ask",
			"global's deny is ignored; middle's otherwise ask applies",
		);
	});

	it("names the rule that decided", () => {
		assert.deepEqual(decide([rules], "git push"), { verdict: "ask", because: "ask git push *" });
		assert.deepEqual(decide([rules], "make"), { verdict: "ask", because: "otherwise ask" });
		assert.deepEqual(decide([], "anything"), { verdict: "allow", because: "no rules" });
	});
});

describe("scoped folder blocks", () => {
	const scoped = parseRules(`
# Everywhere else: git and rm are refused.
deny git *
deny rm *
ask *

[in /home/me/project]
allow *
otherwise allow
`);

	it("uses a matching [in] block instead of the default block", () => {
		assert.equal(verdict("git push", [scoped], "/home/me/project"), "allow");
		assert.equal(verdict("rm -rf build", [scoped], "/home/me/project/sub/dir"), "allow");
		assert.equal(verdict("rm -rf build", [scoped], "/home/me"), "deny");
		assert.equal(verdict("git status", [scoped], "/home/me/other"), "deny");
		assert.equal(verdict("make", [scoped], "/home/me/other"), "ask");
	});

	it("does not treat a sibling with the same prefix as inside", () => {
		assert.equal(verdict("git status", [scoped], "/home/me/project2"), "deny");
	});

	it("matches `*` in a folder pattern and normalizes Windows separators", () => {
		const wildcard = parseRules("otherwise deny\n[in /Users/*/project]\nallow *\n");
		assert.equal(verdict("git push", [wildcard], "/Users/ada/project/app"), "allow");
		assert.equal(verdict("git push", [wildcard], "/Users/ada/other/app"), "deny");
		const windows = parseRules("otherwise deny\n[in C:\\Users\\ada\\project]\nallow *\n");
		assert.equal(verdict("git push", [windows], "C:\\Users\\ada\\project\\app"), "allow");
		assert.equal(verdict("git push", [windows], "C:\\Users\\ada\\other"), "deny");
		const mac = parseRules("otherwise deny\n[in /var/folders/x/app]\nallow *\n");
		assert.equal(verdict("git push", [mac], "/private/var/folders/x/app/sub"), "allow");
	});

	it("supports [not in] blocks and combines all matching scoped blocks", () => {
		const both = parseRules(`
[in /srv/app]
allow npm *
ask deploy *

[not in /home]
deny deploy *
`);
		assert.equal(
			verdict("deploy prod", [both], "/srv/app"),
			"deny",
			"in /srv/app and not in /home both match: strictest wins",
		);
		assert.equal(
			verdict("deploy prod", [both], "/home/me"),
			"ask",
			"no scoped block matches: empty default block asks",
		);
	});

	it("uses the default block when no [in] matches the folder or the folder is unknown", () => {
		const onlyScoped = parseRules("[in /home/me/project]\nallow *\notherwise allow\n");
		assert.equal(verdict("git push", [onlyScoped], "/tmp"), "ask", "empty default block: otherwise ask");
		assert.equal(verdict("git push", [onlyScoped]), "ask");
	});

	it("keeps `otherwise` per block and reports issues with bad headers", () => {
		const parsed = parseRules("[in]\nallow *\n");
		assert.equal(parsed.problems[0]?.line, 1);
		assert.equal(parsed.blocks.length, 2);
		assert.equal(parsed.blocks[1]!.scope.kind, "invalid");
	});
});

describe("explaining a command", () => {
	it("lists each simple command with its verdict and reason", () => {
		const explained = explain([rules], "git status && git push && rm -rf x");
		assert.equal(explained.verdict, "deny");
		assert.deepEqual(
			explained.segments.map(({ command, verdict, because }) => [command, verdict, because]),
			[
				["git status", "allow", "allow git *"],
				["git push", "ask", "ask git push *"],
				["rm -rf x", "deny", "deny rm -rf *"],
			],
		);
	});

	it("marks a command with substitutions as opaque, even when its visible part would be allowed", () => {
		const explained = explain([rules], "ls $(whoami)");
		assert.equal(explained.verdict, "ask");
		assert.equal(explained.opaque, true);
	});
});

describe("stats", () => {
	it("counts rules by verdict and scoped blocks", () => {
		assert.deepEqual(statsOf(rules), { total: 5, allow: 3, ask: 1, deny: 1, scoped: 0 });
		assert.deepEqual(statsOf(parseRules("[in /a]\nallow ls\n[not in /b]\ndeny rm\n")), {
			total: 2,
			allow: 1,
			ask: 0,
			deny: 1,
			scoped: 2,
		});
	});
});

describe("splitting a line", () => {
	it("splits at separators and ignores quotes, which can only make it stricter", () => {
		assert.deepEqual(simpleCommands("git status '; rm -rf /'"), ["git status '", "rm -rf /'"]);
		assert.equal(verdict("git status '; rm -rf /'"), "deny");
	});
});
