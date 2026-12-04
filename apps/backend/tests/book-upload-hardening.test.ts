import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app } from "../src/app";
import { prisma } from "../src/db";
import { persistBookConfig } from "../src/services/import-book-config";
import { randomUUID } from "node:crypto";
import { signInForTest } from "./auth-client";

const config = () => ({ title: "Upload hardening", desc: "Retained description", lang: "en", chapters: { Chapter: { "Hardening/Module": { sections: { Section: { hardeningPRO: { points: 1, required: true, threshold: .9 } } } } } } });
test("malformed and structurally invalid uploads fail without partial creates or updates; valid retry succeeds", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "opendsa-upload-hardening-"));
  const oldShared = process.env.OPENDSA_SHARED_DIR, oldApi = process.env.SIMPLE2FULL_API_LINK;
  process.env.OPENDSA_SHARED_DIR = directory; process.env.SIMPLE2FULL_API_LINK = "http://upload-compiler.test/expand";
  const originalBookLookup = prisma.instBooks.findUnique;
  const originalTransaction = prisma.$transaction, originalFetch = globalThis.fetch;
  let compilerCalls = 0;
  globalThis.fetch = (async (url: any, init?: RequestInit) => {
    if (String(url) !== process.env.SIMPLE2FULL_API_LINK) return originalFetch(url, init);
    compilerCalls++;
    const form = new URLSearchParams(String(init?.body));
    const input = await readFile(path.join(directory, form.get("input_path")!), "utf8");
    await writeFile(path.join(directory, form.get("output_path")!), input);
    return Response.json({ ok: true, message: 0 });
  }) as typeof fetch;
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const rollback = new Error("rollback upload hardening fixtures");
  try {
    const headers = await signInForTest(base);
    const me = await (await fetch(base + "/api/auth/me", { headers })).json();
    const rawCases: [string, string, number][] = [
      ["trailing comma", '{"config":{"title":"Bad",}}', 400],
      ["truncated JSON", '{"config":', 400],
      ["HTML renamed JSON", '<html>not JSON</html>', 400],
      ["comments", '{/*comment*/"config":{}}', 400],
      ["unquoted property", '{config:{}}', 400],
      ["empty file", '', 400],
      ["array request", '[]', 400],
      ["null request", 'null', 400],
      ["non-finite number", '{"config":{"title":"Bad","chapters":{},"custom":1e400}}', 400],
      ["prototype key", '{"config":{"title":"Bad","chapters":{},"__proto__":{"polluted":true}}}', 400],
      ["constructor key", '{"config":{"title":"Bad","chapters":{},"custom":{"constructor":{"prototype":{"polluted":true}}}}}', 400],
      ["oversized JSON", JSON.stringify({ config: { ...config(), custom: "x".repeat(10 * 1024 * 1024) } }), 413],
    ];
    const invalidConfigs: [string, unknown][] = [
      ["missing config", undefined], ["config string", "not an object"], ["config array", []], ["config null", null],
      ["missing title", { chapters: {} }], ["numeric title", { title: 42, chapters: {} }],
      ["long title", { title: "x".repeat(51), chapters: {} }],
      ["chapters array", { title: "Bad", chapters: [] }], ["null chapter", { title: "Bad", chapters: { Chapter: null } }],
      ["array module", { title: "Bad", chapters: { Chapter: { "Hardening/Module": [] } } }],
      ["traversal module", { title: "Bad", chapters: { Chapter: { "../outside": {} } } }],
      ["long chapter", { title: "Bad", chapters: { ["x".repeat(101)]: {} } }],
      ["array sections", { title: "Bad", chapters: { Chapter: { "Hardening/Module": { sections: [] } } } }],
      ["description object", { ...config(), desc: {} }], ["bad language", { ...config(), lang: "../../outside" }],
      ["bad global options", { ...config(), glob_pe_options: [] }],
      ["excessive values", { ...config(), custom: new Array(100001).fill(0) }],
      ["bad points type", { ...config(), glob_pe_options: { points: "lots" } }],
      ["negative points", { ...config(), glob_pe_options: { points: -1 } }],
      ["points overflow", { ...config(), glob_pe_options: { points: 1000 } }],
      ["bad required type", { ...config(), glob_pe_options: { required: "yes" } }],
    ];
    let deep: any = {};
    for (let i = 0; i < 80; i++) deep = { child: deep };
    invalidConfigs.push(["excessive nesting", { ...config(), custom: deep }]);
    for (const [name, value] of invalidConfigs) rawCases.push([name, JSON.stringify({ config: value }), 400]);
    await assert.rejects(originalTransaction.call(prisma, async tx => {
      prisma.$transaction = (async (callback: any) => callback(tx)) as typeof originalTransaction;
      const target = await tx.instBooks.create({ data: { title: "Original untouched book", desc: "Original", options: "{}", user_id: me.user.id } });
      prisma.instBooks.findUnique = tx.instBooks.findUnique.bind(tx.instBooks);
      const tables = ["instBooks", "instChapters", "instChapterModules", "instSections", "instBookSectionExercises", "exerciseInstances", "instModules", "instExercises"] as const;
      const snapshot = async () => ({ counts: await Promise.all(tables.map(name => tx[name].count())), target: await tx.instBooks.findUnique({ where: { id: target.id } }) });
      const initial = await snapshot();
      const violations: string[] = [];
      for (const endpoint of ["/api/inst_books/import", `/api/inst_books/${target.id}/import`]) {
        for (const [name, raw, expected] of rawCases) {
          const response = await fetch(base + endpoint, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: raw });
          const body = await response.json();
          if (response.status !== expected) violations.push(`${name}: expected ${expected}, got ${response.status}`);
          if (typeof body.error !== "string") violations.push(`${name}: missing readable error`);
        }
      }
      assert.deepEqual(violations, []);
      assert.deepEqual(await snapshot(), initial, "Rejected uploads must leave all records unchanged");
      assert.equal(compilerCalls, 0, "Invalid input should be rejected before compiler calls");
      assert.equal(({} as any).polluted, undefined);
      assert.deepEqual(await readdir(path.join(directory, "config/temp")).catch(() => []), []);
      for (const [endpoint, expected] of [["/api/inst_books/import", 201], [`/api/inst_books/${target.id}/import`, 200]] as const) {
        const response = await fetch(base + endpoint, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ config: config() }) });
        assert.equal(response.status, expected, JSON.stringify(await response.json()));
      }
      assert.equal((await fetch(base + "/api/health")).status, 200);
      throw rollback;
    }, { timeout: 120000 }), error => error === rollback);
  } finally {
    prisma.instBooks.findUnique = originalBookLookup;
    prisma.$transaction = originalTransaction; globalThis.fetch = originalFetch;
    if (oldShared === undefined) delete process.env.OPENDSA_SHARED_DIR; else process.env.OPENDSA_SHARED_DIR = oldShared;
    if (oldApi === undefined) delete process.env.SIMPLE2FULL_API_LINK; else process.env.SIMPLE2FULL_API_LINK = oldApi;
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

test("late invalid section data rolls back book and hierarchy writes", async () => {
  const original = prisma.$transaction;
  const tables = ["instBooks", "instChapters", "instChapterModules", "instSections", "instModules"] as const;
  const snapshot = () => Promise.all(tables.map(name => prisma[name].count()));
  try {
    for (const update of [false, true]) {
      const before = await snapshot();
      await assert.rejects(original.call(prisma, async tx => {
        prisma.$transaction = (async (callback: any) => callback(tx)) as typeof original;
        const owner = await tx.users.findFirstOrThrow();
        const book = update ? await tx.instBooks.create({ data: { title: "Untouched original", user_id: owner.id } }) : null;
        const input = config();
        input.chapters = { Chapter: { ["Hardening/" + randomUUID()]: { sections: { Section: { ...input.chapters.Chapter["Hardening/Module"].sections.Section, soft_deadline: "not-a-date" } } } } } as any;
        await persistBookConfig(input, { userId: owner.id, ...(book ? { instBookId: book.id } : {}) });
      }, { timeout: 30000 }), /not a valid date/);
      prisma.$transaction = original;
      assert.deepEqual(await snapshot(), before);
    }
  } finally { prisma.$transaction = original; }
});
