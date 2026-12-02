import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { acquireBookCompileLock } from "../course_creation/compile_book";
import { AdminRecordError } from "./admin-records";

type Tx = Prisma.TransactionClient;
async function scope(tx: Tx, id: number) {
  const book = await tx.instBooks.findUnique({ where: { id }, select: { id: true, title: true, last_compiled: true,
    course_offering: { select: { id: true, label: true, lms_course_num: true, lms_instance: { select: { url: true } } } } } });
  if (!book) throw new AdminRecordError(404, "Book not found.");
  const modules = { inst_chapter: { inst_book_id: id } };
  const sections = { inst_chapter_module: modules };
  const instances = { inst_book_section_exercise: { inst_book_id: id } };
  const moduleIds = (await tx.instChapterModules.findMany({ where: modules, select: { id: true } })).map(row => row.id);
  const shared = await tx.exerciseInstances.count({ where: { ...instances, OR: [
    { inst_course_offering_exercise: { isNot: null } }, { inst_module_section_exercise: { isNot: null } },
  ] } });
  const inconsistent = await tx.instBookSectionExercises.count({ where: { OR: [
    { inst_book_id: id, inst_section: { inst_chapter_module: { inst_chapter: { inst_book_id: { not: id } } } } },
    { inst_book_id: { not: id }, inst_section: sections },
  ] } });
  if (shared || inconsistent) throw new AdminRecordError(409, "This book has shared or inconsistent exercise relationships. Resolve those references before deleting it.");
  return { book, modules, sections, instances,
    attempts: { OR: [{ inst_book_id: id }, { inst_section: sections }, { exercise_instance: instances }] },
    exerciseProgress: { exercise_instance: instances },
    moduleProgress: { OR: [{ inst_book_id: id }, { inst_chapter_module: modules }] },
    interactions: { OR: [{ inst_book_id: id }, { inst_section: sections }, { exercise_instance: instances }, { inst_chapter_module_id: { in: moduleIds } }] },
    timeTracking: { OR: [{ inst_book_id: id }, { inst_chapter: { inst_book_id: id } }, { inst_section: sections }, { exercise_instance: instances }] },
    extensions: { inst_section: sections },
  };
}
async function summary(tx: Tx, data: Awaited<ReturnType<typeof scope>>) {
  const id = data.book.id;
  const counts = {
    chapters: await tx.instChapters.count({ where: { inst_book_id: id } }),
    modules: await tx.instChapterModules.count({ where: data.modules }),
    sections: await tx.instSections.count({ where: data.sections }),
    exercises: await tx.instBookSectionExercises.count({ where: { inst_book_id: id } }),
    exerciseInstances: await tx.exerciseInstances.count({ where: data.instances }),
    bookProgress: await tx.odsaBookProgresses.count({ where: { inst_book_id: id } }),
    moduleProgress: await tx.odsaModuleProgresses.count({ where: data.moduleProgress }),
    exerciseProgress: await tx.odsaExerciseProgresses.count({ where: data.exerciseProgress }),
    attempts: await tx.odsaExerciseAttempts.count({ where: data.attempts }),
    interactions: await tx.odsaUserInteractions.count({ where: data.interactions }),
    timeTracking: await tx.odsaUserTimeTrackings.count({ where: data.timeTracking }),
    extensions: await tx.odsaStudentExtensions.count({ where: data.extensions }),
  };
  return { ...data.book, counts };
}
export function previewBookDeletion(id: number) {
  return prisma.$transaction(async tx => summary(tx, await scope(tx, id)), { timeout: 30000 });
}
/** Delete owned book data atomically; shared module/exercise definitions are retained. */
export async function lockBookForDeletion(tx: Tx, id: number) {
  // Serialize against book edits and inserts referencing this book, even across processes.
  const rows = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM inst_books WHERE id = ${id} FOR UPDATE`);
  if (!rows.length) throw new AdminRecordError(404, "Book not found.");
  await tx.$queryRaw(Prisma.sql`SELECT id FROM inst_chapters WHERE inst_book_id = ${id} FOR UPDATE`);
  await tx.$queryRaw(Prisma.sql`SELECT cm.id FROM inst_chapter_modules cm JOIN inst_chapters c ON c.id = cm.inst_chapter_id WHERE c.inst_book_id = ${id} FOR UPDATE`);
  await tx.$queryRaw(Prisma.sql`SELECT s.id FROM inst_sections s JOIN inst_chapter_modules cm ON cm.id = s.inst_chapter_module_id JOIN inst_chapters c ON c.id = cm.inst_chapter_id WHERE c.inst_book_id = ${id} FOR UPDATE`);
  await tx.$queryRaw(Prisma.sql`SELECT ei.id FROM exercise_instances ei JOIN inst_book_section_exercises bse ON bse.exercise_instance_id = ei.id WHERE bse.inst_book_id = ${id} FOR UPDATE`);
}
export async function deleteBookRecords(tx: Tx, id: number) {
  await lockBookForDeletion(tx, id);
  const data = await scope(tx, id);
  const result = await summary(tx, data);
  const instanceIds = (await tx.exerciseInstances.findMany({ where: data.instances, select: { id: true } })).map(row => row.id);
  await tx.odsaExerciseProgresses.deleteMany({ where: data.exerciseProgress });
  await tx.odsaExerciseAttempts.deleteMany({ where: data.attempts });
  await tx.odsaUserInteractions.deleteMany({ where: data.interactions });
  await tx.odsaUserTimeTrackings.deleteMany({ where: data.timeTracking });
  await tx.odsaModuleProgresses.deleteMany({ where: data.moduleProgress });
  await tx.odsaBookProgresses.deleteMany({ where: { inst_book_id: id } });
  await tx.odsaStudentExtensions.deleteMany({ where: data.extensions });
  await tx.instBookSectionExercises.deleteMany({ where: { inst_book_id: id } });
  await tx.instSections.deleteMany({ where: data.sections });
  await tx.instChapterModules.deleteMany({ where: data.modules });
  await tx.instChapters.deleteMany({ where: { inst_book_id: id } });
  // Scope by the captured owned instances: the parent links have now been removed.
  for (let offset = 0; offset < instanceIds.length; offset += 500) {
    await tx.exerciseInstances.deleteMany({ where: { id: { in: instanceIds.slice(offset, offset + 500) } } });
  }
  await tx.instBooks.delete({ where: { id } });
  return result;
}
export async function deleteBook(id: number) {
  const release = acquireBookCompileLock(id);
  try { return await prisma.$transaction(tx => deleteBookRecords(tx, id), { timeout: 30000 }); }
  catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003")
      throw new AdminRecordError(409, "Related records changed or still reference this book. Nothing was deleted; refresh and retry.");
    throw error;
  } finally { release(); }
}
