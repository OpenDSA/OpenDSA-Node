import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { app } from "../src/app";
import { prisma } from "../src/db";
import { signInForTest } from "./auth-client";

const fullConfig = {
  title: "API Import Book",
  desc: "API import test",
  lang: "en",
  glob_exer_options: { "JXOP-debug": "true" },
  max_toc_depth: 2,
  narration_enabled: false,
  chapters: {
    "API Chapter": {
      "ApiTest/Module": {
        long_name: "API Module",
        sections: {
          "API Section": {
            showsection: true,
            apiCON: {
              long_name: "API Slideshow",
              points: 0,
              required: false,
              threshold: 1,
            },
            apiPRO: {
              long_name: "API Proficiency",
              points: 2,
              required: true,
              threshold: 0.9,
              exer_options: { "JXOP-feedback": "continuous", "JXOP-fix": "undo", "JXOP-code": "none", custom: "kept" },
            },
          },
        },
      },
    },
  },
};

test("book import API creates, additively updates, and admin-clones a template", async () => {
  assert([undefined, "development", "test"].includes(process.env.NODE_ENV));

  const sharedDir = await mkdtemp(path.join(os.tmpdir(), "opendsa-import-api-"));
  const previousShared = process.env.OPENDSA_SHARED_DIR;
  const previousSimple = process.env.SIMPLE2FULL_API_LINK;
  const previousInternal = process.env.OPENDSA_INTERNAL_URL;
  process.env.OPENDSA_INTERNAL_URL = "http://catalog.test";
  process.env.OPENDSA_SHARED_DIR = sharedDir;
  process.env.SIMPLE2FULL_API_LINK = "http://compiler.test/api/simple2full/";

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (
    url: string | URL | Request,
    init?: RequestInit
  ) => {
    if (String(url).startsWith("http://catalog.test/api/book-references/")) {
      const name = new URL(String(url)).searchParams.get("name");
      return name === "Missing.json" ? Response.json({ error: "missing" }, { status: 404 }) : Response.json(name ? fullConfig : { configs: [{ name: "Reference.json", title: fullConfig.title }] });
    }
    if (String(url).startsWith("http://catalog.test/api/book-catalog/")) {
      return Response.json({ languages: ["en"], language: "en", modules: [{ path: "ApiTest/Module", title: "API Module", category: "ApiTest" }] });
    }
    if (String(url) === process.env.SIMPLE2FULL_API_LINK) {
      const form = new URLSearchParams(String(init?.body));
      const outputPath = form.get("output_path")!;
      const metadataConfig = { chapters: { Preview: { "ApiTest/Module": { long_name: "API Module", sections: {
        "API Section": { apiPRO: { type: "pe", long_name: "API Proficiency", points: 1, required: true, threshold: .9 } }
      } } } } };
      if (form.get("rake") === "true") {
        const preview = JSON.parse(await readFile(path.join(sharedDir, form.get("input_path")!), "utf8"));
        assert.deepEqual(preview.chapters, { Preview: { "ApiTest/Module": {} } });
      }
      await writeFile(
        path.join(sharedDir, outputPath),
        JSON.stringify(form.get("rake") === "true" ? metadataConfig : fullConfig),
        "utf8"
      );
      return Response.json({ ok: true, message: 0 });
    }
    return originalFetch(url, init);
  }) as typeof fetch;

  try {
    const instructor = await signInForTest(base);
    const admin = await signInForTest(base, "seed-academic-admin@example.com");
    const student = await signInForTest(base, "seed-alice@example.com");
    const researcher = await signInForTest(base, "seed-academic-researcher@example.com");

    const request = (
      route: string,
      headers: Record<string, string> = {},
      body: unknown = { config: fullConfig }
    ) =>
      fetch(base + route, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    assert.equal((await request("/api/inst_books/import")).status, 401);
    assert.equal(
      (
        await request("/api/inst_books/import", {
          Cookie: instructor.Cookie,
        })
      ).status,
      403
    );
    assert.equal(
      (await request("/api/inst_books/import", student)).status,
      403
    );
    assert.equal(
      (
        await request("/api/inst_books/import", instructor, {
          chapters: {},
        })
      ).status,
      400
    );

    assert.equal((await fetch(base + "/api/book-builder/settings")).status, 401);
    assert.equal((await fetch(base + "/api/book-builder/settings", { headers: student })).status, 403);
    const settingsResponse = await fetch(base + "/api/book-builder/settings", { headers: instructor });
    assert.equal(settingsResponse.status, 200);
    for (const tool of (await settingsResponse.json()).data.learningTools) assert.deepEqual(Object.keys(tool), ["name"]);

    assert.equal((await fetch(base + "/api/book-builder/references")).status, 401);
    assert.equal((await fetch(base + "/api/book-builder/references", { headers: student })).status, 403);
    assert.equal((await fetch(base + "/api/book-builder/references?name=../private.json", { headers: instructor })).status, 400);
    const referenceList = await (await fetch(base + "/api/book-builder/references", { headers: instructor })).json();
    assert.equal(referenceList.data.configs[0].name, "Reference.json");
    const referenceResponse = await fetch(base + "/api/book-builder/references?name=Reference.json", { headers: instructor });
    assert.equal(referenceResponse.status, 200);
    assert.equal((await referenceResponse.json()).data.title, fullConfig.title);
    assert.equal((await fetch(base + "/api/book-builder/references?name=Missing.json", { headers: instructor })).status, 404);

    const modulePath = "/api/book-builder/module?lang=en&path=ApiTest%2FModule";
    assert.equal((await fetch(base + modulePath)).status, 401);
    assert.equal((await fetch(base + modulePath, { headers: student })).status, 403);
    assert.equal((await fetch(base + "/api/book-builder/module?path=../outside", { headers: instructor })).status, 400);
    const metadataResponse = await fetch(base + modulePath, { headers: instructor });
    assert.equal(metadataResponse.status, 200);
    const moduleMetadata = (await metadataResponse.json()).data;
    assert.equal(moduleMetadata.sections[0].exercises[0].type, "pe");
    assert.deepEqual(await import("node:fs/promises").then(fs => fs.readdir(path.join(sharedDir, "config/temp"))), [], "Metadata temp files must be cleaned up");

    const transaction = prisma.$transaction;
    const findUnique = prisma.instBooks.findUnique;
    const findFirst = prisma.instBooks.findFirst;
    const findMany = prisma.instBooks.findMany;
    const sentinel = new Error("rollback API import test");
    const before = await prisma.instBooks.count();

    try {
      await assert.rejects(
        transaction.call(
          prisma,
          async (tx: any) => {
            prisma.$transaction = (async (callback: any) =>
              callback(tx)) as any;
            prisma.instBooks.findFirst = ((args: any) => tx.instBooks.findFirst(args)) as any;
            prisma.instBooks.findMany = ((args: any) => tx.instBooks.findMany(args)) as any;
            prisma.instBooks.findUnique = ((args: any) =>
              tx.instBooks.findUnique(args)) as any;

            const owner = await tx.users.findUniqueOrThrow({
              where: { email: "seed-academic-instructor@example.com" },
              select: { id: true },
            });

            const created = await request("/api/inst_books/import", instructor, { config: { ...fullConfig,
              glob_pe_options: { points: 2, required: false, threshold: .9 },
              glob_extr_options: { points: 1, "custom-tool": { points: 0, custom: "preserved" } },
            } });
            assert.equal(created.status, 201);
            const inheritedBookResponse = await request("/api/inst_books/import", instructor, { config: { ...fullConfig,
              chapters: { "API Chapter": { "ApiTest/Module": { sections: { "API Section": { apiPRO: { exer_options: { custom: true } } } } } } }
            } });
            assert.equal(inheritedBookResponse.status, 201);
            const inheritedBookId = (await inheritedBookResponse.json()).data.instBookId;
            const inheritedExport = await (await fetch(base + `/api/book-builder/books/${inheritedBookId}/config`, { headers: instructor })).json();
            assert.ok(!("points" in inheritedExport.data.chapters["API Chapter"]["ApiTest/Module"].sections["API Section"].apiPRO));
            assert.deepEqual(inheritedExport.data.chapters["API Chapter"]["ApiTest/Module"].sections["API Section"].apiPRO.exer_options, { custom: true });
            assert.ok(!("_authoring_modules" in inheritedExport.data));
            const createdBody = await created.json();
            const bookId = createdBody.data.instBookId as number;
            const defaultsResponse = await fetch(base + `/api/book-builder/books/${bookId}/config`, { headers: instructor });
            const defaults = (await defaultsResponse.json()).data;
            assert.deepEqual(defaults.glob_pe_options, { points: 2, required: false, threshold: .9 });
            assert.deepEqual(defaults.glob_extr_options["custom-tool"], { points: 0, custom: "preserved" });
            assert.equal(defaults.max_toc_depth, 2);
            assert.equal(defaults.narration_enabled, false);
            assert.deepEqual(createdBody.data.counts, {
              chapters: 1,
              modules: 1,
              sections: 1,
              exercises: 2,
            });

            const book = await tx.instBooks.findUniqueOrThrow({
              where: { id: bookId },
            });
            assert.equal(book.template, true);
            assert.equal(book.course_offering_id, null);
            assert.equal(book.user_id, owner.id);

            assert.equal((await fetch(base + "/api/book-builder/catalog")).status, 401);
            assert.equal((await fetch(base + "/api/book-builder/catalog", { headers: student })).status, 403);
            assert.equal((await fetch(base + "/api/book-builder/catalog?lang=../", { headers: instructor })).status, 400);
            const catalog = await fetch(base + "/api/book-builder/catalog?lang=en", { headers: instructor });
            assert.equal(catalog.status, 200); assert.equal((await catalog.json()).data.modules[0].path, "ApiTest/Module");
            const ownBooks = await (await fetch(base + "/api/book-builder/books", { headers: instructor })).json();
            assert.ok(ownBooks.data.some((item: any) => item.id === bookId));
            const unrelatedBooks = await (await fetch(base + "/api/book-builder/books", { headers: researcher })).json();
            assert.ok(!unrelatedBooks.data.some((item: any) => item.id === bookId));
            const configPath = base + `/api/book-builder/books/${bookId}/config`;
            assert.equal((await fetch(configPath, { headers: researcher })).status, 404);
            const authoring = await (await fetch(configPath, { headers: instructor })).json();
            assert.equal(authoring.data.title, book.title);
            assert.ok(!("inst_book_id" in authoring.data)); assert.ok(!("LMS_url" in authoring.data));
            const authoringModule = authoring.data.chapters["API Chapter"]["ApiTest/Module"];
            assert.ok(!("lms_assignment_id" in authoringModule));
            assert.ok(!("id" in authoringModule.sections["API Section"].apiPRO));
            assert.equal((await request(`/api/inst_books/${bookId}/import`, researcher)).status, 403);
            assert.equal((await request(`/api/inst_books/${bookId}/import`, { Cookie: instructor.Cookie })).status, 403);
            const beforeUpdateExercise = await tx.instBookSectionExercises.findFirstOrThrow({ where: { inst_book_id: bookId } });
            await tx.exerciseInstances.update({ where: { id: beforeUpdateExercise.exercise_instance_id }, data: { state: { progress: "retained" } } });
            const beforeUpdateCount = await tx.instBooks.count();
            const updated = await request(
              `/api/inst_books/${bookId}/import`,
              instructor
            );
            assert.equal(updated.status, 200);
            assert.equal(await tx.instBooks.count(), beforeUpdateCount, "Updating must not create a new book");
            const progress = await tx.exerciseInstances.findUniqueOrThrow({ where: { id: beforeUpdateExercise.exercise_instance_id } });
            assert.deepEqual(progress.state, { progress: "retained" });
            const updatedAuthoring = await (await fetch(configPath, { headers: instructor })).json();
            assert.equal(updatedAuthoring.data.chapters["API Chapter"]["ApiTest/Module"].sections["API Section"].apiPRO.exer_options["JXOP-feedback"], "continuous");
            const storedExercise = await tx.instBookSectionExercises.findFirstOrThrow({ where: { inst_book_id: bookId, options: { not: null } } });
            assert.equal(JSON.parse(storedExercise.options!)["JXOP-code"], "none");
            const updatedBody = await updated.json();
            assert.equal(updatedBody.data.instBookId, bookId);
            assert.deepEqual(updatedBody.data.counts, {
              chapters: 1,
              modules: 1,
              sections: 1,
              exercises: 2,
            });
            assert.equal(
              await tx.instBookSectionExercises.count({
                where: { inst_book_id: bookId },
              }),
              2
            );

            const chapter = await tx.instChapters.findFirstOrThrow({ where: { inst_book_id: bookId } });
            const module = await tx.instChapterModules.findFirstOrThrow({ where: { inst_chapter_id: chapter.id } });
            await tx.instChapters.update({ where: { id: chapter.id }, data: { lms_chapter_id: 123, lms_assignment_group_id: 456 } });
            await tx.instChapterModules.update({ where: { id: module.id }, data: { lms_assignment_id: 789, lms_module_item_id: 987, due_dates: new Date() } });
            await tx.instBooks.update({ where: { id: bookId }, data: { book_type: 1, last_compiled: new Date() } });
            const exercises = await tx.instBookSectionExercises.findMany({ where: { inst_book_id: bookId } });
            await tx.exerciseInstances.update({ where: { id: exercises[0].exercise_instance_id }, data: { state: { old: true } } });
            const clonePath = `/api/admin/books/${bookId}/clone`;
            assert.equal((await request(clonePath)).status, 401);
            assert.equal((await request(clonePath, instructor, {})).status, 403);
            assert.equal((await request(clonePath, { Cookie: admin.Cookie }, {})).status, 403);
            assert.equal((await request(clonePath, admin, { user_id: owner.id })).status, 400);
            const clonedResponse = await request(clonePath, admin, {});
            assert.equal(clonedResponse.status, 201);
            const clonedId = (await clonedResponse.json()).data.id;
            assert.notEqual(clonedId, bookId);
            const clone = await tx.instBooks.findUniqueOrThrow({ where: { id: clonedId } });
            const adminUser = await tx.users.findUniqueOrThrow({ where: { email: "seed-academic-admin@example.com" } });
            assert.equal(clone.user_id, adminUser.id);
            assert.equal(clone.title, book.title);
            const sourceAfterUpdate = await tx.instBooks.findUniqueOrThrow({ where: { id: bookId } });
            assert.equal(clone.options, sourceAfterUpdate.options);
            assert.equal(clone.course_offering_id, null); assert.equal(clone.template, false);
            assert.equal(clone.book_type, null); assert.equal(clone.last_compiled, null);
            const clonedChapter = await tx.instChapters.findFirstOrThrow({ where: { inst_book_id: clonedId } });
            assert.notEqual(clonedChapter.id, chapter.id); assert.equal(clonedChapter.name, chapter.name);
            assert.equal(clonedChapter.lms_chapter_id, null); assert.equal(clonedChapter.lms_assignment_group_id, null);
            const clonedModule = await tx.instChapterModules.findFirstOrThrow({ where: { inst_chapter_id: clonedChapter.id } });
            assert.equal(clonedModule.inst_module_id, module.inst_module_id);
            assert.equal(clonedModule.lms_assignment_id, null); assert.equal(clonedModule.lms_module_item_id, null);
            assert.equal(clonedModule.due_dates, null);
            const clonedExercises = await tx.instBookSectionExercises.findMany({ where: { inst_book_id: clonedId }, include: { exercise_instance: true } });
            assert.equal(clonedExercises.length, exercises.length);
            for (const exercise of clonedExercises) {
              assert.ok(!exercises.some((old: any) => old.exercise_instance_id === exercise.exercise_instance_id));
              assert.equal(exercise.exercise_instance.state, null);
            }
            assert.equal((await tx.instChapters.findUniqueOrThrow({ where: { id: chapter.id } })).lms_chapter_id, 123);
            assert.equal((await request("/api/admin/books/2147483647/clone", admin, {})).status, 404);
            const reusable = await (await fetch(configPath, { headers: instructor })).json();
            const reusableModule = reusable.data.chapters["API Chapter"]["ApiTest/Module"];
            assert.ok(!("due_dates" in reusableModule));
            assert.ok(!("lms_assignment_id" in reusableModule));
            assert.equal(reusableModule.sections["API Section"].apiPRO.points, 2);
            assert.equal(reusableModule.sections["API Section"].apiPRO.threshold, .9);
            throw sentinel;
          },
          { timeout: 30000 }
        ),
        (error: unknown) => error === sentinel
      );
      assert.equal(await prisma.instBooks.count(), before);
    } finally {
      prisma.$transaction = transaction;
      prisma.instBooks.findUnique = findUnique;
      prisma.instBooks.findFirst = findFirst;
      prisma.instBooks.findMany = findMany;
    }
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    if (previousShared === undefined) delete process.env.OPENDSA_SHARED_DIR;
    else process.env.OPENDSA_SHARED_DIR = previousShared;
    if (previousSimple === undefined) delete process.env.SIMPLE2FULL_API_LINK;
    else process.env.SIMPLE2FULL_API_LINK = previousSimple;
    await rm(sharedDir, { recursive: true, force: true });
    if (previousInternal === undefined) delete process.env.OPENDSA_INTERNAL_URL;
    else process.env.OPENDSA_INTERNAL_URL = previousInternal;
    await prisma.$disconnect();
  }
});
