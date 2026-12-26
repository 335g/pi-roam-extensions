// The task page pieces of a session: the header chip (counts of open tasks, opening the Tasks side pane) and the pane
// itself. A row is only a glyph and a title: its status mark steps the status (todo -> doing -> done -> todo; blocked ->
// doing) for a worker, and its title opens the task's view. A "Show done" switch includes done rows at the bottom.
// Rows drag as mentions for the composer.

import { Button } from "@earendil-works/elanor-react";
import { compareNames, mayMake, type ThingId, type ThingListRow } from "@earendil-works/pi-roam/v1";
import { mentionPart, thingMentionType } from "@earendil-works/pi-roam/v1/mentions";
import {
	ErrorLine,
	type Held,
	type Hold,
	useAction,
	useHeldEach,
	useLinks,
	useMakeIn,
	useMessages,
	usePublicHref,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { dragMentions } from "@earendil-works/pi-roam/v1/web/mentions";
import { type SessionPartProps, type SidePartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type DragEvent, useMemo, useState } from "react";
import { TaskKind, type TaskStatus } from "./contract.ts";
import { GLYPH, nextStatus, SECTIONS, statusKey } from "./display.ts";
import { messages } from "./messages.ts";
import { TasksPane } from "./own.web.ts";
import styles from "./todo.module.css";

/** The state member a row reads: its status. */
export const STATUS_READ = ["status"] as const;

/** What the workspace's makes are read for: whether the reader may add a task there. */
const MAKES = ["makes"] as const;

/** No rows: the same array for every loading state. */
const NO_ROWS: readonly ThingListRow[] = [];

type StatusHold = Hold<typeof TaskKind.contract, typeof STATUS_READ>;
type StatusHeld = Held<typeof TaskKind.contract, typeof STATUS_READ>;

/** The status a row's hold knows, or undefined until it is ready. */
function knownStatus(hold: StatusHold | undefined): TaskStatus | undefined {
	return hold?.kind === "ready" ? hold.held.data.status : undefined;
}

/** The session header's chip: open task counts (blocked, doing, todo); a press opens the Tasks side pane. */
export function TasksHeader({ session }: SessionPartProps) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const listed = useThings(session, { kind: TaskKind });
	const rows = useMemo(
		() => (listed.kind === "ready" ? listed.rows.filter((row) => !row.hidden && row.available) : NO_ROWS),
		[listed],
	);
	const params = useMemo(() => rows.map((row) => ({ workspace: session, thing: row.thing })), [rows, session]);
	const holds = useHeldEach(TaskKind.contract, params, STATUS_READ);
	let blocked = 0;
	let doing = 0;
	let todo = 0;
	rows.forEach((_row, index) => {
		const status = knownStatus(holds[index]);
		if (status === "blocked") blocked += 1;
		else if (status === "doing") doing += 1;
		else if (status === "todo") todo += 1;
	});
	if (side === undefined || blocked + doing + todo === 0) return null;
	const label = t("headerLabel", blocked, doing, todo);
	return (
		<button
			type="button"
			className={styles.chip}
			aria-label={label}
			title={label}
			data-todo-chip=""
			onClick={() => side.open(TasksPane)}
		>
			{blocked > 0 && (
				<span data-todo-count="blocked">
					{GLYPH.blocked}
					{blocked}
				</span>
			)}
			{doing > 0 && (
				<span data-todo-count="doing">
					{GLYPH.doing}
					{doing}
				</span>
			)}
			{todo > 0 && (
				<span data-todo-count="todo">
					{GLYPH.todo}
					{todo}
				</span>
			)}
		</button>
	);
}

/** The Tasks side entry's component: the session's pane. */
export function TasksPaneView({ session }: SidePartProps<undefined>) {
	return <TasksPaneContent session={session} />;
}

/** The Tasks side pane of session `session`. */
export function TasksPaneContent({ session }: { readonly session: SessionPartProps["session"] }) {
	const { t } = useMessages(messages);
	const [showDone, setShowDone] = useState(false);
	const listed = useThings(session, { kind: TaskKind });
	const rows = useMemo(
		() => (listed.kind === "ready" ? listed.rows.filter((row) => !row.hidden && row.available) : NO_ROWS),
		[listed],
	);
	const params = useMemo(() => rows.map((row) => ({ workspace: session, thing: row.thing })), [rows, session]);
	const holds = useHeldEach(TaskKind.contract, params, STATUS_READ);
	const publicHref = usePublicHref();
	const entries = rows.flatMap((row, index) => {
		const hold = holds[index];
		return hold === undefined ? [] : [{ row, hold }];
	});
	const visible = entries.filter(({ hold }) => {
		const status = knownStatus(hold);
		return status !== undefined && (showDone || status !== "done");
	});
	return (
		<div className={styles.pane} data-todo-pane={session}>
			<div className={styles.controls}>
				<AddTask session={session} />
				<label className={styles.toggle}>
					<input
						type="checkbox"
						checked={showDone}
						data-todo-show-done=""
						onChange={(event) => setShowDone(event.target.checked)}
					/>
					{t("showDone")}
				</label>
			</div>
			{listed.kind === "loading" ? (
				<p className={styles.muted}>{t("loading")}</p>
			) : listed.kind === "unavailable" ? (
				<p className={styles.muted}>{t("unavailable")}</p>
			) : listed.kind === "failed" ? (
				<ErrorLine text={listed.error} />
			) : (
				<div className={styles.list}>
					{SECTIONS.map((status) => {
						const items = visible
							.filter(({ hold }) => knownStatus(hold) === status)
							.sort((a, b) => b.row.level - a.row.level || compareNames(a.row, b.row));
						if (items.length === 0) return null;
						return (
							<section key={status} className={styles.section} data-todo-section={status}>
								<h3 className={styles.sectionTitle}>{t(statusKey(status))}</h3>
								<ul className={styles.section}>
									{items.map(({ row, hold }) => (
										<TaskRow
											key={row.thing}
											session={session}
											row={row}
											hold={hold}
											publicHref={publicHref}
										/>
									))}
								</ul>
							</section>
						);
					})}
				</div>
			)}
		</div>
	);
}

/** The one-line form that adds a task in the session, shown only where the reader may make one. */
function AddTask({ session }: { readonly session: SessionPartProps["session"] }) {
	const { t } = useMessages(messages);
	const makes = useWorkspace(session, MAKES);
	const makeIn = useMakeIn();
	const action = useAction();
	const [title, setTitle] = useState("");
	if (makes.kind !== "ready" || !mayMake(makes.held.data.makes, TaskKind)) return null;
	const submit = async (event: { preventDefault(): void }) => {
		event.preventDefault();
		const name = title.trim();
		if (name === "" || action.pending) return;
		const result = await action.run((ctx) => makeIn(session, TaskKind, { name, input: {} }, ctx));
		if (result.kind === "done") setTitle("");
	};
	return (
		<>
			<form className={styles.addForm} onSubmit={submit}>
				<input
					className={styles.input}
					type="text"
					aria-label={t("addPlaceholder")}
					placeholder={t("addPlaceholder")}
					value={title}
					maxLength={200}
					disabled={action.pending}
					onChange={(event) => setTitle(event.target.value)}
				/>
				<Button
					type="submit"
					density="compact"
					hierarchy="secondary"
					pending={action.pending}
					disabled={title.trim() === ""}
				>
					{t("add")}
				</Button>
			</form>
			<ErrorLine text={action.error} />
		</>
	);
}

/** One task row: its status mark (a button for a worker) and its title, dragging as a mention. */
function TaskRow({
	session,
	row,
	hold,
	publicHref,
}: {
	readonly session: SessionPartProps["session"];
	readonly row: ThingListRow;
	readonly hold: StatusHold;
	readonly publicHref: ((href: string) => string) | undefined;
}) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const links = useLinks();
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const held: StatusHeld | undefined = hold.kind === "ready" ? hold.held : undefined;
	if (held === undefined) return null;
	const status = held.data.status;
	const work = held.can.work;
	const label = t(statusKey(status));
	const next = nextStatus(status);
	const nextLabel = t(statusKey(next));
	const target = { kind: "thing", workspace: session, thing: row.thing } as const;
	const onDragStart = (event: DragEvent<HTMLLIElement>) => {
		const mention = mentionPart(thingMentionType(TaskKind), { workspace: session, thing: row.thing }, row.name);
		const href = links.href(target);
		const address = publicHref?.(href) ?? new URL(href, location.href).href;
		dragMentions(event.dataTransfer, { from: session, mentions: [mention] }, address);
		event.dataTransfer.setData("text/uri-list", address);
	};
	const title =
		side === undefined ? (
			<a className={styles.title} href={links.href(target)}>
				{row.name}
			</a>
		) : (
			<button type="button" className={styles.title} onClick={() => side.open(row.thing as ThingId)}>
				{row.name}
			</button>
		);
	return (
		<li
			className={status === "done" ? styles.row + " " + styles.doneRow : styles.row}
			draggable
			onDragStart={onDragStart}
			data-todo-task={row.thing}
			data-todo-status={status}
		>
			{work === undefined ? (
				<span className={styles.mark} role="img" aria-label={label} data-todo-mark={status}>
					{GLYPH[status]}
				</span>
			) : (
				<button
					type="button"
					className={styles.markButton}
					aria-label={t("setStatusAria", nextLabel)}
					title={t("setStatusAria", nextLabel)}
					data-todo-mark={status}
					onClick={() => void action.run((ctx) => work.setStatus({ status: next }, ctx))}
				>
					{GLYPH[status]}
				</button>
			)}
			{title}
			<span className={styles.rowError}>
				<ErrorLine text={action.error} />
			</span>
		</li>
	);
}
