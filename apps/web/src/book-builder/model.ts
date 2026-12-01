import { defaultSettings, completeSettings, validateSettings } from "./settings";
export type JsonObject = Record<string, unknown>;
export type ModuleDraft = { path: string; config: JsonObject };
export type ChapterDraft = { id: string; name: string; modules: ModuleDraft[] };
export type BookDraft = { options: JsonObject; chapters: ChapterDraft[] };
export type CatalogModule = { path: string; title: string; category: string };
export const emptyDraft = (): BookDraft => ({ options: { ...defaultSettings(), title: "", desc: "", lang: "en" }, chapters: [] });
const object = (value: unknown): value is JsonObject => !!value && typeof value === "object" && !Array.isArray(value);
const reserved = (name: string) => ["__proto__", "constructor", "prototype"].includes(name);
export function chapterName(name: string, chapters: ChapterDraft[], except?: string) {
  const value = name.trim();
  if (!value || value.length > 100 || /^\d+$/.test(value) || reserved(value)) throw new Error("Use a chapter name of 1–100 characters, not only digits.");
  if (chapters.some(chapter => chapter.id !== except && chapter.name === value)) throw new Error("Chapter names must be unique.");
  return value;
}
export function loadDraft(input: unknown): BookDraft {
  if (!object(input) || !object(input.chapters)) throw new Error("The JSON must contain a chapters object.");
  const options = structuredClone(input);
  delete options.chapters;
  options.lang ??= "en";
  for (const key of ["inst_book_id", "last_compiled", "course_id", "LMS_url"]) delete options[key];
  const chapters: ChapterDraft[] = [];
  const paths = new Set<string>(), files = new Set<string>();
  for (const [name, entries] of Object.entries(input.chapters)) {
    const checkedName = chapterName(name, chapters);
    if (!object(entries)) throw new Error(`Chapter '${name}' must contain modules.`);
    const modules = Object.entries(entries).map(([path, value]) => {
      if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").some(part => !part || part === "." || part === "..") || reserved(path)) throw new Error(`Invalid module path: ${path}`);
      const filename = path.split("/").at(-1)!;
      if (paths.has(path) || files.has(filename)) throw new Error(`Duplicate module/output filename: ${path}`);
      paths.add(path); files.add(filename);
      if (value !== null && !object(value)) throw new Error(`Invalid settings for module '${path}'.`);
      const config = structuredClone(value ?? {}) as JsonObject;
      delete config.lms_module_item_id; delete config.lms_assignment_id; delete config.due_dates;
      // Null sections cause simple2full to fail. Omission lets it read the RST defaults.
      if (config.sections === null) delete config.sections;
      return { path, config };
    });
    chapters.push({ id: `loaded-${chapters.length}`, name: checkedName, modules });
  }
  return { options, chapters };
}
export function exportDraft(draft: BookDraft) {
  const title = typeof draft.options.title === "string" ? draft.options.title.trim() : "";
  if (!title || [...title].length > 50) throw new Error("Title is required and must be at most 50 characters.");
  if (typeof draft.options.desc !== "string" || !draft.options.desc.trim() || [...draft.options.desc].length > 255) throw new Error("Description is required and must be at most 255 characters.");
  if (typeof draft.options.lang !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(draft.options.lang)) throw new Error("Choose a book language.");
  if (!draft.chapters.some(chapter => chapter.modules.length)) throw new Error("Add at least one module to the book.");
  const chapters: JsonObject = Object.create(null);
  for (const chapter of draft.chapters) {
    chapterName(chapter.name, draft.chapters, chapter.id);
    const entries: JsonObject = Object.create(null);
    for (const module of chapter.modules) entries[module.path] = structuredClone(module.config);
    chapters[chapter.name] = entries;
  }
  const options = completeSettings(draft.options);
  validateSettings(options);
  return { ...options, title, chapters };
}
// Catalog additions start with RST defaults. Existing module settings travel with moves.
export function moveModule(draft: BookDraft, path: string, fromId: string | null, toId: string, beforePath?: string): BookDraft {
  if (!draft.chapters.some(chapter => chapter.id === toId)) throw new Error("Choose a destination chapter.");
  const source = fromId ? draft.chapters.find(chapter => chapter.id === fromId)?.modules.find(module => module.path === path) : { path, config: {} };
  if (!source) throw new Error("The dragged module is no longer available.");
  if (!fromId && draft.chapters.some(chapter => chapter.modules.some(module => module.path.split("/").at(-1) === path.split("/").at(-1)))) throw new Error("That module or another with the same output filename is already included.");
  if (fromId === toId && path === beforePath) return draft;
  return { ...draft, chapters: draft.chapters.map(chapter => {
    let modules = chapter.modules.filter(module => !(chapter.id === fromId && module.path === path));
    if (chapter.id === toId) {
      const before = beforePath ? modules.findIndex(module => module.path === beforePath) : -1;
      modules = [...modules]; modules.splice(before < 0 ? modules.length : before, 0, source);
    }
    return { ...chapter, modules };
  }) };
}
