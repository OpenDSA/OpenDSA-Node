// AI-ASSISTED
// Date: 11-11-2026
// Developer: Sunjeet Nakkala
// Model: gpt-oss-120b
// Prompt: "Connect the React-admin dashboard to Express endpoints
// for viewing and managing the existing Prisma database records."
// Modifications: Added administrator checks, validated create/edit requests,
// sorting and pagination, related-record responses, and confirmed deletion.
// Reason: Replace placeholder dashboard data with working management tools.
// Scope: Sunjeet's administrative API additions.

import { deletableAdminResources, deleteAdminRecord, previewAdminDeletion } from "../services/delete-admin-record";
import { Router, type Request } from "express";
import { requireAuthentication, requireAdministrator, requireCsrf } from "../auth";
import { Prisma } from "@prisma/client";
import { INSTRUCTOR_COURSE_ROLE_ID, STUDENT_COURSE_ROLE_ID } from "../services/course-roles";
import { lmsInstanceAdminSelect } from "../services/lms-instance-config";
import { editableAdminResources, saveAdminRecord, adminRecordError } from "../services/admin-records";
import { prisma } from "../db";
import { cloneBook } from "../services/clone-book";
import { deleteOffering, previewOfferingDeletion } from "../services/delete-offering";
import { deleteBook, previewBookDeletion } from "../services/delete-book";
import { BookCompileError } from "../course_creation/compile_book";

export const adminRouter = Router();
adminRouter.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
adminRouter.use(requireAuthentication, requireAdministrator);

function listOptions(req: Request, fields: string[], defaultSort: string) {
  const allowed = ["page", "per_page", "sort", "order", "q"];
  if (Object.keys(req.query).some(key => !allowed.includes(key)) ||
      Object.values(req.query).some(value => typeof value !== "string")) return null;
  const { page = "1", per_page = "25", sort = defaultSort, order = "ASC", q = "" } = req.query as Record<string, string>;
  if (!/^[1-9]\d*$/.test(page) || Number(page) > 1000000 ||
      !/^[1-9]\d*$/.test(per_page) || Number(per_page) > 100 ||
      !fields.includes(sort) || !["ASC", "DESC"].includes(order) || q.length > 255) return null;
  const direction = order === "ASC" ? "asc" as const : "desc" as const;
  return { skip: (Number(page) - 1) * Number(per_page), take: Number(per_page),
    orderBy: [{ [sort]: direction }, ...(sort === "id" ? [] : [{ id: "asc" as const }])], q: q.trim() };
}

const organizationSelect = { id: true, name: true, abbreviation: true, slug: true, created_at: true } as const;
const termSelect = { id: true, season: true, year: true, starts_on: true, ends_on: true, slug: true } as const;

// Match Rails Term.current_term: earliest active term, otherwise earliest term.
adminRouter.get("/dashboard", async (_req, res) => {
  const now = new Date();
  const orderBy = [{ starts_on: "asc" as const }, { id: "asc" as const }];
  const currentTerm = await prisma.terms.findFirst({
    where: { starts_on: { lte: now }, ends_on: { gt: now } }, orderBy, select: termSelect,
  });
  const term = currentTerm ?? await prisma.terms.findFirst({ orderBy, select: termSelect });
  const [recentUsers, offerings] = await Promise.all([
    prisma.users.findMany({
      where: { current_sign_in_at: { not: null } },
      orderBy: [{ current_sign_in_at: "desc" }, { id: "desc" }], take: 20,
      select: { id: true, first_name: true, last_name: true, email: true,
        current_sign_in_at: true, current_sign_in_ip: true },
    }),
    term ? prisma.courseOfferings.findMany({ where: { term_id: term.id }, orderBy: { id: "asc" },
      select: { id: true, label: true, archived: true,
        course: { select: { id: true, name: true, number: true } },
        course_enrollments: { where: { course_role_id: INSTRUCTOR_COURSE_ROLE_ID }, orderBy: { id: "asc" }, take: 1,
          select: { user: { select: { id: true, first_name: true, last_name: true, email: true } } } },
      },
    }) : Promise.resolve([]),
  ]);
  res.json({ term, termIsCurrent: currentTerm !== null, recentUsers,
    offerings: offerings.map(({ course_enrollments, ...offering }) => ({ ...offering,
      instructor: course_enrollments[0]?.user ?? null })) });
});

adminRouter.get("/organizations", async (req, res) => {
  const options = listOptions(req, ["id", "name", "abbreviation", "created_at"], "name");
  if (!options) { res.status(400).json({ error: "Invalid list parameters." }); return; }
  const { q, ...paging } = options;
  const where = q ? { OR: [{ name: { contains: q } }, { abbreviation: { contains: q } }] } : {};
  const [data, total] = await Promise.all([
    prisma.organizations.findMany({ where, ...paging, select: organizationSelect }),
    prisma.organizations.count({ where }),
  ]);
  res.json({ data, total });
});

adminRouter.get("/terms", async (req, res) => {
  const options = listOptions(req, ["id", "season", "year", "starts_on", "ends_on"], "starts_on");
  if (!options) { res.status(400).json({ error: "Invalid list parameters." }); return; }
  const { q, ...paging } = options;
  const where = q ? { slug: { contains: q } } : {};
  const [data, total] = await Promise.all([
    prisma.terms.findMany({ where, ...paging, select: termSelect }),
    prisma.terms.count({ where }),
  ]);
  res.json({ data, total });
});

const courseSelect = {
  id: true, name: true, number: true, organization_id: true, user_id: true,
  slug: true, created_at: true, updated_at: true,
  organization: { select: { id: true, name: true, abbreviation: true } },
} as const;
const offeringSelect = {
  id: true, course_id: true, term_id: true, label: true, url: true,
  self_enrollment_allowed: true, cutoff_date: true, late_policy_id: true,
  lms_instance_id: true, lms_course_code: true, lms_course_num: true,
  archived: true, created_at: true, updated_at: true,
  course: { select: { id: true, name: true, number: true } },
  term: { select: { id: true, slug: true } },
} as const;

adminRouter.get("/courses", async (req, res) => {
  const options = listOptions(req, ["id", "name", "number", "created_at"], "name");
  if (!options) { res.status(400).json({ error: "Invalid list parameters." }); return; }
  const { q, ...paging } = options;
  const where = q ? { OR: [{ name: { contains: q } }, { number: { contains: q } }] } : {};
  const [data, total] = await Promise.all([
    prisma.courses.findMany({ where, ...paging, select: courseSelect }),
    prisma.courses.count({ where }),
  ]);
  res.json({ data, total });
});

adminRouter.get("/course-offerings", async (req, res) => {
  const options = listOptions(req, ["id", "label", "lms_course_num", "archived", "created_at"], "created_at");
  if (!options) { res.status(400).json({ error: "Invalid list parameters." }); return; }
  const { q, ...paging } = options;
  const where = q ? { label: { contains: q } } : {};
  const [data, total] = await Promise.all([
    prisma.courseOfferings.findMany({ where, ...paging, select: offeringSelect }),
    prisma.courseOfferings.count({ where }),
  ]);
  res.json({ data, total });
});

const roleSelect = {
  id: true, name: true, can_manage_all_courses: true,
  can_edit_system_configuration: true, builtin: true,
} as const;
const userSelect = {
  id: true, email: true, first_name: true, last_name: true, global_role_id: true,
  time_zone_id: true, created_at: true, updated_at: true,
  sign_in_count: true, current_sign_in_at: true, last_sign_in_at: true,
  current_sign_in_ip: true, last_sign_in_ip: true,
  global_role: { select: roleSelect },
} as const;
const bookSelect = {
  id: true, title: true, desc: true, template: true, book_type: true,
  user_id: true, course_offering_id: true, last_compiled: true,
  created_at: true, updated_at: true,
  user: { select: { id: true, email: true } },
  course_offering: { select: { id: true, label: true } },
} as const;

adminRouter.get("/books", async (req, res) => {
  const options = listOptions(req, ["id", "title", "template", "last_compiled", "created_at"], "title");
  if (!options) { res.status(400).json({ error: "Invalid list parameters." }); return; }
  const { q, ...paging } = options;
  const where = q ? { title: { contains: q } } : {};
  const [data, total] = await Promise.all([
    prisma.instBooks.findMany({ where, ...paging, select: bookSelect }),
    prisma.instBooks.count({ where }),
  ]);
  res.json({ data, total });
});

adminRouter.get("/users", async (req, res) => {
  const options = listOptions(req, ["id", "email", "first_name", "last_name", "created_at", "updated_at", "current_sign_in_at", "last_sign_in_at", "sign_in_count"], "email");
  if (!options) { res.status(400).json({ error: "Invalid list parameters." }); return; }
  const { q, ...paging } = options;
  const where = q ? { OR: [{ email: { contains: q } }, { first_name: { contains: q } }, { last_name: { contains: q } }] } : {};
  const [data, total] = await Promise.all([
    prisma.users.findMany({ where, ...paging, select: userSelect }),
    prisma.users.count({ where }),
  ]);
  res.json({ data, total });
});

adminRouter.get("/roles", async (req, res) => {
  const options = listOptions(req, ["id", "name", "builtin", "can_manage_all_courses", "can_edit_system_configuration"], "name");
  if (!options) { res.status(400).json({ error: "Invalid list parameters." }); return; }
  const { q, ...paging } = options;
  const where = q ? { name: { contains: q } } : {};
  const [data, total] = await Promise.all([
    prisma.globalRoles.findMany({ where, ...paging, select: roleSelect }),
    prisma.globalRoles.count({ where }),
  ]);
  res.json({ data, total });
});

const courseRoleSelect = { id: true, name: true, builtin: true, can_manage_course: true,
  can_manage_assignments: true, can_grade_submissions: true, can_view_other_submissions: true } as const;
const latePolicySelect = { id: true, name: true, late_days: true, late_percent: true, created_at: true, updated_at: true } as const;
const learningToolSelect = { id: true, name: true, key: true, secret: true, launch_url: true, created_at: true, updated_at: true } as const;
const lmsTypeSelect = { id: true, name: true, created_at: true, updated_at: true } as const;
// Admin metadata includes the public key; private keys/shared secrets are never returned.
const lmsInstanceSelect = lmsInstanceAdminSelect;
for (const resource of ["course-roles", "late-policies", "lms-types", "lms-instances", "learning-tools"] as const) {
  adminRouter.get(`/${resource}`, async (req, res) => {
    const options = listOptions(req, resource === "learning-tools" ? ["id", "name", "key", "launch_url", "created_at", "updated_at"] : resource === "lms-instances" ? ["id", "url"] : ["id", "name"], "id");
    if (!options) { res.status(400).json({ error: "Invalid list parameters." }); return; }
    const { q, ...paging } = options;
    if (resource === "course-roles") {
      const where = q ? { name: { contains: q } } : {};
      const [data, total] = await Promise.all([prisma.courseRoles.findMany({ where, ...paging, select: courseRoleSelect }), prisma.courseRoles.count({ where })]);
      res.json({ data, total });
    } else if (resource === "late-policies") {
      const where = q ? { name: { contains: q } } : {};
      const [data, total] = await Promise.all([prisma.latePolicies.findMany({ where, ...paging, select: latePolicySelect }), prisma.latePolicies.count({ where })]);
      res.json({ data, total });
    } else if (resource === "learning-tools") {
      const where = q ? { OR: [{ name: { contains: q } }, { key: { contains: q } }, { launch_url: { contains: q } }] } : {};
      const [data, total] = await Promise.all([prisma.learningTools.findMany({ where, ...paging, select: learningToolSelect }), prisma.learningTools.count({ where })]);
      res.json({ data, total });
    } else if (resource === "lms-types") {
      const where = q ? { name: { contains: q } } : {};
      const [data, total] = await Promise.all([prisma.lmsTypes.findMany({ where, ...paging, select: lmsTypeSelect }), prisma.lmsTypes.count({ where })]);
      res.json({ data, total });
    } else {
      const where = q ? { url: { contains: q } } : {};
      const [data, total] = await Promise.all([prisma.lmsInstances.findMany({ where, ...paging, select: lmsInstanceSelect }), prisma.lmsInstances.count({ where })]);
      res.json({ data, total });
    }
  });
}
adminRouter.delete("/learning-tools/:id", requireCsrf, async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(String(req.params.id)) || Number(req.params.id) > 2147483647) {
    res.status(400).json({ error: "Invalid record ID." }); return;
  }
  try {
    const data = await prisma.learningTools.delete({ where: { id: Number(req.params.id) }, select: { id: true } });
    res.json({ data });
  } catch (error) {
    const result = adminRecordError(error);
    if (result) { res.status(result.status).json({ error: result.error }); return; }
    next(error);
  }
});

function deletionRecordId(value: unknown) {
  return /^[1-9]\d*$/.test(String(value)) && Number(value) <= 2147483647 ? Number(value) : null;
}
for (const resource of deletableAdminResources) {
  adminRouter.get(`/${resource}/:id/deletion`, async (req, res, next) => {
    const id = deletionRecordId(req.params.id);
    if (!id) { res.status(400).json({ error: "Invalid record ID." }); return; }
    try { res.json({ data: await previewAdminDeletion(resource, id) }); }
    catch (error) { const result = adminRecordError(error); if (result) { res.status(result.status).json({ error: result.error }); return; } next(error); }
  });
  adminRouter.delete(`/${resource}/:id`, requireCsrf, async (req, res, next) => {
    const id = deletionRecordId(req.params.id);
    if (!id) { res.status(400).json({ error: "Invalid record ID." }); return; }
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).some(key => key !== "confirm_id") || req.body.confirm_id !== String(id)) {
      res.status(400).json({ error: "Confirm deletion by providing the exact record ID as confirm_id." }); return;
    }
    try { res.json({ data: await deleteAdminRecord(resource, id) }); }
    catch (error) {
      if (error instanceof BookCompileError) { res.status(error.status).json({ error: error.message }); return; }
      const result = adminRecordError(error); if (result) { res.status(result.status).json({ error: result.error }); return; } next(error);
    }
  });
}

adminRouter.get("/books/:id/deletion", async (req, res, next) => {
  const id = deletionRecordId(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid book ID." }); return; }
  try { res.json({ data: await previewBookDeletion(id) }); }
  catch (error) {
    const result = adminRecordError(error);
    if (result) { res.status(result.status).json({ error: result.error }); return; }
    next(error);
  }
});
adminRouter.delete("/books/:id", requireCsrf, async (req, res, next) => {
  const id = deletionRecordId(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid book ID." }); return; }
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).some(key => key !== "confirm_id") || req.body.confirm_id !== String(id)) {
    res.status(400).json({ error: "Confirm deletion by providing the exact book ID as confirm_id." }); return;
  }
  try { const deleted = await deleteBook(id); res.json({ data: { id: deleted.id, title: deleted.title } }); }
  catch (error) {
    if (error instanceof BookCompileError) { res.status(error.status).json({ error: error.message }); return; }
    const result = adminRecordError(error);
    if (result) { res.status(result.status).json({ error: result.error }); return; }
    next(error);
  }
});

adminRouter.get("/course-offerings/:id/deletion", async (req, res, next) => {
  const id = deletionRecordId(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid offering ID." }); return; }
  try { res.json({ data: await previewOfferingDeletion(id) }); }
  catch (error) { const result = adminRecordError(error); if (result) { res.status(result.status).json({ error: result.error }); return; } next(error); }
});
adminRouter.delete("/course-offerings/:id", requireCsrf, async (req, res, next) => {
  const id = deletionRecordId(req.params.id);
  if (!id) { res.status(400).json({ error: "Invalid offering ID." }); return; }
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).some(key => key !== "confirm_id") || req.body.confirm_id !== String(id)) {
    res.status(400).json({ error: "Confirm deletion by providing the exact offering ID as confirm_id." }); return;
  }
  try { const deleted = await deleteOffering(id); res.json({ data: { id: deleted.id, label: deleted.label } }); }
  catch (error) {
    if (error instanceof BookCompileError) { res.status(error.status).json({ error: error.message }); return; }
    const result = adminRecordError(error); if (result) { res.status(result.status).json({ error: result.error }); return; } next(error);
  }
});

adminRouter.post("/books/:id/clone", requireCsrf, async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(String(req.params.id)) || Number(req.params.id) > 2147483647) {
    res.status(400).json({ error: "Invalid record ID." }); return;
  }
  if (req.body !== undefined && (!req.body || typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length)) {
    res.status(400).json({ error: "Cloning does not accept additional fields." }); return;
  }
  try {
    const data = await prisma.$transaction(async tx => {
      const id = await cloneBook(tx, Number(req.params.id), null, req.user!.id);
      return tx.instBooks.findUniqueOrThrow({ where: { id }, select: { id: true, title: true } });
    }, { timeout: 30000 });
    res.status(201).json({ data });
  } catch (error) {
    const result = adminRecordError(error);
    if (result) { res.status(result.status).json({ error: result.error }); return; }
    next(error);
  }
});

adminRouter.patch("/books/:id", requireCsrf, async (req, res, next) => {
  if (!/^[1-9]\d*$/.test(String(req.params.id)) || Number(req.params.id) > 2147483647) {
    res.status(400).json({ error: "Invalid record ID." }); return;
  }
  try { res.json({ data: await saveAdminRecord("books", req.body, req.user!.id, Number(req.params.id)) }); }
  catch (error) {
    const result = adminRecordError(error);
    if (result) { res.status(result.status).json({ error: result.error }); return; }
    next(error);
  }
});

for (const resource of editableAdminResources) {
  for (const method of ["post", "patch"] as const) {
    adminRouter[method](method === "post" ? `/${resource}` : `/${resource}/:id`, requireCsrf, async (req, res, next) => {
      const recordId = method === "patch" ? Number(req.params.id) : undefined;
      if (method === "patch" && (!/^[1-9]\d*$/.test(String(req.params.id)) || recordId! > 2147483647)) {
        res.status(400).json({ error: "Invalid record ID." }); return;
      }
      try {
        const data = await saveAdminRecord(resource, req.body, req.user!.id, recordId);
        res.status(method === "post" ? 201 : 200).json({ data });
      } catch (error) {
        const result = adminRecordError(error);
        if (result) { res.status(result.status).json({ error: result.error }); return; }
        next(error);
      }
    });
  }
}

// User editing excludes passwords, tokens, and global-role definitions.
adminRouter.patch("/users/:id", requireCsrf, async (req, res, next) => {
  const rawId = String(req.params.id);
  if (!/^[1-9]\d*$/.test(rawId) || Number(rawId) > 2147483647) {
    res.status(400).json({ error: "Invalid record ID." }); return;
  }
  const body: unknown = req.body;
  const allowed = ["first_name", "last_name", "email", "global_role_id"];
  if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).length ||
      Object.keys(body).some(key => !allowed.includes(key))) {
    res.status(400).json({ error: "Submit only first name, last name, email, and global role." }); return;
  }
  const input = body as Record<string, unknown>;
  const data: { first_name?: string | null; last_name?: string | null; email?: string;
    global_role_id?: number; updated_at: Date } = { updated_at: new Date() };
  for (const key of ["first_name", "last_name"] as const) {
    if (!(key in input)) continue;
    const value = input[key];
    if (value !== null && (typeof value !== "string" || [...value.trim()].length > 255)) {
      res.status(400).json({ error: `${key} must be at most 255 characters.` }); return;
    }
    data[key] = typeof value === "string" ? value.trim() || null : null;
  }
  if ("email" in input) {
    if (typeof input.email !== "string" || input.email.length > 255 || !/^[^\s@]+@[^\s@]+$/.test(input.email.trim())) {
      res.status(400).json({ error: "Enter a valid email address of at most 255 characters." }); return;
    }
    data.email = input.email.trim().toLowerCase();
  }
  if ("global_role_id" in input) {
    const id = input.global_role_id;
    if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || id > 2147483647) {
      res.status(400).json({ error: "Global role must be a valid ID." }); return;
    }
    data.global_role_id = id;
  }
  try {
    if (data.global_role_id !== undefined && !await prisma.globalRoles.findUnique({ where: { id: data.global_role_id }, select: { id: true } })) {
      res.status(400).json({ error: "Global role does not exist." }); return;
    }
    const record = await prisma.users.update({ where: { id: Number(rawId) }, data, select: userSelect });
    res.json({ data: record });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") { res.status(409).json({ error: "An account with this email already exists." }); return; }
      if (error.code === "P2025") { res.status(404).json({ error: "User not found." }); return; }
      if (error.code === "P2003") { res.status(400).json({ error: "Global role does not exist." }); return; }
    }
    next(error);
  }
});

for (const resource of ["organizations", "terms", "courses", "course-offerings", "books", "users", "roles", "course-roles", "late-policies", "lms-types", "lms-instances", "learning-tools"] as const) {
  adminRouter.get(`/${resource}/:id`, async (req, res) => {
    const rawId = String(req.params.id);
    if (!/^[1-9]\d*$/.test(rawId) || Number(rawId) > 2147483647) {
      res.status(400).json({ error: "Invalid record ID." }); return;
    }
    const where = { id: Number(rawId) };
    const data = resource === "organizations"
      ? await prisma.organizations.findUnique({ where, select: { ...organizationSelect, courses: { orderBy: { id: "asc" }, select: { id: true, number: true, name: true } } } })
      : resource === "terms" ? await prisma.terms.findUnique({ where, select: { ...termSelect, course_offerings: { orderBy: { id: "asc" }, select: { id: true, label: true, course: { select: { id: true, number: true, organization: { select: { abbreviation: true } } } } } } } })
      : resource === "courses" ? await prisma.courses.findUnique({ where, select: courseSelect })
      : resource === "course-offerings" ? await prisma.courseOfferings.findUnique({ where, select: { ...offeringSelect,
        inst_books: { orderBy: { id: "asc" }, select: { id: true, title: true, desc: true } },
        course_enrollments: { where: { course_role_id: { in: [INSTRUCTOR_COURSE_ROLE_ID, STUDENT_COURSE_ROLE_ID] } }, orderBy: { id: "asc" },
          select: { course_role_id: true, user: { select: { id: true, first_name: true, last_name: true, email: true } } } },
      } })
      : resource === "books" ? await prisma.instBooks.findUnique({ where, select: bookSelect })
      : resource === "users" ? await prisma.users.findUnique({ where, select: userSelect })
      : resource === "roles" ? await prisma.globalRoles.findUnique({ where, select: roleSelect })
      : resource === "course-roles" ? await prisma.courseRoles.findUnique({ where, select: courseRoleSelect })
      : resource === "late-policies" ? await prisma.latePolicies.findUnique({ where, select: latePolicySelect })
      : resource === "learning-tools" ? await prisma.learningTools.findUnique({ where, select: learningToolSelect })
      : resource === "lms-types" ? await prisma.lmsTypes.findUnique({ where, select: lmsTypeSelect })
      : await prisma.lmsInstances.findUnique({ where, select: lmsInstanceSelect });
    if (!data) { res.status(404).json({ error: "Record not found." }); return; }
    res.json({ data });
  });
  adminRouter.all([`/${resource}`, `/${resource}/:id`], (_req, res) => {
    const editable = (editableAdminResources as readonly string[]).includes(resource);
    const methods = ["GET", "HEAD"];
    if (_req.params.id) {
      if (editable || resource === "users" || resource === "books") methods.push("PATCH");
      if (resource === "learning-tools" || resource === "books" || resource === "course-offerings" || (deletableAdminResources as readonly string[]).includes(resource)) methods.push("DELETE");
    } else if (editable) methods.push("POST");
    res.set("Allow", methods.join(", ")).status(405).json({ error: "This operation is not supported." });
  });
}
