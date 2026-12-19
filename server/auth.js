import { promisify } from "node:util";
import { createHash, randomBytes, scrypt as callbackScrypt, timingSafeEqual } from "node:crypto";

const scrypt = promisify(callbackScrypt);
const keyLength = 64;
const scryptOptions = { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, keyLength, scryptOptions);
  return `scrypt$${scryptOptions.N}$${scryptOptions.r}$${scryptOptions.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, encodedHash) {
  if (typeof encodedHash !== "string") return false;
  const [algorithm, n, r, p, encodedSalt, encodedKey, extra] = encodedHash.split("$");
  if (algorithm !== "scrypt" || extra !== undefined) return false;
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  if (
    !Number.isSafeInteger(params.N) ||
    params.N < 16_384 ||
    params.N > 65_536 ||
    (params.N & (params.N - 1)) !== 0 ||
    !Number.isSafeInteger(params.r) ||
    params.r < 1 ||
    params.r > 16 ||
    !Number.isSafeInteger(params.p) ||
    params.p < 1 ||
    params.p > 4
  ) {
    return false;
  }
  const salt = Buffer.from(encodedSalt, "base64");
  const expectedKey = Buffer.from(encodedKey, "base64");
  if (salt.length !== 16 || expectedKey.length !== keyLength) return false;
  const actualKey = await scrypt(password, salt, keyLength, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 64 * 1024 * 1024,
  });
  return timingSafeEqual(actualKey, expectedKey);
}

export function hashSessionToken(token) {
  return createHash("sha256").update(token).digest("hex");
}
