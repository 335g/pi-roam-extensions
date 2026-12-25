// Bash rules: which commands an agent runs at once, which wait for a person, and which it may not run.
// Pure, no Pi Roam import: the worker's gate decides with it, the page checks and tests a text with it.
//
// A rules text is a small line-based language:
//   - `allow <pattern>`, `ask <pattern>`, `deny <pattern>`: a rule for simple commands matching <pattern>.
//   - `otherwise allow|ask|deny`: the verdict in a block when no rule matches (default: ask).
//   - `inherit strictest|replace` (default: strictest): how a rules item combines with rules at places above it.
//   - `# comments` and blank lines are ignored.
//
// A text may hold scoped blocks, started by a header:
//   - `[in <folder-pattern>]`: rules for a session whose working folder is that folder or below it.
//   - `[not in <folder-pattern>]`: rules for every other working folder.
// Rules before the first header form the default block. When one or more scoped blocks match the working folder, only
// those blocks apply; otherwise the default block does. A folder pattern is a path where `*` matches any text; a path
// without `*` also matches every folder below it. Matching normalizes `\` and `/`, so one text works on both kinds of
// machine (a drive root such as `C:` keeps its spelling).
//
// A pattern matches a whole simple command, words compared with whitespace collapsed: `*` matches any text, and a
// pattern ending in ` *` also matches the command without arguments (`git diff *` matches `git diff` and
// `git diff a.txt`).
//
// A command line is split into its simple commands at `;`, `&`, `&&`, `|`, `||` and line breaks, each checked on its
// own: the strictest verdict wins (deny over ask over allow), and in each command deny rules win over ask rules, which
// win over allow rules (`allow git *` with `ask git push *` asks for a push). The split ignores quotes, so a quoted
// separator splits too: that can only make a verdict stricter. A command the split can't see into (`$(…)`, backticks,
// `<(…)`, `>(…)`) is asked at least. Leading `NAME=value` assignments and grouping (`(`, `{`, `!`) are skipped before
// matching.
//
// Rules are a convenience, not a sandbox: `allow find *` also allows `find . -exec rm {} +`, and `allow echo *` a
// redirection into any file. Allow narrow patterns.

/** A rule's verdict; also what an unmatched command gets (`otherwise`). */
export type Verdict = "allow" | "ask" | "deny";

/** How a rules item combines with rules items at places above it. */
export type Inherit = "strictest" | "replace";

/** What a block applies to: every working folder (default) or a folder condition. */
export type Scope =
	| { readonly kind: "default" }
	| { readonly kind: "in"; readonly pattern: string }
	| { readonly kind: "not-in"; readonly pattern: string }
	| { readonly kind: "invalid"; readonly text: string };

/** One parsed rule: its verdict, its pattern as written, and its matcher. */
export type Rule = { readonly verdict: Verdict; readonly pattern: string; readonly matches: RegExp };

/** A block of rules: its scope, its rules, its fallback verdict and the line its scope started on (0 for default). */
export type RuleBlock = {
	readonly scope: Scope;
	readonly rules: readonly Rule[];
	readonly otherwise: Verdict;
	readonly line: number;
};

/** A line a rules text couldn't read; it is skipped. */
export type RuleProblem = { readonly line: number; readonly text: string };

/** A parsed rules text: its blocks (the default block first), its inheritance mode and the lines it couldn't read. */
export type Rules = {
	readonly blocks: readonly RuleBlock[];
	readonly inherit: Inherit;
	readonly problems: readonly RuleProblem[];
};

/** The context a rule is evaluated in: the agent's working folder, when known. */
export type RuleContext = { readonly cwd?: string | undefined };

/** What `decide` answers: the verdict, and the rule or condition that gave it. */
export type Decision = { readonly verdict: Verdict; readonly because: string };

/** One simple command's part in an explanation: its text, verdict and reason. */
export type ExplainedSegment = { readonly command: string; readonly verdict: Verdict; readonly because: string };

/** `decide` plus the simple commands it looked at and whether a command substitution made it opaque. */
export type Explanation = Decision & { readonly segments: readonly ExplainedSegment[]; readonly opaque: boolean };

/** Counts for a compact summary of a rules text. */
export type RuleStats = {
	readonly total: number;
	readonly allow: number;
	readonly ask: number;
	readonly deny: number;
	readonly scoped: number;
};

/** The rules a new rules thing starts with: read-only commands allowed, the rest asked. */
export const DEFAULT_RULES = `# One rule per line: allow, ask or deny a pattern; * matches any text.
# The strictest matching rule wins: deny, then ask, then allow.
# Scoped blocks: [in /path/to/project] applies when the working folder is there or below it;
# rules before the first block apply everywhere else. Put \`inherit replace\` first to ignore
# rules from places above this one too.
allow ls *
allow cat *
allow pwd
allow git status *
allow git diff *
allow git log *
allow rg *
ask git push *
deny rm -rf /*
otherwise ask
`;

const VERDICTS: readonly Verdict[] = ["allow", "ask", "deny"];
const OPAQUE = /\$\(|`|<\(|>\(/;
const OPAQUE_REASON = "a command it can't see into ($(…), `…`)";

/** Parses a rules text; lines it can't read are listed in `problems` and otherwise skipped. */
export function parseRules(text: string): Rules {
	const blocks: RuleBlock[] = [block({ kind: "default" }, 0)];
	let defaultBlock = blocks[0]!;
	let current = defaultBlock;
	let inherit: Inherit = "strictest";
	const problems: RuleProblem[] = [];

	const replaceBlock = (next: RuleBlock) => {
		if (current === defaultBlock) {
			defaultBlock = next;
			blocks[0] = next;
		} else {
			blocks[blocks.length - 1] = next;
		}
		current = next;
	};

	text.split("\n").forEach((raw, index) => {
		const line = raw.trim();
		const at = index + 1;
		if (line === "" || line.startsWith("#")) return;

		if (line.startsWith("[")) {
			const header = /^\[\s*(not\s+)?in\s+(.+?)\s*\]$/i.exec(line);
			if (header === null) {
				problems.push({ line: at, text: line });
				const invalid: RuleBlock = block({ kind: "invalid", text: line }, at);
				blocks.push(invalid);
				current = invalid;
				return;
			}
			const pattern = header[2]!.trim();
			if (pattern === "") {
				problems.push({ line: at, text: line });
				const invalid: RuleBlock = block({ kind: "invalid", text: line }, at);
				blocks.push(invalid);
				current = invalid;
				return;
			}
			const scoped = block(header[1] === undefined ? { kind: "in", pattern } : { kind: "not-in", pattern }, at);
			blocks.push(scoped);
			current = scoped;
			return;
		}

		const [word = "", ...rest] = line.split(/\s+/);
		if (word === "inherit") {
			const mode = rest.join(" ");
			if (mode === "strictest" || mode === "replace") inherit = mode;
			else problems.push({ line: at, text: line });
			return;
		}
		if (word === "otherwise") {
			const value = rest.length === 1 ? rest[0] : undefined;
			if (value !== undefined && isVerdict(value)) replaceBlock({ ...current, otherwise: value });
			else problems.push({ line: at, text: line });
			return;
		}
		if (isVerdict(word)) {
			const pattern = rest.join(" ");
			if (pattern === "") {
				problems.push({ line: at, text: line });
				return;
			}
			replaceBlock({ ...current, rules: [...current.rules, { verdict: word, pattern, matches: matcher(pattern) }] });
			return;
		}
		problems.push({ line: at, text: line });
	});

	return { blocks, inherit, problems };
}

/**
 * The verdict for `command` under `layers`, ordered nearest first (the rules item at the session's place, then the
 * ones above it). A layer with `inherit replace` stops the layers above it from applying. Within the effective layers
 * the strictest verdict wins.
 */
export function decide(layers: readonly Rules[], command: string, context: RuleContext = {}): Decision {
	const effective = effectiveLayers(layers);
	if (effective.length === 0) return { verdict: "allow", because: "no rules" };
	let strictest = decideLayer(effective[0]!, command, context.cwd);
	for (const layer of effective.slice(1)) {
		const decision = decideLayer(layer, command, context.cwd);
		if (rank(decision.verdict) > rank(strictest.verdict)) strictest = decision;
	}
	return strictest;
}

/** `decide` plus the simple commands it evaluated and whether the command has opaque substitutions. */
export function explain(layers: readonly Rules[], command: string, context: RuleContext = {}): Explanation {
	const decision = decide(layers, command, context);
	const effective = effectiveLayers(layers);
	const segments: ExplainedSegment[] = simpleCommands(command).map((simple) => {
		const decided = decideSimpleAcross(effective, simple, context.cwd);
		return { command: simple, ...decided };
	});
	return { ...decision, segments, opaque: OPAQUE.test(command) };
}

/** The rules text with its `inherit` directive set to `mode` (strictest removes the directive: it is the default). */
export function setInherit(text: string, mode: Inherit): string {
	const lines = text.split("\n");
	const directive = /^\s*inherit(?:\s|$)/;
	const has = lines.some((line) => directive.test(line));
	let next: string[];
	if (has) {
		let replaced = false;
		next = lines.flatMap((line) => {
			if (!directive.test(line)) return [line];
			if (replaced) return [];
			replaced = true;
			return mode === "replace" ? [`inherit ${mode}`] : [];
		});
	} else if (mode === "replace") {
		next = [`inherit ${mode}`, ...lines];
	} else {
		next = lines;
	}
	return next.join("\n");
}

/** Counts of rules by verdict and scoped blocks, for the Settings summary. */
export function statsOf(rules: Rules): RuleStats {
	const stats = { total: 0, allow: 0, ask: 0, deny: 0, scoped: 0 };
	for (const each of rules.blocks) {
		if (each.scope.kind === "in" || each.scope.kind === "not-in") stats.scoped++;
		for (const rule of each.rules) {
			stats.total++;
			stats[rule.verdict]++;
		}
	}
	return stats;
}

/** A command line's simple commands, whitespace collapsed, assignments and grouping in front skipped. */
export function simpleCommands(command: string): string[] {
	return command
		.split(/&&|\|\||[;&|\n]/)
		.map((part) =>
			part
				.replace(/^[\s({!]+/, "")
				.replace(/[\s)}]+$/, "")
				.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "")
				.replace(/\s+/g, " "),
		)
		.filter((part) => part !== "");
}

/** Builds a mutable block (its fields are readonly for callers; parsing replaces blocks instead of mutating them). */
function block(scope: Scope, line: number): RuleBlock {
	return { scope, rules: [], otherwise: "ask", line };
}

/** The layers that apply, nearest first: up to and including the first one that replaces the rules above it. */
function effectiveLayers(layers: readonly Rules[]): readonly Rules[] {
	const effective: Rules[] = [];
	for (const layer of layers) {
		effective.push(layer);
		if (layer.inherit === "replace") break;
	}
	return effective;
}

/** One layer's verdict for a whole command line. */
function decideLayer(rules: Rules, command: string, cwd: string | undefined): Decision {
	const active = activeBlocks(rules, cwd);
	let strictest: Decision | undefined;
	for (const each of active) {
		const decision = decideBlock(each, command);
		if (strictest === undefined || rank(decision.verdict) > rank(strictest.verdict)) strictest = decision;
	}
	return strictest ?? { verdict: "allow", because: "no rules" };
}

/** One block's verdict for a whole command line: opaque commands are asked at least, then its simple commands. */
function decideBlock(block: RuleBlock, command: string): Decision {
	const opaque = OPAQUE.test(command);
	let strictest: Decision | undefined = opaque
		? { verdict: block.otherwise === "deny" ? "deny" : "ask", because: OPAQUE_REASON }
		: undefined;
	for (const simple of simpleCommands(command)) {
		const decision = decideSimple(block, simple);
		if (strictest === undefined || rank(decision.verdict) > rank(strictest.verdict)) strictest = decision;
	}
	return strictest ?? { verdict: block.otherwise, because: `otherwise ${block.otherwise}` };
}

/** One simple command's verdict in a block: deny rules first, then ask, then allow, then `otherwise`. */
function decideSimple(block: RuleBlock, command: string): Decision {
	for (const verdict of ["deny", "ask", "allow"] as const) {
		const rule = block.rules.find((each) => each.verdict === verdict && each.matches.test(command));
		if (rule !== undefined) return { verdict, because: `${rule.verdict} ${rule.pattern}` };
	}
	return { verdict: block.otherwise, because: `otherwise ${block.otherwise}` };
}

/** One simple command's verdict across effective layers. */
function decideSimpleAcross(layers: readonly Rules[], command: string, cwd: string | undefined): Decision {
	let strictest: Decision | undefined;
	for (const layer of layers) {
		for (const each of activeBlocks(layer, cwd)) {
			const decision = decideSimple(each, command);
			if (strictest === undefined || rank(decision.verdict) > rank(strictest.verdict)) strictest = decision;
		}
	}
	return strictest ?? { verdict: "allow", because: "no rules" };
}

/** The blocks of a layer that apply to `cwd`: matching scoped blocks, else the default block. */
function activeBlocks(rules: Rules, cwd: string | undefined): readonly RuleBlock[] {
	const scoped = rules.blocks.filter((each) => each.scope.kind !== "default");
	const matching = scoped.filter((each) => scopeMatches(each.scope, cwd));
	if (matching.length > 0) return matching;
	return [rules.blocks[0] ?? { scope: { kind: "default" }, rules: [], otherwise: "ask", line: 0 }];
}

function scopeMatches(scope: Scope, cwd: string | undefined): boolean {
	if (scope.kind === "in") return under(cwd, scope.pattern);
	if (scope.kind === "not-in") return !under(cwd, scope.pattern);
	return false;
}

/** Whether `cwd` is `pattern` or inside it. A missing cwd matches no `in` pattern. */
function under(cwd: string | undefined, pattern: string): boolean {
	if (cwd === undefined || cwd.trim() === "") return false;
	const path = normalizePath(cwd.trim());
	const raw = normalizePath(pattern.trim());
	if (raw === "/") return path.startsWith("/");
	const base = raw.replace(/\/+$/, "");
	if (base === "") return false;
	const body = base
		.split("*")
		.map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
		.join(".*");
	return new RegExp(`^${body}(?:/.*)?$`, "s").test(path);
}

function normalizePath(path: string): string {
	const slashed = path.replace(/\\/g, "/");
	// macOS mounts /var, /tmp and /etc as symlinks under /private; both spellings name the same folder.
	return slashed.replace(/^\/private\/(?=(?:var|tmp|etc)(?:\/|$))/, "/");
}

/** A pattern's matcher over a whole simple command. */
function matcher(pattern: string): RegExp {
	const words = pattern.replace(/\s+/g, " ");
	const open = words.endsWith(" *");
	const body = (open ? words.slice(0, -2) : words)
		.split("*")
		.map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
		.join(".*");
	return new RegExp(`^${body}${open ? "(?: .*)?" : ""}$`, "s");
}

function isVerdict(word: string | undefined): word is Verdict {
	return word !== undefined && VERDICTS.some((each) => each === word);
}

function rank(verdict: Verdict): number {
	return VERDICTS.indexOf(verdict);
}
