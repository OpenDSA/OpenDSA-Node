import type { JsonObject } from "./model";

// Language definitions match the Rails book configuration GUI.
export const codeLanguages: Record<string, JsonObject> = {
  Java: { ext: ["java"], label: "Java", lang: "java" },
  Java_Generic: { ext: ["java"], label: "Java (Generic)", lang: "java" },
  "C++": { ext: ["cpp", "h"], label: "C++", lang: "C++" },
  C: { ext: ["c", "h"], label: "C", lang: "c" },
  Pseudo: { ext: ["txt"], label: "Pseudo Code", lang: "pseudo" },
  Python: { ext: ["py"], label: "Python", lang: "python" },
  JavaScript: { ext: ["js"], label: "JavaScript", lang: "javascript" },
};
export const exerciseGroups = [
  { key: "glob_ss_options", label: "Global Slideshow Options", points: 0, required: false, threshold: 1 },
  { key: "glob_ka_options", label: "Global Khan-Academy Exercise Options", points: 1, required: true, threshold: 5 },
  { key: "glob_pe_options", label: "Global Proficiency Exercise Options", points: 1, required: true, threshold: 0.9 },
  { key: "glob_ff_options", label: "Global Frame Options", points: 0, required: false, threshold: 1 },
] as const;
export const bookFlags = [
  ["build_JSAV", "Build JSAV", false], ["suppress_todo", "Suppress ToDo", true],
  ["build_cmap", "Build Concept Map", false], ["dispModComp", "Display Module Completion", true],
  ["tabbed_codeinc", "Tabbed Code-include", true], ["narration_enabled", "Narration Enabled", true],
  ["zeropt_assignments", "Zero point assignments", false], ["include_tree_view", "Include TreeView", false],
] as const;
export function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}
export function defaultSettings(): JsonObject {
  return {
    code_lang: structuredClone(codeLanguages),
    max_toc_depth: 3,
    ...Object.fromEntries(bookFlags.map(([key, , value]) => [key, value])),
    glob_exer_options: { "JXOP-debug": "false" },
    ...Object.fromEntries(exerciseGroups.map(group => [group.key, { points: group.points, required: group.required, threshold: group.threshold, partial_credit: false }])),
    glob_ae_options: { points: 1, required: true, threshold: 0, partial_credit: false },
    glob_extr_options: { points: 1, partial_credit: false, enable_scrolling: false, frame_width: 1000, frame_height: 900 },
  };
}
// Fill missing fields without overwriting explicit zero/false values or unknown options.
export function completeSettings(options: JsonObject): JsonObject {
  const result = { ...defaultSettings(), ...structuredClone(options) };
  for (const key of ["glob_exer_options", ...exerciseGroups.map(group => group.key), "glob_ae_options", "glob_extr_options"]) {
    result[key] = { ...asObject(defaultSettings()[key]), ...asObject(options[key]) };
  }
  if (typeof result.max_toc_depth === "object") result.max_toc_depth = asObject(result.max_toc_depth).points ?? 3;
  return result;
}
export function validateSettings(options: JsonObject) {
  const finite = (value: unknown, label: string, max = Infinity, integer = false, min = 0) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
      throw new Error(`${label} must be ${integer ? "a whole number" : "a number"} between ${min} and ${max === Infinity ? "a finite positive value" : max}.`);
  };
  for (const group of exerciseGroups) {
    const settings = asObject(options[group.key]);
    finite(settings.points, `${group.label}: points`);
    if (typeof settings.required !== "boolean") throw new Error(`${group.label}: required must be true or false.`);
    if (group.key === "glob_ka_options") finite(settings.threshold, "Khan-Academy threshold", Infinity, true, 1);
    if (group.key === "glob_pe_options") finite(settings.threshold, "Proficiency threshold", 1);
  }
  finite(options.max_toc_depth, "Maximum TOC depth", Infinity, true, 1);
  const external = asObject(options.glob_extr_options);
  finite(external.points, "External tool points");
  for (const [name, value] of Object.entries(external)) {
    if (value && typeof value === "object" && !Array.isArray(value) && "points" in value) finite(value.points, `${name}: points`);
  }
  for (const [key, label] of bookFlags) if (typeof options[key] !== "boolean") throw new Error(`${label} must be true or false.`);
}
