// A reorganisation's outcome in the transcript (`g335g.autocommit.notice`): a bordered system card of its own, never
// an agent or person message: an icon and the Autocommit label, the counts (or that it did not finish), and each line
// it reported (a fallback, a merge with the previous group, an error) in muted secondary text.

import { Card } from "@earendil-works/elanor-react";
import { HistoryIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { OrganiseNoticeData } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./notice-row.module.css";

/** One reorganisation's outcome (see the file's head). */
export function NoticeRow({ entry }: EntryRendererProps<OrganiseNoticeData>) {
	const { t } = useMessages(messages);
	const { ok, checkpointCount, commitCount, lines } = entry.data;
	const summary =
		checkpointCount > 0 || commitCount > 0
			? t("noticeOrganised", checkpointCount, commitCount)
			: ok
				? t("noticeDone")
				: t("noticeFailed");
	return (
		<Card className={styles.notice} data-autocommit-notice={ok ? "ok" : "failed"} padded={false}>
			<div className={styles.head}>
				<HistoryIcon aria-hidden="true" className={styles.icon} />
				<span className={styles.label}>{t("noticeTitle")}</span>
			</div>
			<p className={styles.summary}>{summary}</p>
			{lines.length === 0 ? null : (
				<ul className={styles.details}>
					{lines.map((line, index) => (
						<li className={styles.line} key={`${index}-${line}`}>
							{line}
						</li>
					))}
				</ul>
			)}
		</Card>
	);
}
