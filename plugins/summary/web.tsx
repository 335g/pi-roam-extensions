// The plugin on the page: its commands (Open summary, Set summary start), its composer button (opens the Summary side
// entry), its composer anchor chip (shows and clears the caller's own start comment, tagged in advance), the side
// entry itself and its texts.

import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	AutoAwesomeIcon,
	CloseSmallIcon,
	type Command,
	command,
	KeepIcon,
	useAction,
	useCommand,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	type SideCommandsProps,
	sidePart,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { Summary } from "./contract.ts";
import { messages } from "./messages.ts";
import { SummaryPane } from "./own.web.ts";
import { SummaryPaneView } from "./pane.tsx";
import { summaryPlugin } from "./plugin.ts";
import { selectedTranscriptText } from "./selection.ts";
import { anchorOf, anchorOfComment } from "./state.ts";
import styles from "./summary.module.css";

/** The caller's own state: their start comment and the summary conversation of it. */
const MINE_READ = ["mine"] as const;

/** The command menu's command: opens the Summary side pane for the main conversation. */
const OpenSummary: Command = {
	id: summaryPlugin.id("open"),
	title: messages.message("commandOpen"),
	searchTerms: [messages.message("commandOpenSearch")],
	icon: AutoAwesomeIcon,
};

/** The command menu's command: tags the summary's start comment from the selection or the newest comment. */
const SetSummaryStart: Command = {
	id: summaryPlugin.id("set-start"),
	title: messages.message("commandSetStart"),
	searchTerms: [messages.message("commandSetStartSearch")],
	icon: KeepIcon,
	keys: ["mod+shift+s"],
};

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: summaryPlugin.id("open"), component: SummaryButton });
	composerPart(self, { slot: "below", part: summaryPlugin.id("anchor"), component: SummaryAnchorChip });
	command(self, OpenSummary);
	command(self, SetSummaryStart);
	self.contribute(SessionParts, [
		sidePart({
			token: SummaryPane,
			title: messages.message("title"),
			icon: AutoAwesomeIcon,
			component: SummaryPaneView,
			placement: "beside",
			commands: SummaryCommands,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

/**
 * The session area's commands (`sidePart`'s `commands`): mounted by the host in the session frame's command scope, so
 * the command menu and the hotkey act on the main conversation whichever pane has the focus.
 */
function SummaryCommands({ session, open }: SideCommandsProps<undefined>) {
	const hold = useHeld(Summary, { session }, MINE_READ);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;
	const readAction = useAction(read);
	const sendAction = useAction(send);
	useCommand(OpenSummary, () => open());
	useCommand(
		SetSummaryStart,
		read === undefined || send === undefined
			? undefined
			: () => {
					const text = selectedTranscriptText();
					void readAction
						.overlap((ctx) => read.find(text === undefined ? {} : { text }, ctx))
						.then((result) => {
							if (result.kind !== "done") return;
							// The tag is the caller's own (per person on the session's worker).
							void sendAction.overlap((ctx) => send.setAnchor({ anchor: anchorOfComment(result.value) }, ctx));
						});
				},
	);
	return null;
}

/**
 * The composer button (beside Send): opens the session's Summary side pane. Shown for the main conversation's
 * composer only.
 */
function SummaryButton({ where }: ComposerButtonProps) {
	if (where.session === undefined) return null;
	return <SummaryButtonFor conversation={where.conversation} session={where.session} />;
}

function SummaryButtonFor({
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
		<IconButton
			aria-label={t("open")}
			density="default"
			hierarchy="tertiary"
			onClick={() => side.open(SummaryPane)}
			title={t("open")}
		>
			<AutoAwesomeIcon />
		</IconButton>
	);
}

/**
 * The composer's chip under its frame: while the caller has a start comment in this session, shows who wrote it and
 * its excerpt, opens the Summary pane when pressed, and clears it with ×.
 */
function SummaryAnchorChip({ where }: ComposerButtonProps) {
	if (where.session === undefined) return null;
	return <SummaryAnchorChipFor conversation={where.conversation} session={where.session} />;
}

function SummaryAnchorChipFor({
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
	const hold = useHeld(Summary, { session }, MINE_READ);
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;
	const sendAction = useAction(send);
	const mine = hold.kind === "ready" ? hold.held.data.mine : undefined;
	const anchor = anchorOf(mine);
	if (conversation !== undefined && mainKey !== undefined && conversation !== mainKey) return null;
	if (anchor === undefined) return null;
	return (
		<div className={styles.anchorChip} data-summary-anchor-chip="">
			<button className={styles.anchorOpen} onClick={() => side?.open(SummaryPane)} title={t("open")} type="button">
				<KeepIcon />
				<span className={styles.anchorLabel}>
					{t("anchorPrefix")}: {anchor.speaker}
				</span>
				<span className={styles.anchorExcerpt}>{anchor.excerpt}</span>
			</button>
			{send === undefined ? null : (
				<IconButton
					aria-label={t("clearStart")}
					hierarchy="tertiary"
					onClick={() => {
						void sendAction.overlap((ctx) => send.setAnchor({ anchor: null }, ctx));
					}}
				>
					<CloseSmallIcon />
				</IconButton>
			)}
		</div>
	);
}
