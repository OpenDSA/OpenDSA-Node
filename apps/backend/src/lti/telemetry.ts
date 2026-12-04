import { randomUUID } from "node:crypto";
import { prisma } from "../db";

/**
 * Functions for persisting user clickstream and time spent on exercises
 */


/**
 * AI ASSISTED
 * Developed iteratively over an agentic context using DeepSeekV4.1-Flash
 * AI written code modified, adjusted, and reviewed throughout
 */


type Body = Record<string, unknown>;

function integer(value: unknown, fallback = 0): number {
  const parsed = Math.trunc(Number(value));
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

function text(value: unknown, max = 0): string {
  const out = typeof value === "string"
    ? value
    : value === undefined || value === null
      ? ""
      : JSON.stringify(value);
  return max > 0 ? out.slice(0, max) : out;
}

function timestamp(value: unknown): Date {
  const numeric = Number(value);
  const date = new Date(Number.isFinite(numeric) ? numeric : String(value ?? ""));
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function browserInfo(req: { get(name: string): string | undefined }) {
  const ua = req.get("user-agent") ?? "";
  const browserFamily = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Unknown";
  const browserVersion = ua.match(/(?:Edg|Firefox|Chrome|Version)\/([\d.]+)/)?.[1] ?? "";
  const osFamily = /Windows/.test(ua)
    ? "Windows"
    : /Mac OS X/.test(ua)
      ? "Mac OS X"
      : /Android/.test(ua)
        ? "Android"
        : /Linux/.test(ua)
          ? "Linux"
          : "Unknown";
  return {
    browser_family: browserFamily.slice(0, 20),
    browser_version: browserVersion.slice(0, 20),
    os_family: osFamily.slice(0, 50),
    os_version: "",
    device: "PC",
  };
}

async function resolveInteractionTarget(
  instBookId: number | null,
  event: Body
) {
  const directId = integer(event.inst_book_section_exercise_id);
  let sectionExercise = directId > 0
    ? await prisma.instBookSectionExercises.findUnique({
        where: { id: directId },
        include: { inst_section: true },
      })
    : null;

  if (!sectionExercise && instBookId && typeof event.av === "string") {
    const exercise = await prisma.instExercises.findUnique({
      where: { short_name: event.av },
      select: { id: true },
    });
    if (exercise) {
      const sectionId = integer(event.inst_section_id);
      sectionExercise = await prisma.instBookSectionExercises.findFirst({
        where: {
          inst_book_id: instBookId,
          ...(sectionId > 0 ? { inst_section_id: sectionId } : {}),
          inst_exercise_id: exercise.id,
        },
        include: { inst_section: true },
        orderBy: { id: "asc" },
      });
    }
  }

  return {
    sectionExerciseId: sectionExercise?.id ?? null,
    exerciseInstanceId: sectionExercise?.exercise_instance_id ?? null,
    sectionId: sectionExercise?.inst_section_id ?? (integer(event.inst_section_id) || null),
    chapterModuleId:
      sectionExercise?.inst_section.inst_chapter_module_id ??
      (integer(event.inst_chapter_module_id) || null),
  };
}

export async function recordUserInteractions(args: {
  userId: number;
  body: Body;
  req: { get(name: string): string | undefined; ip?: string };
}) {
  const events = args.body.eventList;
  if (!Array.isArray(events)) {
    throw new Error("eventList must be an array.");
  }
  const topLevelBookId = integer(args.body.inst_book_id) || null;
  const info = browserInfo(args.req);
  const now = new Date();

  for (const raw of events) {
    if (!raw || typeof raw !== "object") continue;
    const event = raw as Body;
    const instBookId = integer(event.inst_book_id) || topLevelBookId;
    const target = await resolveInteractionTarget(instBookId, event);
    await prisma.odsaUserInteractions.create({
      data: {
        user_id: args.userId,
        inst_book_id: instBookId,
        inst_section_id: target.sectionId,
        inst_chapter_module_id: target.chapterModuleId,
        exercise_instance_id: target.exerciseInstanceId,
        name: text(event.type, 50) || "unknown",
        description: text(event.desc),
        action_time: timestamp(event.tstamp),
        uiid: BigInt(Math.max(0, integer(event.uiid))),
        browser_family: info.browser_family,
        browser_version: info.browser_version,
        os_family: info.os_family,
        os_version: info.os_version,
        device: info.device,
        ip_address: (args.req.ip ?? "unknown").slice(0, 20),
        inst_module_version_id: integer(event.inst_module_version_id) || null,
        created_at: now,
        updated_at: now,
      },
    });
  }
  return { status: "ok", message: "Success!" };
}

export async function recordUserTimeTracking(args: {
  userId: number;
  body: Body;
}) {
  const modules = args.body.modulesTracking;
  if (!modules || typeof modules !== "object" || Array.isArray(modules)) {
    throw new Error("modulesTracking must be an object.");
  }
  const now = new Date();

  for (const [key, raw] of Object.entries(modules as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const event = raw as Body;
    const uuid = text(event.uuid) || randomUUID();
    const sessionDate = key.split("-")[2] || now.toISOString().slice(0, 10);
    const totalTime = Number(event.totalTime);
    const values = {
      inst_book_id: integer(event.inst_book_id) || null,
      inst_section_id: integer(event.inst_section_id) || null,
      inst_module_id: integer(event.inst_module_id) || null,
      inst_chapter_id: integer(event.inst_chapter_id) || null,
      inst_module_version_id: integer(event.inst_module_version_id) || null,
      exercise_instance_id: integer(event.exercise_instance_id) || null,
      session_date: sessionDate.slice(0, 50),
      total_time: Number.isFinite(totalTime) ? totalTime : 0,
      sections_time: text(event.sectionsTime),
      updated_at: now,
    };
    const existing = await prisma.odsaUserTimeTrackings.findFirst({
      where: { user_id: args.userId, uuid },
      select: { id: true },
    });
    if (existing) {
      await prisma.odsaUserTimeTrackings.update({
        where: { id: existing.id },
        data: values,
      });
    } else {
      await prisma.odsaUserTimeTrackings.create({
        data: {
          user_id: args.userId,
          uuid: uuid.slice(0, 50),
          ...values,
          created_at: now,
        },
      });
    }
  }
  return { status: "ok", message: "Success!" };
}
