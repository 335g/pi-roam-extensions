// The approval form for `BashApproval`: the working directory in its own row, the commands one per line (split at
// `&&`, with leading `cd` commands folded into the directory), the rule that asked, quick hints about what the
// commands do, and (in the full sheet or Inbox detail) the per-command breakdown. Allow and Decline are here; the
// transcript's card and the full answering sheet both use this one form.

import { Button, Chip, CopyButton, Notice, Stack, Text } from "@earendil-works/elanor-react";
import { FolderIcon, type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import styles from "./approval.module.css";
import { commandView, relativeToProject } from "./command-view.ts";
import type { ApprovalAnswer, ApprovalInput } from "./contract.ts";
import { messages } from "./messages.ts";
import { analyzeCommand, type RiskCode, type RiskSeverity } from "./risks.ts";
import type { Verdict } from "./rules.ts";

type Props = RequestFormProps<ApprovalInput, ApprovalAnswer>;

/** One approval request's form, shared by the compact card, the Inbox row's detail and the answering sheet. */
export function ApprovalForm({
	input,
	compact,
	openSheet,
	canAnswer,
	pending,
	failed,
	status,
	refreshing,
	answer,
	decline,
}: Props) {
	const { t } = useMessages(messages);
	const [sent, setSent] = useState<"allow" | "decline" | undefined>();
	const analysis = useMemo(() => analyzeCommand(input.command), [input.command]);
	const view = useMemo(() => commandView(input.command, input.cwd), [input.command, input.cwd]);
	const relativeFolder = relativeToProject(view.folder, input.cwd);
	const commands =
		view.commands.length > 0 ? view.commands : input.command.trim() === "" ? [] : [input.command.trim()];
	// The leading `cd` commands folded into the directory are not commands a person needs to approve on their own.
	const segments = (input.segments ?? []).slice(view.folded);
	const open = status === "open";
	const busy = pending || refreshing || !canAnswer;
	const showActions = open && (canAnswer || pending || refreshing);
	const canOpenSheet = compact && open;

	const riskLabel = (code: RiskCode): string => {
		switch (code) {
			case "privilege":
				return t("riskPrivilege");
			case "disk":
				return t("riskDisk");
			case "delete":
				return t("riskDelete");
			case "git-destructive":
				return t("riskGitDestructive");
			case "download-exec":
				return t("riskDownloadExec");
			case "substitution":
				return t("riskSubstitution");
			case "write-files":
				return t("riskWriteFiles");
			case "git-push":
				return t("riskGitPush");
			case "publish":
				return t("riskPublish");
			case "shell":
				return t("riskShell");
			case "process":
				return t("riskProcess");
			case "permissions":
				return t("riskPermissions");
			case "network":
				return t("riskNetwork");
		}
	};
	const verdictLabel = (verdict: Verdict): string =>
		verdict === "allow" ? t("verdictAllow") : verdict === "ask" ? t("verdictAsk") : t("verdictDeny");
	const verdictSemantic = (verdict: Verdict): "positive" | "warning" | "negative" =>
		verdict === "allow" ? "positive" : verdict === "ask" ? "warning" : "negative";
	const riskSemantic = (severity: RiskSeverity): "negative" | "warning" | "neutral" =>
		severity === "high" ? "negative" : severity === "medium" ? "warning" : "neutral";

	const clickAllow = () => {
		if (busy) return;
		setSent("allow");
		void answer({ allow: true });
	};
	const clickDecline = () => {
		if (busy) return;
		setSent("decline");
		void decline();
	};

	return (
		<Stack className={styles.form} data-approvals-form={compact ? "compact" : "full"} gap="small" align="stretch">
			{view.folder === undefined || view.folder === "" ? null : (
				<div className={styles.directory} data-approvals-cwd="">
					<span aria-hidden="true" className={styles.directoryIcon}>
						<FolderIcon />
					</span>
					<Stack className={styles.directoryText} gap="xxSmall" align="stretch">
						<Text className={styles.directoryLabel}>
							{t(relativeFolder === undefined ? "workingDirectory" : "workingDirectoryRelative")}
						</Text>
						<code
							className={styles.directoryPath}
							data-approvals-cwd-relative={relativeFolder === undefined ? undefined : ""}
							title={view.folder}
						>
							{relativeFolder ?? view.folder}
						</code>
					</Stack>
				</div>
			)}

			<div className={styles.commandBlock}>
				<div className={styles.commandHead}>
					<CopyButton value={input.command} aria-label={t("copyCommand")} density="compact" />
				</div>
				<div className={styles.commandList} data-approvals-commands="">
					{commands.map((command, index) => (
						<div className={styles.commandRow} data-approvals-command="" key={`${index}-${command}`}>
							<span aria-hidden="true" className={styles.commandNumber}>
								{index + 1}.
							</span>
							<code className={styles.commandLine}>{command}</code>
						</div>
					))}
				</div>
			</div>

			<div className={styles.meta}>
				<Chip.Root density="compact" semantic="warning" variant="soft">
					<Chip.Label>{t("matchedRule", input.because)}</Chip.Label>
				</Chip.Root>
			</div>

			{analysis.risks.length === 0 ? null : (
				<div className={styles.risks} data-approvals-risks="">
					{analysis.risks.map((risk) => (
						<Chip.Root
							key={risk.code}
							data-approvals-risk={risk.code}
							density="compact"
							semantic={riskSemantic(risk.severity)}
							variant="soft"
						>
							<Chip.Label>{riskLabel(risk.code)}</Chip.Label>
						</Chip.Root>
					))}
				</div>
			)}

			{compact || segments.length === 0 ? null : (
				<div className={styles.breakdown} data-approvals-breakdown="">
					<Text className={styles.sectionLabel}>{t("breakdown")}</Text>
					<div className={styles.segments}>
						{segments.map((segment, index) => (
							<div
								className={styles.segment}
								data-approvals-segment={segment.verdict}
								key={`${index}-${segment.command}`}
							>
								<Chip.Root density="compact" semantic={verdictSemantic(segment.verdict)} variant="soft">
									<Chip.Label>{verdictLabel(segment.verdict)}</Chip.Label>
								</Chip.Root>
								<Stack className={styles.segmentBody} gap="xxSmall" align="stretch">
									<code className={styles.segmentCommand}>{segment.command}</code>
									<Text className={styles.segmentBecause}>{t("because", segment.because)}</Text>
								</Stack>
							</div>
						))}
					</div>
				</div>
			)}

			{failed ? (
				<Notice.Root live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title role="alert">{t("sendFailed")}</Notice.Title>
				</Notice.Root>
			) : null}

			{showActions || canOpenSheet ? (
				<div className={styles.actions}>
					{showActions ? (
						<Button
							type="button"
							data-approvals-decline=""
							disabled={busy}
							hierarchy="tertiary"
							pending={pending && sent === "decline"}
							onClick={clickDecline}
						>
							{pending && sent === "decline" ? t("declining") : t("decline")}
						</Button>
					) : null}
					{canOpenSheet ? (
						<Button
							type="button"
							data-approvals-details=""
							disabled={pending}
							hierarchy="secondary"
							onClick={openSheet}
						>
							{t("details")}
						</Button>
					) : null}
					{showActions ? (
						<>
							<span className={styles.spacer} />
							<Button
								type="button"
								data-approvals-allow=""
								disabled={busy}
								hierarchy="primary"
								pending={pending && sent === "allow"}
								onClick={clickAllow}
							>
								{pending && sent === "allow" ? t("allowing") : t("allow")}
							</Button>
						</>
					) : null}
				</div>
			) : null}
		</Stack>
	);
}
