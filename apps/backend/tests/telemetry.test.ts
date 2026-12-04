import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { prisma } from "../src/db";
import { recordUserInteractions, recordUserTimeTracking } from "../src/lti/telemetry";

test("user interactions and time tracking persist telemetry for the launch user", async () => {
  const role = await prisma.globalRoles.findFirstOrThrow({ orderBy: { id: "asc" } });
  const suffix = randomUUID();
  const user = await prisma.users.create({
    data: {
      email: `telemetry-${suffix}@example.com`,
      slug: `telemetry-${suffix}`,
      first_name: "Telemetry",
      last_name: "Test",
      global_role_id: role.id,
    },
  });
  const uuid = randomUUID();

  try {
    const interactionResult = await recordUserInteractions({
      userId: user.id,
      body: {
        inst_book_id: 1,
        eventList: [{
          type: "jsav-exercise-grade",
          desc: JSON.stringify({ score: 1 }),
          av: "binarySearchPRO",
          tstamp: Date.now(),
          uiid: 12345,
          inst_book_section_exercise_id: 2,
        }],
      },
      req: {
        get: () => "Mozilla/5.0 Chrome/120.0",
        ip: "127.0.0.1",
      },
    });
    assert.equal(interactionResult.status, "ok");
    const interaction = await prisma.odsaUserInteractions.findFirstOrThrow({
      where: { user_id: user.id },
    });
    assert.equal(interaction.name, "jsav-exercise-grade");
    assert.equal(interaction.exercise_instance_id, 2);
    assert.equal(interaction.uiid, 12345n);

    const timeResult = await recordUserTimeTracking({
      userId: user.id,
      body: {
        modulesTracking: {
          "1-2-20260101": {
            inst_book_id: 1,
            inst_module_id: 2,
            inst_chapter_id: 2,
            totalTime: 12.5,
            sectionsTime: "[]",
            uuid,
          },
        },
      },
    });
    assert.equal(timeResult.status, "ok");
    const tracking = await prisma.odsaUserTimeTrackings.findFirstOrThrow({
      where: { user_id: user.id, uuid },
    });
    assert.equal(tracking.session_date, "20260101");
    assert.equal(Number(tracking.total_time), 12.5);
  } finally {
    await prisma.odsaUserInteractions.deleteMany({ where: { user_id: user.id } });
    await prisma.odsaUserTimeTrackings.deleteMany({ where: { user_id: user.id } });
    await prisma.users.delete({ where: { id: user.id } });
  }
});
