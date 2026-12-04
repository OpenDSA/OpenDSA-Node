const maxBytes = 10 * 1024 * 1024;
/** Shared by the authoring form and administrator upload/update form. */
export async function readBookConfigFile(file: File): Promise<Record<string, unknown>> {
  if (file.size > maxBytes) throw new Error("Choose a JSON configuration smaller than 10 MB.");
  let config: unknown;
  try { config = JSON.parse((await file.text()).replace(/^\uFEFF/, "")); }
  catch { throw new Error("The selected file is not valid JSON."); }
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("The configuration must be a JSON object.");
  const pending: [unknown, number][] = [[config, 0]];
  let count = 0;
  while (pending.length) {
    const [value, depth] = pending.pop()!;
    if (++count > 100000 || depth > 64) throw new Error("The configuration is too large or deeply nested.");
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Configuration numbers must be finite.");
    if (!value || typeof value !== "object") continue;
    for (const [key, child] of Object.entries(value)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) throw new Error("The configuration contains an unsupported object key.");
      pending.push([child, depth + 1]);
    }
  }
  return config as Record<string, unknown>;
}
