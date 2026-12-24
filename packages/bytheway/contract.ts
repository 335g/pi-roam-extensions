// The plugin's contracts: the session worker's side-space control (`g335g.bytheway.space`), and the shapes its
// methods share. Data only: every facet imports it.

import { method, obj, oneOf, opt, Session, SessionId, type Static, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { bythewayPlugin } from "./plugin.ts";

/** What the shaped message should center on: a preset, or the person's own instruction (`custom`). */
export const PERSPECTIVES = ["conclusion", "decision", "open", "rejected", "custom"] as const;

/** One perspective (see `PERSPECTIVES`). */
export type Perspective = (typeof PERSPECTIVES)[number];

/** `raw` is its own request: no shaping, the conversation's own text. */
export type HandMode = Perspective | "raw";

/** What `shape` takes: the side conversation, the perspective and the person's own view. */
export const ShapeArgs = obj({
	conversation: ConversationKey,
	perspective: oneOf("conclusion", "decision", "open", "rejected", "custom"),
	perspectiveText: opt(str({ max: 2_000 })),
	note: opt(str({ max: 20_000 })),
});

/** What `shape` takes (see `ShapeArgs`). */
export type ShapeArgs = Static<typeof ShapeArgs>;

/**
 * A session's By the way control (`g335g.bytheway.space`, served on its worker): makes a private side conversation
 * forked from the main one (open), and shapes the side conversation into one message for the main agent (shape), or
 * gives its raw text (raw). Its one tick, Send, is the caller's Send on the session's agent thing (a Participant or
 * above): a viewer can neither open nor ask. The side conversations are not registered on the agent thing, so the
 * session's lists, report and main transcript never carry them.
 */
export const Space = bythewayPlugin.remote("space", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		/** Opens a private side conversation forked from the main one at the current state, with read-only tools. */
		open: method(obj({}), obj({ conversation: ConversationKey })),
		/** Shapes the side conversation into one message for the main agent in a separate hidden conversation. */
		shape: method(ShapeArgs, obj({ conversation: ConversationKey })),
		/** The side conversation's own text, as a draft (no model call). */
		raw: method(obj({ conversation: ConversationKey }), obj({ text: str({ max: 1_000_000 }) })),
	},
	ticks: {
		send: { gives: ["open", "shape", "raw"] },
	},
});
