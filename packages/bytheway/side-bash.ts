// The side space's bash allowlist, pure: which command lines a side conversation may run, and why another is refused.
// A guardrail against accidents, not a sandbox: the command still runs through the conversation's shell, so the check
// refuses everything the shell could chain, redirect, expand or substitute with, and the flags of an allowed program
// that can run another program or write a file.

/** The programs a side conversation's `bash` may run: read-only ones. */
export const SIDE_BASH_ALLOW: readonly string[] = [
	"cat",
	"fd",
	"find",
	"git",
	"grep",
	"head",
	"jq",
	"ls",
	"rg",
	"tail",
];

/** Characters outside quotes that let the shell chain, redirect, substitute or run another command. */
const SHELL_OPERATORS = new Set([";", "&", "|", "<", ">", "(", ")", "`", "$", "\n", "\r"]);

/** `find` primaries that run a program or delete a file. */
const FIND_DANGEROUS: readonly string[] = ["-delete", "-exec", "-execdir", "-fls", "-ok", "-okdir"];

/** Git subcommands that only read the repository. */
const GIT_READ_ONLY: ReadonlySet<string> = new Set([
	"blame",
	"cat-file",
	"describe",
	"diff",
	"grep",
	"log",
	"ls-files",
	"ls-tree",
	"merge-base",
	"name-rev",
	"rev-parse",
	"shortlog",
	"show",
	"status",
	"whatchanged",
]);

/** Flags of `git branch` and `git tag` that only list (or filter a listing). */
const GIT_LIST_FLAGS: ReadonlySet<string> = new Set([
	"--all",
	"--color",
	"--column",
	"--contains",
	"--ignore-case",
	"--list",
	"--merged",
	"--no-abbrev",
	"--no-color",
	"--no-column",
	"--no-contains",
	"--no-merged",
	"--omit-empty",
	"--points-at",
	"--remotes",
	"--show-current",
	"--verbose",
	"-a",
	"-i",
	"-l",
	"-r",
	"-v",
	"-vv",
]);

type ParsedWords = { readonly words: string[] } | { readonly error: string };

/** Splits `command` as the shell would at whitespace, refusing every operator outside quotes. */
function parseWords(command: string): ParsedWords {
	const words: string[] = [];
	let word = "";
	let started = false;
	let quote: "'" | '"' | undefined;
	for (let at = 0; at < command.length; at++) {
		const ch = command[at]!;
		if (quote === "'") {
			if (ch === "'") quote = undefined;
			else word += ch;
			continue;
		}
		if (quote === '"') {
			if (ch === '"') {
				quote = undefined;
				continue;
			}
			if (ch === "\\" && at + 1 < command.length) {
				const next = command[at + 1]!;
				if (next === '"' || next === "\\" || next === "$" || next === "`") {
					word += next;
					at++;
					continue;
				}
			}
			if (ch === "$" || ch === "`") return { error: `${ch} is not allowed in a command here` };
			word += ch;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			started = true;
			continue;
		}
		if (ch === "\\") {
			if (at + 1 >= command.length) return { error: "a trailing backslash is not allowed here" };
			word += command[++at]!;
			started = true;
			continue;
		}
		if (SHELL_OPERATORS.has(ch)) return { error: `"${ch === "\n" ? "\\n" : ch}" is not allowed in a command here` };
		if (/\s/.test(ch)) {
			if (started) {
				words.push(word);
				word = "";
				started = false;
			}
			continue;
		}
		word += ch;
		started = true;
	}
	if (quote !== undefined) return { error: "the command has an unterminated quote" };
	if (started) words.push(word);
	return { words };
}

/**
 * Why a side conversation may not run `command` with `bash`, as the block reason the model and the person read; `undefined`
 * when it may: one simple command, its program on the allowlist, and no argument that runs another program or writes
 * a file.
 */
export function sideBashBlock(command: string): string | undefined {
	const parsed = parseWords(command);
	if ("error" in parsed) return `bytheway: ${parsed.error}`;
	const [program, ...args] = parsed.words;
	if (program === undefined) return "bytheway: the command is empty";
	if (!SIDE_BASH_ALLOW.includes(program)) {
		return `bytheway: ${program} is not on this side space's bash allowlist (${SIDE_BASH_ALLOW.join(" / ")})`;
	}
	return programBlock(program, args);
}

/** Whether `arg` is a `git branch` / `git tag` flag that only lists or filters the listing. */
function gitListsByFlag(arg: string): boolean {
	return (
		GIT_LIST_FLAGS.has(arg) ||
		arg.startsWith("--sort=") ||
		arg.startsWith("--format=") ||
		arg.startsWith("--points-at=") ||
		arg.startsWith("--contains=") ||
		arg.startsWith("--no-contains=") ||
		/^-n\d*$/.test(arg)
	);
}

/** Why `program`'s `args` are refused (`undefined`: they are allowed). */
function programBlock(program: string, args: readonly string[]): string | undefined {
	switch (program) {
		case "rg":
			return rgBlock(args);
		case "fd":
			return fdBlock(args);
		case "find":
			return findBlock(args);
		case "git":
			return gitBlock(args);
		default:
			return undefined;
	}
}

function rgBlock(args: readonly string[]): string | undefined {
	for (const arg of args) {
		if (arg === "--pre" || arg.startsWith("--pre=") || arg === "--pre-glob" || arg.startsWith("--pre-glob=")) {
			return `bytheway: rg ${arg} can run another program; it is not allowed here`;
		}
		if (arg === "--search-zip" || arg === "-z" || /^-[^-]*z/.test(arg)) {
			return "bytheway: rg -z (--search-zip) can run a decompressor; it is not allowed here";
		}
	}
	return undefined;
}

function fdBlock(args: readonly string[]): string | undefined {
	for (const arg of args) {
		if (arg === "--exec" || arg === "--exec-batch" || arg.startsWith("--exec=") || arg.startsWith("--exec-batch=")) {
			return `bytheway: fd ${arg} can run another program; it is not allowed here`;
		}
		if (/^-[^-]*[xX]/.test(arg)) return `bytheway: fd ${arg} can run another program; it is not allowed here`;
	}
	return undefined;
}

function findBlock(args: readonly string[]): string | undefined {
	for (const arg of args) {
		if (FIND_DANGEROUS.includes(arg) || arg.startsWith("-fprint")) {
			return `bytheway: find ${arg} can run a program or write a file; it is not allowed here`;
		}
	}
	return undefined;
}

function gitBlock(args: readonly string[]): string | undefined {
	let at = 0;
	while (at < args.length) {
		const arg = args[at]!;
		if (arg === "-C") {
			if (args[at + 1] === undefined) return "bytheway: git -C needs a directory here";
			at += 2;
			continue;
		}
		if (arg === "-P" || arg === "--no-pager" || arg === "--no-color") {
			at++;
			continue;
		}
		break;
	}
	const sub = args[at];
	const rest = args.slice(at + 1);
	if (sub === undefined) return "bytheway: git needs a read-only subcommand here (status, diff, log, ...)";
	if (sub.startsWith("-")) {
		return `bytheway: git ${sub} is not allowed here; name a read-only subcommand (status, diff, log, ...)`;
	}
	if (sub === "branch" || sub === "tag") {
		let lists = false;
		for (const arg of rest) {
			if (!arg.startsWith("-")) continue;
			if (!gitListsByFlag(arg))
				return `bytheway: git ${sub} ${arg} can change the repository; it is not allowed here`;
			lists = true;
		}
		for (const arg of rest) {
			if (!arg.startsWith("-") && !lists)
				return `bytheway: git ${sub} ${arg} can change the repository; it is not allowed here`;
		}
		return undefined;
	}
	if (sub === "stash") {
		const first = rest[0];
		if (first !== "list" && first !== "show") {
			return "bytheway: only `git stash list` and `git stash show` are allowed here";
		}
		return undefined;
	}
	if (sub === "remote") {
		for (const arg of rest) {
			if (arg !== "-v" && arg !== "--verbose") {
				return `bytheway: git remote ${arg} is not allowed here`;
			}
		}
		return undefined;
	}
	if (!GIT_READ_ONLY.has(sub)) return `bytheway: git ${sub} can change the repository; it is not allowed here`;
	for (const arg of rest) {
		const writesOrRuns =
			arg === "--output" ||
			arg.startsWith("--output=") ||
			arg === "--ext-diff" ||
			arg.startsWith("--open-files-in-pager") ||
			(sub === "grep" && /^-[^-]*O/.test(arg));
		if (writesOrRuns) return `bytheway: git ${sub} ${arg} can write a file or run a program; it is not allowed here`;
	}
	return undefined;
}
