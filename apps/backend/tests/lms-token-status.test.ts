import assert from "node:assert/strict";
import { test } from "node:test";
import { app } from "../src/app";
import { prisma } from "../src/db";
import { signInForTest } from "./auth-client";

test("form token lookup returns only the signed-in user’s credential", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const original = prisma.lmsAccesses.findUnique;
  try {
    assert.equal((await fetch(`${base}/api/lms-instances/1/token-status`)).status, 401);
    const headers = await signInForTest(base);
    const me = await (await fetch(`${base}/api/auth/me`, { headers })).json();
    for (const invalid of ["0", "-1", "abc", "2147483648", "1/token-status?user_id=1"]) {
      const path = invalid.includes("?") ? invalid : `${invalid}/token-status`;
      assert.equal((await fetch(`${base}/api/lms-instances/${path}`, { headers })).status, 400);
    }
    for (const token of [null, "", "seed-canvas-api-key", "private-real-token"]) {
      prisma.lmsAccesses.findUnique = (async (args: any) => {
        assert.deepEqual(args.where, { lms_instance_id_user_id: { lms_instance_id: 123, user_id: me.user.id } });
        assert.deepEqual(args.select, { access_token: true });
        return token === null ? null : { access_token: token };
      }) as typeof original;
      const response = await fetch(`${base}/api/lms-instances/123/token-status`, { headers });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(await response.json(), { data: { available: token === "private-real-token", access_token: token === "private-real-token" ? token : null } });
    }
    prisma.lmsAccesses.findUnique = (async () => { throw new Error("private database credentials"); }) as typeof original;
    const response = await fetch(`${base}/api/lms-instances/123/token-status`, { headers });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Unable to check saved LMS access token." });
  } finally {
    prisma.lmsAccesses.findUnique = original;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
