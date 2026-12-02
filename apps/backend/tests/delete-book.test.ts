import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { app } from "../src/app";
import { prisma } from "../src/db";
import { persistBookConfig } from "../src/services/import-book-config";
import { deleteBookRecords, previewBookDeletion } from "../src/services/delete-book";
import { acquireBookCompileLock } from "../src/course_creation/compile_book";
import { signInForTest } from "./auth-client";

const config = () => ({ title: "Deletion fixture", desc: "Rollback only", lang: "en", chapters: { Chapter: {
  "DeleteTest/Module": { long_name: "Shared module definition", sections: { Section: { deleteTestPRO: { long_name: "Shared exercise definition", points: 2, required: true, threshold: .9 } } } },
} } });
async function activity(tx: any, bookId: number, userId: number) {
  const chapter = await tx.instChapters.findFirstOrThrow({ where: { inst_book_id: bookId } });
  const module = await tx.instChapterModules.findFirstOrThrow({ where: { inst_chapter_id: chapter.id } });
  const section = await tx.instSections.findFirstOrThrow({ where: { inst_chapter_module_id: module.id } });
  const exercise = await tx.instBookSectionExercises.findFirstOrThrow({ where: { inst_book_id: bookId } });
  const now = new Date();
  const bookProgress = await tx.odsaBookProgresses.create({ data: { user_id: userId, inst_book_id: bookId, started_exercises: "[]", proficient_exercises: "[]" } });
  const moduleProgress = await tx.odsaModuleProgresses.create({ data: { user_id: userId, inst_book_id: null, inst_chapter_module_id: module.id,
    first_done: now, last_done: now, proficient_date: now, current_score: 1, highest_score: 2, last_passback: now } });
  const exerciseProgress = await tx.odsaExerciseProgresses.create({ data: { user_id: userId, exercise_instance_id: exercise.exercise_instance_id,
    current_score: 1, highest_score: 2, first_done: now, last_done: now, total_correct: 1, total_worth_credit: 1, proficient_date: now } });
  const attempt = await tx.odsaExerciseAttempts.create({ data: { user_id: userId, inst_book_id: null, inst_section_id: null,
    exercise_instance_id: exercise.exercise_instance_id, worth_credit: true, time_done: now, time_taken: 10, count_hints: 0, hint_used: false,
    points_earned: 1, earned_proficiency: false, count_attempts: 1n, ip_address: "127.0.0.1", question_name: "Deletion fixture" } });
  const interaction = await tx.odsaUserInteractions.create({ data: { user_id: userId, inst_chapter_module_id: module.id,
    name: "test", description: "module-only reference", action_time: now, uiid: 1n, browser_family: "Test", browser_version: "1",
    os_family: "Test", os_version: "1", device: "Test", ip_address: "127.0.0.1" } });
  const tracking = await tx.odsaUserTimeTrackings.create({ data: { user_id: userId, inst_chapter_id: chapter.id,
    uuid: randomUUID(), session_date: "2026-11-30", total_time: 1, sections_time: "{}" } });
  const bookAttempt = await tx.odsaExerciseAttempts.create({ data: { ...attempt, id: undefined, inst_book_id: bookId, exercise_instance_id: null } });
  const sectionAttempt = await tx.odsaExerciseAttempts.create({ data: { ...attempt, id: undefined, inst_section_id: section.id, exercise_instance_id: null } });
  const instanceInteraction = await tx.odsaUserInteractions.create({ data: { ...interaction, id: undefined, inst_chapter_module_id: null, exercise_instance_id: exercise.exercise_instance_id } });
  const instanceTracking = await tx.odsaUserTimeTrackings.create({ data: { ...tracking, id: undefined, inst_chapter_id: null, exercise_instance_id: exercise.exercise_instance_id, uuid: randomUUID() } });
  const bookModuleProgress = await tx.odsaModuleProgresses.create({ data: { ...moduleProgress, id: undefined, inst_chapter_module_id: null, inst_book_id: bookId } });
  const extension = await tx.odsaStudentExtensions.create({ data: { user_id: userId, inst_section_id: section.id } });
  return { chapter, module, section, exercise, bookProgress, moduleProgress, exerciseProgress, attempt, interaction, tracking, extension, bookAttempt, sectionAttempt, instanceInteraction, instanceTracking, bookModuleProgress };
}

test("book deletion is admin-only, confirmed, atomic, isolated, and compile-locked", async () => {
  assert([undefined, "test", "development"].includes(process.env.NODE_ENV));
  const before = await prisma.instBooks.count();
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const transaction = prisma.$transaction;
  const sentinel = new Error("rollback deletion fixtures");
  try {
    const admin = await signInForTest(base, "seed-academic-admin@example.com");
    const instructor = await signInForTest(base);
    const request = (id: string | number, headers: Record<string, string> = {}, body: unknown = { confirm_id: String(id) }) => fetch(`${base}/api/admin/books/${id}`, {
      method: "DELETE", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal((await request(1)).status, 401);
    assert.equal((await request(1, instructor)).status, 403);
    assert.equal((await request(1, { Cookie: admin.Cookie })).status, 403);
    assert.equal((await request("bad", admin)).status, 400);
    assert.equal((await request(1, admin, {})).status, 400);
    assert.equal((await request(1, admin, { confirm_id: "2" })).status, 400);
    assert.equal((await request(1, admin, { confirm_id: "1", extra: true })).status, 400);
    assert.equal((await fetch(base + "/api/admin/books/1/deletion", { headers: instructor })).status, 403);
    await assert.rejects(transaction.call(prisma, async (tx: any) => {
      prisma.$transaction = (async (callback: any) => callback(tx)) as any;
      const owner = await tx.users.findUniqueOrThrow({ where: { email: "seed-academic-instructor@example.com" } });
      const target = await persistBookConfig(config(), { userId: owner.id });
      const control = await persistBookConfig(config(), { userId: owner.id });
      const rows = await activity(tx, target.instBookId, owner.id);
      const other = await activity(tx, control.instBookId, owner.id);
      const previewResponse = await fetch(`${base}/api/admin/books/${target.instBookId}/deletion`, { headers: admin });
      assert.equal(previewResponse.status, 200);
      const preview = (await previewResponse.json()).data;
      assert.deepEqual(preview.counts, { chapters: 1, modules: 1, sections: 1, exercises: 1, exerciseInstances: 1,
        bookProgress: 1, moduleProgress: 2, exerciseProgress: 1, attempts: 3, interactions: 2, timeTracking: 2, extensions: 1 });
      // An instance referenced by another context cannot be silently detached/deleted.
      const offering = await tx.courseOfferings.findFirstOrThrow();
      const shared = await tx.instCourseOfferingExercises.create({ data: { course_offering_id: offering.id, inst_exercise_id: rows.exercise.inst_exercise_id,
        exercise_instance_id: rows.exercise.exercise_instance_id, threshold: 1, points: 1 } });
      assert.equal((await request(target.instBookId, admin)).status, 409);
      assert.ok(await tx.instBooks.findUnique({ where: { id: target.instBookId } }));
      await tx.instCourseOfferingExercises.delete({ where: { id: shared.id } });
      const crossed = await tx.instBookSectionExercises.create({ data: { inst_book_id: target.instBookId, inst_section_id: other.section.id, points: 1, threshold: 1 } });
      assert.equal((await request(target.instBookId, admin)).status, 409);
      assert.ok(await tx.odsaExerciseAttempts.findUnique({ where: { id: rows.attempt.id } }));
      await tx.instBookSectionExercises.delete({ where: { id: crossed.id } });
      const release = acquireBookCompileLock(target.instBookId);
      try { assert.equal((await request(target.instBookId, admin)).status, 409); } finally { release(); }
      const response = await request(target.instBookId, admin);
      assert.equal(response.status, 200);
      assert.equal(await tx.instBooks.findUnique({ where: { id: target.instBookId } }), null);
      for (const [delegate, id] of [
        [tx.instChapters, rows.chapter.id], [tx.instChapterModules, rows.module.id], [tx.instSections, rows.section.id],
        [tx.instBookSectionExercises, rows.exercise.id], [tx.exerciseInstances, rows.exercise.exercise_instance_id],
        [tx.odsaBookProgresses, rows.bookProgress.id], [tx.odsaModuleProgresses, rows.moduleProgress.id],
        [tx.odsaExerciseProgresses, rows.exerciseProgress.id], [tx.odsaExerciseAttempts, rows.attempt.id],
        [tx.odsaUserInteractions, rows.interaction.id], [tx.odsaUserTimeTrackings, rows.tracking.id], [tx.odsaStudentExtensions, rows.extension.id],
        [tx.odsaExerciseAttempts, rows.bookAttempt.id], [tx.odsaExerciseAttempts, rows.sectionAttempt.id],
        [tx.odsaUserInteractions, rows.instanceInteraction.id], [tx.odsaUserTimeTrackings, rows.instanceTracking.id], [tx.odsaModuleProgresses, rows.bookModuleProgress.id],
      ]) assert.equal(await delegate.findUnique({ where: { id } }), null);
      for (const [delegate, id] of [
        [tx.instBooks, control.instBookId], [tx.instChapters, other.chapter.id], [tx.instChapterModules, other.module.id], [tx.instSections, other.section.id],
        [tx.instBookSectionExercises, other.exercise.id], [tx.exerciseInstances, other.exercise.exercise_instance_id],
        [tx.odsaBookProgresses, other.bookProgress.id], [tx.odsaModuleProgresses, other.moduleProgress.id], [tx.odsaModuleProgresses, other.bookModuleProgress.id],
        [tx.odsaExerciseProgresses, other.exerciseProgress.id], [tx.odsaExerciseAttempts, other.attempt.id], [tx.odsaExerciseAttempts, other.bookAttempt.id], [tx.odsaExerciseAttempts, other.sectionAttempt.id],
        [tx.odsaUserInteractions, other.interaction.id], [tx.odsaUserInteractions, other.instanceInteraction.id], [tx.odsaUserTimeTrackings, other.tracking.id],
        [tx.odsaUserTimeTrackings, other.instanceTracking.id], [tx.odsaStudentExtensions, other.extension.id],
      ]) assert.ok(await delegate.findUnique({ where: { id } }));
      assert.equal(rows.module.inst_module_id, other.module.inst_module_id);
      assert.equal(rows.exercise.inst_exercise_id, other.exercise.inst_exercise_id);
      assert.ok(await tx.instBooks.findUnique({ where: { id: control.instBookId } }));
      assert.ok(await tx.odsaExerciseAttempts.findUnique({ where: { id: other.attempt.id } }));
      assert.ok(await tx.exerciseInstances.findUnique({ where: { id: other.exercise.exercise_instance_id } }));
      assert.ok(await tx.instModules.findUnique({ where: { id: rows.module.inst_module_id } }));
      assert.ok(await tx.instExercises.findUnique({ where: { id: rows.exercise.inst_exercise_id } }));
      assert.ok(await tx.users.findUnique({ where: { id: owner.id } }));
      assert.ok(await tx.courseOfferings.findUnique({ where: { id: offering.id } }));
      assert.equal((await request(target.instBookId, admin)).status, 404);
      assert.equal((await fetch(`${base}/api/admin/books/${target.instBookId}/deletion`, { headers: admin })).status, 404);
      throw sentinel;
    }, { timeout: 30000 }), error => error === sentinel);
  } finally {
    prisma.$transaction = transaction;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    assert.equal(await prisma.instBooks.count(), before, "Fixtures must all roll back");
    await prisma.$disconnect();
  }
});


test("a failure at the final book delete rolls back the whole transaction", async () => {
  const transaction = prisma.$transaction;
  const before = await prisma.instBooks.count();
  const failure = new Error("forced final-delete failure");
  try {
    await assert.rejects(transaction.call(prisma, async (tx: any) => {
      prisma.$transaction = (async (callback: any) => callback(tx)) as any;
      const owner = await tx.users.findUniqueOrThrow({ where: { email: "seed-academic-instructor@example.com" } });
      const fixture = await persistBookConfig(config(), { userId: owner.id });
      await activity(tx, fixture.instBookId, owner.id);
      const originalDelete = tx.instBooks.delete;
      tx.instBooks.delete = async () => { throw failure; };
      try { await deleteBookRecords(tx, fixture.instBookId); }
      finally { tx.instBooks.delete = originalDelete; }
    }, { timeout: 30000 }), error => error === failure);
  } finally {
    prisma.$transaction = transaction;
    assert.equal(await prisma.instBooks.count(), before);
    await prisma.$disconnect();
  }
});
