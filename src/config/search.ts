import { createHmac } from "node:crypto";
import { env } from "./env";

// The key of the message search's blind index: derived from the oldest key of
// `TOTP_KEYS`, which stays through the usual rotation (the new key goes first).
// Temporary: removing that key from the list needs a reindex of the messages.
const keys = env.TOTP_KEYS;
const base = keys[keys.length - 1]?.key;
if (!base)
  throw new Error("TOTP_KEYS is empty: the message search needs a key");

// A word as the index stores it: a keyed hash, so the index never holds text.
export const blindWord = (word: string) =>
  createHmac("sha256", base)
    .update(`ruxia/message-search\n${word}`)
    .digest("hex")
    .slice(0, 16);
