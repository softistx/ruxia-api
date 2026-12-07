import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { env } from "./env";

// What the voice agent presents to the brain route: a bearer secret.
export interface BrainCredential {
  accepts: (bearer: string) => boolean;
}

// The shortest secret taken (a random 32-byte value, hex or base64, is more).
export const MIN_SECRET_LENGTH = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();

// The credential read from `file`, checked now so that a bad deployment fails
// at start: the file is the process owner's alone (no group or other bit), and
// its trimmed content is at least 32 characters. Compared in constant time, on
// digests. The secret is never logged or put in an error.
export function brainCredentialFrom(file: string): BrainCredential {
  const mode = statSync(file).mode & 0o777;
  if ((mode & 0o077) !== 0) {
    throw new Error(
      `WAVIX_BRAIN_SECRET_FILE must be mode 0600 (found ${mode.toString(8)})`,
    );
  }
  const secret = readFileSync(file, "utf8").trim();
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `WAVIX_BRAIN_SECRET_FILE holds fewer than ${MIN_SECRET_LENGTH} characters`,
    );
  }
  const expected = digest(secret);
  return { accepts: (bearer) => timingSafeEqual(digest(bearer), expected) };
}

// The server's: `WAVIX_BRAIN_SECRET_FILE`'s, or none (the route answers 503).
export const serverBrainCredential: BrainCredential | undefined =
  env.WAVIX_BRAIN_SECRET_FILE === undefined
    ? undefined
    : brainCredentialFrom(env.WAVIX_BRAIN_SECRET_FILE);
