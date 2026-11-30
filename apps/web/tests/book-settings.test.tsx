import React from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import BookSettings from "../src/book-builder/BookSettings";
import { defaultSettings } from "../src/book-builder/settings";

test("book settings render registered and imported tool overrides without creating credentials", () => {
  const html = renderToStaticMarkup(<BookSettings options={{ ...defaultSettings(), glob_extr_options: { points: 3, ImportedTool: { points: 0 } } }} disabled={false} tools={["RegisteredTool"]} onChange={() => {}} />);
  assert.match(html, /Global RegisteredTool Options/);
  assert.match(html, /Global ImportedTool Options/);
  assert.match(html, /Uses global external tool points \(3\)/);
  assert.match(html, /ImportedTool: Points/);
  assert.match(html, /value="0"/);
  assert.match(html, /Maximum TOC Depth Options/);
  assert.match(html, /Java \(Generic\)/);
  assert.ok(!html.includes("Access Token"));
});
test("busy book settings disable the entire control group", () => {
  const html = renderToStaticMarkup(<BookSettings options={defaultSettings()} disabled={true} tools={[]} onChange={() => {}} />);
  assert.match(html, /<fieldset disabled=""/);
  assert.ok(!html.includes('draggable="true"'));
});
