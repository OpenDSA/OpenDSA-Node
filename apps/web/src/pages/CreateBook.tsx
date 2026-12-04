// AI-ASSISTED
// Date: 11-24-2026
// Developer: Sunjeet Nakkala
// Model: gpt-oss-120b
// Prompt: "Build a React book-configuration editor matching the legacy
// workflow, with configuration loading, settings, and drag-and-drop modules."
// Modifications: Added reference/saved/file loading, chapter controls,
// global and exercise settings, save/update/download actions, collapsed
// chapters, upload validation, and clearer drag instructions.
// Reason: Let instructors author reusable book configurations visually.
// Scope: Book-editor implementation and supporting book-builder components;
// the earlier placeholder page was created by another contributor.

import { bookOptionLabel } from "../utils/book-label";
import { readBookConfigFile } from "../book-builder/upload";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../auth/api";
import { authFetch } from "../auth/Auth";
import { chapterName, emptyDraft, exportDraft, loadDraft, moveModule, type BookDraft, type CatalogModule } from "../book-builder/model";
import "./book-builder.css";
import BookSettings from "../book-builder/BookSettings";
import ModuleTree from "../book-builder/ModuleTree";
import { moduleModified } from "../book-builder/tree";

type SavedBook = { id: number; title: string; created_at: string | null; course_offering: { label: string } | null };
type DragItem = { type: "module"; path: string; from: string | null } | { type: "chapter"; id: string };
const mime = "application/x-opendsa-book-item";
export default function CreateBook() {
  const [draft, setDraft] = useState<BookDraft>(emptyDraft);
  const [books, setBooks] = useState<SavedBook[]>([]);
  const [bookId, setBookId] = useState("");
  const [loadedBookId, setLoadedBookId] = useState<number | null>(null);
  const [references, setReferences] = useState<{ name: string; title: string }[]>([]);
  const [reference, setReference] = useState("");
  const [referenceError, setReferenceError] = useState("");
  const [savedAction, setSavedAction] = useState("saved");
  const [configFile, setConfigFile] = useState<File | null>(null);
  const [catalog, setCatalog] = useState<CatalogModule[]>([]);
  const [languages, setLanguages] = useState<string[]>(["en"]);
  const [search, setSearch] = useState("");
  const [destination, setDestination] = useState("");
  const [expandedChapters, setExpandedChapters] = useState<Set<string>>(() => new Set());
  function expandChapter(id: string) { setExpandedChapters(old => new Set(old).add(id)); }
  const [newChapter, setNewChapter] = useState("");
  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [booksError, setBooksError] = useState("");
  const [tools, setTools] = useState<string[]>([]);
  const [settingsError, setSettingsError] = useState("");
  const [warnings, setWarnings] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(null);
  const inFlight = useRef(false);
  const lang = typeof draft.options.lang === "string" ? draft.options.lang : "en";
  useEffect(() => {
    const controller = new AbortController();
    setCatalogLoading(true); setCatalogError(""); setCatalog([]);
    apiFetch(`/api/book-builder/catalog?lang=${encodeURIComponent(lang)}`, { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load modules.");
      if (!controller.signal.aborted) { setCatalog(body.data.modules); setLanguages(body.data.languages); }
    }).catch(error => { if (!controller.signal.aborted) setCatalogError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [lang]);
  useEffect(() => {
    const controller = new AbortController();
    apiFetch("/api/book-builder/settings", { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load learning tool settings.");
      if (!controller.signal.aborted) setTools(body.data.learningTools.map((tool: { name: string }) => tool.name));
    }).catch(error => { if (!controller.signal.aborted) setSettingsError(error.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    apiFetch("/api/book-builder/references", { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load reference configurations.");
      if (!controller.signal.aborted) setReferences(body.data.configs);
    }).catch(error => { if (!controller.signal.aborted) setReferenceError(error.message); });
    return () => controller.abort();
  }, []);
  async function loadBooks(signal?: AbortSignal) {
    try {
      const response = await apiFetch("/api/book-builder/books", { signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load saved books.");
      if (!signal?.aborted) { setBooks(body.data); setBooksError(""); }
    } catch (error) { if (!signal?.aborted) setBooksError(error instanceof Error ? error.message : "Unable to load saved books."); }
  }
  useEffect(() => { const controller = new AbortController(); loadBooks(controller.signal); return () => controller.abort(); }, []);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function change(action: (draft: BookDraft) => BookDraft) {
    if (busy) return;
    try { setDraft(action(draft)); setDirty(true); setSavedId(null); setError(""); setWarnings(""); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to change the book."); }
  }
  function option(key: string, value: unknown) { change(old => ({ ...old, options: { ...old.options, [key]: value } })); }
  function replace(input: unknown, id: number | null = null) {
    const loaded = loadDraft(input);
    setLoadedBookId(id); setBookId(id ? String(id) : "");
    setExpandedChapters(new Set());
    setDraft(loaded); setDestination(loaded.chapters[0]?.id ?? ""); setDirty(false); setSavedId(null); setError(""); setWarnings("");
  }
  async function load(source: "saved" | "file" | "reference", file?: File) {
    if (inFlight.current || (dirty && !window.confirm("Discard unsaved changes and load this configuration?"))) return;
    inFlight.current = true; setBusy(true); setError(""); setWarnings("");
    try {
      if (source === "file") {
        if (!file) return;
        const json = await readBookConfigFile(file);
        replace(json);
      } else if (source === "reference") {
        if (!reference) return;
        const response = await apiFetch(`/api/book-builder/references?name=${encodeURIComponent(reference)}`);
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Unable to load reference configuration.");
        replace(body.data);
      } else {
        if (!bookId) return;
        const response = await apiFetch(`/api/book-builder/books/${bookId}/config`);
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Unable to load the book.");
        replace(body.data, Number(bookId));
      }
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to load configuration."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function save(update = false) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setWarnings("");
    try {
      const config = exportDraft(draft);
      if (update && !loadedBookId) throw new Error("Load a saved book before updating it.");
      const confirmation = update
        ? `Update book #${loadedBookId}? Content omitted from this draft is retained. Recompile separately to publish configuration changes.`
        : `Save '${config.title}' as a new book configuration?`;
      if (!window.confirm(confirmation)) return;
      const body = JSON.stringify({ config });
      if (new Blob([body]).size > 10 * 1024 * 1024) throw new Error("The configuration exceeds the 10 MB request limit.");
      const response = await authFetch(update ? `/api/inst_books/${loadedBookId}/import` : "/api/inst_books/import", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Unable to save the configuration.");
      const id = result.data.instBookId;
      setSavedId(id); setSavedAction(update ? "updated" : "saved"); setLoadedBookId(id); setBookId(String(id)); setDirty(false);
      if (update) {
        const refreshed = await apiFetch(`/api/book-builder/books/${id}/config`);
        const body = await refreshed.json();
        if (!refreshed.ok) throw new Error("Book updated, but the refreshed configuration could not be loaded. Reload it before editing again.");
        replace(body.data, id); setSavedId(id);
      }
      if (result.data.warnings?.trim()) setWarnings(result.data.warnings);
      await loadBooks();
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to save configuration."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function download() {
    try {
      const config = exportDraft(draft);
      const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2) + "\n"], { type: "application/json" }));
      const anchor = document.createElement("a"); anchor.href = url;
      anchor.download = `${config.title.replace(/[^A-Za-z0-9_-]+/g, "_") || "book"}.json`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); setError("");
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to download configuration."); }
  }
  function addChapter() {
    const id = crypto.randomUUID();
    try {
      const name = chapterName(newChapter, draft.chapters);
      change(old => ({ ...old, chapters: [...old.chapters, { id, name, modules: [] }] }));
      setNewChapter(""); setDestination(id); expandChapter(id);
    } catch (error) { setError(error instanceof Error ? error.message : "Invalid chapter name."); }
  }
  function startDrag(event: DragEvent, item: DragItem) {
    event.stopPropagation(); event.dataTransfer.setData(mime, JSON.stringify(item)); event.dataTransfer.effectAllowed = "move";
  }
  function drop(event: DragEvent, chapterId: string, beforePath?: string) {
    event.preventDefault(); event.stopPropagation(); if (busy) return;
    try {
      const item = JSON.parse(event.dataTransfer.getData(mime)) as DragItem;
      if (item.type === "chapter") {
        if (beforePath || item.id === chapterId) return;
        change(old => {
          const source = old.chapters.find(chapter => chapter.id === item.id);
          if (!source) return old;
          const chapters = old.chapters.filter(chapter => chapter.id !== item.id);
          chapters.splice(chapters.findIndex(chapter => chapter.id === chapterId), 0, source);
          return { ...old, chapters };
        });
      } else if (item.type === "module" && (item.from || catalog.some(module => module.path === item.path))) {
        change(old => moveModule(old, item.path, item.from, chapterId, beforePath)); setDestination(chapterId); expandChapter(chapterId);
      }
    } catch { setError("Drag a module or chapter from this book builder."); }
  }
  function moveChapter(id: string, offset: number) {
    change(old => { const chapters = [...old.chapters], index = chapters.findIndex(chapter => chapter.id === id), next = index + offset;
      if (index < 0 || next < 0 || next >= chapters.length) return old;
      [chapters[index], chapters[next]] = [chapters[next], chapters[index]]; return { ...old, chapters }; });
  }
  const used = new Set(draft.chapters.flatMap(chapter => chapter.modules.map(module => module.path)));
  const target = draft.chapters.some(chapter => chapter.id === destination) ? destination : draft.chapters[0]?.id ?? "";
  const filtered = catalog.filter(module => `${module.title} ${module.path}`.toLowerCase().includes(search.toLowerCase()));
  return <div className="book-builder" aria-busy={busy}>
    <h1>Create Book</h1>
    <p>Instructions/documentation for this interface can be found <a href="https://opendsa.readthedocs.io/en/latest/Configuration.html#book-configuration-gui" target="_blank" rel="noreferrer">here</a>.</p>
    {error && <p role="alert" className="builder-error">{error}</p>}
    {savedId && <p role="status" className="builder-success">Book configuration #{savedId} {savedAction}. Use it in <Link to="/textbooks/new">Create Textbook</Link> or <Link to="/courses/new">Create Course Offering</Link>.</p>}
    {warnings && <p role="status" className="builder-warning">Saved with warnings: {warnings}</p>}
    {busy && <p role="status">Loading or saving configuration…</p>}
    <fieldset disabled={busy} className="builder-load"><legend>Load Existing Configuration (Optional)</legend>
      <label htmlFor="reference-book">Select Reference Configuration</label><select id="reference-book" value={reference} onChange={event => setReference(event.target.value)}><option value="">Select a reference configuration</option>
        {references.map(config => <option key={config.name} value={config.name}>{config.title} ({config.name})</option>)}</select>
      <button type="button" disabled={!reference} onClick={() => load("reference")}>Load</button>
      {referenceError && <p role="alert" className="builder-warning">{referenceError}</p>}
      <span className="builder-load-or">- OR -</span>
      <label htmlFor="saved-book">Select Your Configuration</label><select id="saved-book" value={bookId} onChange={event => setBookId(event.target.value)}><option value="">Select a book</option>
        {books.map(book => <option key={book.id} value={book.id}>{bookOptionLabel(book)} (#{book.id}{book.course_offering ? `, ${book.course_offering.label}` : ""})</option>)}</select>
      <button type="button" disabled={!bookId} onClick={() => load("saved")}>Load</button>
      <span className="builder-load-or">- OR -</span>
      <label htmlFor="book-json">Select Configuration File</label><input id="book-json" type="file" accept=".json,application/json" onChange={event => setConfigFile(event.target.files?.[0] ?? null)} />
      <button type="button" disabled={!configFile} onClick={() => load("file", configFile ?? undefined)}>Load</button>
      {booksError && <p role="alert">{booksError}</p>}
    </fieldset>
    <fieldset disabled={busy} className="builder-settings"><legend>Book Settings</legend>
      <label htmlFor="book-title">Title <span aria-hidden="true">*</span></label><input id="book-title" value={String(draft.options.title ?? "")} maxLength={50} required onChange={event => option("title", event.target.value)} />
      <label htmlFor="book-description">Description <span aria-hidden="true">*</span></label><textarea id="book-description" value={String(draft.options.desc ?? "")} maxLength={255} required onChange={event => option("desc", event.target.value)} />
      <label htmlFor="book-language">Language <span aria-hidden="true">*</span></label><select id="book-language" value={lang} onChange={event => option("lang", event.target.value)}>
        {[...new Set([lang, ...languages])].map(language => <option key={language} value={language}>{{ en: "English", fi: "Suomi", pt: "Português" }[language] ?? language}</option>)}</select>
    </fieldset>
    {settingsError && <p role="alert" className="builder-warning">{settingsError} Existing tool overrides are retained.</p>}
    <BookSettings options={draft.options} disabled={busy} tools={tools} onChange={option} />
    <h2>Book Content</h2><p className="builder-tree-legend">▤ Section · SS Slideshow · KA Khan-Academy · PE Proficiency · AE Automated Exercise · FF Frame · ET External Tool. Modified labels mark explicit settings.</p><p>Drag available modules into a chapter or before an included module. Click Add to append a module to the selected chapter. Click a chapter heading to expand it; drag chapter headings to reorder chapters.</p>
    <div className="builder-panes"><section aria-labelledby="included-heading" className="builder-pane"><h3 id="included-heading">Included Modules</h3>
      <div className="builder-add-chapter"><label htmlFor="chapter-name">Chapter name</label><input id="chapter-name" value={newChapter} disabled={busy} onChange={event => setNewChapter(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addChapter(); } }} />
        <button type="button" disabled={busy} onClick={addChapter}>+ Chapter</button></div>
      {draft.chapters.length === 0 && <p>Add a chapter, then drag modules into it.</p>}
      {draft.chapters.length > 0 && <div className="builder-item-actions">
        <button type="button" onClick={() => setExpandedChapters(new Set(draft.chapters.map(chapter => chapter.id)))}>Expand all chapters</button>
        <button type="button" onClick={() => setExpandedChapters(new Set())}>Collapse all chapters</button>
      </div>}
      <ol className="builder-chapters">{draft.chapters.map((chapter, chapterIndex) => <li key={chapter.id} className="builder-chapter" onDragOver={event => event.preventDefault()} onDrop={event => drop(event, chapter.id)}>
        <div className="builder-chapter-heading" draggable={!busy} onDragStart={event => startDrag(event, { type: "chapter", id: chapter.id })}>
          <button type="button" className="builder-chapter-toggle" aria-expanded={expandedChapters.has(chapter.id)} aria-controls={`chapter-content-${chapter.id}`}
            onClick={() => setExpandedChapters(old => { const next = new Set(old); if (next.has(chapter.id)) next.delete(chapter.id); else next.add(chapter.id); return next; })}>
            {expandedChapters.has(chapter.id) ? "▾" : "▸"} <strong>{chapter.name}</strong> <small>({chapter.modules.length} modules)</small></button>
          <span>{chapter.modules.some(moduleModified) && <span className="builder-override">Modified content</span>}</span><div className="builder-item-actions">
            <button type="button" disabled={busy || chapterIndex === 0} aria-label={`Move chapter ${chapter.name} up`} onClick={() => moveChapter(chapter.id, -1)}>↑</button>
            <button type="button" disabled={busy || chapterIndex === draft.chapters.length - 1} aria-label={`Move chapter ${chapter.name} down`} onClick={() => moveChapter(chapter.id, 1)}>↓</button>
            <button type="button" disabled={busy} onClick={() => { const name = window.prompt("Chapter name", chapter.name); if (name !== null) change(old => ({ ...old, chapters: old.chapters.map(item => item.id === chapter.id ? { ...item, name: chapterName(name, old.chapters, item.id) } : item) })); }}>Rename</button>
            <button type="button" disabled={busy} aria-label={`Remove chapter ${chapter.name}`} onClick={() => { if (!chapter.modules.length || window.confirm(`Remove chapter '${chapter.name}' and its selected modules from this draft?`)) change(old => ({ ...old, chapters: old.chapters.filter(item => item.id !== chapter.id) })); }}>Remove</button>
          </div></div>
        <div id={`chapter-content-${chapter.id}`} hidden={!expandedChapters.has(chapter.id)}><ol className="builder-included-modules">{chapter.modules.map((module, index) => <li key={module.path} draggable={!busy} onDragStart={event => startDrag(event, { type: "module", path: module.path, from: chapter.id })}
          onDragOver={event => event.preventDefault()} onDrop={event => drop(event, chapter.id, module.path)}>
          <div className="builder-module-heading"><span>{typeof module.config.long_name === "string" ? module.config.long_name : catalog.find(item => item.path === module.path)?.title ?? module.path}<small>{module.path}</small>{moduleModified(module) && <span className="builder-override">Modified</span>}</span>
          <div className="builder-item-actions"><button type="button" disabled={busy || index === 0} aria-label={`Move ${module.path} up`} onClick={() => change(old => moveModule(old, module.path, chapter.id, chapter.id, chapter.modules[index - 1].path))}>↑</button>
            <button type="button" disabled={busy || index === chapter.modules.length - 1} aria-label={`Move ${module.path} down`} onClick={() => change(old => moveModule(old, module.path, chapter.id, chapter.id, chapter.modules[index + 2]?.path))}>↓</button>
            <button type="button" disabled={busy} aria-label={`Remove module ${module.path}`} onClick={() => change(old => ({ ...old, chapters: old.chapters.map(item => item.id === chapter.id ? { ...item, modules: item.modules.filter(entry => entry.path !== module.path) } : item) }))}>Remove</button></div></div>
          <ModuleTree module={module} lang={lang} options={draft.options} disabled={busy} onChange={updated => change(old => ({ ...old, chapters: old.chapters.map(item => item.id === chapter.id ? { ...item, modules: item.modules.map(entry => entry.path === module.path ? updated : entry) } : item) }))} />
        </li>)}</ol><p className="builder-drop-hint">Drop modules here to append to {chapter.name}.</p></div>
      </li>)}</ol>
    </section><section aria-labelledby="available-heading" className="builder-pane"><h3 id="available-heading">Available Modules</h3>
      <label htmlFor="module-search">Search modules</label><input id="module-search" type="search" value={search} onChange={event => setSearch(event.target.value)} />
      <label htmlFor="target-chapter">Add to chapter</label><select id="target-chapter" value={target} onChange={event => { setDestination(event.target.value); }}><option value="">Select a chapter</option>{draft.chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}</select>
      <p className="builder-drop-hint">Drag a module by its heading to place it where you want, or click Add to append it to the selected chapter.</p>
      {catalogLoading && <p role="status">Loading module catalog…</p>}{catalogError && <p role="alert" className="builder-error">{catalogError}</p>}
      {!catalogLoading && !catalogError && <p>{filtered.length} modules</p>}
      <ul className="builder-catalog">{filtered.map(module => <li key={module.path} draggable={!busy && !used.has(module.path)} onDragStart={event => startDrag(event, { type: "module", path: module.path, from: null })}>
        <div className="builder-module-heading" title="Drag this module into an included chapter"><span><span aria-hidden="true">⠿ </span>{module.title}<small>{module.path}</small></span><button type="button" disabled={busy || !target || used.has(module.path)} onClick={() => { change(old => moveModule(old, module.path, null, target)); expandChapter(target); }}>{used.has(module.path) ? "Included" : "Add"}</button></div>
        <ModuleTree module={{ path: module.path, config: {} }} lang={lang} options={draft.options} />
      </li>)}</ul>
    </section></div>
    <div className="builder-save-actions"><button type="button" className="primary-button" disabled={busy} onClick={() => save()}>Save New Configuration</button>
      {loadedBookId && <button type="button" disabled={busy} onClick={() => save(true)}>Update Book #{loadedBookId}</button>}
      <button type="button" disabled={busy} onClick={download}>Download Configuration</button></div>
  </div>;
}
