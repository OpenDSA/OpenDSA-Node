import { requireAuthentication } from "../auth";
import { Router } from "express";
import { browseCourses } from "../services/browse-courses";
import { AdminRecordError } from "../services/admin-records";

export const browseCoursesRouter = Router();
browseCoursesRouter.get("/browse-courses", requireAuthentication, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const allowed = ["term_id", "organization_id", "page"];
  if (Object.entries(req.query).some(([key, value]) => !allowed.includes(key) || typeof value !== "string" || !/^[1-9]\d*$/.test(value) || Number(value) > (key === "page" ? 1000000 : 2147483647))) {
    res.status(400).json({ error: "Invalid course browsing filters." }); return;
  }
  try {
    res.json({ data: await browseCourses(req.query.term_id ? Number(req.query.term_id) : undefined,
      req.query.organization_id ? Number(req.query.organization_id) : undefined, req.query.page ? Number(req.query.page) : 1) });
  } catch (error) {
    if (error instanceof AdminRecordError) { res.status(error.status).json({ error: error.message }); return; }
    res.status(500).json({ error: "Unable to load courses. Please retry." });
  }
});
