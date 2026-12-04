import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { Button, useNotify, useRecordContext, useRefresh, useResourceContext } from "react-admin";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../auth/api";
import { authFetch } from "../auth/Auth";

type Preview = { id: number; title?: string; label?: string; last_compiled?: string | null;
  course?: { number: string; name: string }; term?: { slug: string }; lms_course_num?: string; lms_instance?: { url: string };
  course_offering?: { id: number; label: string; lms_course_num: string; lms_instance: { url: string } } | null;
  counts: Record<string, number> };
const labels: Record<string, string> = { courses: "Courses", offerings: "Course offerings", identities: "Sign-in identities", chapters: "Chapters", modules: "Module placements", sections: "Sections", exercises: "Book exercises",
  exerciseInstances: "Exercise instances", bookProgress: "Book progress records", moduleProgress: "Module progress records", exerciseProgress: "Exercise progress records",
  attempts: "Exercise attempts", interactions: "Interactions", timeTracking: "Time-tracking records", extensions: "Student extensions", enrollments: "Enrollments", books: "Books", offeringExercises: "Offering exercises", moduleVersions: "Course module versions", versionSections: "Version sections", versionExercises: "Version exercises", ltiLaunches: "LTI launches" };
export function DeleteBookButton() { return <DeleteRecordButton resource="books" />; }
export function DeleteOfferingButton() { return <DeleteRecordButton resource="course-offerings" />; }
export function DeleteAdminButton() { const resource = useResourceContext(); return resource ? <DeleteRecordButton resource={resource} /> : null; }
function DeleteRecordButton({ resource }: { resource: string }) {
  const noun = ({ books: "book", "course-offerings": "course offering", organizations: "organization", terms: "term", courses: "course", users: "user", roles: "global role", "course-roles": "course role", "late-policies": "late policy", "lms-types": "LMS type", "lms-instances": "LMS instance" } as Record<string, string>)[resource] ?? "record";
  const record = useRecordContext();
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const notify = useNotify(), refresh = useRefresh(), navigate = useNavigate();
  useEffect(() => { if (preview && dialog.current && !dialog.current.open) dialog.current.showModal(); }, [preview]);
  if (!record?.id) return null;
  function close() { if (!active.current) { dialog.current?.close(); setPreview(null); setConfirmation(""); setError(""); } }
  async function prepare(event: React.MouseEvent) {
    event.preventDefault(); event.stopPropagation();
    if (active.current || !record) return;
    active.current = true; setBusy(true); setError("");
    try {
      const response = await apiFetch(`/api/admin/${resource}/${record.id}/deletion`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `Unable to check this ${noun}'s related records.`);
      setConfirmation(""); setPreview(body.data);
    } catch (error) { notify((error as Error).message, { type: "error" }); }
    finally { active.current = false; setBusy(false); }
  }
  async function remove(event: React.FormEvent) {
    event.preventDefault(); event.stopPropagation();
    if (active.current || !preview || confirmation !== String(preview.id)) return;
    active.current = true; setBusy(true); setError("");
    try {
      const response = await authFetch(`/api/admin/${resource}/${preview.id}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm_id: confirmation }) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Unable to delete the ${noun}.`);
      dialog.current?.close(); setPreview(null); setConfirmation("");
      notify(`${noun[0].toUpperCase() + noun.slice(1)} #${preview.id} deleted.`, { type: "success" }); refresh(); navigate(`/admin/${resource}`);
    } catch (error) { setError((error as Error).message); }
    finally { active.current = false; setBusy(false); }
  }
  return <>
    <Button label={busy ? "Checking…" : "Delete"} color="error" disabled={busy} onClick={prepare} />
    {typeof document !== "undefined" && createPortal(<dialog ref={dialog} className="admin-delete-dialog" aria-label={`Delete ${noun} confirmation`} onCancel={event => { event.preventDefault(); close(); }} onClick={event => event.stopPropagation()}>
      {preview && <form onSubmit={remove}><h2>Delete {noun} #{preview.id}: {preview.title ?? preview.label}</h2>
        <p>{resource === "books" ? "This permanently deletes this book and its associated student progress, attempts, and activity records." : resource === "course-offerings" ? "This permanently deletes this course offering, all its books and enrollments, course-specific exercises and module versions, LTI launches, and associated student progress and activity." : ["organizations", "terms", "courses"].includes(resource) ? "This permanently deletes this record and its courses or offerings, including their books, enrollments, and associated student history." : "This permanently deletes this record and the related records listed below."} It cannot be undone.</p>
        {preview.course_offering && <p>Offering: {preview.course_offering.label} · Canvas/LMS course {preview.course_offering.lms_course_num} at {preview.course_offering.lms_instance.url}. Existing LTI links to this book will stop working.</p>}
        {preview.course && <p>{preview.course.number}: {preview.course.name} · {preview.term?.slug} · LMS course {preview.lms_course_num} at {preview.lms_instance?.url}. Existing LTI links for this offering will stop working.</p>}
        {preview.last_compiled && <p>Last compiled: {new Date(preview.last_compiled).toLocaleString()}</p>}
        <dl className="admin-delete-counts">{Object.entries(preview.counts).map(([key, count]) => <div key={key}><dt>{labels[key] ?? key}</dt><dd>{count}</dd></div>)}</dl>
        <label>Type {noun} ID <strong>{preview.id}</strong> to confirm <input autoFocus disabled={busy} value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" /></label>
        {error && <p role="alert" className="admin-error">{error}</p>}
        <div className="admin-delete-actions"><button type="button" disabled={busy} onClick={close}>Cancel</button><button type="submit" disabled={busy || confirmation !== String(preview.id)}>{busy ? "Deleting…" : `Permanently delete ${noun}`}</button></div>
      </form>}
    </dialog>, document.body)}
  </>;
}
