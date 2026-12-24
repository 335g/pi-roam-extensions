// Pure helpers over extracted questions: reading the extractor's JSON, building the prompt from answers, and the page
// slot's saved state.

import assert from "node:assert/strict";
import { it } from "node:test";
import {
	buildPrompt,
	type ExtractedQuestion,
	formatAnswers,
	type PromptLabels,
	parseExtractionResult,
	parseSavedState,
	serializeSavedState,
} from "../questions.ts";

const QUESTIONS: readonly ExtractedQuestion[] = [
	{
		question: "Should I proceed with the migration?",
		context: "The schema change drops one unused column.",
		options: ["Yes, proceed", "No, stop first"],
	},
	{ question: "Which branch should I target?" },
];

const LABELS: PromptLabels = {
	intro: "Here are my answers:",
	context: "Context",
	answer: "Answer",
	notes: "Notes",
};

it("reads plain, fenced and surrounded JSON from the extractor", () => {
	const result = {
		questions: [
			{
				question: "  Should I proceed?  ",
				context: "  Drops an unused column. ",
				options: [" Yes, proceed ", "", 3, "No, stop"],
			},
			{ question: "Which branch?", options: ["main"] },
		],
	};
	const json = JSON.stringify(result);
	for (const text of [
		json,
		`\`\`\`json\n${json}\n\`\`\``,
		`Here is the result:\n${json}\nDone.`,
		json.replace('"No, stop"]', '"No, stop",]'),
	]) {
		const parsed = parseExtractionResult(text);
		assert.deepEqual(parsed, {
			questions: [
				{
					question: "Should I proceed?",
					context: "Drops an unused column.",
					options: ["Yes, proceed", "No, stop"],
				},
				{ question: "Which branch?", options: ["main"] },
			],
		});
	}
});

it("accepts an empty question list and rejects malformed results", () => {
	assert.deepEqual(parseExtractionResult('{"questions": []}'), { questions: [] });
	assert.equal(parseExtractionResult("not json"), null);
	assert.equal(parseExtractionResult('{"questions": "none"}'), null);
	assert.equal(parseExtractionResult('{"questions": [{"question": 1}]}'), null);
	assert.equal(parseExtractionResult('{"questions": [{"question": "ok", "context": 2}]}'), null);
	assert.equal(parseExtractionResult('{"questions": [{"question": "  "}]}'), null);
});

it("builds the prompt only from answered questions and notes, keeping question numbers", () => {
	assert.equal(
		formatAnswers(QUESTIONS, ["Yes, proceed", ""], "", LABELS),
		"### Q1: Should I proceed with the migration?\nContext: The schema change drops one unused column.\nAnswer: Yes, proceed",
	);
	assert.equal(
		formatAnswers(QUESTIONS, ["", "release/1.2"], "", LABELS),
		"### Q2: Which branch should I target?\nAnswer: release/1.2",
	);
	assert.equal(
		formatAnswers(QUESTIONS, ["Yes, proceed", "release/1.2"], "Deploy after lunch.", LABELS),
		[
			"### Q1: Should I proceed with the migration?",
			"Context: The schema change drops one unused column.",
			"Answer: Yes, proceed",
			"",
			"### Q2: Which branch should I target?",
			"Answer: release/1.2",
			"",
			"### Notes",
			"Deploy after lunch.",
		].join("\n"),
	);
	assert.equal(formatAnswers(QUESTIONS, ["", ""], "  ", LABELS), "");
});

it("puts the intro before a non-empty prompt and returns empty when nothing was answered", () => {
	const prompt = buildPrompt(QUESTIONS, ["Yes, proceed", ""], "", LABELS);
	assert.ok(prompt.startsWith("Here are my answers:\n\n### Q1:"));
	assert.equal(buildPrompt(QUESTIONS, ["", ""], "", LABELS), "");
	assert.equal(
		buildPrompt(QUESTIONS, ["", ""], "Just a note.", LABELS),
		"Here are my answers:\n\n### Notes\nJust a note.",
	);
});

it("round-trips the saved state and refuses broken storage", () => {
	const saved = {
		conversation: "conv:1",
		answers: ["yes", ""],
		notes: "later",
		target: 2,
		targetExcerpt: "Earlier comment…",
	};
	assert.deepEqual(parseSavedState(serializeSavedState(saved)), saved);
	// An older saved state without target fields resumes the newest target.
	assert.deepEqual(parseSavedState('{"conversation":"c","answers":[],"notes":""}'), {
		conversation: "c",
		answers: [],
		notes: "",
		target: 0,
		targetExcerpt: "",
	});
	assert.equal(parseSavedState(""), null);
	assert.equal(parseSavedState("not json"), null);
	assert.equal(parseSavedState('{"conversation":"","answers":[],"notes":""}'), null);
	assert.equal(parseSavedState('{"conversation":"c","answers":[1],"notes":""}'), null);
	assert.equal(parseSavedState('{"conversation":"c","answers":[],"notes":"","target":-1}'), null);
	assert.equal(parseSavedState('{"conversation":"c","answers":[],"notes":"","targetExcerpt":1}'), null);
});
