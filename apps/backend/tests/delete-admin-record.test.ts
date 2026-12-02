import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { prisma } from "../src/db";
import { deleteAdminRecordInTransaction, previewAdminDeletion } from "../src/services/delete-admin-record";
import { persistBookConfig } from "../src/services/import-book-config";

test("admin deletion cascades academic parents, protects referenced configuration, and preserves unrelated records", async () => {
  const original = prisma.$transaction;
  const rollback = new Error("rollback deletion fixtures");
  try {
    await assert.rejects(original.call(prisma, async tx => {
      prisma.$transaction = (async (fn: any) => fn(tx)) as typeof prisma.$transaction;
      const suffix = randomUUID();
      const parentOrgId = (await tx.organizations.create({ data: { name: suffix + " protected", slug: suffix + "-protected" } })).id;
      const user = await tx.users.findFirstOrThrow();
      const base = await tx.courseOfferings.findFirstOrThrow();
      const org = await tx.organizations.create({ data: { name: suffix, slug: suffix } });
      const term = await tx.terms.create({ data: { season: 400, year: 2099, slug: suffix, starts_on: new Date("2099-08-01"), ends_on: new Date("2099-12-31") } });
      const course = await tx.courses.create({ data: { name: suffix, number: "TEST", slug: suffix, organization_id: org.id, user_id: user.id } });
      const offering = await tx.courseOfferings.create({ data: { course_id: course.id, term_id: term.id, lms_instance_id: base.lms_instance_id, label: suffix, lms_course_num: suffix } });
      const book = await persistBookConfig({ title: suffix, lang: "en", chapters: {} }, { userId: user.id });
      await tx.instBooks.update({ where: { id: book.instBookId }, data: { course_offering_id: offering.id } });
      const preview = await previewAdminDeletion("organizations", org.id);
      assert.deepEqual(preview.counts, { courses: 1, offerings: 1, books: 1, enrollments: 0 });
      await deleteAdminRecordInTransaction(tx, "organizations", org.id, () => {});
      assert.equal(await tx.organizations.findUnique({ where: { id: org.id } }), null);
      assert.equal(await tx.courses.findUnique({ where: { id: course.id } }), null);
      assert.equal(await tx.courseOfferings.findUnique({ where: { id: offering.id } }), null);
      assert.equal(await tx.instBooks.findUnique({ where: { id: book.instBookId } }), null);
      assert.ok(await tx.terms.findUnique({ where: { id: term.id } }));
      assert.ok(await tx.courseOfferings.findUnique({ where: { id: base.id } }));
      await deleteAdminRecordInTransaction(tx, "terms", term.id, () => {});
      for (const [resource, delegate, data] of [
        ["roles", tx.globalRoles, { name: suffix, builtin: false }],
        ["course-roles", tx.courseRoles, { name: suffix, builtin: false }],
        ["late-policies", tx.latePolicies, { name: suffix, late_days: 1, late_percent: 10 }],
        ["lms-types", tx.lmsTypes, { name: suffix }],
        ["lms-instances", tx.lmsInstances, { url: `https://${suffix}.invalid` }],
      ] as const) {
        const row = await (delegate.create as any)({ data });
        await deleteAdminRecordInTransaction(tx, resource, row.id, () => {});
        assert.equal(await (delegate.findUnique as any)({ where: { id: row.id } }), null);
      }
      const builtin = await tx.courseRoles.findFirstOrThrow({ where: { builtin: true } });
      await assert.rejects(deleteAdminRecordInTransaction(tx, "course-roles", builtin.id, () => {}), /Built-in/);
      await assert.rejects(deleteAdminRecordInTransaction(tx, "lms-instances", base.lms_instance_id, () => {}), /referenced/);
      const account = await tx.users.create({ data: { email: `${suffix}@example.invalid`, slug: suffix, global_role_id: user.global_role_id } });
      await tx.courseEnrollments.create({ data: { user_id: account.id, course_offering_id: base.id, course_role_id: builtin.id } });
      const customRole = await tx.courseRoles.create({ data: { name: suffix + " assigned", builtin: false } });
      await tx.courseEnrollments.updateMany({ where: { user_id: account.id }, data: { course_role_id: customRole.id } });
      await assert.rejects(deleteAdminRecordInTransaction(tx, "course-roles", customRole.id, () => {}), /referenced/);
      const globalRole = await tx.globalRoles.create({ data: { name: suffix + " assigned", builtin: false } });
      await tx.users.update({ where: { id: account.id }, data: { global_role_id: globalRole.id } });
      await assert.rejects(deleteAdminRecordInTransaction(tx, "roles", globalRole.id, () => {}), /referenced/);
      const policy = await tx.latePolicies.create({ data: { name: suffix, late_days: 1, late_percent: 10 } });
      const lmsType = await tx.lmsTypes.create({ data: { name: suffix } });
      const instance = await tx.lmsInstances.create({ data: { url: `https://${suffix}.invalid`, lms_type_id: lmsType.id, organization_id: parentOrgId } });
      await assert.rejects(deleteAdminRecordInTransaction(tx, "lms-types", lmsType.id, () => {}), /referenced/);
      await assert.rejects(deleteAdminRecordInTransaction(tx, "organizations", parentOrgId, () => {}), /referenced/);
      const policyOffering = await tx.courseOfferings.create({ data: { course_id: base.course_id, term_id: base.term_id, lms_instance_id: instance.id, late_policy_id: policy.id, label: suffix, lms_course_num: suffix } });
      await assert.rejects(deleteAdminRecordInTransaction(tx, "late-policies", policy.id, () => {}), /referenced/);
      await assert.rejects(deleteAdminRecordInTransaction(tx, "users", user.id, () => {}), /referenced/);
      const ownedCourse = await tx.courses.create({ data: { name: suffix + " retained", number: "RETAIN", slug: suffix + "-retained", organization_id: parentOrgId, user_id: account.id } });
      const progress = await tx.studentExerciseProgresses.create({ data: { user_id: account.id, exercise_id: 1, grade: 1, created_at: new Date(), updated_at: new Date() } });
      // Rails leaves these unconstrained user IDs unchanged when the account is removed.
      assert.deepEqual((await previewAdminDeletion("users", account.id)).counts, { enrollments: 1, identities: 0 });
      await deleteAdminRecordInTransaction(tx, "users", account.id, () => {});
      assert.equal(await tx.users.findUnique({ where: { id: account.id } }), null);
      assert.equal((await tx.courses.findUniqueOrThrow({ where: { id: ownedCourse.id } })).user_id, account.id);
      assert.equal((await tx.studentExerciseProgresses.findUniqueOrThrow({ where: { id: progress.id } })).user_id, account.id);
      assert.equal(await tx.courseEnrollments.count({ where: { user_id: account.id } }), 0);
      assert.ok(await tx.users.findUnique({ where: { id: user.id } }));
      throw rollback;
    }, { timeout: 60000 }), error => error === rollback);
  } finally { prisma.$transaction = original; }
});

test("term/course deletion cascades offerings and parent failure rolls back every deletion", async () => {
  const original = prisma.$transaction;
  const rollback = new Error("rollback academic deletion fixtures");
  try {
    await assert.rejects(original.call(prisma, async tx => {
      prisma.$transaction = (async (fn: any) => fn(tx)) as typeof prisma.$transaction;
      const base = await tx.courseOfferings.findFirstOrThrow();
      const parent = await tx.courses.findUniqueOrThrow({ where: { id: base.course_id } });
      for (const resource of ["terms", "courses"] as const) {
        const suffix = randomUUID();
        const term = await tx.terms.create({ data: { season: 400, year: 2098, slug: suffix, starts_on: new Date("2098-08-01"), ends_on: new Date("2098-12-31") } });
        const course = await tx.courses.create({ data: { name: suffix, number: "TEST", slug: suffix, organization_id: parent.organization_id, user_id: parent.user_id } });
        const offering = await tx.courseOfferings.create({ data: { course_id: course.id, term_id: term.id, lms_instance_id: base.lms_instance_id, label: suffix, lms_course_num: suffix } });
        await deleteAdminRecordInTransaction(tx, resource, resource === "terms" ? term.id : course.id, () => {});
        assert.equal(await tx.courseOfferings.findUnique({ where: { id: offering.id } }), null);
        assert.ok(resource === "terms" ? await tx.courses.findUnique({ where: { id: course.id } }) : await tx.terms.findUnique({ where: { id: term.id } }));
      }
      throw rollback;
    }, { timeout: 60000 }), error => error === rollback);
    prisma.$transaction = original;
    const before = await prisma.courses.count();
    const failed = new Error("forced parent deletion failure");
    await assert.rejects(original.call(prisma, async tx => {
      const parent = await tx.courses.findFirstOrThrow();
      const base = await tx.courseOfferings.findFirstOrThrow();
      const suffix = randomUUID();
      const course = await tx.courses.create({ data: { name: suffix, number: "TEST", slug: suffix, organization_id: parent.organization_id, user_id: parent.user_id } });
      const offering = await tx.courseOfferings.create({ data: { course_id: course.id, term_id: base.term_id, lms_instance_id: base.lms_instance_id, label: suffix, lms_course_num: suffix } });
      const remove = tx.courses.delete;
      tx.courses.delete = (async () => { throw failed; }) as typeof remove;
      try { await deleteAdminRecordInTransaction(tx, "courses", course.id, () => {}); }
      finally { tx.courses.delete = remove; }
    }, { timeout: 60000 }), error => error === failed);
    assert.equal(await prisma.courses.count(), before);
  } finally { prisma.$transaction = original; }
});
