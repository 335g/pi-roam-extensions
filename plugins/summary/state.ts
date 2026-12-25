// What the page derives from the caller's own summary state (`SummaryMine`, kept per person by the session's
// worker): the start comment as the pane shows it, the summary that covers that same start, and the anchor a picked
// comment makes. Pure helpers, shared by the page and tests.

import type { SavedSummary, SummaryAnchor, SummaryComment, SummaryMine } from "./contract.ts";

/** The start comment a picked comment makes. */
export function anchorOfComment(comment: SummaryComment): SummaryAnchor {
	return { entry: comment.entry, speaker: comment.speaker, excerpt: comment.excerpt };
}

/** The start comment of `mine` (undefined when none is set). */
export function anchorOf(mine: SummaryMine | undefined): SummaryAnchor | undefined {
	return mine?.anchor ?? undefined;
}

/** The saved summary of `mine` while it was made for the same start comment; else undefined. */
export function savedSummaryOf(mine: SummaryMine | undefined): SavedSummary | undefined {
	const anchor = mine?.anchor ?? undefined;
	const summary = mine?.summary ?? undefined;
	if (anchor === undefined || summary === undefined || summary.anchor !== anchor.entry) return undefined;
	return summary;
}
