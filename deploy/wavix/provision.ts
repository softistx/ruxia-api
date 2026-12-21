// Run ON THE VPS, in a throwaway container (see provision.sh), never on a
// laptop: it makes the Wavix voice secrets in /secrets when they are absent and
// leaves existing ones alone. Nothing is printed. Each file is written to a
// temporary name and renamed into place, so a reader never sees half a file.
//
//   api/wavix-key.json       the Ed25519 private JWK (the API signs session tokens), 0600, uid 1000
//   api/wavix-agent-secret   the agent's bearer secret (control API and brain route), 0600, uid 1000
//   agent/agent-secret       the same secret for the agent's own user, 0600, uid 10001
//   relay/jwks.json          the public key and where the relay posts its events, 0644, read by the relay
//   relay/events-key.json    the relay's own Ed25519 private JWK (it signs its events), 0600, uid 65532
//   relay/events-public      its public half as `kid:x`, 0644 (deploy.sh hands it to the API)

import { webcrypto } from "node:crypto";
import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";

const ROOT = "/secrets";
const API_UID = 1000;
const AGENT_UID = 10001;
const RELAY_UID = 65532;
const kid = process.env["WAVIX_KEY_ID"] || "main";
const app = process.env["WAVIX_APP"] || "ruxia";
const eventsKid = "relay";
const eventsUrl =
  process.env["WAVIX_EVENTS_URL"] ||
  "http://ruxia-api:3000/integration/relay/events";

function put(path: string, content: string, mode: number, uid: number) {
  const tmp = `${path}.new`;
  writeFileSync(tmp, content, { mode });
  chownSync(tmp, uid, uid);
  chmodSync(tmp, mode);
  renameSync(tmp, path);
}

async function newPrivateJwk() {
  const pair = (await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as unknown as CryptoKeyPair;
  const { d, x } = await webcrypto.subtle.exportKey("jwk", pair.privateKey);
  return { kty: "OKP", crv: "Ed25519", d, x };
}

function fix(path: string, mode: number, uid: number) {
  chownSync(path, uid, uid);
  chmodSync(path, mode);
}

for (const dir of ["api", "agent", "relay"]) {
  mkdirSync(`${ROOT}/${dir}`, { recursive: true, mode: 0o755 });
  chmodSync(`${ROOT}/${dir}`, 0o755);
}

const keyPath = `${ROOT}/api/wavix-key.json`;
if (!existsSync(keyPath)) {
  put(keyPath, JSON.stringify(await newPrivateJwk()), 0o600, API_UID);
}
fix(keyPath, 0o600, API_UID);

const secretPath = `${ROOT}/api/wavix-agent-secret`;
if (!existsSync(secretPath)) {
  const bytes = webcrypto.getRandomValues(new Uint8Array(32));
  put(
    secretPath,
    `${Buffer.from(bytes).toString("base64url")}\n`,
    0o600,
    API_UID,
  );
}
fix(secretPath, 0o600, API_UID);

// The agent runs as its own user: it gets its own copy of the secret.
put(
  `${ROOT}/agent/agent-secret`,
  readFileSync(secretPath, "utf8"),
  0o600,
  AGENT_UID,
);

// The relay's JWKS follows the key (the public half only), rewritten on every run.
const { x } = JSON.parse(readFileSync(keyPath, "utf8")) as { x: string };
put(
  `${ROOT}/relay/jwks.json`,
  `${JSON.stringify({
    keys: [{ kty: "OKP", crv: "Ed25519", x, kid, app, events_url: eventsUrl }],
  })}\n`,
  0o644,
  0,
);

// The relay signs its session events with a key of its own; the API gets the
// public half only.
const eventsKeyPath = `${ROOT}/relay/events-key.json`;
if (!existsSync(eventsKeyPath)) {
  put(
    eventsKeyPath,
    JSON.stringify({ ...(await newPrivateJwk()), kid: eventsKid }),
    0o600,
    RELAY_UID,
  );
}
fix(eventsKeyPath, 0o600, RELAY_UID);
const events = JSON.parse(readFileSync(eventsKeyPath, "utf8")) as {
  x: string;
  kid?: string;
};
put(
  `${ROOT}/relay/events-public`,
  `${events.kid ?? eventsKid}:${events.x}\n`,
  0o644,
  0,
);
