import assert from "node:assert/strict";
import { test } from "node:test";
import { bookOptionLabel } from "../src/utils/book-label";

test("book dropdown labels match Rails Eastern timestamps including daylight saving", () => {
  const book = { id: 42, title: "Same title" };
  assert.equal(bookOptionLabel({ ...book, created_at: "2026-07-01T16:34:56.000Z" }), "Same title (created 2026-07-01 12:34:56 -0400)");
  assert.equal(bookOptionLabel({ ...book, created_at: "2026-12-01T16:34:56.000Z" }), "Same title (created 2026-12-01 11:34:56 -0500)");
  assert.equal(bookOptionLabel({ ...book, created_at: "2026-11-01T05:30:00Z" }), "Same title (created 2026-11-01 01:30:00 -0400)");
  assert.equal(bookOptionLabel({ ...book, created_at: "2026-11-01T06:30:00Z" }), "Same title (created 2026-11-01 01:30:00 -0500)");
  assert.equal(bookOptionLabel({ ...book, created_at: "2026-12-01T05:00:00Z" }), "Same title (created 2026-12-01 00:00:00 -0500)");
});
test("missing or invalid dates use the book ID without inventing a creation timestamp", () => {
  for (const created_at of [undefined, null, "", "invalid"]) assert.equal(bookOptionLabel({ id: 42, title: "Book", created_at }), "Book (#42; creation time unavailable)");
});
