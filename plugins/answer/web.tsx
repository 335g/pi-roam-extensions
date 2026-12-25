// The plugin on the page: its composer button (opens the Answer side entry), the side entry itself, its texts.

import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type Command, command, TaskAltIcon, useCommand, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	type SideCommandsProps,
	sidePart,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { AnswerPane } from "./own.web.ts";
import { AnswerPaneView } from "./pane.tsx";
import { answerPlugin } from "./plugin.ts";

/** The command menu's command: opens the Answer side pane for the main conversation. */
const AnswerLast: Command = {
	id: answerPlugin.id("answer-last"),
	title: messages.message("commandTitle"),
	searchTerms: [messages.message("commandSearch")],
	icon: TaskAltIcon,
};

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: answerPlugin.id("open"), component: AnswerButton });
	command(self, AnswerLast);
	self.contribute(SessionParts, [
		sidePart({
			token: AnswerPane,
			title: messages.message("title"),
			icon: TaskAltIcon,
			component: AnswerPaneView,
			placement: "beside",
			commands: AnswerCommands,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

/** The command's handler in a session's command scope: only for its main conversation. */
function AnswerCommands({ session, conversation, open }: SideCommandsProps<undefined>) {
	const main = useMainConversation(session);
	const available = main.kind === "ready" && conversation === main.main;
	useCommand(
		AnswerLast,
		available
			? () => {
					open();
				}
			: undefined,
	);
	return null;
}

/**
 * The composer button: opens the session's Answer side pane. Shown for the main conversation's composer, never for a
 * subagent's composer (the extraction always reads the session's main conversation).
 */
function AnswerButton({ where }: ComposerButtonProps) {
	if (where.session === undefined) return null;
	return <AnswerButtonFor session={where.session} conversation={where.conversation} />;
}

function AnswerButtonFor({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey | undefined;
}) {
	const side = useSessionSide();
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const mainKey = main.kind === "ready" ? main.main : undefined;
	if (side === undefined) return null;
	if (conversation !== undefined && mainKey !== undefined && conversation !== mainKey) return null;
	return (
		<IconButton aria-label={t("open")} density="default" hierarchy="tertiary" onClick={() => side.open(AnswerPane)}>
			<TaskAltIcon />
		</IconButton>
	);
}
