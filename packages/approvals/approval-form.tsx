// The approval form for `BashApproval`: the command in a copyable code block, the rule that asked, the working
// folder, quick hints about what the command does, and (in the full sheet or Inbox detail) the per-command breakdown.
// Allow and Decline are here; the transcript's card and the full answering sheet both use this one form.

import { Button, Chip, CodeSnippet, CopyButton, Notice, Stack, Text } from "@earendil-works/elanor-react";
import { type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import styles from "./approval.module.css";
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
	const segments = input.segments ?? [];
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
			<div className={styles.commandBlock}>
				<div className={styles.commandHead}>
					<Text className={styles.promptLabel}>{t(open ? "approvalPrompt" : "commandLabel")}</Text>
					<CopyButton value={input.command} aria-label={t("copyCommand")} density="compact" />
				</div>
				<div className={styles.commandScroll}>
					<CodeSnippet className={styles.command} data-approvals-command="">
						{input.command}
					</CodeSnippet>
				</div>
			</div>

			<div className={styles.meta}>
				<Chip.Root density="compact" semantic="warning" variant="soft">
					<Chip.Label>{t("matchedRule", input.because)}</Chip.Label>
				</Chip.Root>
				{input.cwd === undefined || input.cwd === "" ? null : (
					<Text className={styles.cwd} data-approvals-cwd="">
						{t("workingFolder", input.cwd)}
					</Text>
				)}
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
