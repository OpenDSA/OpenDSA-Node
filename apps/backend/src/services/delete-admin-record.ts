// AI-ASSISTED
// Date: 11-28-2026
// Developer: Sunjeet Nakkala
// Model: gpt-oss-120b
// Prompt: "Implement administrator deletion using the Rails association
// and foreign-key behavior, with transactional cleanup and dependency checks."
// Modifications: Protected built-in roles, blocked constrained references,
// reused offering/book deletion services, and matched legacy user deletion.
// Reason: Remove records consistently without partially deleting hierarchies.
// Related files: delete-book.ts, delete-offering.ts, and deletion tests.

import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { AdminRecordError } from "./admin-records";
import { acquireBookCompileLock } from "../course_creation/compile_book";
import { deleteOfferingRecords } from "./delete-offering";

export const deletableAdminResources = ["organizations", "terms", "courses", "users", "roles", "course-roles", "late-policies", "lms-types", "lms-instances"] as const;
export type DeletionResource = typeof deletableAdminResources[number];
type Tx = Prisma.TransactionClient;
const tables: Record<DeletionResource, string> = { organizations: "organizations", terms: "terms", courses: "courses", users: "users", roles: "global_roles", "course-roles": "course_roles", "late-policies": "late_policies", "lms-types": "lms_types", "lms-instances": "lms_instances" };
async function record(tx: Tx, resource: DeletionResource, id: number) {
  const where = { id };
  switch (resource) {
    case "organizations": return tx.organizations.findUnique({ where, select: { id: true, name: true } });
    case "terms": return tx.terms.findUnique({ where, select: { id: true, slug: true } });
    case "courses": return tx.courses.findUnique({ where, select: { id: true, name: true } });
    case "users": return tx.users.findUnique({ where, select: { id: true, email: true } });
    case "roles": return tx.globalRoles.findUnique({ where, select: { id: true, name: true, builtin: true } });
    case "course-roles": return tx.courseRoles.findUnique({ where, select: { id: true, name: true, builtin: true } });
    case "late-policies": return tx.latePolicies.findUnique({ where, select: { id: true, name: true } });
    case "lms-types": return tx.lmsTypes.findUnique({ where, select: { id: true, name: true } });
    case "lms-instances": return tx.lmsInstances.findUnique({ where, select: { id: true, url: true } });
  }
}
async function scope(tx: Tx, resource: DeletionResource, id: number) {
  const row = await record(tx, resource, id);
  if (!row) throw new AdminRecordError(404, "Record not found.");
  if ("builtin" in row && row.builtin) throw new AdminRecordError(409, "Built-in roles cannot be deleted.");
  const blockers: Record<string, number> = {};
  if (resource === "organizations") blockers["LMS instances"] = await tx.lmsInstances.count({ where: { organization_id: id } });
  if (resource === "roles") blockers.users = await tx.users.count({ where: { global_role_id: id } });
  if (resource === "course-roles") blockers.enrollments = await tx.courseEnrollments.count({ where: { course_role_id: id } });
  if (resource === "late-policies") blockers.offerings = await tx.courseOfferings.count({ where: { late_policy_id: id } });
  if (resource === "lms-types") blockers["LMS instances"] = await tx.lmsInstances.count({ where: { lms_type_id: id } });
  if (resource === "lms-instances") {
    blockers.offerings = await tx.courseOfferings.count({ where: { lms_instance_id: id } });
    blockers.credentials = await tx.lmsAccesses.count({ where: { lms_instance_id: id } });
    blockers["LTI launches"] = await tx.ltiLaunches.count({ where: { lms_instance_id: id } });
  }
  if (resource === "users") {
    // Rails destroys identities and enrollments only. Match its foreign-key restrictions;
    // courses.user_id and student_exercise_progresses.user_id are unconstrained and retained.
    blockers.books = await tx.instBooks.count({ where: { user_id: id } });
    blockers.credentials = await tx.lmsAccesses.count({ where: { user_id: id } });
    blockers["LTI launches"] = await tx.ltiLaunches.count({ where: { user_id: id } });
    blockers["student history"] = (await Promise.all([
      tx.odsaBookProgresses.count({ where: { user_id: id } }), tx.odsaModuleProgresses.count({ where: { user_id: id } }),
      tx.odsaExerciseProgresses.count({ where: { user_id: id } }), tx.odsaExerciseAttempts.count({ where: { user_id: id } }),
      tx.odsaUserInteractions.count({ where: { user_id: id } }), tx.odsaUserTimeTrackings.count({ where: { user_id: id } }),
      tx.odsaStudentExtensions.count({ where: { user_id: id } }),
    ])).reduce((a, b) => a + b, 0);
  }
  const dependencies = Object.entries(blockers).filter(([, count]) => count);
  if (dependencies.length) throw new AdminRecordError(409, `Cannot delete: still referenced by ${dependencies.map(([name, count]) => `${count} ${name}`).join(", ")}. Resolve those references first.`);
  const courses = resource === "organizations" ? await tx.courses.findMany({ where: { organization_id: id }, orderBy: { id: "asc" }, select: { id: true } }) : [];
  const offerings = ["organizations", "terms", "courses"].includes(resource) ? await tx.courseOfferings.findMany({
    where: resource === "terms" ? { term_id: id } : resource === "courses" ? { course_id: id } : { course: { organization_id: id } }, orderBy: { id: "asc" }, select: { id: true },
  }) : [];
  const counts: Record<string, number> = {};
  if (resource === "organizations") counts.courses = courses.length;
  if (["organizations", "terms", "courses"].includes(resource)) {
    counts.offerings = offerings.length;
    counts.books = await tx.instBooks.count({ where: { course_offering_id: { in: offerings.map(row => row.id) } } });
    counts.enrollments = await tx.courseEnrollments.count({ where: { course_offering_id: { in: offerings.map(row => row.id) } } });
  }
  if (resource === "users") {
    counts.enrollments = await tx.courseEnrollments.count({ where: { user_id: id } });
    counts.identities = await tx.identities.count({ where: { user_id: id } });
  }
  return { id, title: "name" in row ? row.name : "email" in row ? row.email : "slug" in row ? row.slug : "url" in row ? row.url : String(id), counts, courses, offerings };
}
export function previewAdminDeletion(resource: DeletionResource, id: number) {
  return prisma.$transaction(async tx => { const { courses, offerings, ...preview } = await scope(tx, resource, id); return preview; });
}
export async function deleteAdminRecordInTransaction(tx: Tx, resource: DeletionResource, id: number, holdBookLock: (id: number) => void) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw(tables[resource])} WHERE id = ${id} FOR UPDATE`);
  if (resource === "organizations") await tx.$queryRaw(Prisma.sql`SELECT id FROM courses WHERE organization_id = ${id} ORDER BY id FOR UPDATE`);
  const s = await scope(tx, resource, id);
  for (const offering of s.offerings) await deleteOfferingRecords(tx, offering.id, holdBookLock);
  for (const course of s.courses) await tx.courses.delete({ where: { id: course.id } });
  const where = { id };
  switch (resource) {
    case "organizations": await tx.organizations.delete({ where }); break;
    case "terms": await tx.terms.delete({ where }); break;
    case "courses": await tx.courses.delete({ where }); break;
    case "users":
      await tx.identities.deleteMany({ where: { user_id: id } });
      await tx.courseEnrollments.deleteMany({ where: { user_id: id } });
      await tx.users.delete({ where }); break;
    case "roles": await tx.globalRoles.delete({ where }); break;
    case "course-roles": await tx.courseRoles.delete({ where }); break;
    case "late-policies": await tx.latePolicies.delete({ where }); break;
    case "lms-types": await tx.lmsTypes.delete({ where }); break;
    case "lms-instances": await tx.lmsInstances.delete({ where }); break;
  }
  return { id, title: s.title };
}
export async function deleteAdminRecord(resource: DeletionResource, id: number) {
  const releases: (() => void)[] = [];
  try { return await prisma.$transaction(tx => deleteAdminRecordInTransaction(tx, resource, id, bookId => releases.push(acquireBookCompileLock(bookId))), { timeout: 60000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }); }
  catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") throw new AdminRecordError(409, "Related records still reference this record. Nothing was deleted; refresh and resolve those references first.");
    throw error;
  } finally { for (const release of releases.reverse()) release(); }
}
