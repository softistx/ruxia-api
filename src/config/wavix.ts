import { statSync } from "node:fs";
import { createMinter, type Minter } from "@softistx/wavix-server";
import {
  httpAgent,
  httpTranscriber,
  noWavix,
  VOICE_SESSION_SECONDS,
  type WavixPorts,
} from "../modules/voice";
import { env } from "./env";

// A secret file must be a regular file of the process's own uid, readable by
// it alone (mode 0600): anything else fails at start, the way the Web Push key
// file does, rather than sign or authenticate with a key others could read.
export function checkSecretFile(path: string, uid = process.getuid?.()) {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error(`${path} is not a regular file`);
  if (uid !== undefined && stat.uid !== uid) {
    throw new Error(`${path} is not owned by the process's uid`);
  }
  if ((stat.mode & 0o077) !== 0) {
    throw new Error(`${path} must be readable by its owner alone (mode 0600)`);
  }
}

// The live voice agent: `WAVIX_KEY_FILE`, `WAVIX_RELAY_URL`, `WAVIX_AGENT_URL`
// and `WAVIX_AGENT_SECRET_FILE`. With any of them unset, or a file absent, the
// agent is unavailable (`voice.errors.unavailable`) and everything else works;
// a file that is there but unsafe or malformed stops the start.
async function build(): Promise<{
  ports: WavixPorts;
  minter: Minter | null;
}> {
  const { WAVIX_KEY_FILE, WAVIX_RELAY_URL, WAVIX_AGENT_URL } = env;
  const secretFile = env.WAVIX_AGENT_SECRET_FILE;
  if (
    WAVIX_KEY_FILE === undefined ||
    WAVIX_RELAY_URL === undefined ||
    WAVIX_AGENT_URL === undefined ||
    secretFile === undefined
  ) {
    return { ports: noWavix, minter: null };
  }
  const keyFile = Bun.file(WAVIX_KEY_FILE);
  const agentFile = Bun.file(secretFile);
  if (!(await keyFile.exists()) || !(await agentFile.exists())) {
    console.warn("wavix: key or agent secret file absent, live voice is off");
    return { ports: noWavix, minter: null };
  }
  checkSecretFile(WAVIX_KEY_FILE);
  checkSecretFile(secretFile);
  const origin = new URL(WAVIX_RELAY_URL).origin;
  const minter = await createMinter({
    keyFile: WAVIX_KEY_FILE,
    kid: env.WAVIX_KEY_ID,
    app: env.WAVIX_APP,
    audience: origin,
  });
  const secret = (await agentFile.text()).trim();
  if (secret === "") throw new Error("the agent secret file is empty");
  return {
    minter,
    ports: {
      minter,
      agent: httpAgent({ baseUrl: WAVIX_AGENT_URL, secret }),
      transcriber: httpTranscriber({ baseUrl: WAVIX_AGENT_URL, secret }),
      relayUrl: (room) =>
        `${origin}/wavix/${encodeURIComponent(env.WAVIX_APP)}/${room}`,
      brain: env.WAVIX_BRAIN,
      tokenSeconds: Math.min(60, VOICE_SESSION_SECONDS),
    },
  };
}

const built = await build();
export const serverWavix: WavixPorts = built.ports;
// The same minter, whole: the relay admin adapter signs its admin tokens with
// it (null when the live voice agent is not configured).
export const serverWavixMinter: Minter | null = built.minter;
