import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { acquireBookCompileLock } from "../course_creation/compile_book";
import { AdminRecordError } from "./admin-records";
import { deleteBookRecords, lockBookForDeletion } from "./delete-book";

type Tx = Prisma.TransactionClient;
async function scope(tx: Tx, id: number) {
  const offering = await tx.courseOfferings.findUnique({ where: { id }, select: { id: true, label: true, lms_course_num: true,
    course: { select: { id: true, number: true, name: true } }, term: { select: { id: true, slug: true } }, lms_instance: { select: { id: true, url: true } } } });
  if (!offering) throw new AdminRecordError(404, "Course offering not found.");
  const books = { course_offering_id: id };
  const modules = { inst_chapter: { inst_book: books } };
  const sections = { inst_chapter_module: modules };
  const versions = { course_offering_id: id };
  const instances: Prisma.ExerciseInstancesWhereInput = { OR: [
    { inst_book_section_exercise: { inst_book: books } }, { inst_course_offering_exercise: { course_offering_id: id } },
    { inst_module_section_exercise: { inst_module_version: versions } },
  ] };
  const outside = { OR: [{ course_offering_id: { not: id } }, { course_offering_id: null }] };
  const shared = await tx.exerciseInstances.count({ where: { AND: [instances, { OR: [
    { inst_book_section_exercise: { inst_book: outside } },
    { inst_course_offering_exercise: { course_offering_id: { not: id } } },
    { inst_module_section_exercise: { inst_module_version: outside } },
  ] }] } });
  const crossed = await tx.instModuleSectionExercises.count({ where: { OR: [
    { inst_module_version: versions, inst_module_section: { inst_module_version: outside } },
    { inst_module_version: outside, inst_module_section: { inst_module_version: versions } },
  ] } });
  const current = await tx.instModules.count({ where: { current_version: versions } });
  if (shared || crossed || current) throw new AdminRecordError(409, "This offering has shared exercise references or module versions used outside its owned hierarchy. Resolve those references before deletion.");
  const moduleIds = (await tx.instChapterModules.findMany({ where: modules, select: { id: true } })).map(row => row.id);
  return { offering, books, modules, sections, versions, instances,
    attempts: { OR: [{ inst_book: books }, { inst_section: sections }, { exercise_instance: instances }] },
    exerciseProgress: { exercise_instance: instances },
    moduleProgress: { OR: [{ inst_book: books }, { inst_chapter_module: modules }, { inst_module_version: versions }] },
    interactions: { OR: [{ inst_book: books }, { inst_section: sections }, { exercise_instance: instances }, { inst_module_version: versions }, { inst_chapter_module_id: { in: moduleIds } }] },
    timeTracking: { OR: [{ inst_book: books }, { inst_chapter: { inst_book: books } }, { inst_section: sections }, { exercise_instance: instances }, { inst_module_version: versions }] },
  };
}
async function summary(tx: Tx, s: Awaited<ReturnType<typeof scope>>) {
  const counts = {
    enrollments: await tx.courseEnrollments.count({ where: { course_offering_id: s.offering.id } }),
    books: await tx.instBooks.count({ where: s.books }),
    chapters: await tx.instChapters.count({ where: { inst_book: s.books } }),
    modules: await tx.instChapterModules.count({ where: s.modules }),
    sections: await tx.instSections.count({ where: s.sections }),
    exercises: await tx.instBookSectionExercises.count({ where: { inst_book: s.books } }),
    offeringExercises: await tx.instCourseOfferingExercises.count({ where: { course_offering_id: s.offering.id } }),
    moduleVersions: await tx.instModuleVersions.count({ where: s.versions }),
    versionSections: await tx.instModuleSections.count({ where: { inst_module_version: s.versions } }),
    versionExercises: await tx.instModuleSectionExercises.count({ where: { inst_module_version: s.versions } }),
    exerciseInstances: await tx.exerciseInstances.count({ where: s.instances }),
    bookProgress: await tx.odsaBookProgresses.count({ where: { inst_book: s.books } }),
    moduleProgress: await tx.odsaModuleProgresses.count({ where: s.moduleProgress }),
    exerciseProgress: await tx.odsaExerciseProgresses.count({ where: s.exerciseProgress }),
    attempts: await tx.odsaExerciseAttempts.count({ where: s.attempts }),
    interactions: await tx.odsaUserInteractions.count({ where: s.interactions }),
    timeTracking: await tx.odsaUserTimeTrackings.count({ where: s.timeTracking }),
    extensions: await tx.odsaStudentExtensions.count({ where: { inst_section: s.sections } }),
    ltiLaunches: await tx.ltiLaunches.count({ where: { course_offering_id: s.offering.id } }),
  };
  return { ...s.offering, counts };
}
export function previewOfferingDeletion(id: number) {
  return prisma.$transaction(async tx => summary(tx, await scope(tx, id)), { timeout: 30000 });
}
export async function deleteOfferingRecords(tx: Tx, id: number, holdBookLock: (id: number) => void) {
  const rows = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM course_offerings WHERE id = ${id} FOR UPDATE`);
  if (!rows.length) throw new AdminRecordError(404, "Course offering not found.");
  await tx.$queryRaw(Prisma.sql`SELECT id FROM inst_books WHERE course_offering_id = ${id} FOR UPDATE`);
  const books = await tx.instBooks.findMany({ where: { course_offering_id: id }, orderBy: { id: "asc" }, select: { id: true } });
  for (const book of books) holdBookLock(book.id);
  for (const book of books) await lockBookForDeletion(tx, book.id);
  await tx.$queryRaw(Prisma.sql`SELECT id FROM inst_module_versions WHERE course_offering_id = ${id} FOR UPDATE`);
  await tx.$queryRaw(Prisma.sql`SELECT id FROM inst_course_offering_exercises WHERE course_offering_id = ${id} FOR UPDATE`);
  await tx.$queryRaw(Prisma.sql`SELECT s.id FROM inst_module_sections s JOIN inst_module_versions v ON v.id = s.inst_module_version_id WHERE v.course_offering_id = ${id} FOR UPDATE`);
  await tx.$queryRaw(Prisma.sql`SELECT e.id FROM inst_module_section_exercises e JOIN inst_module_versions v ON v.id = e.inst_module_version_id WHERE v.course_offering_id = ${id} FOR UPDATE`);
  const s = await scope(tx, id);
  const result = await summary(tx, s);
  const instances = await tx.exerciseInstances.findMany({ where: s.instances, select: { id: true } });
  for (let offset = 0; offset < instances.length; offset += 500) {
    const ids = instances.slice(offset, offset + 500).map(row => row.id);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM exercise_instances WHERE id IN (${Prisma.join(ids)}) FOR UPDATE`);
  }
  await scope(tx, id); // Recheck references after locking every captured instance.
  await tx.odsaExerciseProgresses.deleteMany({ where: s.exerciseProgress });
  await tx.odsaExerciseAttempts.deleteMany({ where: s.attempts });
  await tx.odsaUserInteractions.deleteMany({ where: s.interactions });
  await tx.odsaUserTimeTrackings.deleteMany({ where: s.timeTracking });
  await tx.odsaModuleProgresses.deleteMany({ where: s.moduleProgress });
  await tx.instCourseOfferingExercises.deleteMany({ where: { course_offering_id: id } });
  await tx.instModuleSectionExercises.deleteMany({ where: { inst_module_version: s.versions } });
  await tx.instModuleSections.deleteMany({ where: { inst_module_version: s.versions } });
  await tx.instModuleVersions.deleteMany({ where: s.versions });
  for (const book of books) await deleteBookRecords(tx, book.id);
  for (let offset = 0; offset < instances.length; offset += 500) {
    await tx.exerciseInstances.deleteMany({ where: { id: { in: instances.slice(offset, offset + 500).map(row => row.id) } } });
  }
  await tx.ltiLaunches.deleteMany({ where: { course_offering_id: id } });
  await tx.courseEnrollments.deleteMany({ where: { course_offering_id: id } });
  await tx.courseOfferings.delete({ where: { id } });
  return result;
}
export async function deleteOffering(id: number) {
  const releases: (() => void)[] = [];
  try { return await prisma.$transaction(tx => deleteOfferingRecords(tx, id, bookId => releases.push(acquireBookCompileLock(bookId))), { timeout: 30000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }); }
  catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") throw new AdminRecordError(409, "Related records changed or still reference this offering. Nothing was deleted; refresh and retry.");
    throw error;
  } finally { for (const release of releases.reverse()) release(); }
}
