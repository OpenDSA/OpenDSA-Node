import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { signInForTest } from "./auth-client";
import { app } from "../src/app";
import { prisma } from "../src/db";
import { browseCourses } from "../src/services/browse-courses";
import { INSTRUCTOR_COURSE_ROLE_ID, STUDENT_COURSE_ROLE_ID } from "../src/services/course-roles";

test("signed-in course directory filters term/organization, excludes archives, paginates and limits exposed data", async () => {
  const originalTransaction = prisma.$transaction;
  const delegates = ["terms", "organizations", "courses", "courseOfferings"] as const;
  const originals = delegates.map(name => [name, prisma[name].findMany] as const);
  const originalCount = prisma.courseOfferings.count;
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/browse-courses`;
  const rollback = new Error("rollback directory fixtures");
  try {
    assert.equal((await fetch(baseUrl)).status, 401);
    const headers = await signInForTest(baseUrl.replace("/api/browse-courses", ""), "seed-alice@example.com");
    const get = (url: string) => fetch(url, { headers });
    await assert.rejects(originalTransaction.call(prisma, async tx => {
      // Route all reads to this rollback-only fixture transaction.
      for (const name of delegates) (prisma[name] as any).findMany = (tx[name].findMany as any).bind(tx[name]);
      prisma.courseOfferings.count = tx.courseOfferings.count.bind(tx.courseOfferings);
      prisma.$transaction = (async (items: any) => Array.isArray(items) ? Promise.all(items) : items(tx)) as typeof originalTransaction;
      const suffix = randomUUID();
      const user = await tx.users.findFirstOrThrow();
      const base = await tx.courseOfferings.findFirstOrThrow();
      const term = await tx.terms.create({ data: { season: 400, year: 2099, slug: suffix, starts_on: new Date("2099-08-01"), ends_on: new Date("2099-12-31") } });
      const otherTerm = await tx.terms.create({ data: { season: 100, year: 2099, slug: suffix + "-other", starts_on: new Date("2099-01-01"), ends_on: new Date("2099-05-31") } });
      const org = await tx.organizations.create({ data: { name: suffix, slug: suffix } });
      const otherOrg = await tx.organizations.create({ data: { name: suffix + " other", slug: suffix + "-other" } });
      const course = await tx.courses.create({ data: { name: "Directory course", number: "TEST", slug: suffix, organization_id: org.id, user_id: user.id } });
      const otherCourse = await tx.courses.create({ data: { name: "Other directory course", number: "OTHER", slug: suffix, organization_id: otherOrg.id, user_id: user.id } });
      const data = { course_id: course.id, term_id: term.id, lms_instance_id: base.lms_instance_id, lms_course_num: suffix };
      const textbookLms = await tx.lmsInstances.findUnique({ where: { url: "TEXTBOOK" } }) ?? await tx.lmsInstances.create({ data: { url: "TEXTBOOK" } });
      const ids = [];
      for (let i = 0; i < 26; i++) ids.push((await tx.courseOfferings.create({ data: { ...data, lms_instance_id: i === 0 ? textbookLms.id : data.lms_instance_id, label: `Section ${String(i).padStart(2, "0")}` } })).id);
      await tx.courseOfferings.create({ data: { ...data, label: "Archived", archived: true } });
      await tx.courseOfferings.create({ data: { ...data, label: "Other term", term_id: otherTerm.id } });
      await tx.courseOfferings.create({ data: { ...data, label: "Other org", course_id: otherCourse.id } });
      await tx.courseEnrollments.create({ data: { user_id: user.id, course_offering_id: ids[0], course_role_id: INSTRUCTOR_COURSE_ROLE_ID } });
      const student = await tx.users.findFirstOrThrow({ where: { id: { not: user.id } } });
      await tx.courseEnrollments.create({ data: { user_id: student.id, course_offering_id: ids[0], course_role_id: STUDENT_COURSE_ROLE_ID } });
      const book = await tx.instBooks.create({ data: { title: "Directory book", user_id: user.id, course_offering_id: ids[0] } });
      const query = `?term_id=${term.id}&organization_id=${org.id}`;
      const response = await get(baseUrl + query); assert.equal(response.status, 200);
      const body = (await response.json()).data;
      assert.equal(body.total, 26); assert.equal(body.offerings.length, 25);
      assert.equal(body.term_id, term.id);
      assert.equal(body.offerings[0].id, ids[0], "Standalone TEXTBOOK offerings remain listed, matching Rails");
      assert.deepEqual(body.offerings[0].inst_books, [{ id: book.id, title: "Directory book" }]);
      assert.deepEqual(body.offerings[0].instructors, [[user.first_name, user.last_name].filter(Boolean).join(" ").trim() || "Instructor"]);
      assert.ok(body.offerings.every((o: any) => o.course.organization.id === org.id));
      const text = JSON.stringify(body);
      for (const field of ["email", "encrypted_password", "consumer_secret", "access_token", "lms_course_num", "course_enrollments", "student_progress"]) assert.ok(!text.includes(`"${field}"`));
      const second = (await (await get(baseUrl + query + "&page=2")).json()).data;
      assert.equal(second.offerings.length, 1); assert.ok(!body.offerings.some((o: any) => o.id === second.offerings[0].id));
      const all = (await (await get(baseUrl + `?term_id=${term.id}`)).json()).data; assert.equal(all.total, 27);
      assert.equal((await browseCourses(undefined, org.id, 1, new Date("2099-09-01"))).term_id, term.id);
      const empty = (await (await get(baseUrl + `?term_id=${otherTerm.id}&organization_id=${otherOrg.id}`)).json()).data;
      assert.equal(empty.total, 0); assert.deepEqual(empty.offerings, []);
      for (const invalid of ["term_id=abc", "organization_id=0", "page=0", "page=1000001", "user_id=1", "term_id=1&term_id=2"]) assert.equal((await get(baseUrl + "?" + invalid)).status, 400);
      assert.equal((await get(baseUrl + "?term_id=2147483647")).status, 404);
      assert.equal((await get(baseUrl + `?term_id=${term.id}&organization_id=2147483647`)).status, 404);
      throw rollback;
    }, { timeout: 60000 }), error => error === rollback);
  } finally {
    for (const [name, original] of originals) (prisma[name] as any).findMany = original;
    prisma.courseOfferings.count = originalCount;
    prisma.$transaction = originalTransaction;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
