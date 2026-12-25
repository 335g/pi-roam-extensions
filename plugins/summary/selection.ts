// The text a person selected inside a transcript (not the composer or another field): what "Set summary start" takes
// as the comment to start from. Browser only; `doc` is a parameter so tests can hand a fake selection.

/** The selected text inside an element under `[data-transcript]`, trimmed and at most 4000 characters; else undefined. */
export function selectedTranscriptText(doc: Pick<Document, "getSelection"> = document): string | undefined {
	const selection = doc.getSelection();
	if (selection === null || selection.isCollapsed) return undefined;
	const text = selection.toString().trim();
	if (text === "") return undefined;
	const node = selection.anchorNode;
	if (node === null) return undefined;
	const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
	if (element === null || element.closest("[data-transcript]") === null) return undefined;
	return text.length > 4000 ? text.slice(0, 4000) : text;
}
