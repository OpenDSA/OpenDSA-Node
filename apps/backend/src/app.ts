import express, { Request, Response, NextFunction } from "express";
import { authSession, initializePassport, restoreUser } from "./auth";
import { apiRouter } from "./routes";
import { odsaRouter } from "./routes/odsa";
import { externalToolRouter } from "./lti/external-tools";
import { lti13Router } from "./lti/provider";
import { trustProxyHops } from "./auth/sessions";

export const app = express();
// Only enable when the last trusted proxy overwrites forwarded headers.
app.set("trust proxy", trustProxyHops);

// Express and core library setup
// Book configs can be several MB when pasted/uploaded in full.
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
// CodeWorkout/IMS Basic Outcomes callbacks are XML, not JSON.
app.use(express.text({ type: ["application/xml", "text/xml"], limit: "1mb" }));

app.use(authSession);
app.use(initializePassport);
app.use(restoreUser);

// API routes
app.use("/api", apiRouter);

// LTI 1.3 (ltijs): /api/lti13/login_initiations, /api/lti13/launches,
// /api/lti13/keys, plus the /api/lti13/session debug route.
app.use(lti13Router);

// External learning tools (CodeWorkout): launch form + inbound outcomes.
app.use("/api", externalToolRouter);

// OpenDSA's client posts to root /odsa_* paths, matching the Rails app.
app.use(odsaRouter);


// Basic universal error handler middleware

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  // Do not log request/parser errors: they may contain submitted credentials.
  const status = "status" in err && typeof err.status === "number" ? err.status : 500;
  res.status(status).json({
    error: status === 400 ? "Invalid request body." : status === 413 ? "The request exceeds the 10 MB size limit." : "Internal Server Error",
  });
});
