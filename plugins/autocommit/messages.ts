// The plugin's texts people read: the settings kind's title and ticks, its Settings part, the transcript notice and
// the command menu entry.

import { autocommitPlugin } from "./plugin.ts";

export const messages = autocommitPlugin.messages({
	en: {
		kindTitle: "Autocommit",
		tickRead: "Read",
		tickEdit: "Edit",
		enable: "Auto-commit",
		enableHelp:
			"While on, changes the agent makes are committed as checkpoints after each round of tools, then reorganised into logical Conventional Commits when the run ends. The agent's own git commit and reset --hard are blocked, and a push reorganises the pending checkpoints first.",
		model: "Commit message model",
		modelHelp:
			"The model that writes commit messages. With no model chosen (No model), the session's own model is used.",
		lang: "Commit message language",
		langHelp:
			'"auto" detects the language from the conversation (Japanese, Korean, Chinese, Russian by script; others fall back to English). Any other value — a code such as "ja" or a language name — fixes that language.',
		scope: "Scope mapping",
		scopeHelp:
			'Optional JSON object mapping path globs to a fixed Conventional Commit scope, e.g. {"packages/frontend/**": "frontend"}. When set, the scope is applied from the changed paths instead of by the model.',
		scopeInvalid: (why: string) => `Invalid scope mapping: ${why}`,
		scopeNotObject: "Expected a JSON object of string values.",
		mergeSimilarPrevious: "Merge into a similar previous commit group",
		mergeSimilarPreviousHelp:
			"When the commits directly below the checkpoints mostly touch the same files with the same type and scope, the checkpoints and that group are reorganised together. Pushed groups are never rewritten.",
		save: "Save",
		discard: "Discard changes",
		unsaved: "Unsaved changes",
		commandTitle: "Organise checkpoint commits",
		commandSearch: "Reorganise commits autocommit",
		noticeTitle: "Autocommit",
		noticeOrganised: (checkpoints: number, commits: number) =>
			`Reorganised ${checkpoints} checkpoint(s) into ${commits} commit(s).`,
		noticeDone: "Reorganisation finished.",
		noticeFailed: "Reorganisation did not finish.",
	},
	ja: {
		kindTitle: "自動コミット",
		tickRead: "閲覧",
		tickEdit: "編集",
		enable: "自動コミット",
		enableHelp:
			"有効のあいだ、エージェントのツール実行のたびに変更をチェックポイントとしてコミットし、実行が終わったら Conventional Commits に整理します。エージェント自身による git commit と reset --hard はブロックし、push の前には未整理のチェックポイントを先に整理します。",
		model: "コミットメッセージのモデル",
		modelHelp: "コミットメッセージを書くモデルです。選ばず「モデルなし」にするとセッションのモデルを使います。",
		lang: "コミットメッセージの言語",
		langHelp:
			'"auto" は会話の言語を判定します（文字種で日本語・韓国語・中国語・ロシア語。それ以外は英語）。"ja" などのコードや言語名を書くとその言語に固定します。',
		scope: "スコープマッピング",
		scopeHelp:
			'任意。パスのグロブから Conventional Commit のスコープを決める JSON オブジェクト（例: {"packages/frontend/**": "frontend"}）。設定するとスコープをモデルではなく変更パスから決めます。',
		scopeInvalid: (why: string) => `スコープマッピングが不正です: ${why}`,
		scopeNotObject: "文字列の値を持つ JSON オブジェクトを入力してください。",
		mergeSimilarPrevious: "似た前回のコミット群と統合する",
		mergeSimilarPreviousHelp:
			"チェックポイントの直下のコミット群が同じファイルを主に触っていて type と scope も一致するとき、チェックポイントとその群をまとめて整理し直します。push 済みの群は書き換えません。",
		save: "保存",
		discard: "変更を破棄",
		unsaved: "未保存の変更",
		commandTitle: "チェックポイントを整理",
		commandSearch: "コミット 整理 自動コミット",
		noticeTitle: "自動コミット",
		noticeOrganised: (checkpoints: number, commits: number) =>
			`チェックポイント ${checkpoints} 件を ${commits} 件のコミットに整理しました。`,
		noticeDone: "整理が完了しました。",
		noticeFailed: "整理は完了しませんでした。",
	},
});
