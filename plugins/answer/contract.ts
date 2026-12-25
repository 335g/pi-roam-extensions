// The plugin's contract: the session worker's question-extraction control (`g335g.answer.extraction`). Data only:
// every facet imports it.

import { arr, int, method, obj, opt, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { answerPlugin } from "./plugin.ts";

/** One finished assistant comment the person may answer, by its distance back from the newest (`index` 0). */
export const AnswerTarget = obj({
	index: int({ min: 0, max: 20 }),
	excerpt: str({ max: 1_000 }),
});

/** One selectable assistant comment (see `AnswerTarget`). */
export type AnswerTarget = {
	readonly index: number;
	readonly excerpt: string;
};

/**
 * A session's Answer control (`g335g.answer.extraction`, served on its worker): `extract` reads the chosen assistant
 * comment of the main conversation (index 0, the default, is the newest) and starts a hidden conversation that
 * extracts the questions and decisions that need a person's answer as JSON; `targets` lists the recent finished
 * assistant comments for the picker (only fetched when the person chooses another comment, so the default newest
 * comment costs nothing extra). Its one tick, Send, is the caller's Send on the session's agent thing (a Participant
 * or above). The hidden extraction conversations are not registered on the agent thing, so session lists, the
 * subagents bar and the main transcript never carry them.
 */
export const Extraction = answerPlugin.remote("extraction", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		/** Starts a hidden extraction conversation from the selected assistant comment (`index` 0: the newest). */
		extract: method(
			obj({ index: opt(int({ min: 0, max: 20 })) }),
			obj({ conversation: ConversationKey, excerpt: str({ max: 1_000 }) }),
		),
		/** Lists up to `limit` (default 10) recent finished assistant comments of the main conversation, newest first. */
		targets: method(obj({ limit: opt(int({ min: 1, max: 20 })) }), arr(AnswerTarget)),
	},
	ticks: {
		send: { gives: ["extract", "targets"] },
	},
});
