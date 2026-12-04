import { expandBookConfig } from "../course_creation/compile-config";
import { getCompileConfig } from "../course_creation/config";

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue => value && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : {};
export function moduleTree(config: ObjectValue, modulePath: string) {
  const module = object(object(object(config.chapters).Preview)[modulePath]);
  if (!Object.keys(module).length) throw new Error("The OpenDSA parser did not return the requested module.");
  const sections = Object.entries(object(module.sections)).map(([name, value]) => {
    const section = object(value);
    const external = typeof section.learning_tool === "string";
    const entries = external ? [[name, section] as const] : Object.entries(section).filter(([, exercise]) => typeof object(exercise).type === "string");
    return { name, exercises: entries.map(([exerciseName, value]) => {
      const exercise = object(value);
      return { name: exerciseName, title: String(exercise.long_name ?? exerciseName), type: external ? "extr" : String(exercise.type),
        ...(external ? { learningTool: String(exercise.learning_tool), resourceName: String(exercise.resource_name ?? name), resourceType: String(exercise.resource_type ?? "") } : {}),
        defaults: Object.fromEntries(["points", "required", "threshold"].filter(key => key in exercise).map(key => [key, exercise[key]])) };
    }) };
  });
  return { path: modulePath, title: String(module.long_name ?? modulePath), sections };
}
// Bounded short-lived cache: opening a tree never writes book records or freezes defaults.
const cache = new Map<string, { expires: number; data: ReturnType<typeof moduleTree> }>();
export async function loadModuleTree(lang: string, modulePath: string, userId: number) {
  const settings = getCompileConfig();
  const key = `${settings.simple2fullApiLink}|${lang}|${modulePath}`;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;
  const result = await expandBookConfig({ title: "Module preview", lang, chapters: { Preview: { [modulePath]: {} } } }, {
    userId, openDsaSharedDir: settings.openDsaSharedDir, simple2fullApiLink: settings.simple2fullApiLink,
    timeoutMs: Math.min(settings.timeoutMs, 30000), expanded: true,
  });
  const data = moduleTree(result.fullConfig, modulePath);
  if (cache.size >= 100) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: Date.now() + 60000, data });
  return data;
}
