// The autocommit plugin's contract. Data only: every facet imports it.
//
// - `SettingsKind` (`g335g.autocommit.settings`): one configuration thing per place (`override`: the nearest in effect
//   applies; Pi seeds one with auto-commit off). The session's agents hold it to get the hooks; people edit it on its
//   Settings face.
// - `OrganiseNotice` (`g335g.autocommit.notice`): a transcript entry of one reorganisation's outcome (a display-only
//   write: the agent never reads it).
// - `Organiser` (`g335g.autocommit.organiser`): the "Organise checkpoint commits" command's remote on a session's
//   worker. Its one tick, Send, is the caller's Send on the session's agent thing (a Participant or above).

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	map,
	method,
	obj,
	opt,
	Session,
	SessionId,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { autocommitPlugin } from "./plugin.ts";

/** The fields of the autocommit settings. */
export const SETTINGS_FIELDS = {
	/** Whether auto-commit runs at all. */
	enable: bool(),
	/** `"provider/modelId"`; empty uses the session's model. */
	model: str({ max: 200 }),
	/** `"auto"`, a language code or a language name. */
	lang: str({ max: 100 }),
	/** Path glob → Conventional Commit scope. */
	scope: map(str({ max: 100 })),
	/** Whether a similar previous commit group is merged into the reorganisation. */
	mergeSimilarPrevious: bool(),
};

/** The autocommit settings as one value. */
export const SettingsValues = obj(SETTINGS_FIELDS);
export type SettingsValues = {
	readonly enable: boolean;
	readonly model: string;
	readonly lang: string;
	readonly scope: Readonly<Record<string, string>>;
	readonly mergeSimilarPrevious: boolean;
};

/** The settings a thing starts with before anyone edits it. */
export const DEFAULT_SETTINGS: SettingsValues = {
	enable: false,
	model: "",
	lang: "auto",
	scope: {},
	mergeSimilarPrevious: true,
};

/** A change of the settings: each field given replaces its own, each left out is kept. */
export const SettingsChange = obj({
	enable: opt(bool()),
	model: opt(str({ max: 200 })),
	lang: opt(str({ max: 100 })),
	scope: opt(map(str({ max: 100 }))),
	mergeSimilarPrevious: opt(bool()),
});

/** The autocommit settings: `override`: the nearest held applies for sessions at and below its place. */
export const SettingsKind = autocommitPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		enable: bool(),
		model: str(),
		lang: str(),
		scope: map(str()),
		mergeSimilarPrevious: bool(),
	},
	methods: {
		/** Changes the fields given; the others stay. */
		set: method(SettingsChange),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["enable", "model", "lang", "scope", "mergeSimilarPrevious"],
			atLeast: viewer,
		},
		// An editing tick gives the reading one: nobody changes settings they can't see.
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SettingsChange,
	seed: { name: "Autocommit", input: {} },
});

/** A settings thing's id. */
export type SettingsId = IdOf<typeof SettingsKind>;
export const SettingsId = str<SettingsId>();

/** A reorganisation's outcome shown in the transcript (see `OrganiseNotice`). */
export type OrganiseNoticeData = {
	readonly ok: boolean;
	readonly checkpointCount: number;
	readonly commitCount: number;
	/** A summary line of its own (e.g. stranded checkpoints remain); without it the counts decide the summary. */
	readonly headline?: string;
	/** One line per event the reorganisation reported, in order. */
	readonly lines: string[];
};

/** A reorganisation's outcome in a session's transcript (a display-only entry). */
export const OrganiseNotice = autocommitPlugin.entry<OrganiseNoticeData>("notice");

/** What the manual `organise` command answers. */
export const OrganiseAnswer = obj({
	organised: bool(),
	checkpointCount: int(),
	commitCount: int(),
	lines: arr(str()),
});

/** The result of one reorganisation, as `organise` answers and the transcript notice shows. */
export type OrganiseAnswer = {
	readonly organised: boolean;
	readonly checkpointCount: number;
	readonly commitCount: number;
	readonly lines: string[];
};

/** The session worker's manual reorganisation control (`g335g.autocommit.organiser`). */
export const Organiser = autocommitPlugin.remote("organiser", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		/** Reorganises this session's pending checkpoint commits now. */
		organise: method(obj({}), OrganiseAnswer),
	},
	ticks: {
		send: { gives: ["organise"] },
	},
});
