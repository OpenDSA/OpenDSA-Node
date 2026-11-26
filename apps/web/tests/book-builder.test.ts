import assert from "node:assert/strict";
import { test } from "node:test";
import { chapterName, exportDraft, loadDraft, moveModule } from "../src/book-builder/model";
const source = () => ({ title: "Book", desc: "Description", lang: "en", glob_pe_options: { points: 2, required: false }, narration_enabled: false,
  chapters: { Intro: { "Intro/A": { long_name: "A title", sections: { First: { showsection: false, aPRO: { points: 5, required: false, threshold: .8, exer_options: { custom: "kept" } } } } } }, Trees: { "Trees/B": {} } } });
test("loading and exporting preserves unexposed options and nested settings", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(exportDraft(loadDraft(source())))), source());
  assert.equal(loadDraft({ ...source(), lang: undefined }).options.lang, "en");
});
test("dragging modules moves settings across chapters and preserves the requested order", () => {
  const loaded = loadDraft(source());
  const moved = moveModule(loaded, "Intro/A", "loaded-0", "loaded-1", "Trees/B");
  assert.equal(moved.chapters[0].modules.length, 0);
  assert.deepEqual(moved.chapters[1].modules.map(module => module.path), ["Intro/A", "Trees/B"]);
  assert.deepEqual(moved.chapters[1].modules[0].config, loaded.chapters[0].modules[0].config);
  const reordered = moveModule(moved, "Trees/B", "loaded-1", "loaded-1", "Intro/A");
  assert.deepEqual(Object.keys(exportDraft(reordered).chapters.Trees as object), ["Trees/B", "Intro/A"]);
  assert.equal(loaded.chapters[0].modules.length, 1, "Draft transforms must not mutate their inputs");
});
test("new modules use defaults; duplicate output filenames and invalid structures are rejected", () => {
  const loaded = loadDraft(source());
  const added = moveModule(loaded, "Sort/C", null, "loaded-0");
  assert.deepEqual(added.chapters[0].modules[1].config, {});
  assert.throws(() => moveModule(loaded, "Other/A", null, "loaded-1"), /already included/);
  assert.throws(() => moveModule(loaded, "Intro/A", "missing", "loaded-1"), /no longer available/);
  assert.throws(() => chapterName("Intro", loaded.chapters), /unique/);
  assert.throws(() => loadDraft({ ...source(), chapters: { Bad: { "../outside": {} } } }), /Invalid module path/);
  assert.throws(() => loadDraft({ ...source(), chapters: { A: { "Dir/A": {} }, B: { "Other/A": {} } } }), /Duplicate/);
  assert.throws(() => exportDraft({ ...loaded, chapters: [] }), /at least one module/);
});
test("offering identifiers are stripped and null sections normalize to RST defaults", () => {
  const draft = loadDraft({ ...source(), inst_book_id: 42, course_id: "25", LMS_url: "https://canvas.example", last_compiled: "yesterday",
    chapters: { Intro: { "Intro/A": { lms_assignment_id: 123, lms_module_item_id: 456, sections: null } } } });
  const json = exportDraft(draft);
  assert.ok(!("inst_book_id" in json)); assert.ok(!("LMS_url" in json));
  assert.deepEqual(JSON.parse(JSON.stringify(json.chapters.Intro)), { "Intro/A": {} });
});
