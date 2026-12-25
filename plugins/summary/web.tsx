// The plugin on the page: its commands (Open summary, Set summary start), its composer button (opens the Summary side
// entry), its composer anchor chip (shows and clears the start comment set in advance), the side entry itself and its
// texts.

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
	usePageSlot,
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
import { Summary, type SummaryComment } from "./contract.ts";
import { messages } from "./messages.ts";
import { SummaryPane, SummaryStateSlot } from "./own.web.ts";
import { SummaryPaneView } from "./pane.tsx";
import { summaryPlugin } from "./plugin.ts";
import { selectedTranscriptText } from "./selection.ts";
import { parseSummaryState, serializeSummaryState, withAnchor, withoutAnchor } from "./state.ts";
import styles from "./summary.module.css";

/** No member read: the hold of `Summary` only for its states and methods. */
const NO_READ = [] as const;

/** The command menu's command: opens the Summary side pane for the main conversation. */
const OpenSummary: Command = {
	id: summaryPlugin.id("open"),
	title: messages.message("commandOpen"),
	searchTerms: [messages.message("commandOpenSearch")],
	icon: AutoAwesomeIcon,
};

/** The command menu's command: sets the summary's start comment from the selection or the newest comment. */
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
	const [, setStored] = usePageSlot(SummaryStateSlot, session);
	const hold = useHeld(Summary, { session }, NO_READ);
	const control = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(control);
	useCommand(OpenSummary, () => open());
	useCommand(
		SetSummaryStart,
		control === undefined
			? undefined
			: () => {
					const text = selectedTranscriptText();
					void action
						.overlap((ctx) => control.find(text === undefined ? {} : { text }, ctx))
						.then((result) => {
							if (result.kind !== "done") return;
							const comment: SummaryComment = result.value;
							setStored((raw) =>
								serializeSummaryState(
									withAnchor(parseSummaryState(raw), {
										entry: comment.entry,
										speaker: comment.speaker,
										excerpt: comment.excerpt,
									}),
								),
							);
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
		<IconButton aria-label={t("open")} hierarchy="tertiary" onClick={() => side.open(SummaryPane)} title={t("open")}>
			<AutoAwesomeIcon />
		</IconButton>
	);
}

/**
 * The composer's chip under its frame: while a start comment is set for this session, shows who wrote it and its
 * excerpt, opens the Summary pane when pressed, and clears it with ×.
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
	const [stored, setStored] = usePageSlot(SummaryStateSlot, session);
	const anchor = parseSummaryState(stored).anchor;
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
			<IconButton
				aria-label={t("clearStart")}
				hierarchy="tertiary"
				onClick={() => setStored(serializeSummaryState(withoutAnchor()))}
			>
				<CloseSmallIcon />
			</IconButton>
		</div>
	);
}
