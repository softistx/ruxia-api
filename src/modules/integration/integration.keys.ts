import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// A fresh service key: the public id, the secret (32 random bytes, base64url)
// and the SHA-256 of the secret, the only part stored.
export function makeKey() {
  const keyId = randomBytes(8).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  return {
    keyId,
    key: `rx_${keyId}_${secret}`,
    secretHash: hashSecret(secret),
  };
}

export const hashSecret = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

// Compares the hash of a presented secret to the stored one in constant time.
export function secretMatches(secret: string, storedHash: string) {
  const presented = Buffer.from(hashSecret(secret), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return (
    presented.length === stored.length && timingSafeEqual(presented, stored)
  );
}
