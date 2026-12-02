import { requireAuthentication } from "../auth";
import { prisma } from "../db";
import { Request, Response, Router } from "express";
import { courseOptions } from "../services/course-options";

export const courseOptionsRouter = Router();

// Only expose explicit dropdown fields; database errors must not leak credentials.
function readOptions(load: (req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      res.json({ data: await load(req) });
    } catch {
      res.status(500).json({ error: "Unable to load course offering options." });
    }
  };
}

courseOptionsRouter.get("/organizations", readOptions(() => courseOptions.organizations()));
courseOptionsRouter.get("/terms", readOptions(() => courseOptions.terms()));
courseOptionsRouter.get("/book-instances", readOptions(() => courseOptions.bookInstances()));
courseOptionsRouter.get("/lms-instances", readOptions(() => courseOptions.lmsInstances()));
courseOptionsRouter.get("/courses", (req, res, next) => {
  if (Object.keys(req.query).some(key => key !== "organization_id")) {
    res.status(400).json({ error: "Only the organization_id query parameter is supported." });
    return;
  }
  const value = req.query.organization_id;
  if (value !== undefined && (
    typeof value !== "string" || !/^[1-9]\d*$/.test(value) ||
    !Number.isSafeInteger(Number(value)) || Number(value) > 2147483647
  )) {
    res.status(400).json({ error: "organization_id must be a positive 32-bit integer." });
    return;
  }
  next();
}, readOptions(req => courseOptions.courses(
  req.query.organization_id === undefined ? undefined : Number(req.query.organization_id),
)));

// Return only the signed-in user’s saved token; never accept another user ID.
courseOptionsRouter.get("/lms-instances/:id/token-status", requireAuthentication, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const value = String(req.params.id);
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647 || Object.keys(req.query).length) {
    res.status(400).json({ error: "Invalid LMS instance ID or query parameters." }); return;
  }
  try {
    const access = await prisma.lmsAccesses.findUnique({
      where: { lms_instance_id_user_id: { lms_instance_id: Number(value), user_id: req.user!.id } },
      select: { access_token: true },
    });
    const token = access?.access_token && access.access_token !== "seed-canvas-api-key" ? access.access_token : null;
    res.json({ data: { available: token !== null, access_token: token } });
  } catch { res.status(500).json({ error: "Unable to check saved LMS access token." }); }
});
