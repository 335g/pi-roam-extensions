// Pure helpers over a task's notes: their tree (each note under at most one parent, any depth), an indented outline for
// mentions, and fitting text into a mention's budget. Shared by the worker and the page.

import type { TaskNote, TaskStatus } from "./contract.ts";

/** A note with its children, in the order the notes were added. */
export type NoteNode = {
	readonly note: TaskNote;
	readonly children: readonly NoteNode[];
};

/** The notes as a forest: top-level notes with their children under them (a note whose parent is missing is a root). */
export function noteTree(notes: readonly TaskNote[]): readonly NoteNode[] {
	const nodes = new Map<number, { readonly note: TaskNote; readonly children: NoteNode[] }>();
	for (const note of notes) nodes.set(note.note, { note, children: [] });
	const roots: NoteNode[] = [];
	for (const note of notes) {
		const node = nodes.get(note.note);
		if (node === undefined) continue;
		const parent = note.under === null ? undefined : nodes.get(note.under);
		if (parent === undefined || parent === node) roots.push(node);
		else parent.children.push(node);
	}
	return roots;
}

/** The lines of a note's text, each indented by `prefix`, the first prefixed with `#<id> `. */
function noteLines(note: TaskNote, prefix: string): readonly string[] {
	const lines = note.text.split("\n");
	return lines.map((line, index) => (index === 0 ? `${prefix}#${note.note} ${line}` : `${prefix}  ${line}`));
}

/** An indented outline of `notes` (top-level notes first, their children indented under them), one string per line. */
export function outlineLines(notes: readonly TaskNote[]): readonly string[] {
	const walk = (nodes: readonly NoteNode[], depth: number): string[] => {
		const prefix = "  ".repeat(depth);
		return nodes.flatMap((node) => [...noteLines(node.note, prefix), ...walk(node.children, depth + 1)]);
	};
	return walk(noteTree(notes), 0);
}

/** What a mention of a task reads: its status and title, then its notes' outline. */
export function mentionOutline(title: string, status: TaskStatus, notes: readonly TaskNote[]): string {
	return [`[${status}] ${title}`, ...outlineLines(notes)].join("\n");
}

/** Fits `text` into `maxBytes` UTF-8 bytes and `maxLines` lines; `cut` says something was left out. */
export function fitText(
	text: string,
	limits: { readonly bytes: number; readonly lines: number },
): { readonly text: string; readonly cut: boolean } {
	const encoder = new TextEncoder();
	const lines = text.split("\n");
	const kept: string[] = [];
	let bytes = 0;
	for (const line of lines) {
		if (kept.length >= limits.lines) return { text: kept.join("\n"), cut: true };
		const size = encoder.encode(line).length + (kept.length > 0 ? 1 : 0);
		if (bytes + size > limits.bytes) {
			if (kept.length > 0) return { text: kept.join("\n"), cut: true };
			let partial = "";
			let used = 0;
			for (const char of line) {
				const n = encoder.encode(char).length;
				if (used + n > limits.bytes) break;
				partial += char;
				used += n;
			}
			return { text: partial, cut: true };
		}
		kept.push(line);
		bytes += size;
	}
	return { text: kept.join("\n"), cut: false };
}
