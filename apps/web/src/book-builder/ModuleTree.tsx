import React, { useEffect, useState } from "react";
import { apiFetch } from "../auth/api";
import type { JsonObject, ModuleDraft } from "./model";
import { asObject } from "./settings";
import { activeJsavOptions, jsavConfig, validateJsav, changeExercise, changeSection, exerciseConfig, inheritedScoring, scoringFields, sectionConfig, validateExercise, type ExerciseNode, type ModuleTreeData, type SectionNode } from "./tree";
const typeLabels: Record<string, string> = { ss: "SS · Slideshow", ka: "KA · Khan-Academy", pe: "PE · Proficiency", ae: "AE · Automated Exercise", ff: "FF · Frame", extr: "ET · External Tool", dgm: "Diagram", splicetoolembed: "Embedded Tool" };
const metadata = new Map<string, ModuleTreeData>();

type Props = { module: ModuleDraft; lang: string; options: JsonObject; disabled?: boolean; onChange?: (module: ModuleDraft) => void };
export default function ModuleTree({ module, lang, options, disabled = false, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ModuleTreeData | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setData(null); setError("");
    if (!open) return;
    const key = `${lang}|${module.path}`;
    if (metadata.has(key)) { setData(metadata.get(key)!); return; }
    const controller = new AbortController();
    apiFetch(`/api/book-builder/module?lang=${encodeURIComponent(lang)}&path=${encodeURIComponent(module.path)}`, { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load module content.");
      if (!controller.signal.aborted) { if (metadata.size >= 100) metadata.delete(metadata.keys().next().value!); metadata.set(key, body.data); setData(body.data); }
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [open, lang, module.path, retry]);
  return <details className="builder-module-tree" onToggle={event => setOpen(event.currentTarget.open)} onDragStart={event => { event.preventDefault(); event.stopPropagation(); }} onDrop={event => event.stopPropagation()}>
    <summary>Sections and exercises</summary>
    {open && !data && !error && <p role="status">Loading module content…</p>}
    {error && <p role="alert" className="builder-error">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>}
    {data && <ul className="builder-sections">{data.sections.map(section => <Section key={section.name} section={section} module={module} options={options} disabled={disabled} onChange={onChange} />)}</ul>}
    {data?.sections.length === 0 && <p>No sections or exercises in this module.</p>}
  </details>;
}
function Section({ section, module, options, disabled, onChange }: { section: SectionNode } & Omit<Props, "lang">) {
  const hidden = sectionConfig(module, section.name).showsection === false;
  return <li><details className={hidden ? "builder-section-hidden" : ""}><summary>▤ {section.name} {hidden && <span className="builder-override">Hidden</span>}</summary>
    {onChange && <label className="builder-section-visibility"><input type="checkbox" disabled={disabled} checked={!hidden} onChange={event => onChange(changeSection(module, section, { showsection: event.target.checked }))} /> Include this section</label>}
    <ul className="builder-exercises">{section.exercises.map(exercise => <Exercise key={exercise.name} exercise={exercise} section={section} module={module} options={options} disabled={disabled || hidden} onChange={onChange} />)}</ul>
    {!section.exercises.length && <p>No exercises in this section.</p>}
  </details></li>;
}
function Exercise({ exercise, section, module, options, disabled, onChange }: { exercise: ExerciseNode; section: SectionNode } & Omit<Props, "lang">) {
  const [editing, setEditing] = useState(false);
  const inherited = inheritedScoring(options, exercise);
  const values = exerciseConfig(module, section.name, exercise);
  const overridden = scoringFields.some(field => Object.hasOwn(values, field)) || Object.keys(jsavConfig(values)).length > 0;
  const editable = ["ss", "ka", "pe", "ae", "ff", "extr"].includes(exercise.type);
  return <li><div className="builder-exercise-heading"><span><small>{typeLabels[exercise.type] ?? exercise.type}</small>{exercise.title}<small>{exercise.name}</small></span>
    {overridden && <span className="builder-override">Overrides</span>}
    {onChange && editable && <button type="button" disabled={disabled} onClick={() => setEditing(value => !value)}>{editing ? "Close settings" : "Edit settings"}</button>}
  </div>
    {editable && <p className="builder-exercise-score">Points: {String(values.points ?? inherited.points ?? 0)}{exercise.type !== "extr" && ` · Required: ${(values.required ?? inherited.required) ? "Yes" : "No"}`}{["ka", "pe", "ae"].includes(exercise.type) && ` · Threshold: ${String(values.threshold ?? inherited.threshold)}`}</p>}
    {editing && onChange && <ExerciseEditor key={JSON.stringify([values, inherited])} exercise={exercise} values={values} inherited={inherited} disabled={!!disabled}
      inheritedJsav={asObject(options.glob_exer_options)}
      onApply={(overrides, jsavOverrides) => { onChange(changeExercise(module, section, exercise, overrides, jsavOverrides)); setEditing(false); }}
      onReset={() => { onChange(changeExercise(module, section, exercise, {})); setEditing(false); }} />}
  </li>;
}
function ExerciseEditor({ exercise, values, inherited, inheritedJsav, disabled, onApply, onReset }: { exercise: ExerciseNode; values: JsonObject; inherited: JsonObject; inheritedJsav: JsonObject; disabled: boolean; onApply: (values: JsonObject, jsav?: JsonObject) => void; onReset: () => void }) {
  const fields = exercise.type === "extr" ? ["points"] : ["points", "required", ...(["ka", "pe", "ae"].includes(exercise.type) ? ["threshold"] : [])];
  const [overrides, setOverrides] = useState<JsonObject>(() => Object.fromEntries(scoringFields.filter(field => Object.hasOwn(values, field)).map(field => [field, values[field]])));
  const [jsav, setJsav] = useState<JsonObject>(() => jsavConfig(values));
  const [error, setError] = useState("");
  const feedback = String(jsav["JXOP-feedback"] ?? inheritedJsav["JXOP-feedback"] ?? "atend");
  function mode(key: string, label: string, choices: string[], fallback: string, inactive = false) {
    return <div className="builder-exercise-field"><label><input type="checkbox" disabled={inactive} checked={Object.hasOwn(jsav, key)} onChange={event => setJsav(old => {
      const next = { ...old }; if (event.target.checked) next[key] = inheritedJsav[key] ?? fallback; else delete next[key]; return next;
    })} /> Override {label.toLowerCase()}</label><label>{label}<select disabled={inactive || !Object.hasOwn(jsav, key)} value={String(jsav[key] ?? inheritedJsav[key] ?? fallback)} onChange={event => setJsav(old => ({ ...old, [key]: event.target.value }))}>
      {[...new Set([...choices, String(jsav[key] ?? inheritedJsav[key] ?? fallback)])].map(value => <option key={value} value={value}>{value}</option>)}
    </select></label><small>Inherited: {String(inheritedJsav[key] ?? fallback)}</small></div>;
  }
  return <form className="builder-exercise-editor" onSubmit={event => { event.preventDefault(); try { validateExercise(exercise, overrides); const active = activeJsavOptions(jsav, inheritedJsav); if (exercise.type === "pe") validateJsav(active); onApply(overrides, exercise.type === "pe" ? active : undefined); } catch (error) { setError((error as Error).message); } }}>
    <fieldset disabled={disabled}><legend>{exercise.title}: Exercise settings</legend>
      {fields.map(field => <div className="builder-exercise-field" key={field}><label><input type="checkbox" checked={Object.hasOwn(overrides, field)} onChange={event => setOverrides(old => { const next = { ...old }; if (event.target.checked) next[field] = values[field] ?? inherited[field]; else delete next[field]; return next; })} /> Override {field}</label>
        {field === "required" ? <label>Required <input type="checkbox" disabled={!Object.hasOwn(overrides, field)} checked={(overrides[field] ?? inherited[field]) === true} onChange={event => setOverrides(old => ({ ...old, [field]: event.target.checked }))} /></label>
          : <label>{field === "points" ? "Points" : "Threshold"}<input type="number" required min={field === "threshold" && exercise.type === "ka" ? 1 : 0} max={field === "threshold" && ["pe", "ae"].includes(exercise.type) ? 1 : undefined} step={field === "threshold" && exercise.type === "ka" ? 1 : "any"}
            disabled={!Object.hasOwn(overrides, field)} value={String(overrides[field] ?? inherited[field] ?? "")} onChange={event => setOverrides(old => ({ ...old, [field]: event.target.value === "" ? "" : Number(event.target.value) }))} /></label>}
        <small>Inherited: {String(inherited[field])}</small></div>)}
      {exercise.type === "pe" && <div className="builder-jsav-settings"><h4>JSAV Options</h4>
        {mode("JXOP-feedback", "Feedback mode", ["atend", "continuous"], "atend")}
        {mode("JXOP-fix", "Fix mode", ["undo", "fix"], "undo", feedback !== "continuous")}
        <label><input type="checkbox" checked={jsav["JXOP-code"] === "none"} onChange={event => setJsav(old => {
          const next = { ...old }; if (event.target.checked) next["JXOP-code"] = "none"; else delete next["JXOP-code"]; return next;
        })} /> Hide code (exercise override)</label>
        <small>Inherited code setting: {String(inheritedJsav["JXOP-code"] ?? "book code-language settings")}</small>
        <button type="button" onClick={() => setJsav({})}>Clear JSAV overrides</button>
      </div>}
      {error && <p role="alert" className="builder-error">{error}</p>}
      <div className="builder-save-actions"><button type="submit">Apply settings</button><button type="button" onClick={onReset}>Reset scoring to globals</button></div>
    </fieldset>
  </form>;
}
