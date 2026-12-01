import assert from "node:assert/strict";
import { test } from "node:test";
import { changeExercise, changeSection, exerciseConfig, inheritedScoring, moduleModified, validateExercise, type ExerciseNode, type SectionNode } from "../src/book-builder/tree";
import { exportDraft, loadDraft, moveModule, type ModuleDraft } from "../src/book-builder/model";
const exercise: ExerciseNode = { name: "BSTsearchPRO", title: "BST Search", type: "pe", defaults: { points: 1, required: true, threshold: .9 } };
const section: SectionNode = { name: "Definition", exercises: [exercise] };

test("section visibility and exercise overrides survive JSON and moves without changing unrelated settings", () => {
  const module: ModuleDraft = { path: "Binary/BST", config: { mod_options: { custom: true }, sections: { Definition: { Other: { points: 8 }, BSTsearchPRO: { points: 3, exer_options: { custom: "kept" } } } } } };
  const hidden = changeSection(module, section, { showsection: false });
  const changed = changeExercise(hidden, section, exercise, { points: 0, required: false, threshold: .8 });
  assert.equal(exerciseConfig(changed, "Definition", exercise).points, 0);
  assert.equal((changed.config.sections as any).Definition.showsection, false);
  assert.equal((changed.config.sections as any).Definition.Other.points, 8);
  assert.deepEqual(exerciseConfig(changed, "Definition", exercise).exer_options, { custom: "kept" });
  assert.equal((module.config.sections as any).Definition.BSTsearchPRO.points, 3);
  const draft = loadDraft({ title: "Book", desc: "Test", chapters: { A: { [changed.path]: changed.config }, B: {} } });
  const moved = moveModule(draft, changed.path, "loaded-0", "loaded-1");
  assert.deepEqual((exportDraft(moved).chapters.B as any)[changed.path], changed.config);
});
test("resetting scoring removes explicit defaults so later global changes take effect", () => {
  const module: ModuleDraft = { path: "Binary/BST", config: {} };
  const overridden = changeExercise(module, section, exercise, { points: 0, required: false });
  assert.equal(moduleModified(overridden), true);
  const reset = changeExercise(overridden, section, exercise, {});
  assert.deepEqual(exerciseConfig(reset, section.name, exercise), {});
  assert.equal(moduleModified(reset), false);
  assert.ok(!("BSTsearchPRO" in (reset.config.sections as any).Definition), "Empty exercise entries replace compiler defaults instead of inheriting them");
  assert.equal(inheritedScoring({ glob_pe_options: { points: 7 } }, exercise).points, 7);
});
test("external tool overrides use the flat section format and reset without losing identity or visibility", () => {
  const external: ExerciseNode = { name: "Practice", title: "Practice", type: "extr", learningTool: "code-workout", resourceName: "Practice", resourceType: "exercise", defaults: { points: 1 } };
  const externalSection = { name: "Practice", exercises: [external] };
  const module: ModuleDraft = { path: "CW/Practice", config: {} };
  const hidden = changeSection(module, externalSection, { showsection: false });
  const changed = changeExercise(hidden, externalSection, external, { points: 0 });
  assert.equal(exerciseConfig(changed, "Practice", external).points, 0);
  assert.equal(exerciseConfig(changed, "Practice", external).learning_tool, "code-workout");
  const reset = changeExercise(changed, externalSection, external, {});
  assert.ok(!("points" in exerciseConfig(reset, "Practice", external)));
  assert.equal(exerciseConfig(reset, "Practice", external).showsection, false);
  assert.equal(inheritedScoring({ glob_extr_options: { points: 1, "code-workout": { points: 2 } } }, external).points, 2);
});
test("editing legacy shorthand migrates only the selected exercise into sections", () => {
  const module: ModuleDraft = { path: "Binary/BST", config: { BSTsearchPRO: { points: 4, exer_options: { x: true } }, Unrelated: { points: 9 } } };
  const changed = changeExercise(module, section, exercise, { points: 2 });
  assert.ok(!("BSTsearchPRO" in changed.config));
  assert.deepEqual(changed.config.Unrelated, { points: 9 });
  assert.deepEqual(exerciseConfig(changed, section.name, exercise).exer_options, { x: true });
});
test("exercise validation respects type-specific thresholds and explicit zero/false", () => {
  validateExercise(exercise, { points: 0, required: false, threshold: 0 });
  validateExercise({ ...exercise, type: "ka" }, { threshold: 7 });
  assert.throws(() => validateExercise(exercise, { threshold: 1.1 }));
  assert.throws(() => validateExercise({ ...exercise, type: "ka" }, { threshold: 2.5 }));
  assert.throws(() => validateExercise(exercise, { points: "" }));
  assert.throws(() => validateExercise(exercise, { points: -1 }));
});

test("JSAV overrides use compiler exer_options, preserve unrelated options, and clear independently of scoring", async () => {
  const { activeJsavOptions, jsavConfig, validateJsav } = await import("../src/book-builder/tree");
  const module: ModuleDraft = { path: "Binary/BST", config: { sections: { Definition: { BSTsearchPRO: {
    points: 3, "JXOP-feedback": "atend", exer_options: { custom: "kept", "JXOP-code": "none" }
  } } } } };
  const edited = changeExercise(module, section, exercise, { points: 3 }, { "JXOP-feedback": "continuous", "JXOP-fix": "undo", "JXOP-code": "none" });
  const config = exerciseConfig(edited, section.name, exercise);
  assert.deepEqual(config.exer_options, { custom: "kept", "JXOP-feedback": "continuous", "JXOP-fix": "undo", "JXOP-code": "none" });
  assert.ok(!("JXOP-feedback" in config));
  const resetScore = changeExercise(edited, section, exercise, {});
  assert.equal(jsavConfig(exerciseConfig(resetScore, section.name, exercise))["JXOP-feedback"], "continuous");
  const cleared = changeExercise(edited, section, exercise, { points: 3 }, {});
  assert.deepEqual(exerciseConfig(cleared, section.name, exercise).exer_options, { custom: "kept" });
  assert.equal(exerciseConfig(cleared, section.name, exercise).points, 3);
  assert.deepEqual(activeJsavOptions({ "JXOP-feedback": "atend", "JXOP-fix": "undo" }, {}), { "JXOP-feedback": "atend" });
  assert.deepEqual(activeJsavOptions({ "JXOP-fix": "fix" }, { "JXOP-feedback": "continuous" }), { "JXOP-fix": "fix" });
  assert.throws(() => validateJsav({ "JXOP-feedback": "invalid" }));
  assert.throws(() => validateJsav({ "JXOP-fix": "invalid" }));
  const draft = loadDraft({ title: "JSAV book", desc: "Round trip", chapters: { Trees: { [edited.path]: edited.config } } });
  assert.deepEqual((exportDraft(draft).chapters.Trees as any)[edited.path], edited.config);
});
