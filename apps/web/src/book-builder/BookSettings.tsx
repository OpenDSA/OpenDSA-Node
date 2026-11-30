import React, { useState } from "react";
import type { JsonObject } from "./model";
import { asObject, bookFlags, codeLanguages, completeSettings, exerciseGroups } from "./settings";

type Props = { options: JsonObject; disabled: boolean; tools: string[]; onChange: (key: string, value: unknown) => void };
export default function BookSettings({ options, disabled, tools, onChange }: Props) {
  const [draggedLanguage, setDraggedLanguage] = useState<string | null>(null);
  const settings = completeSettings(options);
  const selected = asObject(settings.code_lang);
  const names = [...Object.keys(selected), ...Object.keys(codeLanguages).filter(name => !(name in selected))];
  function reorder(name: string, before: string) {
    const order = Object.keys(selected).filter(key => key !== name);
    if (!(name in selected) || !(before in selected) || name === before) return;
    order.splice(order.indexOf(before), 0, name);
    onChange("code_lang", Object.fromEntries(order.map(key => [key, selected[key]])));
  }
  function nested(key: string, field: string, value: unknown) {
    onChange(key, { ...asObject(settings[key]), [field]: value });
  }
  function number(label: string, value: unknown, onValue: (value: number | string) => void, max?: number, step: number | string = "any", min = 0) {
    return <label className="builder-setting-field">{label.split(": ").at(-1)}<input aria-label={label} type="number" disabled={disabled} min={min} max={max} step={step} value={typeof value === "number" || typeof value === "string" ? value : ""}
      onChange={event => onValue(event.target.value === "" ? "" : Number(event.target.value))} /></label>;
  }
  const external = asObject(settings.glob_extr_options);
  const toolNames = [...new Set([...tools, ...Object.entries(external).filter(([, value]) => value && typeof value === "object" && !Array.isArray(value)).map(([name]) => name)])];
  return <fieldset disabled={disabled} className="builder-advanced"><legend>Exercise and Display Settings</legend>
    <div className="builder-setting-row"><span>Code Languages</span><div><p>Drag selected languages to order them by priority.</p>
      <ol className="builder-code-languages">{names.map(name => <li key={name} draggable={!disabled && name in selected}
        onDragStart={event => { event.stopPropagation(); setDraggedLanguage(name); event.dataTransfer.setData("application/x-opendsa-code-language", name); event.dataTransfer.effectAllowed = "move"; }}
        onDragEnd={() => setDraggedLanguage(null)} onDragOver={event => { if (draggedLanguage && name in selected) event.preventDefault(); }}
        onDrop={event => { event.preventDefault(); event.stopPropagation(); const source = event.dataTransfer.getData("application/x-opendsa-code-language"); if (source) reorder(source, name); setDraggedLanguage(null); }}>
        <label><input type="checkbox" checked={name in selected} onChange={event => {
          if (event.target.checked) onChange("code_lang", { ...selected, [name]: structuredClone(codeLanguages[name] ?? {}) });
          else onChange("code_lang", Object.fromEntries(Object.entries(selected).filter(([key]) => key !== name)));
        }} /> {String(asObject(selected[name] ?? codeLanguages[name]).label ?? name)}</label>
        {name in selected && <div className="builder-item-actions"><button type="button" aria-label={`Move ${name} priority up`} disabled={Object.keys(selected).indexOf(name) === 0} onClick={() => reorder(name, Object.keys(selected)[Object.keys(selected).indexOf(name) - 1])}>↑</button>
          <button type="button" aria-label={`Move ${name} priority down`} disabled={Object.keys(selected).indexOf(name) === Object.keys(selected).length - 1} onClick={() => reorder(Object.keys(selected)[Object.keys(selected).indexOf(name) + 1], name)}>↓</button></div>}
      </li>)}</ol></div></div>
    <div className="builder-setting-row"><span>Global Exercise Options</span><label><input type="checkbox" checked={String(asObject(settings.glob_exer_options)["JXOP-debug"]) === "true"} onChange={event => nested("glob_exer_options", "JXOP-debug", String(event.target.checked))} /> JSAV Debug (for exercise developers)</label></div>
    {exerciseGroups.map(group => { const values = asObject(settings[group.key]); return <div className="builder-setting-row" key={group.key}><span>{group.label}</span><div className="builder-setting-fields">
      <label>Required: <input type="checkbox" checked={values.required === true} onChange={event => nested(group.key, "required", event.target.checked)} /></label>
      {number(`${group.label}: Points`, values.points, value => nested(group.key, "points", value))}
      {(group.key === "glob_ka_options" || group.key === "glob_pe_options") && number(`${group.label}: Threshold`, values.threshold, value => nested(group.key, "threshold", value), group.key === "glob_pe_options" ? 1 : undefined, group.key === "glob_ka_options" ? 1 : .01, group.key === "glob_ka_options" ? 1 : 0)}
    </div></div>; })}
    <div className="builder-setting-row"><span>Global External Tool Options</span>{number("Points", external.points, value => nested("glob_extr_options", "points", value))}</div>
    {toolNames.map(name => <div className="builder-setting-row" key={name}><span>Global {name} Options</span><div className="builder-setting-fields">
      <label><input type="checkbox" checked={"points" in asObject(external[name])} onChange={event => {
        const tool = { ...asObject(external[name]) };
        if (event.target.checked) tool.points = external.points; else delete tool.points;
        nested("glob_extr_options", name, tool);
      }} /> Override external tool points</label>
      {"points" in asObject(external[name]) ? number(`${name}: Points`, asObject(external[name]).points, value => nested("glob_extr_options", name, { ...asObject(external[name]), points: value })) : <small>Uses global external tool points ({String(external.points)}).</small>}
    </div></div>)}
    <div className="builder-setting-row"><span>Maximum TOC Depth Options</span>{number("Levels", asObject(settings.max_toc_depth).points ?? settings.max_toc_depth ?? 3, value => onChange("max_toc_depth", value), undefined, 1, 1)}</div>
    <div className="builder-setting-row"><span>Other Options</span><div className="builder-flags">{bookFlags.map(([key, label]) => <label key={key}><input type="checkbox" checked={settings[key] === true} onChange={event => onChange(key, event.target.checked)} /> {label}</label>)}</div></div>
  </fieldset>;
}
