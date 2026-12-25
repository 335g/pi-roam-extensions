// How the approval form presents a command line: one visible line per `&&`-chained command, with leading `cd`
// commands folded into the working folder shown above the list. Pure, shared by the form and its tests.

/** The displayed form of a command line. */
export type CommandView = {
	/** Where the commands start working: the session's folder, adjusted by leading `cd` commands. */
	readonly folder: string | undefined;
	/** The commands shown to the person, split at `&&` and line breaks, without the folded leading `cd` commands. */
	readonly commands: readonly string[];
	/** How many leading `cd` commands were folded into `folder` (to drop them from the rules breakdown too). */
	readonly folded: number;
};

/** Presents `command` for the approval form, starting in `cwd`. */
export function commandView(command: string, cwd: string | undefined): CommandView {
	const parts = splitParts(command);
	const base = cwd === undefined || cwd.trim() === "" ? undefined : cwd.trim();
	let folder = base;
	let folded = 0;
	// A lone `cd` stays visible: folding it would leave no command at all.
	while (parts.length - folded > 1) {
		const target = cdTarget(parts[folded]!);
		if (target === undefined) break;
		folder = resolveFolder(folder, target);
		folded++;
	}
	return { folder, commands: parts.slice(folded), folded };
}

/** Splits a command line at unquoted `&&` and line breaks, keeping each command's text as written. */
function splitParts(command: string): string[] {
	const parts: string[] = [];
	let current = "";
	let quote: "'" | '"' | undefined;
	let escaped = false;
	const push = () => {
		const part = current.trim();
		if (part !== "") parts.push(part);
		current = "";
	};
	for (let at = 0; at < command.length; at++) {
		const ch = command[at]!;
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (quote !== undefined) {
			current += ch;
			if (ch === "\\" && quote === '"') escaped = true;
			else if (ch === quote) quote = undefined;
			continue;
		}
		if (ch === "\\") {
			// A backslash escapes shell syntax, but stays part of a Windows path such as `..\x`.
			if (escapesNext(command[at + 1])) escaped = true;
			current += ch;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === "\n") {
			push();
			continue;
		}
		if (ch === "&" && command[at + 1] === "&") {
			push();
			at++;
			continue;
		}
		current += ch;
	}
	push();
	return parts;
}

/** A leading `cd` command's target, or `undefined` when the part is no plain `cd` we can fold. */
function cdTarget(part: string): string | undefined {
	if (hasShellOperator(part)) return undefined;
	const tokens = wordsOf(part);
	if (tokens[0] !== "cd") return undefined;
	let at = 1;
	while (at < tokens.length) {
		const token = tokens[at]!;
		if (token === "--") {
			at++;
			break;
		}
		if (token.startsWith("-") && token !== "-") {
			at++;
			continue;
		}
		break;
	}
	if (tokens.length !== at + 1) return undefined;
	const target = tokens[at];
	if (target === undefined || target === "" || target === "-") return undefined;
	return target;
}

/** Whether a part has a shell operator besides the `&&` that split it: only a plain `cd` may be folded. */
function hasShellOperator(part: string): boolean {
	let quote: "'" | '"' | undefined;
	let escaped = false;
	for (let at = 0; at < part.length; at++) {
		const ch = part[at]!;
		if (escaped) {
			escaped = false;
			continue;
		}
		if (quote !== undefined) {
			if (ch === "\\" && quote === '"') escaped = true;
			else if (ch === quote) quote = undefined;
			continue;
		}
		if (ch === "\\") {
			if (escapesNext(part[at + 1])) escaped = true;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (";|<>`$&".includes(ch)) return true;
	}
	return false;
}

/** Shell-like words, removing quotes. */
function wordsOf(text: string): string[] {
	const words: string[] = [];
	let word = "";
	let started = false;
	let quote: "'" | '"' | undefined;
	let escaped = false;
	const push = () => {
		if (!started) return;
		words.push(word);
		word = "";
		started = false;
	};
	for (let at = 0; at < text.length; at++) {
		const ch = text[at]!;
		if (escaped) {
			word += ch;
			escaped = false;
			started = true;
			continue;
		}
		if (quote !== undefined) {
			if (ch === quote) {
				quote = undefined;
				started = true;
			} else if (ch === "\\" && quote === '"' && escapesNext(text[at + 1])) {
				escaped = true;
			} else {
				word += ch;
				started = true;
			}
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			started = true;
			continue;
		}
		if (ch === "\\") {
			if (escapesNext(text[at + 1])) escaped = true;
			else word += ch;
			started = true;
			continue;
		}
		if (/\s/.test(ch)) {
			push();
			continue;
		}
		word += ch;
		started = true;
	}
	push();
	return words;
}

/** Whether a backslash escapes the next character (shell syntax or whitespace), not a Windows path separator. */
function escapesNext(next: string | undefined): boolean {
	return next !== undefined && (/\s/.test(next) || "'\"\\&|;<>$`".includes(next));
}

/**
 * `folder`'s path relative to `project` when it is inside `project`, always starting with `./` so it reads at once as
 * relative; `undefined` when outside.
 */
export function relativeToProject(folder: string | undefined, project: string | undefined): string | undefined {
	if (folder === undefined || project === undefined) return undefined;
	if (folder.trim() === "" || project.trim() === "") return undefined;
	const target = comparableFolder(folder);
	const base = comparableFolder(project);
	const prefix = base.endsWith("/") ? base : `${base}/`;
	const relative = target === base ? "" : target.startsWith(prefix) ? target.slice(prefix.length) : undefined;
	if (relative === undefined) return undefined;
	return `./${relative}`;
}

function comparableFolder(path: string): string {
	return normalizePath(path.trim())
		.replace(/\\/g, "/")
		.replace(/^([a-z]):/, (_match, drive: string) => `${drive.toUpperCase()}:`);
}

/** Resolves `target` against `base`, normalizing `.` and `..`; keeps `~` paths as typed. */
function resolveFolder(base: string | undefined, target: string): string {
	if (target === "~" || target.startsWith("~/") || target.startsWith("~\\")) return target;
	if (isAbsolutePath(target)) return normalizePath(target);
	if (base === undefined || base === "") return normalizePath(target);
	const separator = usesBackslash(base) ? "\\" : "/";
	const trimmed = base.replace(/[\\/]+$/, "");
	return normalizePath(`${trimmed}${separator}${target}`);
}

function isAbsolutePath(path: string): boolean {
	return path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(path);
}

function usesBackslash(path: string): boolean {
	return path.includes("\\") && !path.includes("/");
}

/** Normalizes a path's `.` and `..` segments while keeping its root and separator style. */
function normalizePath(path: string): string {
	const backslash = usesBackslash(path);
	const slashed = path.replace(/\\/g, "/");
	const unc = slashed.startsWith("//");
	const drive = /^([A-Za-z]:)(?:\/|$)/.exec(slashed)?.[1];
	let prefix = "";
	let rest = slashed;
	if (unc) {
		prefix = "//";
		rest = slashed.replace(/^\/+/, "");
	} else if (drive !== undefined) {
		prefix = `${drive}/`;
		rest = slashed.slice(drive.length).replace(/^\/+/, "");
	} else if (slashed.startsWith("/")) {
		prefix = "/";
		rest = slashed.slice(1);
	}
	const segments: string[] = [];
	for (const segment of rest.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (segments.length > 0 && segments.at(-1) !== "..") segments.pop();
			else if (prefix === "") segments.push("..");
			continue;
		}
		segments.push(segment);
	}
	let joined = `${prefix}${segments.join("/")}`;
	if (joined === "" && prefix === "/") joined = "/";
	return backslash ? joined.replace(/\//g, "\\") : joined;
}
