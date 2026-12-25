// Quick, deliberately rough hints about what a command does, shown on the approval card. Pure and best-effort:
// these labels help a person scan a command, they are not a security analysis and never decide a verdict.

import { simpleCommands } from "./rules.ts";

/** A risk hint's code; the page maps it to a localized label. */
export type RiskCode =
	| "privilege"
	| "disk"
	| "delete"
	| "git-destructive"
	| "download-exec"
	| "substitution"
	| "write-files"
	| "git-push"
	| "publish"
	| "shell"
	| "process"
	| "permissions"
	| "network";

/** How much attention a hint asks for. */
export type RiskSeverity = "high" | "medium" | "low";

/** One hint about a command. */
export type Risk = { readonly code: RiskCode; readonly severity: RiskSeverity };

/** What `analyzeCommand` finds. */
export type CommandAnalysis = { readonly risks: readonly Risk[] };

const SEVERITY: Record<RiskCode, RiskSeverity> = {
	privilege: "high",
	disk: "high",
	delete: "high",
	"git-destructive": "high",
	"download-exec": "high",
	substitution: "medium",
	"write-files": "medium",
	"git-push": "medium",
	publish: "medium",
	shell: "medium",
	process: "medium",
	permissions: "medium",
	network: "low",
};

const ORDER: readonly RiskCode[] = [
	"privilege",
	"disk",
	"delete",
	"git-destructive",
	"download-exec",
	"substitution",
	"write-files",
	"git-push",
	"publish",
	"shell",
	"process",
	"permissions",
	"network",
];

const SEVERITY_RANK: Record<RiskSeverity, number> = { high: 0, medium: 1, low: 2 };
const DELETE_COMMANDS = new Set(["rm", "rmdir", "unlink", "shred", "srm"]);
const PERMISSION_COMMANDS = new Set(["chmod", "chown", "chgrp", "setfacl", "chattr"]);
const PROCESS_COMMANDS = new Set(["kill", "pkill", "killall", "shutdown", "reboot", "halt", "poweroff"]);
const NETWORK_COMMANDS = new Set(["curl", "wget", "http", "https", "ssh", "scp", "sftp"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

/** Detects the hints in a command line. */
export function analyzeCommand(command: string): CommandAnalysis {
	const found = new Set<RiskCode>();
	const add = (code: RiskCode) => {
		found.add(code);
	};

	for (const simple of simpleCommands(command)) {
		const tokens = tokensOf(simple);
		if (tokens.length > 0) inspect(tokens, add);
	}
	if (/\$\(|`/.test(command)) add("substitution");
	if (writesByRedirection(command)) add("write-files");
	if (pipesIntoShell(command)) add("download-exec");
	const risks = [...found]
		.map((code) => ({ code, severity: SEVERITY[code] }))
		.sort(
			(a, b) =>
				SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || ORDER.indexOf(a.code) - ORDER.indexOf(b.code),
		);
	return { risks };
}

function inspect(tokens: readonly string[], add: (code: RiskCode) => void): void {
	let rest = tokens;
	for (let guard = 0; guard < 8 && rest.length > 0; guard++) {
		const exec = commandName(rest[0]!);
		if (exec === "sudo" || exec === "doas") {
			add("privilege");
			rest = skipOptions(rest.slice(1), SUDO_VALUE_FLAGS);
			continue;
		}
		if (exec === "env") {
			rest = skipEnv(rest.slice(1));
			continue;
		}
		if (exec === "nohup" || exec === "command" || exec === "time" || exec === "builtin") {
			rest = skipOptions(rest.slice(1), EMPTY);
			continue;
		}
		if (exec === "xargs") {
			rest = skipOptions(rest.slice(1), XARGS_VALUE_FLAGS);
			continue;
		}
		inspectCommand(exec, rest.slice(1), add);
		return;
	}
}

function inspectCommand(exec: string, args: readonly string[], add: (code: RiskCode) => void): void {
	if (DELETE_COMMANDS.has(exec)) add("delete");
	if (exec === "find") {
		for (let i = 0; i < args.length; i++) {
			const arg = args[i]!;
			if (arg === "-delete") add("delete");
			if ((arg === "-exec" || arg === "-execdir" || arg === "-ok") && args[i + 1] !== undefined) {
				if (DELETE_COMMANDS.has(commandName(args[i + 1]!))) add("delete");
			}
		}
	}
	if (exec === "git") inspectGit(args, add);
	if (PERMISSION_COMMANDS.has(exec)) add("permissions");
	if (PROCESS_COMMANDS.has(exec)) add("process");
	if (
		exec === "systemctl" &&
		args.some((arg) => ["stop", "restart", "kill", "reload", "poweroff", "reboot"].includes(arg))
	) {
		add("process");
	}
	if (
		exec === "dd" ||
		exec === "mkfs" ||
		exec.startsWith("mkfs.") ||
		exec === "fdisk" ||
		exec === "parted" ||
		exec === "wipefs"
	) {
		add("disk");
	}
	if (
		exec === "diskutil" &&
		args.some((arg) => ["eraseDisk", "eraseVolume", "partitionDisk", "zeroDisk", "secureErase"].includes(arg))
	) {
		add("disk");
	}
	if (
		(["npm", "pnpm", "yarn", "bun", "cargo", "poetry", "uv"].includes(exec) && args.includes("publish")) ||
		(exec === "gem" && args.includes("push")) ||
		(exec === "twine" && args.includes("upload")) ||
		(exec === "docker" && args[0] === "push")
	) {
		add("publish");
	}
	if (NETWORK_COMMANDS.has(exec)) add("network");
	if (exec === "tee" || exec === "truncate") add("write-files");
	if (
		(exec === "sed" || exec === "perl") &&
		args.some((arg) => arg === "-i" || arg.startsWith("-i") || arg === "--in-place")
	) {
		add("write-files");
	}
	if (exec === "eval") add("shell");
	if (SHELLS.has(exec) && args.some((arg) => arg === "-c")) add("shell");
}

function inspectGit(args: readonly string[], add: (code: RiskCode) => void): void {
	const parsed = gitSubcommand(args);
	if (parsed === undefined) return;
	const { sub, rest } = parsed;
	if (sub === "push") {
		add("git-push");
		const forced = rest.some(
			(arg) => arg === "-f" || arg === "-d" || arg.startsWith("--force") || arg === "--mirror" || arg === "--delete",
		);
		if (forced) add("git-destructive");
		return;
	}
	if (sub === "reset" && rest.includes("--hard")) add("git-destructive");
	if (sub === "clean" && rest.some((arg) => arg === "--force" || /^-[A-Za-z]*f/.test(arg))) add("git-destructive");
	if (sub === "checkout" && (rest.includes("--") || rest.includes("-f") || rest.includes("--force")))
		add("git-destructive");
	if (sub === "restore" && !(rest.includes("--staged") && !rest.includes("--worktree"))) add("git-destructive");
	if (sub === "branch" && rest.some((arg) => arg === "-D" || arg === "--delete")) add("git-destructive");
	if (sub === "stash" && (rest[0] === "drop" || rest[0] === "clear")) add("git-destructive");
}

function gitSubcommand(
	args: readonly string[],
): { readonly sub: string; readonly rest: readonly string[] } | undefined {
	const valueFlags = new Set([
		"-C",
		"-c",
		"--git-dir",
		"--work-tree",
		"--namespace",
		"--super-prefix",
		"--config-env",
	]);
	let i = 0;
	while (i < args.length) {
		const arg = args[i]!;
		if (arg === "--") {
			i++;
			break;
		}
		if (arg.startsWith("-")) {
			i += valueFlags.has(arg) ? 2 : 1;
			continue;
		}
		return { sub: arg, rest: args.slice(i + 1) };
	}
	return undefined;
}

const EMPTY: ReadonlySet<string> = new Set();
const SUDO_VALUE_FLAGS = new Set([
	"-u",
	"--user",
	"-g",
	"--group",
	"-p",
	"--prompt",
	"-C",
	"--close-from",
	"-h",
	"--host",
	"-r",
	"--role",
	"-t",
	"--type",
	"-T",
	"--command-timeout",
	"-U",
	"--other-user",
	"-R",
	"--chroot",
	"-D",
	"--chdir",
]);
const XARGS_VALUE_FLAGS = new Set(["-I", "-n", "-P", "-L", "-s", "-d", "-a", "-E"]);

function skipOptions(tokens: readonly string[], valueFlags: ReadonlySet<string>): readonly string[] {
	let i = 0;
	while (i < tokens.length) {
		const arg = tokens[i]!;
		if (arg === "--") return tokens.slice(i + 1);
		if (!arg.startsWith("-") || arg === "-") break;
		i += valueFlags.has(arg) ? 2 : 1;
	}
	return tokens.slice(i);
}

function skipEnv(tokens: readonly string[]): readonly string[] {
	let i = 0;
	while (i < tokens.length) {
		const arg = tokens[i]!;
		if (arg === "--") {
			i++;
			break;
		}
		if (arg.startsWith("-")) {
			i += ["-u", "-C", "-S", "--unset", "--chdir"].includes(arg) ? 2 : 1;
			continue;
		}
		if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) {
			i++;
			continue;
		}
		break;
	}
	return tokens.slice(i);
}

function tokensOf(simple: string): string[] {
	return simple
		.split(/\s+/)
		.map(unquote)
		.filter((token) => token !== "");
}

function unquote(token: string): string {
	return token.replace(/^(['"])(.*)\1$/, "$2");
}

function commandName(token: string): string {
	const path = unquote(token).replace(/\\/g, "/");
	const base = path.slice(path.lastIndexOf("/") + 1);
	return base.replace(/\.exe$/i, "");
}

function writesByRedirection(command: string): boolean {
	const bare = command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "");
	return /(^|[^0-9<>&])>>?(?![&])/.test(bare);
}

function pipesIntoShell(command: string): boolean {
	return /\b(?:curl|wget)\b[^|;\n]*\|\s*(?:sudo\s+)?(?:env\s+)?(?:\S*\/)?(?:ba|z|da|k|fi)?sh\b/i.test(command);
}
