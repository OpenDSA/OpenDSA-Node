import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import OAuth from "oauth-1.0a";
import { prisma } from "../db";
import { getCompileConfig } from "../course_creation/config";
import { applyExternalExerciseScore } from "./exercise-progress";
import { sendModuleScore } from "./grade-passback";
import { resolveLaunchSession } from "./launch-session";


/**
 * LTI 1.1 Consumer logic to recieve outcomeResponses from embedded tools and pass them
 * through as exercise scores
 */


/**
 * AI ASSISTED
 * Developed iteratively over an agentic context using DeepSeekV4.1-Flash
 * AI written code modified, adjusted, and reviewed throughout
 */

export const externalToolRouter = Router();

const hashFunction = (baseString: string, key: string) =>
  crypto.createHmac("sha1", key).update(baseString).digest("base64");

function oauthClient(key: string, secret: string): OAuth {
  return new OAuth({
    consumer: { key, secret },
    signature_method: "HMAC-SHA1",
    hash_function: hashFunction,
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Mirrors Rails behavior
function hiddenForm(fields: Record<string, string>, action: string): string {
  const inputs = Object.entries(fields)
    .map(([name, value]) =>
      `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`
    )
    .join("");
  return `<!doctype html>
<html>
<body>
<form id="lti-launch" method="POST" action="${escapeHtml(action)}">${inputs}</form>
<script>document.getElementById("lti-launch").submit();</script>
</body>
</html>`;
}

function parseOAuthHeader(req: Request): Record<string, string> | null {
  const header = req.header("authorization");
  if (!header || !/^OAuth\s/i.test(header)) return null;
  const values: Record<string, string> = {};
  const re = /([A-Za-z0-9_]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(header)) !== null) {
    values[match[1]] = decodeURIComponent(match[2]);
  }
  return values;
}

function xmlValue(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? match[1].trim() : null;
}

function stripNamespaces(xml: string): string {
  return xml.replace(/<(\/?)[A-Za-z0-9_.-]+:/g, "<$1");
}

function outcomeResponse(args: {
  operation: "readResult" | "replaceResult" | "deleteResult";
  messageId: string;
  codeMajor: "success" | "failure" | "unsupported";
  description: string;
  score?: number;
}): string {
  const body = args.operation === "readResult"
    ? `<readResultResponse><result><resultScore><language>en</language><textString>${args.score ?? 0}</textString></resultScore></result></readResultResponse>`
    : args.operation === "replaceResult"
      ? "<replaceResultResponse/>"
      : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<imsx_POXEnvelopeResponse xmlns="http://www.imsglobal.org/services/ltiv1p1/xsd/imsoms_v1p0">
  <imsx_POXHeader>
    <imsx_POXResponseHeaderInfo>
      <imsx_version>V1.0</imsx_version>
      <imsx_messageIdentifier>${escapeXml(args.messageId)}</imsx_messageIdentifier>
      <imsx_statusInfo>
        <imsx_codeMajor>${args.codeMajor}</imsx_codeMajor>
        <imsx_severity>status</imsx_severity>
        <imsx_description>${escapeXml(args.description)}</imsx_description>
        <imsx_messageRefIdentifier>${escapeXml(args.messageId)}</imsx_messageRefIdentifier>
        <imsx_operationRefIdentifier>${args.operation}</imsx_operationRefIdentifier>
      </imsx_statusInfo>
    </imsx_POXResponseHeaderInfo>
  </imsx_POXHeader>
  <imsx_POXBody>${body}</imsx_POXBody>
</imsx_POXEnvelopeResponse>`;
}

/**
 * Launch a section's external learning tool as an LTI 1.1 tool consumer.
 *
 * The compiled book points learning-tool sections at
 * /api/lti/launch_extrtool/<inst_book_section_exercise.id>.
 */
externalToolRouter.get("/lti/launch_extrtool/:exerciseId", async (req, res) => {
  const session = await resolveLaunchSession(req);
  if (!session || !session.instBookId || !session.courseOfferingId) {
    res.status(401).json({ error: "LTI launch session is missing or expired." });
    return;
  }

  const exerciseId = Number(req.params.exerciseId);
  if (!Number.isSafeInteger(exerciseId) || exerciseId <= 0) {
    res.status(400).json({ error: "Invalid exercise id." });
    return;
  }

  const sectionExercise = await prisma.instBookSectionExercises.findUnique({
    where: { id: exerciseId },
    include: { inst_exercise: true, inst_section: true },
  });
  if (
    !sectionExercise ||
    sectionExercise.inst_book_id !== session.instBookId ||
    !sectionExercise.inst_exercise
  ) {
    res.status(404).json({ error: "Exercise not found." });
    return;
  }

  const toolName =
    sectionExercise.inst_section.learning_tool ??
    sectionExercise.inst_exercise.learning_tool;
  if (!toolName) {
    res.status(400).json({ error: "Exercise has no learning tool." });
    return;
  }

  const [tool, offering, user, enrollment] = await Promise.all([
    prisma.learningTools.findUnique({ where: { name: toolName } }),
    prisma.courseOfferings.findUnique({
      where: { id: session.courseOfferingId },
      include: { course: true, term: true },
    }),
    prisma.users.findUnique({ where: { id: session.userId } }),
    prisma.courseEnrollments.findUnique({
      where: {
        user_id_course_offering_id: {
          user_id: session.userId,
          course_offering_id: session.courseOfferingId,
        },
      },
      include: { course_role: true },
    }),
  ]);

  if (!tool) {
    res.status(500).json({ error: `Learning tool "${toolName}" is not configured.` });
    return;
  }
  if (!offering || !user || !enrollment) {
    res.status(403).json({ error: "You are not enrolled in this course offering." });
    return;
  }

  const config = getCompileConfig();
  const origin = config.publicOrigin.replace(/\/+$/, "");
  const isInstructor =
    enrollment.course_role.can_manage_course ||
    enrollment.course_role.can_grade_submissions;
  const resourceLinkId = String(sectionExercise.id);
  // Rails currently uses the plain "<user id>_<exercise id>" value here.
  // This is a future security improvement: replace it with a signed opaque
  // token so an external tool cannot forge another user's sourcedid.
  const sourcedId = `${session.userId}_${sectionExercise.id}`;
  const workoutId =
    typeof req.query.workoutId === "string"
      ? req.query.workoutId
      : typeof req.query.workout_id === "string"
        ? req.query.workout_id
        : "";

  const params: Record<string, string> = {
    lti_message_type: "basic-lti-launch-request",
    lti_version: "LTI-1p0",
    resource_link_id: resourceLinkId,
    resource_link_title: sectionExercise.inst_exercise.short_name,
    tool_consumer_info_product_family_code: "opendsa",
    launch_presentation_document_target: "iframe",
    user_id: String(session.userId),
    roles: isInstructor ? "Instructor" : "Learner",
    context_id: String(offering.id),
    context_title: offering.course.name,
    context_label: offering.course.number,
    lis_outcome_service_url: `${origin}/api/lti/outcomes`,
    ext_lti_assignment_id: resourceLinkId,
    custom_course_name: offering.course.name,
    custom_course_number: offering.course.number,
    custom_label: offering.label,
    custom_term: offering.term.slug,
  };
  if (user.first_name) params.lis_person_name_given = user.first_name;
  if (user.last_name) params.lis_person_name_family = user.last_name;
  if (user.email) params.lis_person_contact_email_primary = user.email;
  if (!isInstructor) params.lis_result_sourcedid = sourcedId;
  if (workoutId) params.custom_gym_workout_id = workoutId;

  const oauth = oauthClient(tool.key, tool.secret);
  const auth = oauth.authorize({
    url: tool.launch_url,
    method: "POST",
    data: params,
  });

  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(
    hiddenForm(
      Object.fromEntries(
        Object.entries({ ...params, ...auth }).map(([key, value]) => [
          key,
          String(value),
        ])
      ),
      tool.launch_url
    )
  );
});

/**
 * Receive CodeWorkout-style LTI 1.1 Basic Outcomes POX callbacks.
 * On replaceResult, update OpenDSA progress and then forward the module score
 * to Canvas using the existing 1.1/1.3 passback service.
 */
externalToolRouter.post("/lti/outcomes", async (req, res) => {
  const rawBody = typeof req.body === "string" ? req.body : "";
  const oauthParams = parseOAuthHeader(req);
  if (!oauthParams?.oauth_consumer_key) {
    res.status(401).type("application/xml").send(
      outcomeResponse({
        operation: "replaceResult",
        messageId: "unknown",
        codeMajor: "failure",
        description: "Missing OAuth consumer key",
      })
    );
    return;
  }

  const tool = await prisma.learningTools.findFirst({
    where: { key: oauthParams.oauth_consumer_key },
  });
  if (!tool) {
    res.status(401).type("application/xml").send(
      outcomeResponse({
        operation: "replaceResult",
        messageId: "unknown",
        codeMajor: "failure",
        description: "Unknown OAuth consumer key",
      })
    );
    return;
  }

  const config = getCompileConfig();
  const url = `${config.publicOrigin.replace(/\/+$/, "")}${req.originalUrl}`;
  const expectedBodyHash = oauthParams.oauth_body_hash;
  if (expectedBodyHash) {
    const actualBodyHash = crypto.createHash("sha1").update(rawBody).digest("base64");
    if (actualBodyHash !== expectedBodyHash) {
      res.status(401).type("application/xml").send(
        outcomeResponse({
          operation: "replaceResult",
          messageId: "unknown",
          codeMajor: "failure",
          description: "OAuth body hash does not match",
        })
      );
      return;
    }
  }

  const oauthData = { ...oauthParams };
  delete oauthData.oauth_signature;
  delete oauthData.realm;
  const expectedSignature = oauthClient(tool.key, tool.secret).getSignature(
    { url, method: "POST" },
    undefined,
    oauthData as never
  );
  if (expectedSignature !== oauthParams.oauth_signature) {
    console.warn("[lti] external tool OAuth signature mismatch", {
      url,
      parameterKeys: Object.keys(oauthData),
    });
    res.status(401).type("application/xml").send(
      outcomeResponse({
        operation: "replaceResult",
        messageId: "unknown",
        codeMajor: "failure",
        description: "Invalid OAuth signature",
      })
    );
    return;
  }

  const xml = stripNamespaces(rawBody);
  const operationMatch = xml.match(/<(readResultRequest|replaceResultRequest|deleteResultRequest)\b/i);
  const operation = operationMatch?.[1] as
    | "readResultRequest"
    | "replaceResultRequest"
    | "deleteResultRequest"
    | undefined;
  const messageId = xmlValue(xml, "imsx_messageIdentifier") ?? "unknown";
  const sourcedId = xmlValue(xml, "sourcedId");
  if (!operation || !sourcedId) {
    res.status(400).type("application/xml").send(
      outcomeResponse({
        operation: "replaceResult",
        messageId,
        codeMajor: "failure",
        description: "Malformed outcome request",
      })
    );
    return;
  }

  const operationName = operation.replace("Request", "") as
    | "readResult"
    | "replaceResult"
    | "deleteResult";
  if (operationName === "deleteResult") {
    res.type("application/xml").send(
      outcomeResponse({
        operation: "deleteResult",
        messageId,
        codeMajor: "unsupported",
        description: "deleteResult is not supported",
      })
    );
    return;
  }

  // Rails currently uses "<user id>_<exercise id>". A future hardening pass
  // should replace this with a signed opaque token.
  const [userIdText, exerciseIdText] = sourcedId.split("_");
  const userId = Number(userIdText);
  const exerciseId = Number(exerciseIdText);
  if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(exerciseId)) {
    res.type("application/xml").send(
      outcomeResponse({
        operation: operationName,
        messageId,
        codeMajor: "failure",
        description: "Invalid sourcedid",
      })
    );
    return;
  }

  const sectionExercise = await prisma.instBookSectionExercises.findUnique({
    where: { id: exerciseId },
    include: {
      inst_section: true,
      inst_book: {
        include: {
          course_offering: { select: { lms_instance_id: true } },
        },
      },
    },
  });
  if (!sectionExercise) {
    res.type("application/xml").send(
      outcomeResponse({
        operation: operationName,
        messageId,
        codeMajor: "failure",
        description: "Exercise not found",
      })
    );
    return;
  }

  const existingProgress = sectionExercise.exercise_instance_id
    ? await prisma.odsaExerciseProgresses.findFirst({
        where: {
          user_id: userId,
          exercise_instance_id: sectionExercise.exercise_instance_id,
        },
      })
    : null;

  if (operationName === "readResult") {
    res.type("application/xml").send(
      outcomeResponse({
        operation: "readResult",
        messageId,
        codeMajor: "success",
        description: "Score read",
        score: existingProgress ? existingProgress.highest_score / 100 : 0,
      })
    );
    return;
  }

  const scoreText = xmlValue(xml, "textString");
  const score = scoreText === null ? NaN : Number(scoreText);
  if (!Number.isFinite(score) || score < 0 || score > 1) {
    res.type("application/xml").send(
      outcomeResponse({
        operation: "replaceResult",
        messageId,
        codeMajor: "failure",
        description: "The score must be between 0.0 and 1.0",
      })
    );
    return;
  }

  try {
    const result = await applyExternalExerciseScore({
      userId,
      sectionExerciseId: exerciseId,
      score: score * 100,
    });
    if (!result.moduleResult) {
      throw new Error("Module progress could not be updated.");
    }

    const lmsInstanceId = sectionExercise.inst_book.course_offering?.lms_instance_id ?? null;
    const latestLaunch = lmsInstanceId
      ? await prisma.ltiLaunches.findFirst({
          where: { user_id: userId, lms_instance_id: lmsInstanceId },
          orderBy: { id: "desc" },
        })
      : null;
    await sendModuleScore({
      ltik: latestLaunch?.id_token ?? null,
      lmsInstanceId,
      moduleProgress: result.moduleResult.progress,
      scoreMaximum: result.moduleResult.scoreMaximum,
      scoreIncreased: result.moduleResult.scoreIncreased,
      isComplete: result.moduleResult.isComplete,
    });

    res.type("application/xml").send(
      outcomeResponse({
        operation: "replaceResult",
        messageId,
        codeMajor: "success",
        description: `Score updated to ${score}`,
      })
    );
  } catch (error) {
    console.error("[lti] external tool outcome failed", error);
    res.type("application/xml").send(
      outcomeResponse({
        operation: "replaceResult",
        messageId,
        codeMajor: "failure",
        description: error instanceof Error ? error.message : "Unable to update score",
      })
    );
  }
});
