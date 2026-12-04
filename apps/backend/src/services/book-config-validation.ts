// AI-ASSISTED
// Date: 11-30-2026
// Developer: Sunjeet Nakkala
// Model: gpt-oss-120b
// Prompt: "Test and harden configuration uploads so malformed JSON
// and invalid configuration data fail without changing database records."
// Modifications: Added structural, scoring, path, nesting, and value checks;
// retained legacy handling of different paths with matching filenames.
// Reason: Reject invalid input before compiler execution or database writes.
// Related work: Frontend file parsing, import error handling,
// temporary-file cleanup, and upload regression tests.

export class BookConfigError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = "BookConfigError"; }
}
type Obj = Record<string, unknown>;
const object = (value: unknown): value is Obj => value !== null && typeof value === "object" && !Array.isArray(value);
function fail(message: string): never { throw new BookConfigError(400, message); }
function name(value: string, limit: number, label: string) {
  if (!value.trim() || value.length > limit || /[\u0000-\u001f]/.test(value)) fail(`${label} must contain 1–${limit} characters without control characters.`);
}
// Validate the JSON tree before traversing it recursively or sending it to Python.
export function validateBookConfig(input: unknown): asserts input is Obj {
  if (!object(input)) fail("config must be a JSON object.");
  let nodes = 0;
  function inspect(value: unknown, depth: number) {
    if (++nodes > 100000) fail("The configuration contains too many values (maximum 100,000).");
    if (depth > 64) fail("The configuration is nested too deeply (maximum 64 levels).");
    if (typeof value === "number" && !Number.isFinite(value)) fail("Configuration numbers must be finite.");
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) fail("The configuration contains an unsupported object key.");
      inspect(child, depth + 1);
    }
  }
  inspect(input, 0);
  if (typeof input.title !== "string" || !input.title.trim() || input.title.trim().length > 50) fail("config.title is required and must be at most 50 characters.");
  if (input.desc != null && (typeof input.desc !== "string" || input.desc.trim().length > 255)) fail("config.desc must be a string of at most 255 characters.");
  if (input.lang !== undefined && (typeof input.lang !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(input.lang))) fail("config.lang must be a valid language code.");
  if (!object(input.chapters)) fail("config.chapters must be an object.");
  function scoring(value: Obj, label: string) {
    for (const field of ["points", "threshold"]) {
      if (value[field] !== undefined && (typeof value[field] !== "number" || !Number.isFinite(value[field]) || value[field] < 0 || value[field] > 999.99)) fail(`${label}.${field} must be a number between 0 and 999.99.`);
    }
    if (value.required !== undefined && typeof value.required !== "boolean") fail(`${label}.required must be true or false.`);
  }
  for (const [key, value] of Object.entries(input)) {
    if (/^glob_(ss|ka|pe|ff|ae|extr|exer)_options$/.test(key)) {
      if (!object(value)) fail(`${key} must be an object.`);
      scoring(value, key);
      if (key === "glob_extr_options") for (const [tool, options] of Object.entries(value)) {
        if (object(options)) scoring(options, `${key}.${tool}`);
      }
    }
  }
  const paths = new Set<string>();
  for (const [chapter, modules] of Object.entries(input.chapters)) {
    name(chapter, 100, "Chapter name");
    if (!object(modules)) fail(`Chapter '${chapter}' must contain a module object.`);
    for (const [path, module] of Object.entries(modules)) {
      name(path, 255, "Module path");
      if (path.startsWith("/") || path.includes("\\") || path.split("/").some(part => !part || part === "." || part === "..")) fail("Module paths must be relative paths without traversal.");
      if (paths.has(path)) fail(`Duplicate module path: ${path}`);
      paths.add(path); // Different paths with the same filename remain allowed, matching Rails.
      if (!object(module)) fail(`Module '${path}' settings must be an object.`);
      if (module.long_name !== undefined && (typeof module.long_name !== "string" || module.long_name.length > 255)) fail("Module titles must be strings of at most 255 characters.");
      if (module.sections === undefined || module.sections === null) continue;
      if (!object(module.sections)) fail(`Sections for '${path}' must be an object.`);
      for (const [section, value] of Object.entries(module.sections)) {
        name(section, 255, "Section name");
        if (!object(value)) fail(`Section '${section}' settings must be an object.`);
        scoring(value, "Section");
        for (const [exerciseName, exercise] of Object.entries(value)) {
          if (!object(exercise)) continue;
          scoring(exercise, "Exercise");
          if (exerciseName !== "exer_options" && exerciseName.length > 255) fail("Exercise names must be at most 255 characters.");
        }
      }
    }
  }
}
