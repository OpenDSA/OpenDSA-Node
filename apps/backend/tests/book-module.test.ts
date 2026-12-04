import assert from "node:assert/strict";
import { test } from "node:test";
import { moduleTree } from "../src/services/book-module";
test("module metadata exposes hierarchy and types without tool credentials or raw source", () => {
  const data = moduleTree({ chapters: { Preview: { "Test/Module": { long_name: "Test module", sections: {
    Reading: { showsection: true, Demo: { type: "ss", long_name: "Demo title", points: 0, required: false, threshold: 1, av_address: "/internal", secret: "private" } },
    Practice: { type: "extr", learning_tool: "code-workout", resource_name: "Practice", resource_type: "exercise", points: 2, secret: "private" },
  } } } } }, "Test/Module");
  assert.equal(data.sections[0].exercises[0].type, "ss");
  assert.equal(data.sections[0].exercises[0].defaults.required, false);
  assert.equal(data.sections[1].exercises[0].learningTool, "code-workout");
  assert.ok(!JSON.stringify(data).includes("private"));
  assert.ok(!JSON.stringify(data).includes("/internal"));
});
