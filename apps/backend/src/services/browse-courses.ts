import { prisma } from "../db";
import { AdminRecordError } from "./admin-records";
import { INSTRUCTOR_COURSE_ROLE_ID } from "./course-roles";

export async function browseCourses(termId?: number, organizationId?: number, page = 1, now = new Date()) {
  const [terms, organizations] = await Promise.all([
    prisma.terms.findMany({ orderBy: [{ starts_on: "asc" }, { id: "asc" }], select: { id: true, season: true, year: true, starts_on: true, ends_on: true } }),
    prisma.organizations.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true } }),
  ]);
  const selected = termId === undefined ? terms.find(term => term.starts_on <= now && now < term.ends_on) ?? terms[0] : terms.find(term => term.id === termId);
  if (termId !== undefined && !selected) throw new AdminRecordError(404, "Term not found.");
  if (organizationId !== undefined && !organizations.some(org => org.id === organizationId)) throw new AdminRecordError(404, "Organization not found.");
  if (!selected) return { terms, organizations, term_id: null, offerings: [], total: 0, page, per_page: 25 };
  const where = { term_id: selected.id, archived: false, ...(organizationId === undefined ? {} : { course: { organization_id: organizationId } }) };
  const [offerings, total] = await prisma.$transaction([
    prisma.courseOfferings.findMany({ where, skip: (page - 1) * 25, take: 25,
      orderBy: [{ course: { organization: { name: "asc" } } }, { course: { number: "asc" } }, { label: "asc" }, { id: "asc" }],
      select: { id: true, label: true,
        course: { select: { id: true, number: true, name: true, organization: { select: { id: true, name: true } } } },
        inst_books: { orderBy: { id: "asc" }, select: { id: true, title: true } },
        course_enrollments: { where: { course_role_id: INSTRUCTOR_COURSE_ROLE_ID }, orderBy: { id: "asc" }, select: { user: { select: { first_name: true, last_name: true } } } },
      },
    }),
    prisma.courseOfferings.count({ where }),
  ]);
  return { terms, organizations, term_id: selected.id, offerings: offerings.map(({ course_enrollments, ...offering }) => ({ ...offering,
    instructors: course_enrollments.map(({ user }) => [user.first_name, user.last_name].filter(Boolean).join(" ").trim() || "Instructor"),
  })), total, page, per_page: 25 };
}
