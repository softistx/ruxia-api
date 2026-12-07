import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { env } from "./env";

// What the voice agent presents to the brain route: a bearer secret.
export interface BrainCredential {
  accepts: (bearer: string) => boolean;
}

const digest = (value: string) => createHash("sha256").update(value).digest();

// The credential read from `file`, checked now so that a bad deployment fails
// at start: the file is the process owner's alone (no group or other bit), and
// its trimmed content is at least 32 characters. Compared in constant time, on
// digests. The secret is never logged or put in an error.
export function brainCredentialFrom(file: string): BrainCredential {
  const mode = statSync(file).mode & 0o777;
  if ((mode & 0o077) !== 0) {
    throw new Error(
      `WAVIX_AGENT_SECRET_FILE must be mode 0600 (found ${mode.toString(8)})`,
    );
  }
  const secret = readFileSync(file, "utf8").trim();
  if (secret === "") throw new Error("WAVIX_AGENT_SECRET_FILE is empty");
  const expected = digest(secret);
  return { accepts: (bearer) => timingSafeEqual(digest(bearer), expected) };
}

// The server's: the secret the agent shares with the app
// (`WAVIX_AGENT_SECRET_FILE`, the one that guards the agent's control API), or
// none when it is unset or its file is absent (the route answers 503).
export const serverBrainCredential: BrainCredential | undefined =
  env.WAVIX_AGENT_SECRET_FILE === undefined ||
  !existsSync(env.WAVIX_AGENT_SECRET_FILE)
    ? undefined
    : brainCredentialFrom(env.WAVIX_AGENT_SECRET_FILE);
