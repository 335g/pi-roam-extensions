// The rules thing's Settings part: the rules text in a monospace editor, a mode switch for combining with places
// above, live parse problems and per-block summary, and a dry-run tester (command + working folder) that shows the
// verdict, reason and per-command breakdown without running anything. What was typed stays until the server took it
// (a refusal leaves it to correct); a change someone else saved shows once nothing typed is unsaved.

import { Button, Chip, Field, Input, SegmentedControl, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import type { RulesKind } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	explain,
	type Inherit,
	parseRules,
	type RuleBlock,
	type Scope,
	setInherit,
	statsOf,
	type Verdict,
} from "./rules.ts";
import styles from "./rules-settings.module.css";

/** What the part reads: its registration's `read` (`web.tsx`). */
export const SETTINGS_READ = ["rules"] as const;

/** The rules: an editor, a mode switch, live checks and a dry-run tester for Edit; a read-only view for readers. */
export function RulesSettings({ held, readOnly }: ThingSettingsProps<typeof RulesKind, typeof SETTINGS_READ>) {
	const { rules } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);
	// What the person typed and the server hasn't taken yet; none: the field shows the rules as they are now.
	const [draft, setDraft] = useState<string>();
	const [tryCommand, setTryCommand] = useState("");
	const [tryFolder, setTryFolder] = useState("");
	const shown = draft ?? rules;
	const parsed = useMemo(() => parseRules(shown), [shown]);
	const stats = useMemo(() => statsOf(parsed), [parsed]);
	const dirty = draft !== undefined && draft !== rules;
	const tester = useMemo(
		() =>
			tryCommand.trim() === ""
				? undefined
				: explain([parsed], tryCommand, { cwd: tryFolder.trim() === "" ? undefined : tryFolder.trim() }),
		[parsed, tryCommand, tryFolder],
	);

	const scopeLabel = (scope: Scope): string => {
		switch (scope.kind) {
			case "default":
				return t("scopeDefault");
			case "in":
				return t("scopeIn", scope.pattern);
			case "not-in":
				return t("scopeNotIn", scope.pattern);
			case "invalid":
				return t("scopeInvalid", scope.text);
		}
	};
	const verdictLabel = (verdict: Verdict): string =>
		verdict === "allow" ? t("verdictAllow") : verdict === "ask" ? t("verdictAsk") : t("verdictDeny");
	const verdictSemantic = (verdict: Verdict): "positive" | "warning" | "negative" =>
		verdict === "allow" ? "positive" : verdict === "ask" ? "warning" : "negative";
	const blockLine = (block: RuleBlock): string => {
		const counts = { allow: 0, ask: 0, deny: 0 };
		for (const rule of block.rules) counts[rule.verdict]++;
		return t("blockSummary", counts.allow, counts.ask, counts.deny, verdictLabel(block.otherwise));
	};
	const shownBlocks = parsed.blocks.filter(
		(block) => block.scope.kind !== "default" || block.rules.length > 0 || block.otherwise !== "ask",
	);

	const changeMode = (mode: Inherit) => {
		const next = setInherit(shown, mode);
		setDraft(next === rules ? undefined : next);
	};
	const changeRules = (value: string) => {
		setDraft(value === rules ? undefined : value);
	};
	const save = async () => {
		if (edit === undefined || draft === undefined || parsed.problems.length > 0) return;
		const sent = draft;
		const result = await action.run((ctx) => edit.setRules({ rules: sent }, ctx));
		// Taken: the field follows the rules again, unless the person typed on since.
		if (result.kind === "done") setDraft((now) => (now === sent ? undefined : now));
	};

	return (
		<Stack align="stretch" data-approvals-settings="" gap="medium">
			<Text className={styles.help}>{t("rulesHelp")}</Text>

			<div className={styles.section}>
				<Text className={styles.sectionTitle}>{t("modeLabel")}</Text>
				{edit === undefined ? null : (
					<SegmentedControl.Root<Inherit>
						aria-label={t("modeLabel")}
						density="compact"
						value={[parsed.inherit]}
						onValueChange={([next]) => {
							if (next !== undefined) changeMode(next);
						}}
					>
						<SegmentedControl.Item data-approvals-mode="strictest" value="strictest">
							{t("modeStrictest")}
						</SegmentedControl.Item>
						<SegmentedControl.Item data-approvals-mode="replace" value="replace">
							{t("modeReplace")}
						</SegmentedControl.Item>
					</SegmentedControl.Root>
				)}
				<Text className={styles.note}>
					{t(parsed.inherit === "replace" ? "modeReplaceHelp" : "modeStrictestHelp")}
				</Text>
			</div>

			<Field.Root>
				<Field.Label>{t("rules")}</Field.Label>
				{edit === undefined ? (
					<pre className={styles.readOnly} data-approvals-rules="">
						{rules}
					</pre>
				) : (
					<TextArea
						data-approvals-rules=""
						aria-describedby={parsed.problems.length > 0 ? "approvals-rules-problems" : undefined}
						aria-invalid={parsed.problems.length > 0}
						monospace
						spellCheck={false}
						rows={14}
						value={shown}
						onChange={(event) => changeRules(event.currentTarget.value)}
					/>
				)}
				{parsed.problems.length === 0 ? null : (
					<div className={styles.problems} id="approvals-rules-problems" role="alert" data-approvals-problems="">
						{parsed.problems.map((problem) => (
							<Text className={styles.problem} key={`${problem.line}-${problem.text}`}>
								{t("problemLine", problem.line, problem.text)}
							</Text>
						))}
					</div>
				)}
			</Field.Root>

			<Text className={styles.note} data-approvals-summary={parsed.inherit}>
				{t("summary", stats.total, stats.allow, stats.ask, stats.deny, stats.scoped)}
			</Text>
			{shownBlocks.length === 0 ? null : (
				<div className={styles.blocks} data-approvals-blocks="">
					{shownBlocks.map((block, index) => (
						<Text
							className={styles.blockLine}
							data-approvals-block={block.scope.kind}
							key={`${block.line}-${index}`}
						>
							<span className={styles.blockScope}>{scopeLabel(block.scope)}</span>
							{" — "}
							{blockLine(block)}
						</Text>
					))}
				</div>
			)}

			<div className={styles.section} data-approvals-tester="">
				<Text className={styles.sectionTitle}>{t("tryTitle")}</Text>
				<Text className={styles.note}>{t("tryHint")}</Text>
				<div className={styles.tryFields}>
					<Field.Root className={styles.tryField}>
						<Field.Label>{t("tryCommand")}</Field.Label>
						<Input
							data-approvals-try-command=""
							placeholder={t("tryCommandPlaceholder")}
							spellCheck={false}
							value={tryCommand}
							onChange={(event) => setTryCommand(event.currentTarget.value)}
						/>
					</Field.Root>
					<Field.Root className={styles.tryField}>
						<Field.Label>{t("tryFolder")}</Field.Label>
						<Input
							data-approvals-try-folder=""
							placeholder={t("tryFolderPlaceholder")}
							spellCheck={false}
							value={tryFolder}
							onChange={(event) => setTryFolder(event.currentTarget.value)}
						/>
					</Field.Root>
				</div>
				{tester === undefined ? (
					<Text className={styles.note}>{t("tryEmpty")}</Text>
				) : (
					<div className={styles.tester} data-approvals-tester-result={tester.verdict}>
						<div className={styles.testerLine}>
							<Chip.Root density="compact" semantic={verdictSemantic(tester.verdict)} variant="soft">
								<Chip.Label>{verdictLabel(tester.verdict)}</Chip.Label>
							</Chip.Root>
							<Text className={styles.note}>{t("because", tester.because)}</Text>
						</div>
						{tester.segments.length === 0 ? null : (
							<div className={styles.segments}>
								{tester.segments.map((segment, index) => (
									<div
										className={styles.segmentRow}
										data-approvals-test-segment={segment.verdict}
										key={`${index}-${segment.command}`}
									>
										<Chip.Root density="compact" semantic={verdictSemantic(segment.verdict)} variant="soft">
											<Chip.Label>{verdictLabel(segment.verdict)}</Chip.Label>
										</Chip.Root>
										<code className={styles.segmentCommand}>{segment.command}</code>
										<Text className={styles.segmentBecause}>{segment.because}</Text>
									</div>
								))}
							</div>
						)}
						{tester.opaque ? <Text className={styles.note}>{t("opaqueNote")}</Text> : null}
					</div>
				)}
			</div>

			{edit === undefined ? null : (
				<>
					<Stack direction="row" gap="small" wrap="wrap" align="center">
						<Button
							data-approvals-save=""
							hierarchy="primary"
							disabled={!dirty || parsed.problems.length > 0}
							pending={action.pending}
							onClick={() => void save()}
						>
							{t("save")}
						</Button>
						{dirty ? (
							<Button hierarchy="tertiary" disabled={action.pending} onClick={() => setDraft(undefined)}>
								{t("discard")}
							</Button>
						) : null}
						{dirty ? <Text className={styles.note}>{t("unsaved")}</Text> : null}
					</Stack>
					<ErrorLine text={action.error} />
				</>
			)}
		</Stack>
	);
}
