// The autocommit plugin on the page: the settings kind's Settings part (no view of its own: a place's Settings shows
// it), the transcript notice, the "Organise checkpoint commits" command menu entry and its handler in a session's
// command scope, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	type Command,
	command,
	HistoryIcon,
	thingPage,
	useAction,
	useCommand,
	useHeld,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	entryRenderer,
	SessionParts,
	type SideCommandsProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { OrganiseNotice, Organiser, SettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { NoticeRow } from "./notice-row.tsx";
import { AutocommitCommands } from "./own.web.ts";
import { autocommitPlugin } from "./plugin.ts";
import { SETTINGS_READ, SettingsForm } from "./settings.tsx";

/** The command menu's command: reorganises this session's pending checkpoint commits now. */
const OrganiseCheckpoints: Command = {
	id: autocommitPlugin.id("organise"),
	title: messages.message("commandTitle"),
	searchTerms: [messages.message("commandSearch")],
	icon: HistoryIcon,
};

/** No member read: the hold of `Organiser` only for its state and its `organise` method. */
const NO_READ = [] as const;

export default defineFacet((_host, self) => {
	thingPage(self, SettingsKind, {
		title: messages.message("kindTitle"),
		icon: HistoryIcon,
		views: [],
		configuration: true,
		settings: { component: SettingsForm, read: SETTINGS_READ },
	});
	entryRenderer(self, OrganiseNotice, NoticeRow);
	command(self, OrganiseCheckpoints);
	self.contribute(SessionParts, [
		sidePart({
			token: AutocommitCommands,
			title: messages.message("kindTitle"),
			icon: HistoryIcon,
			// Never shown: the side entry exists so a session's frame mounts its command handler (`opens: "open"` keeps
			// it out of the side area's menu).
			component: () => null,
			opens: "open",
			placement: "beside",
			commands: OrganiseCommands,
		}),
	]);
	self.contribute(Translations, messages.translations);
});

/** The command's handler in a session's command scope: only for its main conversation. */
function OrganiseCommands({ session, conversation }: SideCommandsProps<undefined>) {
	const main = useMainConversation(session);
	const hold = useHeld(Organiser, { session }, NO_READ);
	const organiser: Access<typeof Organiser, "send"> | undefined =
		hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(organiser);
	const available = main.kind === "ready" && conversation === main.main && organiser !== undefined;
	useCommand(OrganiseCheckpoints, available ? () => action.run((ctx) => organiser.organise({}, ctx)) : undefined);
	return null;
}
