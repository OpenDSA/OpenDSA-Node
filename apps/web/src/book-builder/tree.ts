import type { JsonObject, ModuleDraft } from "./model";
import { asObject, completeSettings } from "./settings";
export type ExerciseNode = { name: string; title: string; type: string; learningTool?: string; resourceName?: string; resourceType?: string; defaults: JsonObject };
export type SectionNode = { name: string; exercises: ExerciseNode[] };
export type ModuleTreeData = { path: string; title: string; sections: SectionNode[] };
export const jsavFields = ["JXOP-feedback", "JXOP-fix", "JXOP-code"] as const;
export function jsavConfig(values: JsonObject): JsonObject {
  const combined = { ...values, ...asObject(values.exer_options) };
  return Object.fromEntries(jsavFields.filter(key => Object.hasOwn(combined, key)).map(key => [key, combined[key]]));
}
export function activeJsavOptions(values: JsonObject, inherited: JsonObject): JsonObject {
  const result = { ...values };
  if ((result["JXOP-feedback"] ?? inherited["JXOP-feedback"] ?? "atend") !== "continuous") delete result["JXOP-fix"];
  return result;
}
export function validateJsav(values: JsonObject) {
  if ("JXOP-feedback" in values && !["atend", "continuous"].includes(String(values["JXOP-feedback"]))) throw new Error("Choose feedback at the end or continuous feedback.");
  if ("JXOP-fix" in values && !["undo", "fix"].includes(String(values["JXOP-fix"]))) throw new Error("Choose undo or fix mode.");
  if ("JXOP-code" in values && (typeof values["JXOP-code"] !== "string" || !values["JXOP-code"].length || values["JXOP-code"].length > 255)) throw new Error("Invalid code visibility option.");
}
export const scoringFields = ["points", "required", "threshold"] as const;
export function sectionConfig(module: ModuleDraft, section: string) {
  return asObject(asObject(module.config.sections)[section] ?? module.config[section]);
}
export function exerciseConfig(module: ModuleDraft, section: string, exercise: ExerciseNode) {
  return exercise.type === "extr" ? sectionConfig(module, section) : asObject(sectionConfig(module, section)[exercise.name] ?? module.config[exercise.name]);
}
export function inheritedScoring(options: JsonObject, exercise: ExerciseNode): JsonObject {
  const settings = completeSettings(options);
  const global = asObject(settings[`glob_${exercise.type}_options`]);
  return { ...exercise.defaults, ...global, ...(exercise.type === "extr" ? asObject(global[exercise.learningTool ?? ""]) : {}) };
}
export function changeSection(module: ModuleDraft, section: SectionNode, changes: JsonObject): ModuleDraft {
  const config = structuredClone(module.config);
  const value = { ...sectionConfig(module, section.name), ...changes };
  // simple2full identifies external sections by their learning_tool field.
  const external = section.exercises.find(exercise => exercise.type === "extr");
  if (external) Object.assign(value, { learning_tool: external.learningTool, resource_name: external.resourceName, resource_type: external.resourceType });
  config.sections = { ...asObject(config.sections), [section.name]: value };
  delete config[section.name];
  return { ...module, config };
}
export function changeExercise(module: ModuleDraft, section: SectionNode, exercise: ExerciseNode, overrides: JsonObject, jsavOverrides?: JsonObject): ModuleDraft {
  const values = { ...exerciseConfig(module, section.name, exercise) };
  for (const field of scoringFields) delete values[field];
  Object.assign(values, overrides);
  if (jsavOverrides !== undefined) {
    validateJsav(jsavOverrides);
    const exerciseOptions = { ...asObject(values.exer_options) };
    for (const key of jsavFields) { delete exerciseOptions[key]; delete values[key]; }
    Object.assign(exerciseOptions, jsavOverrides);
    if (Object.keys(exerciseOptions).length) values.exer_options = exerciseOptions;
    else delete values.exer_options;
  }
  const updated = changeSection(module, section, exercise.type === "extr" ? values : { [exercise.name]: values });
  if (exercise.type !== "extr") {
    delete updated.config[exercise.name];
    if (!Object.keys(values).length) delete asObject(asObject(updated.config.sections)[section.name])[exercise.name];
  }
  else {
    const sectionValues = asObject(asObject(updated.config.sections)[section.name]);
    for (const field of scoringFields) delete sectionValues[field];
    Object.assign(sectionValues, overrides);
  }
  return updated;
}
export function validateExercise(exercise: ExerciseNode, values: JsonObject) {
  for (const [field, value] of Object.entries(values)) {
    if (field === "required") {
      if (typeof value !== "boolean") throw new Error("Required must be true or false.");
    } else {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(`${field} must be a nonnegative number.`);
      if (field === "threshold" && exercise.type === "ka" && (!Number.isInteger(value) || value < 1)) throw new Error("Khan-Academy threshold must be a positive whole number.");
      if (field === "threshold" && ["pe", "ae"].includes(exercise.type) && value > 1) throw new Error("Threshold must be between 0 and 1.");
    }
  }
}
export function moduleModified(module: ModuleDraft) {
  const inspect = (value: JsonObject): boolean => Object.entries(value).some(([key, item]) =>
    (scoringFields as readonly string[]).includes(key) || (jsavFields as readonly string[]).includes(key) || key === "showsection" && item === false ||
    ["exer_options", "mod_options", "codeinclude"].includes(key) && Object.keys(asObject(item)).length > 0 ||
    ["dispModComp", "showhide", "remove"].includes(key) ||
    item !== null && typeof item === "object" && !Array.isArray(item) && inspect(asObject(item)));
  return inspect(module.config);
}
