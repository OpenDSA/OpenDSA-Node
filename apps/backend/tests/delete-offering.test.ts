import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { app } from "../src/app";
import { prisma } from "../src/db";
import { persistBookConfig } from "../src/services/import-book-config";
import { deleteOfferingRecords } from "../src/services/delete-offering";
import { acquireBookCompileLock } from "../src/course_creation/compile_book";
import { signInForTest } from "./auth-client";

async function fixture(tx: any, userId: number) {
  const records: [string, number | bigint][] = [];
  const remember = (table: string, row: any) => { records.push([table, row.id]); return row; };
  const base = await tx.courseOfferings.findFirstOrThrow();
  const offering = remember("courseOfferings", await tx.courseOfferings.create({ data: {
    course_id: base.course_id, term_id: base.term_id, lms_instance_id: base.lms_instance_id, label: "Deletion fixture", lms_course_num: randomUUID(),
  } }));
  const books = [], bookInstances = [];
  let moduleId = 0, exerciseId = 0;
  const now = new Date();
  for (let index = 0; index < 2; index++) {
    const result = await persistBookConfig({ title: "Offering deletion book", lang: "en", chapters: { Chapter: { "DeleteOffering/Module": {
      long_name: "Shared definition", sections: { Section: { offeringDeletePRO: { points: 2, threshold: .9, required: true } } },
    } } } }, { userId });
    const book = remember("instBooks", await tx.instBooks.update({ where: { id: result.instBookId }, data: { course_offering_id: offering.id, template: false } }));
    books.push(book);
    const chapter = remember("instChapters", await tx.instChapters.findFirstOrThrow({ where: { inst_book_id: book.id } }));
    const module = remember("instChapterModules", await tx.instChapterModules.findFirstOrThrow({ where: { inst_chapter_id: chapter.id } }));
    const section = remember("instSections", await tx.instSections.findFirstOrThrow({ where: { inst_chapter_module_id: module.id } }));
    const exercise = remember("instBookSectionExercises", await tx.instBookSectionExercises.findFirstOrThrow({ where: { inst_book_id: book.id } }));
    const instance = remember("exerciseInstances", await tx.exerciseInstances.findUniqueOrThrow({ where: { id: exercise.exercise_instance_id } }));
    bookInstances.push(instance);
    moduleId = module.inst_module_id; exerciseId = exercise.inst_exercise_id;
    remember("odsaBookProgresses", await tx.odsaBookProgresses.create({ data: { user_id: userId, inst_book_id: book.id, started_exercises: "[]", proficient_exercises: "[]" } }));
    remember("odsaStudentExtensions", await tx.odsaStudentExtensions.create({ data: { inst_section_id: section.id, user_id: userId } }));
    if (index === 0) {
      remember("odsaModuleProgresses", await tx.odsaModuleProgresses.create({ data: { user_id: userId, inst_chapter_module_id: module.id, first_done: now, last_done: now, proficient_date: now, last_passback: now, current_score: 1, highest_score: 2 } }));
      remember("odsaUserTimeTrackings", await tx.odsaUserTimeTrackings.create({ data: { user_id: userId, inst_chapter_id: chapter.id, uuid: randomUUID(), session_date: "2026-11-30", total_time: 1, sections_time: "{}" } }));
    }
  }
  const version = remember("instModuleVersions", await tx.instModuleVersions.create({ data: { inst_module_id: moduleId, course_offering_id: offering.id,
    name: "Course-specific version", git_hash: "fixture", file_path: "fixture.json", created_at: now, updated_at: now } }));
  const versionSection = remember("instModuleSections", await tx.instModuleSections.create({ data: { inst_module_version_id: version.id, name: "Version section", created_at: now, updated_at: now } }));
  const directInstance = remember("exerciseInstances", await tx.exerciseInstances.create({ data: { inst_exercise_id: exerciseId, context_type: "InstCourseOfferingExercise", state: { test: true } } }));
  const versionInstance = remember("exerciseInstances", await tx.exerciseInstances.create({ data: { inst_exercise_id: exerciseId, context_type: "InstModuleSectionExercise" } }));
  remember("instCourseOfferingExercises", await tx.instCourseOfferingExercises.create({ data: { course_offering_id: offering.id, inst_exercise_id: exerciseId, exercise_instance_id: directInstance.id, points: 1, threshold: 1 } }));
  // Sharing between contexts owned by this same offering is safe to delete together.
  remember("instCourseOfferingExercises", await tx.instCourseOfferingExercises.create({ data: { course_offering_id: offering.id, inst_exercise_id: exerciseId, exercise_instance_id: bookInstances[0].id, points: 1, threshold: 1 } }));
  remember("instModuleSectionExercises", await tx.instModuleSectionExercises.create({ data: { inst_module_version_id: version.id, inst_module_section_id: versionSection.id,
    inst_exercise_id: exerciseId, exercise_instance_id: versionInstance.id, points: 1, threshold: 1, created_at: now, updated_at: now } }));
  for (const instance of [...bookInstances, directInstance, versionInstance]) {
    remember("odsaExerciseProgresses", await tx.odsaExerciseProgresses.create({ data: { user_id: userId, exercise_instance_id: instance.id, current_score: 1, highest_score: 2,
      first_done: now, last_done: now, proficient_date: now, total_correct: 1, total_worth_credit: 1 } }));
    remember("odsaExerciseAttempts", await tx.odsaExerciseAttempts.create({ data: { user_id: userId, exercise_instance_id: instance.id, worth_credit: true, time_done: now,
      time_taken: 1, count_hints: 0, hint_used: false, points_earned: 1, earned_proficiency: false, count_attempts: 1n, ip_address: "127.0.0.1", question_name: "Fixture" } }));
    remember("odsaUserInteractions", await tx.odsaUserInteractions.create({ data: { user_id: userId, exercise_instance_id: instance.id, name: "fixture", description: "Fixture",
      action_time: now, uiid: 1n, browser_family: "Test", browser_version: "1", os_family: "Test", os_version: "1", device: "Test", ip_address: "127.0.0.1" } }));
    remember("odsaUserTimeTrackings", await tx.odsaUserTimeTrackings.create({ data: { user_id: userId, exercise_instance_id: instance.id, uuid: randomUUID(), session_date: "2026-11-30", total_time: 1, sections_time: "{}" } }));
  }
  remember("odsaModuleProgresses", await tx.odsaModuleProgresses.create({ data: { user_id: userId, inst_module_version_id: version.id, first_done: now, last_done: now, proficient_date: now, last_passback: now, current_score: 1, highest_score: 2 } }));
  remember("odsaUserTimeTrackings", await tx.odsaUserTimeTrackings.create({ data: { user_id: userId, inst_module_version_id: version.id, uuid: randomUUID(), session_date: "2026-11-30", total_time: 1, sections_time: "{}" } }));
  const role = await tx.courseRoles.findFirstOrThrow();
  remember("courseEnrollments", await tx.courseEnrollments.create({ data: { user_id: userId, course_offering_id: offering.id, course_role_id: role.id } }));
  remember("ltiLaunches", await tx.ltiLaunches.create({ data: { user_id: userId, course_offering_id: offering.id, lms_instance_id: base.lms_instance_id, expires_at: now, created_at: now, updated_at: now } }));
  return { offering, books, version, versionSection, directInstance, exerciseId, moduleId, records, base };
}

test("offering deletion removes its full hierarchy/history but preserves every other offering record", async () => {
  assert([undefined, "test", "development"].includes(process.env.NODE_ENV));
  const before = await prisma.courseOfferings.count();
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const transaction = prisma.$transaction;
  const sentinel = new Error("rollback offering deletion fixtures");
  try {
    const admin = await signInForTest(base, "seed-academic-admin@example.com"), instructor = await signInForTest(base);
    const request = (id: number | string, headers: Record<string, string> = {}, body: unknown = { confirm_id: String(id) }) => fetch(`${base}/api/admin/course-offerings/${id}`, {
      method: "DELETE", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal((await request(1)).status, 401);
    assert.equal((await request(1, instructor)).status, 403);
    assert.equal((await request(1, { Cookie: admin.Cookie })).status, 403);
    assert.equal((await request("bad", admin)).status, 400);
    assert.equal((await request(1, admin, {})).status, 400);
    assert.equal((await request(1, admin, { confirm_id: "2" })).status, 400);
    assert.equal((await request(1, admin, { confirm_id: "1", extra: true })).status, 400);
    await assert.rejects(transaction.call(prisma, async (tx: any) => {
      prisma.$transaction = (async (callback: any) => callback(tx)) as any;
      const owner = await tx.users.findUniqueOrThrow({ where: { email: "seed-academic-instructor@example.com" } });
      const target = await fixture(tx, owner.id), control = await fixture(tx, owner.id);
      const url = `${base}/api/admin/course-offerings/${target.offering.id}/deletion`;
      assert.equal((await fetch(url, { headers: instructor })).status, 403);
      const preview = await fetch(url, { headers: admin }); assert.equal(preview.status, 200);
      const counts = (await preview.json()).data.counts;
      assert.deepEqual(counts, { enrollments: 1, books: 2, chapters: 2, modules: 2, sections: 2, exercises: 2,
        offeringExercises: 2, moduleVersions: 1, versionSections: 1, versionExercises: 1, exerciseInstances: 4,
        bookProgress: 2, moduleProgress: 2, exerciseProgress: 4, attempts: 4, interactions: 4, timeTracking: 6, extensions: 2, ltiLaunches: 1 });
      const controlSection = await tx.instSections.findFirstOrThrow({ where: { inst_chapter_module: { inst_chapter: { inst_book_id: control.books[0].id } } } });
      const shared = await tx.instBookSectionExercises.create({ data: { inst_book_id: control.books[0].id, inst_section_id: controlSection.id,
        inst_exercise_id: target.exerciseId, exercise_instance_id: target.directInstance.id, points: 1, threshold: 1 } });
      assert.equal((await request(target.offering.id, admin)).status, 409);
      await tx.instBookSectionExercises.delete({ where: { id: shared.id } });
      const crossed = await tx.instModuleSectionExercises.create({ data: { inst_module_version_id: target.version.id,
        inst_module_section_id: control.versionSection.id, inst_exercise_id: target.exerciseId, points: 1, threshold: 1, created_at: new Date(), updated_at: new Date() } });
      assert.equal((await request(target.offering.id, admin)).status, 409);
      await tx.instModuleSectionExercises.delete({ where: { id: crossed.id } });
      const oldDefinition = await tx.instModules.findUniqueOrThrow({ where: { id: target.moduleId } });
      await tx.instModules.update({ where: { id: target.moduleId }, data: { current_version_id: target.version.id } });
      assert.equal((await request(target.offering.id, admin)).status, 409);
      await tx.instModules.update({ where: { id: target.moduleId }, data: { current_version_id: oldDefinition.current_version_id } });
      const release = acquireBookCompileLock(target.books[1].id);
      try { assert.equal((await request(target.offering.id, admin)).status, 409); } finally { release(); }
      const firstRelease = acquireBookCompileLock(target.books[0].id); firstRelease();
      const response = await request(target.offering.id, admin); assert.equal(response.status, 200);
      for (const [table, id] of target.records) assert.equal(await tx[table].findUnique({ where: { id } }), null, `${table} must be removed`);
      for (const [table, id] of control.records) assert.ok(await tx[table].findUnique({ where: { id } }), `${table} in the control offering must survive`);
      assert.ok(await tx.courses.findUnique({ where: { id: target.offering.course_id } }));
      assert.ok(await tx.terms.findUnique({ where: { id: target.offering.term_id } }));
      assert.ok(await tx.lmsInstances.findUnique({ where: { id: target.offering.lms_instance_id } }));
      assert.ok(await tx.users.findUnique({ where: { id: owner.id } }));
      assert.ok(await tx.instModules.findUnique({ where: { id: target.moduleId } }));
      assert.ok(await tx.instExercises.findUnique({ where: { id: target.exerciseId } }));
      assert.equal((await request(target.offering.id, admin)).status, 404);
      assert.equal((await fetch(url, { headers: admin })).status, 404);
      const empty = await tx.courseOfferings.create({ data: { course_id: target.base.course_id, term_id: target.base.term_id, lms_instance_id: target.base.lms_instance_id, lms_course_num: randomUUID(), label: "Empty fixture" } });
      assert.equal((await request(empty.id, admin)).status, 200);
      throw sentinel;
    }, { timeout: 30000 }), error => error === sentinel);
  } finally {
    prisma.$transaction = transaction;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    assert.equal(await prisma.courseOfferings.count(), before);
    await prisma.$disconnect();
  }
});

test("offering deletion failure after book cleanup rolls back the whole transaction", async () => {
  const transaction = prisma.$transaction, before = await prisma.courseOfferings.count();
  const failure = new Error("forced final offering delete failure");
  try {
    await assert.rejects(transaction.call(prisma, async (tx: any) => {
      prisma.$transaction = (async (callback: any) => callback(tx)) as any;
      const owner = await tx.users.findUniqueOrThrow({ where: { email: "seed-academic-instructor@example.com" } });
      const target = await fixture(tx, owner.id);
      const originalDelete = tx.courseOfferings.delete;
      tx.courseOfferings.delete = async () => { throw failure; };
      try { await deleteOfferingRecords(tx, target.offering.id, () => {}); }
      finally { tx.courseOfferings.delete = originalDelete; }
    }, { timeout: 30000 }), error => error === failure);
  } finally {
    prisma.$transaction = transaction;
    assert.equal(await prisma.courseOfferings.count(), before);
    await prisma.$disconnect();
  }
});
