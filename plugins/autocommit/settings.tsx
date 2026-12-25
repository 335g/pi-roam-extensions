// The settings thing's Settings part: Auto-commit, the commit message model and language, the optional scope mapping
// (JSON) and the merge-into-a-similar-previous-group switch. What was typed stays until the server took it (a
// refusal leaves it to correct); a change someone else saved shows once nothing typed is unsaved.

import {
	Button,
	Checkbox,
	Field,
	Input,
	SelectionControlAndLabel,
	Stack,
	Text,
	TextArea,
} from "@earendil-works/elanor-react";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import type { SettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { parseModelString } from "./src/llm.ts";

/** The picker's thinking level kept while the form is open (the setting stores only the model). */
type Thinking = ModelChoice["thinking"];

/** What the part reads: its registration's `read` (`web.tsx`). */
export const SETTINGS_READ = ["enable", "model", "lang", "scope", "mergeSimilarPrevious"] as const;

type Draft = {
	enable: boolean;
	model: string;
	lang: string;
	scopeText: string;
	mergeSimilarPrevious: boolean;
};

/** Parses the scope mapping text: an empty text is no mapping; otherwise a JSON object of string values. */
function parseScope(text: string): { ok: true; scope: Record<string, string> } | { ok: false; why: string } {
	if (text.trim() === "") return { ok: true, scope: {} };
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (error) {
		return { ok: false, why: error instanceof Error ? error.message : String(error) };
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return { ok: false, why: "not-object" };
	}
	const scope: Record<string, string> = {};
	for (const [key, entry] of Object.entries(value)) {
		if (typeof entry !== "string") return { ok: false, why: "not-object" };
		scope[key] = entry;
	}
	return { ok: true, scope };
}

/** The scope mapping as the JSON text the field shows. */
function scopeText(scope: Record<string, string>): string {
	return Object.keys(scope).length === 0 ? "" : JSON.stringify(scope, null, 2);
}

/** The picker's value for a stored `provider/modelId` string; `null` when nothing is stored. */
function modelChoice(model: string, thinking: Thinking): ModelChoice | null {
	const parsed = parseModelString(model.trim());
	if (parsed === null) return null;
	// Stored as a plain "provider/modelId" string; the picker names them with the providers plugin's branded ids.
	return {
		provider: parsed.provider as ModelChoice["provider"],
		model: parsed.modelId as ModelChoice["model"],
		thinking,
	};
}

/** The settings: a single form saved together (Save stays disabled until something changed). */
export function SettingsForm({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof SettingsKind, typeof SETTINGS_READ>) {
	const { enable, model, lang, scope, mergeSimilarPrevious } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const offered = useSessionModels(workspace, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const [thinking, setThinking] = useState<Thinking>("off");
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<Draft>();
	const [saving, setSaving] = useState(false);
	const saved: Draft = {
		enable,
		model,
		lang,
		scopeText: scopeText(scope),
		mergeSimilarPrevious,
	};
	const shown = draft ?? saved;
	const dirty =
		draft !== undefined &&
		(draft.enable !== saved.enable ||
			draft.model !== saved.model ||
			draft.lang !== saved.lang ||
			draft.scopeText !== saved.scopeText ||
			draft.mergeSimilarPrevious !== saved.mergeSimilarPrevious);
	const parsedScope = parseScope(shown.scopeText);
	const scopeError = parsedScope.ok
		? undefined
		: parsedScope.why === "not-object"
			? t("scopeNotObject")
			: t("scopeInvalid", parsedScope.why);

	const change = (patch: Partial<Draft>) => setDraft({ ...shown, ...patch });

	const save = async () => {
		if (edit === undefined || !dirty || !parsedScope.ok) return;
		const sent: Draft = shown;
		setSaving(true);
		const result = await action.run((ctx) =>
			edit.set(
				{
					enable: sent.enable,
					model: sent.model,
					lang: sent.lang,
					scope: parsedScope.scope,
					mergeSimilarPrevious: sent.mergeSimilarPrevious,
				},
				ctx,
			),
		);
		setSaving(false);
		if (result.kind === "done") setDraft((now) => (now === sent ? undefined : now));
	};

	return (
		<Stack align="stretch" data-autocommit-settings="" gap="medium">
			<SelectionControlAndLabel
				control={
					<Checkbox.Root
						checked={shown.enable}
						data-autocommit-enable=""
						disabled={edit === undefined || saving}
						onCheckedChange={(on: boolean) => change({ enable: on })}
					>
						<Checkbox.Indicator />
					</Checkbox.Root>
				}
			>
				{t("enable")}
			</SelectionControlAndLabel>
			<Text className={undefined}>{t("enableHelp")}</Text>

			<Stack align="stretch" data-autocommit-model="" gap="small">
				<Text>{t("model")}</Text>
				<ModelPicker
					models={models}
					onChange={
						edit === undefined || saving
							? undefined
							: (choice) => {
									setThinking(choice.thinking);
									change({ model: `${choice.provider}/${choice.model}` });
								}
					}
					onNone={
						edit === undefined || saving
							? undefined
							: () => {
									setThinking("off");
									change({ model: "" });
								}
					}
					value={modelChoice(shown.model, thinking)}
				/>
				<Text>{t("modelHelp")}</Text>
			</Stack>

			<Field.Root>
				<Field.Label>{t("lang")}</Field.Label>
				<Input
					data-autocommit-lang=""
					disabled={edit === undefined || saving}
					onValueChange={(value: string) => change({ lang: value })}
					placeholder="auto"
					value={shown.lang}
				/>
				<Field.Description>{t("langHelp")}</Field.Description>
			</Field.Root>

			<Field.Root>
				<Field.Label>{t("scope")}</Field.Label>
				<TextArea
					aria-invalid={scopeError !== undefined}
					data-autocommit-scope=""
					disabled={edit === undefined || saving}
					monospace
					onChange={(event) => change({ scopeText: event.currentTarget.value })}
					placeholder='{ "packages/frontend/**": "frontend" }'
					rows={5}
					spellCheck={false}
					value={shown.scopeText}
				/>
				<Field.Description>{t("scopeHelp")}</Field.Description>
				<ErrorLine text={scopeError} />
			</Field.Root>

			<SelectionControlAndLabel
				control={
					<Checkbox.Root
						checked={shown.mergeSimilarPrevious}
						data-autocommit-merge=""
						disabled={edit === undefined || saving}
						onCheckedChange={(on: boolean) => change({ mergeSimilarPrevious: on })}
					>
						<Checkbox.Indicator />
					</Checkbox.Root>
				}
			>
				{t("mergeSimilarPrevious")}
			</SelectionControlAndLabel>
			<Text>{t("mergeSimilarPreviousHelp")}</Text>

			{edit === undefined ? null : (
				<Stack align="start" gap="small">
					<ErrorLine text={action.error} />
					<Stack direction="row" gap="small">
						<Button
							disabled={!dirty || !parsedScope.ok || saving}
							hierarchy="primary"
							onClick={() => void save()}
						>
							{t("save")}
						</Button>
						<Button disabled={!dirty || saving} onClick={() => setDraft(undefined)}>
							{t("discard")}
						</Button>
					</Stack>
					{dirty ? <Text>{t("unsaved")}</Text> : null}
				</Stack>
			)}
		</Stack>
	);
}
