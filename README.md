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

## Integration API for consumer apps

Other in-house apps reach ruxia with a service key (`Authorization: Bearer rx_…`) for calls on
the media relay, text conversations and signed webhooks, kept apart under their own
namespaces. An operator makes an app and its keys with `bun run integration:create-app`,
`integration:create-key` and `integration:revoke-key`; its webhook with
`integration:set-webhook`, `remove-webhook`, `rotate-webhook-secret` and `test-webhook`. The contract (authentication,
every operation with examples, webhooks and how to verify them, errors, limits and what is
kept) is [docs/integration.md](docs/integration.md).

## Checks

`bun run verify` runs generation, the schema check, Biome, `bun check` and the tests.
`schema.graphql` is committed (`bun run schema:print`).

## Deploy

`deploy/docker-compose.yaml` and `deploy/deploy.sh`: copy `deploy/.env.example` to
`deploy/.env`, fill it, run `deploy/deploy.sh`. Every service has resource limits; the
script removes the images and build cache it replaced, and never touches a volume.
