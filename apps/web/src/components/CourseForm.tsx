import { bookOptionLabel } from "../utils/book-label";
import { Link } from "react-router-dom";
import { apiFetch } from "../auth/api";
import { authFetch, useAuth } from "../auth/Auth";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

interface Book { id: number; title: string; created_at: string | null }
interface Organization { id: number; name: string }
interface Course { id: number; name: string; number: string; organization_id: number }
interface Term { id: number; season: number; year: number }
interface LmsInstance { id: number; url: string; organization_id: number | null }
const seasons: Record<number, string> = { 100: "Spring", 200: "Summer I", 300: "Summer II", 400: "Fall", 500: "Winter" };

async function loadOptions<T>(path: string, signal: AbortSignal): Promise<T[]> {
    const response = await apiFetch(`/api/${path}`, { signal });
    if (!response.ok) throw new Error("Unable to load form options. Please reload.");
    const body = await response.json();
    return body.data;
}

function CourseForm() {
    const { user } = useAuth();
    const [tokenStatus, setTokenStatus] = useState<{ instance: string; userId?: number; token: string | null; error: boolean }>({ instance: "", token: null, error: false });
    const [bookInstance, setBookInstance] = useState("");
    const [books, setBooks] = useState<Book[]>([]);
    const [organization, setOrganization] = useState("");
    const [course, setCourse] = useState("");
    const [term, setTerm] = useState("");
    const [label, setLabel] = useState("");
    const [lmsInstance, setLmsInstance] = useState("");
    const [lmsCourseId, setLmsCourseId] = useState("");
    const [organizations, setOrganizations] = useState<Organization[]>([]);
    const [courses, setCourses] = useState<Course[]>([]);
    const [terms, setTerms] = useState<Term[]>([]);
    const [lmsInstances, setLmsInstances] = useState<LmsInstance[]>([]);
    const [loading, setLoading] = useState(true);
    const [coursesLoading, setCoursesLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const inFlight = useRef(false);
    const [error, setError] = useState("");
    const [optionsError, setOptionsError] = useState("");
    const [coursesError, setCoursesError] = useState("");

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setOptionsError("");
        Promise.all([
            loadOptions<Book>("book-instances", controller.signal),
            loadOptions<Organization>("organizations", controller.signal),
            loadOptions<Term>("terms", controller.signal),
            loadOptions<LmsInstance>("lms-instances", controller.signal),
        ]).then(([bookOptions, orgs, academicTerms, instances]) => {
            if (controller.signal.aborted) return;
            setBooks(bookOptions);
            setOrganizations(orgs);
            setTerms(academicTerms);
            setLmsInstances(instances);
        }).catch(() => {
            if (!controller.signal.aborted) setOptionsError("Unable to load form options. Please reload.");
        }).finally(() => {
            if (!controller.signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        setCourses([]);
        setCoursesError("");
        if (!organization) { setCoursesLoading(false); return () => controller.abort(); }
        setCoursesLoading(true);
        loadOptions<Course>(`courses?organization_id=${organization}`, controller.signal)
            .then(data => { if (!controller.signal.aborted) setCourses(data); })
            .catch(() => { if (!controller.signal.aborted) setCoursesError("Unable to load courses. Please reload."); })
            .finally(() => { if (!controller.signal.aborted) setCoursesLoading(false); });
        return () => controller.abort();
    }, [organization]);

    useEffect(() => {
        const controller = new AbortController();
        if (lmsInstance) {
            apiFetch(`/api/lms-instances/${lmsInstance}/token-status`, { signal: controller.signal })
                .then(async response => {
                    if (!response.ok) throw new Error();
                    const body = await response.json();
                    if (!controller.signal.aborted) setTokenStatus({ instance: lmsInstance, userId: user?.id, token: body.data.access_token, error: false });
                })
                .catch(() => { if (!controller.signal.aborted) setTokenStatus({ instance: lmsInstance, userId: user?.id, token: null, error: true }); });
        }
        return () => controller.abort();
    }, [lmsInstance, user?.id]);

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (inFlight.current) return;
        setError("");
        if (!bookInstance || !organization || !course || !term || !label.trim() || !lmsInstance || !lmsCourseId.trim()) {
            setError("Complete all required fields.");
            return;
        }
        if (!courses.some(item => item.id === Number(course) && item.organization_id === Number(organization))) {
            setError("Select a course belonging to the selected organization.");
            return;
        }
        inFlight.current = true;
        setSubmitting(true);
        try {
            const payload = JSON.stringify({
                organization_id: Number(organization), course_id: Number(course), term_id: Number(term),
                label: label.trim(), lms_instance_id: Number(lmsInstance), lms_course_num: lmsCourseId.trim(),
                book_instance_id: Number(bookInstance),
            });
            const response = await authFetch("/api/course-offerings", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: payload,
            });
            const body = await response.json();
            if (!response.ok) throw new Error(body.error || "Unable to create the course offering.");
            window.location.assign(body.url);

        } catch (error) {
            setError(error instanceof Error ? error.message : "Unable to create the course offering.");
        } finally {
            inFlight.current = false;
            setSubmitting(false);
        }
    }

    const tokenChecked = Boolean(lmsInstance && tokenStatus.instance === lmsInstance && tokenStatus.userId === user?.id);
    const savedToken = tokenChecked && !tokenStatus.error ? tokenStatus.token : null;

    return (
        <form className="textbook-container course-offering-form" onSubmit={handleSubmit}>
            <p className="textbook-required">Fields marked * are required.</p>
            {(error || optionsError || coursesError) && <p role="alert" className="course-form-error">{error || optionsError || coursesError}</p>}
            <fieldset disabled={loading || submitting} style={{ border: 0, padding: 0, margin: 0 }}>
                <div className="textbook-field">
                    <label htmlFor="organization">Organization<span className="required-mark" aria-hidden="true">*</span></label>
                    <div>
                    <select id="organization" name="organization" required value={organization} onChange={event => {
                        setOrganization(event.target.value); setCourse(""); setLmsInstance("");
                    }}>
                        <option value="">Select</option>
                        {organizations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                    </div>
                </div>
                <div className="textbook-field">
                    <label htmlFor="course">Course<span className="required-mark" aria-hidden="true">*</span></label>
                    <div>
                    <select id="course" name="course" required value={course} disabled={!organization || coursesLoading}
                        onChange={event => setCourse(event.target.value)}>
                        <option value="">Select</option>
                        {courses.map(item => <option key={item.id} value={item.id}>{item.number}: {item.name}</option>)}
                    </select>
                    </div>
                </div>
                <div className="textbook-field">
                    <label htmlFor="term">Term<span className="required-mark" aria-hidden="true">*</span></label>
                    <div>
                    <select id="term" name="term" required value={term} onChange={event => setTerm(event.target.value)}>
                        <option value="">Select</option>
                        {terms.map(item => <option key={item.id} value={item.id}>{seasons[item.season] || item.season} {item.year}</option>)}
                    </select>
                    </div>
                </div>
                <div className="textbook-field">
                    <label htmlFor="label">Label<span className="required-mark" aria-hidden="true">*</span></label>
                    <div>
                    <input id="label" name="label" required maxLength={255} placeholder="e.g. TR 10:00am"
                        value={label} onChange={event => setLabel(event.target.value)} />
                    <p>Write a label for each course section.</p>
                    </div>
                </div>
                <div className="textbook-field">
                    <label htmlFor="bookInstance">Book Instance<span className="required-mark" aria-hidden="true">*</span></label>
                    <div>
                    <select id="bookInstance" name="bookInstance" required value={bookInstance}
                        onChange={event => setBookInstance(event.target.value)}>
                        <option value="">Select</option>
                        {books.map(item => <option key={item.id} value={item.id}>{bookOptionLabel(item)}</option>)}
                    </select>
                    </div>
                </div>
                <div className="textbook-field">
                    <label htmlFor="lmsInstance">LMS Instance<span className="required-mark" aria-hidden="true">*</span></label>
                    <div>
                    <select id="lmsInstance" name="lmsInstance" required value={lmsInstance} disabled={!organization}
                        onChange={event => setLmsInstance(event.target.value)}>
                        <option value="">Select</option>
                        {lmsInstances.filter(item => item.organization_id === null || item.organization_id === Number(organization))
                            .map(item => <option key={item.id} value={item.id}>{item.url}</option>)}
                    </select>
                    </div>
                </div>
                <div className="textbook-field">
                    <label htmlFor="lmsAccessToken">LMS Access Token: </label>
                    <div>
                    <span className="course-token-field">
                        <input type="text" id="lmsAccessToken" readOnly value={savedToken ?? ""}
                            placeholder={lmsInstance && !tokenChecked ? "Checking saved token…" : ""}
                            className="course-token-input" />
                        {tokenChecked && !tokenStatus.error && <span role="status" aria-label={savedToken ? "Saved LMS access token found" : "No saved LMS access token"}
                            style={{ color: savedToken ? "#008000" : "#d00000", fontSize: "2rem", fontWeight: "bold" }}>{savedToken ? "✔" : "✖"}</span>}
                    </span>
                    {tokenChecked && tokenStatus.error && <p role="alert">Unable to check your saved access token. Please reload.</p>}
                    {tokenChecked && !tokenStatus.error && !savedToken && <p>
                        Your access token allows OpenDSA to generate the book instance in your LMS course on your behalf.
                        First, create an LMS access token. Then go to the <Link to="/admin/lms-accesses">LMS Accesses</Link> page to add or update your access token.
                    </p>}
                    </div>
                </div>
                <div className="textbook-field">
                    <label htmlFor="lmsCourseId">LMS Course ID<span className="required-mark" aria-hidden="true">*</span></label>
                    <div>
                    <input id="lmsCourseId" name="lmsCourseId" required maxLength={255} value={lmsCourseId}
                        onChange={event => setLmsCourseId(event.target.value)} />
                    <p>
                        Create a new course at the selected LMS instance and copy the course Id here
                        (e.g. Course Id of https://canvas.instructure.com/courses/1076903 is 1076903).
                    </p>
                    </div>
                </div>
                <div className="textbook-submit"><button className="primary-button" type="submit" disabled={coursesLoading || !!optionsError || !!coursesError}>
                    {submitting ? "Creating…" : "Create New Course Offering"}
                </button></div>
            </fieldset>
        </form>
    );
}

export default CourseForm;
