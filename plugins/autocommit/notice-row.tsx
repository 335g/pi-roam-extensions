// A reorganisation's outcome in the transcript (`g335g.autocommit.notice`): whether it organised, the counts and
// each line it reported (a fallback, a merge with the previous group, an error).

import { Stack, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { OrganiseNoticeData } from "./contract.ts";
import { messages } from "./messages.ts";

/** One reorganisation's outcome (see the file's head). */
export function NoticeRow({ entry }: EntryRendererProps<OrganiseNoticeData>) {
	const { t } = useMessages(messages);
	const { ok, checkpointCount, commitCount, lines } = entry.data;
	return (
		<div data-autocommit-notice={ok ? "ok" : "failed"}>
			<Stack align="stretch" gap="small">
				<Text>
					<strong>{t("noticeTitle")}</strong>
					{checkpointCount > 0 || commitCount > 0
						? ` — ${t("noticeOrganised", checkpointCount, commitCount)}`
						: ok
							? ""
							: ` — ${t("noticeFailed")}`}
				</Text>
				{lines.map((line, index) => (
					<Text key={`${index}-${line}`}>{line}</Text>
				))}
			</Stack>
		</div>
	);
}
