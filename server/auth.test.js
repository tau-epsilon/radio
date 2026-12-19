import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, hashSessionToken, verifyPassword } from "./auth.js";

test("password hashes are salted and verify only the matching password", async () => {
  const password = "a-long-test-password";
  const firstHash = await hashPassword(password);
  const secondHash = await hashPassword(password);

  assert.notEqual(firstHash, secondHash);
  assert.equal(await verifyPassword(password, firstHash), true);
  assert.equal(await verifyPassword("a-different-password", firstHash), false);
  assert.equal(await verifyPassword(password, "not-a-password-hash"), false);
});

test("session token hashes are deterministic SHA-256 digests", () => {
  const token = "random-session-token";
  const digest = hashSessionToken(token);
  assert.equal(digest, hashSessionToken(token));
  assert.notEqual(digest, token);
});
