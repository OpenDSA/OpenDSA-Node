import type { LoadedInstBook } from "../course_creation/types";
import { serializeBookConfig } from "../course_creation/serialize_book_config";
import { parseJsonObject } from "../course_creation/utils";

// Export reusable authoring data, not offering-specific IDs or launch URLs.
export function authoringBookConfig(book: LoadedInstBook) {
  const options = parseJsonObject(book.options) ?? {};
  const config = serializeBookConfig(book, options, "");
  const overrides = options._authoring_modules;
  if (overrides && typeof overrides === "object" && !Array.isArray(overrides)) {
    for (const chapter of Object.values(config.chapters)) for (const path of Object.keys(chapter)) {
      const source = (overrides as Record<string, unknown>)[path];
      if (source && typeof source === "object" && !Array.isArray(source)) chapter[path] = structuredClone(source) as typeof chapter[string];
    }
  }
  for (const key of ["inst_book_id", "last_compiled", "course_id", "LMS_url"]) delete config[key];
  for (const chapter of Object.values(config.chapters)) for (const module of Object.values(chapter)) {
    Reflect.deleteProperty(module, "lms_module_item_id"); Reflect.deleteProperty(module, "lms_assignment_id"); Reflect.deleteProperty(module, "due_dates");
    if (!module.sections || typeof module.sections !== "object") { Reflect.deleteProperty(module, "sections"); continue; }
    for (const section of Object.values(module.sections)) {
      delete section.id;
      if (section.learning_tool) delete section.launch_url;
      else for (const exercise of Object.values(section)) {
        if (exercise && typeof exercise === "object" && !Array.isArray(exercise)) delete (exercise as Record<string, unknown>).id;
      }
    }
  }
  // Keep authoring defaults which the compiler serializer deliberately filters out.
  const result = { ...options, ...config };
  Reflect.deleteProperty(result, "_authoring_modules");
  for (const key of ["inst_book_id", "last_compiled", "course_id", "LMS_url"]) Reflect.deleteProperty(result, key);
  return result;
}
