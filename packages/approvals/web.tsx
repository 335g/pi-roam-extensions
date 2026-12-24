// The bash approvals plugin on the page: the rules kind's title, icon and Settings part (no view of its own: a place's
// Settings shows it), the approval request's own form (a copyable command block, the matching rule, risks and a
// per-command breakdown), and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { LockIcon, requestForm, TerminalIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ApprovalForm } from "./approval-form.tsx";
import { BashApproval, RulesKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { RulesSettings, SETTINGS_READ } from "./rules-settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, RulesKind, {
		title: messages.message("kindTitle"),
		icon: TerminalIcon,
		views: [],
		configuration: true,
		settings: { component: RulesSettings, read: SETTINGS_READ },
	});
	requestForm(self, BashApproval, ApprovalForm, {
		title: messages.message("requestTitle"),
		icon: LockIcon,
	});
	self.contribute(Translations, messages.translations);
});
