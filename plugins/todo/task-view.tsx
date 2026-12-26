// The task's view: its status, the four status buttons for a worker, and its notes as a tree group by group. A note is
// added or edited in place; its parent stays. The face the pane shows is minimal (a mark and a title); all detail lives
// here, behind opening the task.

import { Button, Text } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingViewProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useMemo, useState } from "react";
import type { TaskKind } from "./contract.ts";
import { STATUSES, statusKey } from "./display.ts";
import { messages } from "./messages.ts";
import { type NoteNode, noteTree } from "./notes.ts";
import styles from "./todo.module.css";

/** What the task view reads: its status and notes. */
export const TASK_VIEW_READ = ["status", "notes"] as const;

type TaskHeld = ThingViewProps<typeof TaskKind, typeof TASK_VIEW_READ>["held"];
type TaskWork = NonNullable<TaskHeld["can"]["work"]>;

/** A task: its status for a reader, the status buttons for a worker, and its notes. */
export function TaskScreen({ held }: ThingViewProps<typeof TaskKind, typeof TASK_VIEW_READ>) {
	const { t } = useMessages(messages);
	const { status, notes } = held.data;
	const work = held.can.work;
	const action = useAction(held);
	const roots = useMemo(() => noteTree(notes), [notes]);
	return (
		<div className={styles.taskView} data-task={status} data-task-status={status}>
			<div className={styles.statusRow}>
				{work === undefined ? (
					<Text data-task-current={status}>{t(statusKey(status))}</Text>
				) : (
					STATUSES.map((option) => (
						<Button
							key={option}
							type="button"
							density="compact"
							hierarchy={option === status ? "secondary" : "tertiary"}
							aria-pressed={option === status}
							disabled={option === status}
							pending={action.pending}
							onClick={() => void action.run((ctx) => work.setStatus({ status: option }, ctx))}
							data-task-set={option}
						>
							{t(statusKey(option))}
						</Button>
					))
				)}
			</div>
			<ErrorLine text={action.error} />
			<section className={styles.notes} aria-label={t("notes")}>
				<h2 className={styles.notesTitle}>{t("notes")}</h2>
				{roots.length === 0 && work === undefined ? <Text>{t("noNotes")}</Text> : null}
				{roots.map((node) => (
					<NoteView key={node.note.note} node={node} work={work} />
				))}
				{work !== undefined && (
					<NoteComposer work={work} placeholder={t("notePlaceholder")} submitLabel={t("addNote")} />
				)}
			</section>
		</div>
	);
}

/** One note and its children, with edit and add-detail controls for a worker. */
function NoteView({ node, work }: { readonly node: NoteNode; readonly work?: TaskWork }) {
	const { t } = useMessages(messages);
	const [editing, setEditing] = useState(false);
	const [adding, setAdding] = useState(false);
	return (
		<article className={styles.note} data-task-note={node.note.note}>
			{editing && work !== undefined ? (
				<NoteComposer
					work={work}
					noteId={node.note.note}
					initial={node.note.text}
					placeholder={t("edit")}
					submitLabel={t("save")}
					onDone={() => setEditing(false)}
				/>
			) : (
				<>
					<div className={styles.noteText}>{node.note.text}</div>
					{work !== undefined && (
						<div className={styles.noteActions}>
							<Button
								type="button"
								density="compact"
								hierarchy="tertiary"
								onClick={() => setEditing(true)}
								data-task-note-edit={node.note.note}
							>
								{t("edit")}
							</Button>
							<Button
								type="button"
								density="compact"
								hierarchy="tertiary"
								onClick={() => setAdding(true)}
								data-task-note-add-detail={node.note.note}
							>
								{t("addDetail")}
							</Button>
						</div>
					)}
				</>
			)}
			{adding && work !== undefined && (
				<NoteComposer
					work={work}
					under={node.note.note}
					placeholder={t("detailPlaceholder")}
					submitLabel={t("add")}
					onDone={() => setAdding(false)}
				/>
			)}
			{node.children.length > 0 && (
				<div className={styles.noteChildren}>
					{node.children.map((child) => (
						<NoteView key={child.note.note} node={child} work={work} />
					))}
				</div>
			)}
		</article>
	);
}

/** A note being written or edited: one textarea and its Submit (and Cancel when it closes). */
function NoteComposer({
	work,
	under,
	noteId,
	initial = "",
	placeholder,
	submitLabel,
	onDone,
}: {
	readonly work: TaskWork;
	readonly under?: number;
	readonly noteId?: number;
	readonly initial?: string;
	readonly placeholder: string;
	readonly submitLabel: string;
	readonly onDone?: () => void;
}) {
	const { t } = useMessages(messages);
	const [text, setText] = useState(initial);
	const action = useAction(work);
	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const value = text.trim();
		if (value === "" || action.pending) return;
		const result = await action.run((ctx) =>
			noteId === undefined
				? work.addNote({ text: value, ...(under === undefined ? {} : { under }) }, ctx)
				: work.editNote({ note: noteId, text: value }, ctx),
		);
		if (result.kind !== "done") return;
		if (onDone !== undefined) onDone();
		else setText("");
	};
	return (
		<form className={styles.composer} onSubmit={submit}>
			<textarea
				className={styles.textarea}
				aria-label={placeholder}
				placeholder={placeholder}
				rows={3}
				value={text}
				disabled={action.pending}
				onChange={(event) => setText(event.target.value)}
			/>
			<div className={styles.composerActions}>
				<Button
					type="submit"
					density="compact"
					hierarchy="secondary"
					pending={action.pending}
					disabled={text.trim() === ""}
				>
					{submitLabel}
				</Button>
				{onDone !== undefined && (
					<Button type="button" density="compact" hierarchy="tertiary" onClick={onDone}>
						{t("cancel")}
					</Button>
				)}
			</div>
			<ErrorLine text={action.error} />
		</form>
	);
}
