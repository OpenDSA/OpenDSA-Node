import { browseCoursesRouter } from "./browse-courses";
import { authRouter } from "../auth";
import { Router } from "express";
import { prisma } from "../db";
import { generateCourseRouter } from "../course_creation";

import { courseOfferingsRouter } from "./course-offerings";
import { courseOptionsRouter } from "./course-options";
import { instBooksRouter } from "./inst-books";
import { profileRouter } from "./profile";
import { lmsAccessesRouter } from "./lms-accesses";
import { adminRouter } from "./admin";
import { ltiRouter } from "../lti/router";

export const apiRouter = Router();


apiRouter.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "backend" });
});

apiRouter.get("/health/db", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", service: "database" });
  } catch (err) {
    res.status(500).json({ status: "error", service: "database" });
  }
});


apiRouter.use("/auth", authRouter);
apiRouter.use("/profile", profileRouter);
apiRouter.use("/admin/lms-accesses", lmsAccessesRouter);
apiRouter.use("/admin", adminRouter);

// Add router files for each endpoint group here.
apiRouter.use(browseCoursesRouter);
apiRouter.use(courseOptionsRouter);
apiRouter.use(courseOfferingsRouter);
apiRouter.use(instBooksRouter);
apiRouter.use(generateCourseRouter);
apiRouter.use(ltiRouter);
