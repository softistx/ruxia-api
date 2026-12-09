# ruxia-api

The GraphQL API of ruxia, a messaging app whose contacts are AI personas. Bun, alxia,
GraphQL Yoga, `@softistx/mongo`, `@softistx/redis`, `@softistx/s3` and `@softistx/janus`.
Rules for contributors are in [AGENTS.md](AGENTS.md), the domain words in
[CONTEXT.md](CONTEXT.md), the specification in [docs/spec.md](docs/spec.md).

## Run it

```sh
cp .env.example .env        # placeholders only
bun install
bun run services:up         # mongo (replica set), redis, minio
bun run dev:api             # http://localhost:3000/graphql, /health, /ready
bun run admin:create you@example.com   # the first administrator, by invitation
```

There is no sign-up: members come in through an invitation an administrator sends
(`inviteMember`), accepted with `acceptInvitation`.

## Runs

`sendMessage` starts a run that outlives the request; its answer streams at
`GET /runs/<runId>/events` (SSE with ids, `Last-Event-ID` resume and a 5 s heartbeat;
see CONTEXT.md, "Runs"). Runs live in the API process: run one API container. The web search of a persona adds `SEARXNG_URL` (optional, an http(s) URL: the
SearXNG instance an Ollama model searches through, `deploy/searxng`; unset, such a
model has no search and the API says so once at boot; a Claude model searches at
its provider and needs nothing). `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL` and
`TITLE_MODEL_ID` are as before. `OLLAMA_BASE_URL` is the Ollama server behind a Cloudflare
Tunnel and Cloudflare Access: `OLLAMA_ACCESS_CLIENT_ID` and `OLLAMA_ACCESS_CLIENT_SECRET`
(both or neither) are the service token, sent as `CF-Access-Client-Id` and
`CF-Access-Client-Secret` to that origin only (the chat adapter and the health probe), never to Anthropic.

## MCP servers

An administrator registers MCP servers (`createMcpServer`), tests them
(`testMcpServer`) and a persona enables them. Requests go through an SSRF guard (https
only, no private address after DNS, no redirect, a 4 MiB body cap); the one window it
leaves is the gap between its DNS check and the connection's own (over https a rebound address still fails the certificate check). `MCP_ALLOWED_HOSTS` (a
comma list of exact hostnames, empty by default) lets a host be plain http or private. `SUPER_ADMIN_SUBS` (a comma list of Clavix subjects, empty by default: nobody) names the super admins, the only people who reach companions and the 18+ layer; it is not the tenant `admin` role.
The auth header is sealed with `TOTP_KEYS`.

## Voice

`transcribe` (speech to text) calls a Whisper server and `GET /speech/:messageId`
(text to speech) a Piper server: `WHISPER_URL` and `WHISPER_MODEL`, `PIPER_URL` (optional,
http(s) URLs of the servers `deploy/docker-compose.yaml` starts). Unset or down, the
API answers `voice.errors.unavailable` (503) and nothing else changes. See CONTEXT.md, "Voice".

`startVoiceSession` (a live voice conversation) mints Wavix tokens and starts the agent: `WAVIX_KEY_FILE`
(the signing key), `WAVIX_RELAY_URL`, `WAVIX_AGENT_URL` and `WAVIX_AGENT_SECRET_FILE` (all optional;
the two files are mounted secrets, mode 0600, owned by the app's uid), and `WAVIX_KEY_ID`, `WAVIX_APP`,
`WAVIX_BRAIN` (defaults `main`, `ruxia`, `main`). Any of the four unset: `voice.errors.unavailable`.
`WAVIX_AGENT_SECRET_FILE` is also the bearer the agent presents to `POST /voice/brain` (its brain endpoint).

## Webhooks to consumer apps

An administrator gives an integration app an address with `setIntegrationAppWebhook(id, url)`
(https; plain http only to a local host outside production). The answer carries the signing
secret once; `rotateIntegrationWebhookSecret(id)` makes a new one, and ruxia never shows it
again. `sendIntegrationTestWebhook(appId)` queues a `ping`, and `integrationWebhookDeliveries(appId)`
lists the last 100 deliveries.

ruxia sends `message.posted` (a new message, never a replayed one), `call.joined` (each person's
first join) and `call.ended`. The body is JSON with ids and metadata only, never a message text:

```json
{
  "id": "…",
  "type": "message.posted",
  "appId": "…",
  "namespace": "clinic",
  "createdAt": "2027-01-11T15:00:00.000Z",
  "data": {
    "conversationId": "…",
    "messageId": "…",
    "seq": 3,
    "ref": "visit-1",
    "iss": "…",
    "sub": "…"
  }
}
```

Each call is a `POST` with `X-Ruxia-Event`, `X-Ruxia-Delivery` (the event id, the same on every
retry: deduplicate on it), `X-Ruxia-Timestamp` (seconds) and `X-Ruxia-Signature`, which is
`v1=` and the hex HMAC-SHA256, keyed by the secret, of `<timestamp>.<raw body>`. Answer 2xx to
accept it. Anything else, or no answer within 10 seconds, is tried again (six attempts in all,
waiting 10 s and doubling); `410 Gone` turns the webhook off until a new address is set.

Verify the raw body (before any JSON parsing), the signature in constant time and the
timestamp, which must be within five minutes of your clock:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyRuxiaWebhook(
  secret: string,
  request: { headers: Headers },
  rawBody: string,
) {
  const timestamp = request.headers.get("x-ruxia-timestamp") ?? "";
  const given = Buffer.from(request.headers.get("x-ruxia-signature") ?? "");
  const seconds = Number(timestamp);
  if (
    !Number.isFinite(seconds) ||
    Math.abs(Date.now() / 1000 - seconds) > 300
  ) {
    return false;
  }
  const expected = Buffer.from(
    `v1=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`,
  );
  return expected.length === given.length && timingSafeEqual(expected, given);
}
```

## Checks

`bun run verify` runs generation, the schema check, Biome, `bun check` and the tests.
`schema.graphql` is committed (`bun run schema:print`).

## Deploy

`deploy/docker-compose.yaml` and `deploy/deploy.sh`: copy `deploy/.env.example` to
`deploy/.env`, fill it, run `deploy/deploy.sh`. Every service has resource limits; the
script removes the images and build cache it replaced, and never touches a volume.
