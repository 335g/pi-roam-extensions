import type { CompleteText } from "./llm.ts";

export type { CompleteText };

import { determineType, extractSubject, formatFullMessage, generateCommitMessage } from "./commit-message.ts";
import { COMMIT_TYPES, type CommitType } from "./commit-types.ts";
import type { AutocommitConfig } from "./config.ts";
import { isJapanese, resolvedLanguageName } from "./config.ts";
import type { ParsedNameStatus } from "./git-parser.ts";
import { parseNameStatus } from "./git-parser.ts";
import { hasScopeMapping, injectScopeIntoMessage } from "./scope-resolver.ts";

/**
 * Commit prompt module — the deep module owning prompt assembly, the LLM-call
 * adapter, response cleanup, and deterministic scope injection for commit
 * messages.
 *
 * Two interface methods:
 * - {@link completeSingleMessage} — single-commit generation, falls back to
 *   the heuristic when the LLM is unavailable.
 * - {@link completeCommitGroups} — commit-group proposition; throws on
 *   inference failure.
 *
 * Behind the seam: language switching rules, the COMMIT_TYPES reference, the
 * scope-mapping subject-format rule, the LLM adapter (statically imported by
 * default, injectable for tests), response cleanup, group parsing, scope
 * injection, and the heuristic fallback.
 */

// ── Diff size limit ───────────────────────────────────────

/**
 * Largest staged diff (in characters) handed to the LLM.
 *
 * A diff above this is not a commit-sized change — vendored dependencies,
 * build artifacts, data dumps. Building a request body around it makes the
 * SDK's `JSON.stringify` allocate hundreds of MB and V8 aborts the whole
 * process (`Zone Allocation failed`) before any error handling can run, so
 * over the limit the LLM is skipped and the single-commit/heuristic path
 * takes over instead.
 */
export const MAX_LLM_DIFF_CHARS = 200_000;

/** True when the staged diff is too large to send to the LLM. */
export function diffExceedsLlmLimit(diff: string): boolean {
	return diff.length > MAX_LLM_DIFF_CHARS;
}

// ── Input types ───────────────────────────────────────────

/** Raw git materials for the single-commit path (the high-frequency caller). */
export interface SingleCommitInput {
	/** `git diff --cached` output. */
	diff: string;
	/** `git diff --cached --name-status` output. Used for scope injection and heuristic. */
	nameStatus: string;
	/** `git diff --cached --stat` output. Used by the heuristic fallback. */
	stat: string;
}

/** Raw git materials for the commit-group proposition path. */
export interface GroupsInput {
	/** `git diff --cached` output. */
	diff: string;
	/** Assistant reasoning from the agent loop (build via {@link extractAssistantContext}). */
	reasoning: string;
	/**
	 * Staged paths, when the caller knows them. Sent as an explicit list so the
	 * model can satisfy "every file in exactly one group" instead of inferring
	 * coverage from a diff it may only partly see.
	 */
	paths?: readonly string[];
}

/** One logical commit produced by the reorganiser. */
export interface CommitGroup {
	/** Full Conventional Commits message (subject + optional body/footer). */
	message: string;
	/** Files that belong exclusively to this commit. */
	files: string[];
}

/**
 * Optional user review of the proposed groups, run between proposition and
 * commit. Returns the groups to commit (with edited messages and/or an edited
 * file partition), or `null` to abort: nothing is committed and the changes
 * stay staged.
 *
 * A file the returned groups do not claim is unstaged and left uncommitted by
 * {@link commitReviewedGroups}, so the coverage guard in `commitGroups` still
 * holds for every file that stays staged.
 */
// ── Shared private helpers ────────────────────────────────

/** Language-aware subject instruction. */
function subjectLangInstruction(config: AutocommitConfig): string {
	const name = resolvedLanguageName(config);
	if (name === "Japanese") {
		return "Write the subject in Japanese (日本語). No period, 50 chars or fewer.";
	}
	if (name === "English") {
		return "English, imperative present tense, lowercase, no period, 50 chars or fewer.";
	}
	return `Write the subject in ${name}. No period, 50 chars or fewer.`;
}

/** Language-aware body instruction. */
function bodyLangInstruction(config: AutocommitConfig): string {
	const name = resolvedLanguageName(config);
	if (name === "Japanese") {
		return "Write the body in Japanese (日本語).";
	}
	if (name === "English") {
		return "Write the body in English.";
	}
	return `Write the body in ${name}.`;
}

/** The type reference block shared by both prompt variants. */
function typeReferenceBlock(): string[] {
	return [
		"",
		"Type reference (pick the most significant one):",
		...Object.entries(COMMIT_TYPES).map(([type, desc]) => `  ${type.padEnd(9)}— ${desc}`),
	];
}

/**
 * Extract non-empty text blocks from a content array.
 *
 * Shared by adapter-response cleanup and assistant-context extraction.
 * Uses a structural type so it works for both the adapter's content shape
 * and the agent-loop message content shape without importing either.
 */
function extractTextBlocks(blocks: ReadonlyArray<unknown>): Array<{ type: "text"; text: string }> {
	return blocks.filter(
		(c): c is { type: "text"; text: string } =>
			typeof c === "object" &&
			c !== null &&
			(c as { type?: string }).type === "text" &&
			!!(c as { text?: string }).text,
	);
}

/**
 * Strip common LLM artifacts from the raw response:
 * - Markdown code fences (```...```)
 * - Inline backtick wrapping
 * - "Commit message:" prefix
 * - Extra empty lines
 */
function cleanupResponse(raw: string): string {
	let text = raw;

	// Remove markdown code fences (```...```)
	text = text.replace(/^```[\s\S]*?\n/, "");
	text = text.replace(/\n```\s*$/, "");

	// Remove inline backtick wrapping around the whole message
	text = text.replace(/^`([\s\S]*)`$/, "$1");

	// Remove echoed "Commit message:" prefix
	text = text.replace(/^Commit message:\s*/i, "");

	// Collapse 3+ consecutive newlines to 2
	text = text.replace(/\n{3,}/g, "\n\n");

	return text.trim();
}

/**
 * Extract assistant reasoning text from agent-loop messages.
 *
 * Uses a structural type so the module does not import pi-coding-agent types;
 * `AgentEndEvent["messages"]` satisfies this shape and can be passed through
 * without conversion. Assistant messages are joined with a `---` separator so
 * the reorganiser can see the agent's intended reasoning across turns.
 */
export function extractAssistantContext(messages: ReadonlyArray<unknown>): string {
	const parts: string[] = [];

	for (const raw of messages) {
		const message = raw as { role?: string; content?: unknown };
		if (message.role !== "assistant") {
			continue;
		}

		const blocks = Array.isArray(message.content) ? message.content : [];
		const text = extractTextBlocks(blocks)
			.map((c) => c.text)
			.join("\n")
			.trim();

		if (text) {
			parts.push(text);
		}
	}

	return parts.join("\n\n---\n\n");
}

// ── Interface method 2: completeCommitGroups ───────────────

/** The Conventional Commits types a model is allowed to emit. */
const KNOWN_TYPES: ReadonlySet<string> = new Set(Object.keys(COMMIT_TYPES));

/** One parsed subject line. */
interface ParsedSubject {
	type: string;
	scope: string | null;
	summary: string;
}

/** Split `type(scope)!: summary` into its parts; `null` when it is not one. */
function parseSubject(subject: string): ParsedSubject | null {
	const match = /^([A-Za-z]+)(?:\(([^)]*)\))?!?:\s*(.*)$/.exec(subject.trim());
	if (!match) return null;
	const scope = (match[2] ?? "").trim();
	return {
		type: match[1].toLowerCase(),
		scope: scope.length > 0 ? scope : null,
		summary: match[3].trim(),
	};
}

/**
 * A summary that carries no information: the empty string, the prompt's
 * placeholder word, or a bare type name.
 */
function isPlaceholderSummary(summary: string): boolean {
	const word = summary.trim().toLowerCase();
	return word === "" || word === "description" || KNOWN_TYPES.has(word);
}

/** Type and summary derived from the changed paths alone. */
function pathDerivedSubject(paths: readonly string[], config: AutocommitConfig): { type: CommitType; summary: string } {
	const entries: ParsedNameStatus[] = paths.map((path) => ({
		status: "M",
		path,
	}));
	const type = determineType(entries);
	return { type, summary: extractSubject(type, entries, isJapanese(config)) };
}

/**
 * Repair the subject line of a generated message.
 *
 * Two failures show up in real history. The model copies the prompt's
 * placeholder literally (`type: description`, `type: feat: …`), and it invents
 * a type that is not a Conventional Commit type (`type:`). Both are accepted by
 * the scope injector, which sees a well-formed `word:` prefix, and end up in
 * permanent history where only a human notices. The type is therefore repaired
 * here: a valid `type:` that follows the placeholder is salvaged, otherwise the
 * type comes from the changed paths.
 */
export function normaliseMessageSubject(message: string, paths: readonly string[], config: AutocommitConfig): string {
	const lines = message.split("\n");
	const rawSubject = (lines[0] ?? "").trim();
	const parsed = parseSubject(rawSubject);

	let type: string = parsed?.type ?? "";
	let scope: string | null = parsed?.scope ?? null;
	let summary = parsed?.summary ?? rawSubject;

	if (!KNOWN_TYPES.has(type)) {
		// `type: feat: subject` — the placeholder was copied and the real subject
		// follows it.
		const salvaged = parseSubject(summary);
		if (salvaged && KNOWN_TYPES.has(salvaged.type)) {
			type = salvaged.type;
			scope = scope ?? salvaged.scope;
			summary = salvaged.summary;
		} else {
			const derived = pathDerivedSubject(paths, config);
			type = derived.type;
			if (isPlaceholderSummary(summary)) {
				summary = derived.summary;
			}
		}
	}

	const typePart = scope ? `${type}(${scope})` : type;
	lines[0] = `${typePart}: ${summary}`.trimEnd();
	return lines.join("\n");
}

/**
 * Parse an LLM response into commit groups.
 *
 * Expected format (N starts at 1):
 *
 *   === COMMIT N ===
 *   type(scope): description
 *
 *   Body line.
 *   === FILES ===
 *   path/to/file1.ts
 *   path/to/file2.ts
 *   === END ===
 */
function parseCommitGroups(text: string): CommitGroup[] {
	const groups: CommitGroup[] = [];

	const parts = text.split(/===\s*COMMIT\s*\d+\s*===/);
	for (let i = 1; i < parts.length; i++) {
		const block = parts[i];
		if (!block) continue;

		const [messageAndFilesRaw] = block.split("=== END ===");
		if (!messageAndFilesRaw) continue;

		const [messageRaw, filesRaw] = messageAndFilesRaw.split("=== FILES ===");
		if (!messageRaw || !filesRaw) continue;

		const message = messageRaw.trim();
		const files = filesRaw
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.length > 0 && !line.startsWith("#"));

		if (message && files.length > 0) {
			groups.push({ message, files });
		}
	}

	return groups;
}

/** Build the commit-group-proposition system prompt. */
function buildGroupsSystemPrompt(config: AutocommitConfig): string {
	const scopeManaged = hasScopeMapping(config);

	const subjectFormat = scopeManaged
		? "Subject format: `<type>: <summary>` — do NOT add a scope; the scope is applied automatically from the changed paths."
		: "Subject format: `<type>(<scope>): <summary>` (the scope is optional)";

	const rules = [
		"You are reorganising checkpoint commits into logical Conventional Commits.",
		"",
		"Rules:",
		"- Split changes into coherent groups. Each group should represent one self-contained change.",
		"- Code, its documentation and its tests belong in separate groups when they are separate concerns.",
		"- Order groups by dependency: foundational changes first, dependent changes later.",
		"- Every file must appear in exactly ONE group. No overlaps, no omissions.",
		"- Output a single group only when the change set is one self-contained change.",
		"",
		subjectFormat,
		`Replace \`<type>\` with one of: ${Object.keys(COMMIT_TYPES).join(", ")}. The literal word \`type\` is never a valid type.`,
		`Subject: ${subjectLangInstruction(config)}`,
		`Body: describe what changed and why. ${bodyLangInstruction(config)}`,
		"Footer: add `BREAKING CHANGE: ...` when there is a breaking change.",
	];

	rules.push(
		...typeReferenceBlock(),
		"",
		"Output format — repeat for each group, replacing the <placeholders>:",
		"",
		"=== COMMIT N ===",
		"<type>: <one-line summary>",
		"",
		"Body paragraph(s).",
		"=== FILES ===",
		"relative/path/to/file1.ts",
		"relative/path/to/file2.ts",
		"=== END ===",
		"",
		"Output ONLY the commit groups. No explanations, no markdown fences.",
	);

	return rules.join("\n");
}

/** Build the commit-group-proposition user content. */
function buildGroupsUserContent(diff: string, reasoning: string, paths: readonly string[] = []): string {
	const sections: string[] = [];

	if (reasoning) {
		sections.push("--- Agent reasoning ---");
		sections.push(reasoning);
		sections.push("");
	}

	if (paths.length > 0) {
		sections.push("--- Staged files (each one must appear in exactly one group) ---");
		sections.push(paths.join("\n"));
		sections.push("");
	}

	sections.push("--- Staged changes ---");
	sections.push(diff);
	sections.push("");
	sections.push("Split the staged changes into logical Conventional Commits.");

	return sections.join("\n");
}

/**
 * Propose a split of the staged change set into logical commit groups.
 *
 * Invariants:
 * - Returns `CommitGroup[]` (maybe empty). Never null/undefined.
 * - Group count is decided by the LLM (no heuristic for groups).
 * - Staged diffs above {@link MAX_LLM_DIFF_CHARS} return `[]` without an LLM
 *   call, so the caller falls back to a single commit.
 * - When a scope mapping is configured (ADR-0003), each group's message has
 *   the scope injected deterministically from that group's files.
 * - `complete` omitted → lazily imports `completeSimple` for production.
 *
 * Error modes: throws on LLM response unparseable/empty or model
 * unavailable. The caller (reorganiser) catches and falls back to a single
 * commit via {@link completeSingleMessage} — so the silent double-LLM
 * roundtrip disappears as a consequence of depth.
 */
export async function completeCommitGroups(
	config: AutocommitConfig,
	input: GroupsInput,
	complete: CompleteText,
): Promise<CommitGroup[]> {
	// Too large to split: return no groups so the caller commits the whole
	// change set as one commit (see MAX_LLM_DIFF_CHARS).
	if (diffExceedsLlmLimit(input.diff)) {
		return [];
	}

	const scopeManaged = hasScopeMapping(config);
	const systemPrompt = buildGroupsSystemPrompt(config);
	const userContent = buildGroupsUserContent(input.diff, input.reasoning, input.paths);

	const text = await complete(systemPrompt, userContent);
	if (text.trim() === "") throw new Error("Empty LLM response");

	const cleaned = cleanupResponse(text);
	const groups = parseCommitGroups(cleaned);

	for (const group of groups) {
		group.message = normaliseMessageSubject(group.message, group.files, config);
		if (scopeManaged) {
			group.message = injectScopeIntoMessage(group.message, group.files, config);
		}
	}

	return groups;
}

// ── Interface method 1: completeSingleMessage ─────────────

/**
 * Build the single-message system prompt.
 */
function buildSingleSystemPrompt(config: AutocommitConfig): string {
	const scopeManaged = hasScopeMapping(config);

	const rules = [
		scopeManaged
			? "Subject format: `<type>: <summary>` — do NOT add a scope; the scope is applied automatically from the changed paths."
			: "Subject format: `<type>(<scope>): <summary>` (the scope is optional)",
		`Replace \`<type>\` with one of: ${Object.keys(COMMIT_TYPES).join(", ")}. The literal word \`type\` is never a valid type.`,
		`Subject: ${subjectLangInstruction(config)}`,
		`Body: list each changed file, describe what changed and why. ${bodyLangInstruction(config)}`,
		"Footer: add `BREAKING CHANGE: ...` when there is a breaking change.",
		"",
		"When a change spans multiple types, select the most significant one and",
		"describe the rest in the body.",
	];

	return [
		"You are a commit message generator. Generate a Conventional Commits",
		"commit message for the given staged changes.",
		"",
		"--- Rules ---",
		...rules,
		...typeReferenceBlock(),
		"",
		scopeManaged
			? "Scope: do not include one. The scope will be inserted automatically based on the changed paths."
			: "Scope: describe the affected area in parentheses if meaningful. There is no fixed list; infer from the changed paths.",
		"",
		"Output ONLY the commit message — no explanations, no markdown fences, no extra text.",
	].join("\n");
}

/** Build the single-message user content from raw git materials. */
function buildSingleUserContent(diff: string): string {
	return ["--- Staged changes ---", diff, "", "Commit message:"].join("\n");
}

/** Heuristic fallback: path-determined Conventional Commits message. */
function heuristicSingleMessage(input: SingleCommitInput, config: AutocommitConfig): string {
	const fallback = generateCommitMessage(input.nameStatus, input.stat, input.diff, config);
	return formatFullMessage(fallback);
}

/**
 * Generate one Conventional Commits message for a staged change set.
 *
 * Invariants:
 * - Always returns a non-empty string — never throws on LLM failure.
 * - LLM unavailable or empty response → heuristic fallback.
 * - Staged diffs above {@link MAX_LLM_DIFF_CHARS} go straight to the
 *   heuristic (no LLM call).
 * - When a scope mapping is configured (ADR-0003), the scope is injected
 *   deterministically from the changed paths after the LLM responds.
 * - `complete` omitted → lazily imports `completeSimple` for production.
 *
 * Error modes: no throw. LLM errors, empty responses, import failures all
 * fall through to the heuristic.
 */
export async function completeSingleMessage(
	config: AutocommitConfig,
	input: SingleCommitInput,
	complete: CompleteText,
	onLlmFailure?: (reason: string) => void,
): Promise<string> {
	// Too large to send: skip the LLM roundtrip entirely.
	if (diffExceedsLlmLimit(input.diff)) {
		return heuristicSingleMessage(input, config);
	}

	const scopeManaged = hasScopeMapping(config);
	const systemPrompt = buildSingleSystemPrompt(config);
	const userContent = buildSingleUserContent(input.diff);

	try {
		const text = await complete(systemPrompt, userContent);
		if (text.trim() === "") throw new Error("Empty LLM response");

		const cleaned = cleanupResponse(text);
		const paths = parseNameStatus(input.nameStatus).map((e) => e.path);
		const normalised = normaliseMessageSubject(cleaned, paths, config);
		if (scopeManaged) {
			return injectScopeIntoMessage(normalised, paths, config);
		}
		return normalised;
	} catch (error) {
		// LLM path failed — fall through to heuristic, reporting why.
		const reason = error instanceof Error ? error.message : String(error);
		console.warn(`[pi-autocommit] commit message LLM call failed (${reason}). Using the heuristic fallback.`);
		onLlmFailure?.(reason);
		return heuristicSingleMessage(input, config);
	}
}
