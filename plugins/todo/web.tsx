// The plugin on the page: the task kind's page and view, tasks as mentions, the session header's chip and Tasks side
// pane, and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { TaskAltIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { TaskKind, TaskView } from "./contract.ts";
import { messages } from "./messages.ts";
import { TasksPane } from "./own.web.ts";
import { todoPlugin } from "./plugin.ts";
import { TASK_VIEW_READ, TaskScreen } from "./task-view.tsx";
import { TasksHeader, TasksPaneView } from "./tasks-pane.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, TaskKind, {
		title: messages.message("kindTitle"),
		icon: TaskAltIcon,
		views: [
			{
				id: TaskView,
				title: messages.message("viewTitle"),
				area: "main",
				component: TaskScreen,
				read: TASK_VIEW_READ,
			},
		],
	});
	// Its things in the composer's "Things here", with the kind's title and icon.
	thingMention(self, TaskKind, { title: messages.message("kindTitle"), icon: TaskAltIcon });
	self.contribute(SessionParts, [
		{ slot: "header", part: todoPlugin.id("tasks-chip"), component: TasksHeader },
		sidePart({
			token: TasksPane,
			title: messages.message("paneTitle"),
			icon: TaskAltIcon,
			component: TasksPaneView,
			placement: "beside",
		}),
	]);
	self.contribute(Translations, messages.translations);
});
