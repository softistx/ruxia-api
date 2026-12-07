// Run ON THE VPS, in a throwaway container (see provision.sh), never on a
// laptop: it makes the Wavix voice secrets in /secrets when they are absent and
// leaves existing ones alone. Nothing is printed. Each file is written to a
// temporary name and renamed into place, so a reader never sees half a file.
//
//   api/wavix-key.json       the Ed25519 private JWK (the API signs session tokens), 0600, uid 1000
//   api/wavix-agent-secret   the agent's bearer secret (control API and brain route), 0600, uid 1000
//   agent/agent-secret       the same secret for the agent's own user, 0600, uid 10001
//   relay/jwks.json          the public key, 0644 (public by nature), read by the relay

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
const kid = process.env["WAVIX_KEY_ID"] || "main";
const app = process.env["WAVIX_APP"] || "ruxia";

function put(path: string, content: string, mode: number, uid: number) {
  const tmp = `${path}.new`;
  writeFileSync(tmp, content, { mode });
  chownSync(tmp, uid, uid);
  chmodSync(tmp, mode);
  renameSync(tmp, path);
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
  const pair = (await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as unknown as CryptoKeyPair;
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);
  put(
    keyPath,
    JSON.stringify({ kty: "OKP", crv: "Ed25519", d: jwk.d, x: jwk.x }),
    0o600,
    API_UID,
  );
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
  `${JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", x, kid, app }] })}\n`,
  0o644,
  0,
);
