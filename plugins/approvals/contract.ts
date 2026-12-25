// The bash approvals plugin's contract. Data only: every facet imports it.
//
// - `RulesKind` (`g335g.approvals.rules`): a rules text (`rules.ts` says its form: verdict rules, scoped folder blocks,
//   `otherwise`, and `inherit strictest|replace`). A thing at a place applies to every session below it; with several,
//   rules combine unless a nearer item says `inherit replace`. Admins of a place make and edit one; people and agents
//   read it (agents hold it, which installs the gate on their bash calls).
// - `BashApproval` (`g335g.approvals.bash`): the request a person answers on its card, in the Inbox or in the sheet:
//   run this command, yes or no. Raised by the gate from the call it parks, so its card shows under that call;
//   `notice: false`: its settlement wakes the parked call (`RequestSettled`) instead of starting a turn.

import {
	admin,
	arr,
	bool,
	method,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { approvalsPlugin } from "./plugin.ts";

/** A rules text: at most 20,000 characters. */
export const RulesText = str({ max: 20_000 });

/** The bash rules: a text, read by people and agents, set by people with Edit (Admin). */
export const RulesKind = approvalsPlugin.thing("rules", {
	version: 1,
	make: { atLeast: admin },
	state: { rules: str() },
	methods: {
		/** Replaces the rules text. */
		setRules: method(obj({ rules: RulesText })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["rules"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "setRules"], atLeast: admin },
	},
	input: obj({ rules: opt(RulesText) }),
});

/** One simple command of an approval's command line, as the rules decided it (shown in the approval's details). */
const SegmentSchema = obj({
	command: str({ max: 2000 }),
	verdict: oneOf("allow", "ask", "deny"),
	because: str({ max: 400 }),
});

/** What the gate asks a person about: the command, the rule that asked, the working folder and its breakdown. */
const ApprovalInputSchema = obj({
	command: str({ max: 20_000 }),
	because: str({ max: 400 }),
	cwd: opt(str({ max: 4000 })),
	segments: opt(arr(SegmentSchema, { max: 24 })),
});

/** A person's answer: yes (`allow: true`) or no (`allow: false`); a decline refuses too. */
const ApprovalAnswerSchema = obj({ allow: bool() });

/** What `BashApproval` carries. */
export type ApprovalInput = Static<typeof ApprovalInputSchema>;

/** What a person answers `BashApproval` with. */
export type ApprovalAnswer = Static<typeof ApprovalAnswerSchema>;

/** One simple command's decision inside an approval's input. */
export type ApprovalSegment = Static<typeof SegmentSchema>;

/** Run `command`? A person in the session (Participant or above) answers; the first answer settles it. */
export const BashApproval = approvalsPlugin.request("bash", {
	version: 1,
	input: ApprovalInputSchema,
	answer: ApprovalAnswerSchema,
	answeredBy: { atLeast: participant },
	// Raised by the session's agents, from the call the gate parks: its card shows under that call.
	raisedBy: "agents",
	workerRaise: true,
	// The parked call learns the answer itself (`RequestSettled`): no status entry, so no turn of its own.
	notice: false,
	title: messages.message("requestTitle"),
	// The form below the card carries the working folder, commands and rule; no separate title line.
	describe: () => "",
	waiting: "Waiting for a person to approve the command",
});
