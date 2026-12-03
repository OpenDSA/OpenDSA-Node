import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiFetch } from "../auth/api";
import "./browse-courses.css";

type Term = { id: number; season: number; year: number };
type Offering = { id: number; label: string; course: { id: number; number: string; name: string; organization: { id: number; name: string } }; inst_books: { id: number; title: string }[]; instructors: string[] };
type Listing = { terms: Term[]; organizations: { id: number; name: string }[]; term_id: number | null; offerings: Offering[]; total: number; page: number; per_page: number };
const seasons: Record<number, string> = { 100: "Spring", 200: "Summer I", 300: "Summer II", 400: "Fall", 500: "Winter" };
export default function BrowseCourses() {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const [data, setData] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    apiFetch(`/api/browse-courses${query ? `?${query}` : ""}`, { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load courses.");
      if (!controller.signal.aborted) setData(body.data);
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, retry]);
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    next.delete("page"); setParams(next);
  }
  const groups = new Map<number, { name: string; offerings: Offering[] }>();
  for (const offering of data?.offerings ?? []) {
    const org = offering.course.organization;
    if (!groups.has(org.id)) groups.set(org.id, { name: org.name, offerings: [] });
    groups.get(org.id)!.offerings.push(offering);
  }
  const term = data?.terms.find(term => term.id === data.term_id);
  const termName = term ? `${seasons[term.season] ?? term.season} ${term.year}` : "";
  function page(value: number) { const next = new URLSearchParams(params); next.set("page", String(value)); setParams(next); }
  return <div className="browse-courses" aria-busy={loading}>
    <h1>{termName ? `${termName} Courses by Organization` : "Courses by Organization"}</h1>
    {data && <div className="browse-filters">
      <label>Term<select disabled={loading} value={params.get("term_id") ?? data.term_id ?? ""} onChange={event => filter("term_id", event.target.value)}>
        {!data.terms.length && <option value="">No terms available</option>}
        {data.terms.map(term => <option key={term.id} value={term.id}>{seasons[term.season] ?? term.season} {term.year}</option>)}
      </select></label>
      <label>Organization<select disabled={loading} value={params.get("organization_id") ?? ""} onChange={event => filter("organization_id", event.target.value)}>
        <option value="">All organizations</option>{data.organizations.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
      </select></label>
    </div>}
    {loading && <p role="status">Loading courses…</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button> <Link to="/courses">Reset filters</Link></p>}
    {!loading && !error && data && <>
      <p>{termName}{termName && " · "}{data.total} {data.total === 1 ? "offering" : "offerings"}</p>
      {!data.total && <p>No courses are offered for the selected term and organization.</p>}
      {[...groups].map(([id, group]) => <section key={id} aria-labelledby={`browse-org-${id}`}>
        <h2 id={`browse-org-${id}`}>{group.name}</h2>
        {[...new Map(group.offerings.map(offering => [offering.course.id, offering.course])).values()].map(course => <div key={course.id} className="browse-course">
          <h3>{course.number}: {course.name}</h3>
          <div className="browse-table-scroll"><table><thead><tr><th scope="col">Term</th><th scope="col">Section</th><th scope="col">OpenDSA Book</th><th scope="col">Instructor(s)</th></tr></thead>
            <tbody>{group.offerings.filter(offering => offering.course.id === course.id).map(offering => <tr key={offering.id}>
              <td>{termName}</td>
              <td><Link to={`/course-offerings/${offering.id}`}>{offering.label || "View offering"}</Link></td>
              <td>{offering.inst_books.map(book => book.title).join(", ") || "—"}</td>
              <td>{offering.instructors.join(", ") || "—"}</td>
            </tr>)}</tbody>
          </table></div>
        </div>)}
      </section>)}
      {data.total > data.per_page && <nav className="browse-pagination" aria-label="Course listing pages">
        <button type="button" disabled={data.page <= 1} onClick={() => page(data.page - 1)}>Previous</button>
        <span>Page {data.page} of {Math.ceil(data.total / data.per_page)}</span>
        <button type="button" disabled={data.page * data.per_page >= data.total} onClick={() => page(data.page + 1)}>Next</button>
      </nav>}
    </>}
  </div>;
}
