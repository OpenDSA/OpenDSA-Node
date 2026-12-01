import { requireAuthentication, requireCsrf, requireInstructor } from "../auth";
import { Router, type Response } from "express";
import { prisma } from "../db";
import { loadModuleTree } from "../services/book-module";
import { authoringBookConfig } from "../services/book-builder";
import { instBookFullInclude } from "../course_creation/types";
import { getCompileConfig } from "../course_creation/config";
import { BookConfigError, importBookConfig } from "../services/import-book-config";
import { Simple2FullError } from "../course_creation/compile-config";

export const instBooksRouter = Router();

// Read-only authoring endpoints; saving uses the existing import API.
instBooksRouter.get("/book-builder/references", requireAuthentication, requireInstructor, async (req, res) => {
  const name = req.query.name;
  if (Object.keys(req.query).some(key => key !== "name") || name !== undefined &&
      (typeof name !== "string" || name.length > 255 || !/^[A-Za-z0-9_ .-]+\.json$/.test(name) || name.startsWith(".") || name.includes("_generated"))) {
    res.status(400).json({ error: "Invalid reference configuration name." }); return;
  }
  res.set("Cache-Control", "no-store");
  try {
    const url = new URL("/api/book-references/", getCompileConfig().openDsaInternalUrl);
    if (typeof name === "string") url.searchParams.set("name", name);
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) { res.status([400, 404].includes(response.status) ? response.status : 503).json({ error: "Unable to load reference configuration." }); return; }
    const data = await response.json();
    res.json({ data });
  } catch { res.status(503).json({ error: "Reference configurations are unavailable. Check the content service." }); }
});

instBooksRouter.get("/book-builder/module", requireAuthentication, requireInstructor, async (req, res) => {
  const { lang = "en", path } = req.query;
  if (typeof lang !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(lang) ||
      typeof path !== "string" || path.length > 255 || !/^[A-Za-z0-9_ -]+(?:\/[A-Za-z0-9_ -]+)?$/.test(path) ||
      Object.keys(req.query).some(key => !["lang", "path"].includes(key))) {
    res.status(400).json({ error: "Invalid module path or language." }); return;
  }
  res.set("Cache-Control", "no-store");
  try { res.json({ data: await loadModuleTree(lang, path, req.user!.id) }); }
  catch (error) { sendImportError(res, error); }
});

instBooksRouter.get("/book-builder/settings", requireAuthentication, requireInstructor, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  const learningTools = await prisma.learningTools.findMany({ select: { name: true }, orderBy: { name: "asc" } });
  res.json({ data: { learningTools } });
});
instBooksRouter.get("/book-builder/catalog", requireAuthentication, requireInstructor, async (req, res) => {
  const lang = req.query.lang ?? "en";
  if (typeof lang !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(lang) || Object.keys(req.query).some(key => key !== "lang")) {
    res.status(400).json({ error: "Invalid book language." }); return;
  }
  try {
    const url = new URL("/api/book-catalog/", getCompileConfig().openDsaInternalUrl);
    url.searchParams.set("lang", lang);
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) { res.status(response.status === 400 ? 400 : 503).json({ error: response.status === 400 ? "Unknown book language." : "The OpenDSA module catalog is unavailable." }); return; }
    const data = await response.json() as { languages?: unknown; modules?: unknown };
    if (!Array.isArray(data?.languages) || !Array.isArray(data?.modules)) throw new Error("Invalid catalog.");
    res.json({ data });
  } catch { res.status(503).json({ error: "The OpenDSA module catalog is unavailable. Check the content service." }); }
});
instBooksRouter.get("/book-builder/books", requireAuthentication, requireInstructor, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const data = await prisma.instBooks.findMany({ where: { user_id: req.user!.id }, orderBy: [{ title: "asc" }, { id: "asc" }],
    select: { id: true, title: true, template: true, created_at: true, course_offering: { select: { label: true } } } });
  res.json({ data });
});
instBooksRouter.get("/book-builder/books/:id/config", requireAuthentication, requireInstructor, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!/^[1-9]\d*$/.test(String(req.params.id)) || Number(req.params.id) > 2147483647) {
    res.status(400).json({ error: "Invalid book ID." }); return;
  }
  const book = await prisma.instBooks.findFirst({ where: { id: Number(req.params.id),
    ...(req.user!.global_role.can_manage_all_courses ? {} : { user_id: req.user!.id }) }, include: instBookFullInclude });
  if (!book) { res.status(404).json({ error: "Book not found." }); return; }
  res.json({ data: authoringBookConfig(book) });
});

function sendImportError(res: Response, error: unknown) {
  if (error instanceof BookConfigError || error instanceof Simple2FullError) {
    res.status(error.status).json({ error: error.message });
    return;
  }

  console.error("[book import]", error);
  const message = error instanceof Error ? error.message : String(error);
  res.status(500).json({ error: message });
}

function readConfig(req: { body?: unknown }): unknown {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BookConfigError(400, "A JSON object with a config field is required.");
  }
  if (!("config" in body)) {
    throw new BookConfigError(400, "The request body must contain a config object.");
  }
  return (body as { config: unknown }).config;
}

instBooksRouter.post(
  "/inst_books/import",
  requireAuthentication,
  requireCsrf,
  requireInstructor,
  async (req, res) => {
    try {
      const config = readConfig(req);
      const settings = getCompileConfig();
      const result = await importBookConfig(config, {
        userId: req.user!.id,
        openDsaSharedDir: settings.openDsaSharedDir,
        simple2fullApiLink: settings.simple2fullApiLink,
        timeoutMs: settings.timeoutMs,
      });

      res.status(201).json({ data: result });
    } catch (error) {
      sendImportError(res, error);
    }
  }
);

instBooksRouter.post(
  "/inst_books/:id/import",
  requireAuthentication,
  requireCsrf,
  requireInstructor,
  async (req, res) => {
    try {
      const instBookId = Number(req.params.id);
      if (
        !Number.isInteger(instBookId) ||
        instBookId <= 0 ||
        instBookId > 2147483647
      ) {
        res.status(400).json({ error: "Invalid book ID." });
        return;
      }

      const book = await prisma.instBooks.findUnique({
        where: { id: instBookId },
        select: { id: true, user_id: true },
      });
      if (!book) {
        res.status(404).json({ error: "Book not found." });
        return;
      }
      if (
        book.user_id !== req.user!.id &&
        !req.user!.global_role.can_manage_all_courses
      ) {
        res.status(403).json({ error: "You cannot update this book." });
        return;
      }

      const config = readConfig(req);
      const settings = getCompileConfig();
      const result = await importBookConfig(config, {
        userId: req.user!.id,
        instBookId,
        openDsaSharedDir: settings.openDsaSharedDir,
        simple2fullApiLink: settings.simple2fullApiLink,
        timeoutMs: settings.timeoutMs,
      });

      res.status(200).json({ data: result });
    } catch (error) {
      sendImportError(res, error);
    }
  }
);
