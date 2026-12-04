import assert from "node:assert/strict";
import { test } from "node:test";
import { File } from "node:buffer";
import { readBookConfigFile } from "../src/book-builder/upload";

test("both config upload forms reject malformed files and allow retrying a valid file", async () => {
  for (const text of ["", "<html>not JSON</html>", '{"title":"bad",}', '{"title":', "{/* comment */}", '[]', 'null', '"text"', '123', '{"custom":1e400}', '{"__proto__":{"polluted":true}}', '{"custom":{"constructor":{}}}']) {
    await assert.rejects(readBookConfigFile(new File([text], "renamed.json", { type: "application/json" })), Error);
  }
  let nested = "{}";
  for (let i = 0; i < 80; i++) nested = '{"child":' + nested + '}';
  await assert.rejects(readBookConfigFile(new File([nested], "nested.json")), /deeply nested/);
  await assert.rejects(readBookConfigFile(new File(["x".repeat(10 * 1024 * 1024 + 1)], "large.json")), /10 MB/);
  assert.equal(({} as any).polluted, undefined);
  for (const prefix of ["", "\uFEFF"]) {
    const input = { title: "Valid after failures", lang: "en", chapters: { Chapter: { "Binary/BST": {} } } };
    assert.deepEqual(await readBookConfigFile(new File([prefix + JSON.stringify(input)], "valid.json")), input);
  }
});
