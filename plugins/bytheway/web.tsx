// The plugin on the page: its composer button (opens the By the way side entry), the side entry itself, its texts.

import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ForumIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	composerPart,
	SessionParts,
	sidePart,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { ByTheWayPane } from "./own.web.ts";
import { ByTheWayPaneView } from "./pane.tsx";
import { bythewayPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: bythewayPlugin.id("open"), component: ByTheWayButton });
	self.contribute(SessionParts, [
		sidePart({
			token: ByTheWayPane,
			title: messages.message("title"),
			icon: ForumIcon,
			component: ByTheWayPaneView,
			placement: "beside",
		}),
	]);
	self.contribute(Translations, messages.translations);
});

/** The composer button: opens the session's By the way side pane beside the conversation. */
function ByTheWayButton({ where }: ComposerButtonProps) {
	const side = useSessionSide();
	const { t } = useMessages(messages);
	if (side === undefined || where.session === undefined) return null;
	return (
		<IconButton aria-label={t("open")} density="default" hierarchy="tertiary" onClick={() => side.open(ByTheWayPane)}>
			<ForumIcon />
		</IconButton>
	);
}
