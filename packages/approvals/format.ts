// Small text helpers shared by the server's request description and the page.

/**
 * A command on one line, collapsed and cut to `max` characters (with an ellipsis when cut). Used where only a summary
 * fits: the request's description in an Inbox row or a conversation card.
 */
export function summarizeCommand(command: string, max = 80): string {
	const single = command.replace(/\s+/g, " ").trim();
	if (single.length <= max) return single;
	return `${single.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}
