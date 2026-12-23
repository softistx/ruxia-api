# Deploying ruxia-api

`deploy.sh` builds the image and runs `docker-compose.yaml` (mongo with its search
component `mongot`, redis, minio, `ollama-embed`, `searxng`, `whisper`, `piper`, the API and its
migration one-shot; the optional `voice` profile adds the Wavix relay, agent and certificate). Fill `deploy/.env` from `.env.example` first (mode 600).

The build and the start hold the host-wide lock `/var/lock/softistx-deploy.lock`
(`flock`, waiting up to 15 minutes), so the host runs one deploy at a time. The API
and the UI healthchecks give a 120 s `start_period`, and `deploy.sh` waits (up to 4
minutes) for a service still `starting` before it judges the stack.

## Pinned images and where the tags come from

Checked on 2026-12-02 on Docker Hub.

| Image                              | Tag                   | Source                                                                                                     |
| ---------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `mongo`                            | `8.3.17`              | https://hub.docker.com/_/mongo/tags (the docs ask for MongoDB 8.3 or later for self-managed Search)        |
| `mongodb/mongodb-community-search` | `1.79.1`              | https://hub.docker.com/r/mongodb/mongodb-community-search/tags                                             |
| `ollama/ollama`                    | `0.40.19`             | https://hub.docker.com/r/ollama/ollama/tags (the newest tag that is not a release candidate)               |
| `searxng/searxng`                  | `2026.12.1-21ec6283b` | https://hub.docker.com/r/searxng/searxng/tags (the newest dated tag on 2026-12-02; `latest` is not pinned) |

The search component's setup follows
https://www.mongodb.com/docs/search/self-managed/current/installation/docker/.
That page gives `docker run` commands, not a compose file, and its sample is
"insecure, for local experimentation": the compose here is a translation of it.

## To check before the first deploy

0. **The first administrator.** A fresh install has none: once the stack is up, invite one
   (the acceptance link is mailed; `--print-link` also prints it on the terminal, a secret):
   `docker compose run --rm api bun --no-install dist/scripts/admin-create.js <email> [--print-link]`
   (exit 0 done, 1 refused, 2 bad arguments).

None of these has been run: the compose was only validated with
`docker compose config`.

1. **`setParameter` names.** mongod is started with `mongotHost`,
   `searchIndexManagementHostAndPort`, `useGrpcForSearch` and `searchTLSMode`
   as `--setParameter`. Check each is accepted by `mongo:8.3.17` (`docker logs
   ruxia-mongo`), and whether `skipAuthenticationToSearchIndexManagementServer`
   is needed: our mongod has no access control, and the docs' sample sets it to
   `false`.
2. **mongot config path.** `./mongot/mongot.yml` is mounted at
   `/mongot-on-prem/config.default.yml`, the path the docs use. Check mongot
   starts from it (`docker logs ruxia-mongot`).
3. **`curl` (or `wget`) in the mongot image.** Its healthcheck tries both
   against `localhost:8080/health`. The docs run the check from the host, so
   neither is guaranteed. If both are missing, `mongot` stays unhealthy and
   `api-migrate` never starts: replace the check (a TCP probe) or
   `depends_on` `service_started`.
4. **Secret file mode.** `MONGOT_PASSWORD` is mounted at
   `/run/mongot/password (copied from /run/secrets/mongot_password as 0400 at start)`; the docs say `chmod 400` and no trailing
   newline. Check mongot reads it (a compose secret from `environment:` is
   mode 0444 and may or may not end with a newline).
5. **`mongotUser`.** `mongot-user` creates it with the `searchCoordinator` role;
   check `docker logs ruxia-mongot-user` and that mongot syncs
   (`replicationReader.readPreference` is `primaryPreferred`: one node).
6. **Index readiness.** `bun run db:sync` creates the `chunks_vector` index
   (`vectorIndex` in its output: created, updated or unchanged). mongot
   answering `SERVING` does not mean the index is queryable: run a search from
   `mongosh` (`$vectorSearch` on `chunks`) before relying on `search_project`.
7. **VPS capacity.** The limits set here (mongo 1 CPU / 1 GB, mongot 1 CPU / 1
   GB, ollama-embed 2 CPU / 2 GB) are my own. A 400,000 character document is
   about 140 chunks; time one indexing against the queue's 10 minute timeout.
8. **Egress.** `ollama-embed` and `ollama-pull` join the non-internal `egress`
   network to pull `nomic-embed-text` once. Check `docker exec ruxia-ollama-embed
   ollama list` shows it, and that nothing else but `whisper-model` is on `egress`.
9. **The model is pulled after the API starts.** The API does not wait for
   `ollama-pull`; a document indexed before it ends is retried, then FAILED
   `EMBEDDINGS_UNAVAILABLE` (the member reindexes it). Check the first upload.
10. **Pruning and disk.** The volumes `mongot-data` (the index files) and
    `ollama-data` (the model, about 300 MB) are new; `deploy.sh`'s image pruning
    must not remove them or the old images the next deploy needs. Check
    `docker system df` after a deploy.
11. **SearXNG (web search of the Ollama models).** `searxng` is on `search` (an
    internal network only the API and it share: the API reaches it at
    `http://searxng:8080`, `SEARXNG_URL`) and on `egress` (it queries the
    engines); it is not on `data` and publishes no port. Its settings are
    `deploy/searxng/settings.yml` (the `json` format on, the limiter off) and
    `SEARXNG_SECRET` comes from `.env`. **Tried on 2026-12-01** with
    `docker compose up -d --no-deps searxng` and a throwaway secret: it went
    `healthy` (the `wget` on `/healthz` works), under `read_only`, the three
    capabilities and `pids: 200`, and `/search?q=test&format=json` answered a
    JSON `results` list from inside the container and from a container on the
    `search` network; no port is published. The API itself was not started.
    Check, once deployed:
    - `docker logs ruxia-searxng`: the wikipedia, wikidata and openstreetmap
      engines say they need `general.contact_url` and stay off (the default
      engines still answer), and `update-ca-certificates` cannot write under the
      read-only root: both are harmless. Set `SEARXNG_CONTACT_URL` in the
      compose if those engines are wanted.
    - From the host the instance is not reachable (`docker port ruxia-searxng`
      prints nothing), and from `mongo`, `redis` and `minio` neither.
    - The API's logs at boot do not say `web search off for Ollama models`.
    - A persona on an Ollama model with web search on, asked for something
      recent, answers with sources: its message shows web citations
      (`MessageWebCitationPart`) and its `usage.webSearches` is at least 1.

## Voice: to check before the first deploy

`whisper` (speech to text) and `piper` (text to speech) were only validated with
`docker compose config`; their image names and endpoints are from the projects'
documentation, not from a run.

1. **Whisper image and tag.** `ghcr.io/speaches-ai/speaches:0.8.3-cpu` (the
   OpenAI-shaped `POST /v1/audio/transcriptions`, `GET /health`). Check the tag
   exists, that `curl` is in the image (its healthcheck), that `WHISPER__MODEL`
   is the variable it reads for the default model, and where it keeps its
   Hugging Face cache (`whisper-data` is mounted at
   `/home/ubuntu/.cache/huggingface/hub`). `whisper` is on `voice` only, read-only
   with no capability: check it starts with a read-only root and `/tmp` as tmpfs,
   and that `HF_HUB_OFFLINE=1` finds the model. The model is fetched by the
   one-shot `whisper-model` (on `egress`, `huggingface_hub` `snapshot_download`
   into `whisper-data`): it runs as root (`user: "0:0"`, no capability, read-only
   root) because a fresh named volume is root-owned 755 and uid 1000 cannot write
   it. Check it ends 0 and that the cache layout is the one `whisper` reads.
   **Reverse proxy.** `transcribe` and `GET /speech/:messageId` wait on the voice
   servers for up to 130 s (each asks Bun for 150 s of idle time on its own
   request): the reverse proxy must allow more than 130 s (read timeout) on those
   routes, or it cuts them first.
2. **Piper server.** `deploy/piper/Dockerfile` installs `piper-tts[http]==1.8.0` (the base image is pinned by digest), downloads
   `fr_FR-siwis-medium` and `en_US-lessac-medium` at build time and starts
   `python -m piper.http_server`. Check the flags (`--data-dir`, `-m`), that
   `GET /voices` lists both voices as an object keyed by id with `language.code`
   and `language.family`, and that `POST /` with `{ text, voice }` answers audio
   for the voice named (not only the one started with `-m`).
3. **Resources.** whisper 2 CPU / 2 GB and piper 1 CPU / 512 MB are my own
   figures; time a one-minute clip with the small model.
4. **Network.** `voice` is internal: only the API, `whisper` and `piper` are on it;
   `whisper-model` is on `egress` alone.

## Live voice (Wavix, the `voice` profile)

Four services behind the compose profile `voice`: `wavix-models` (the agent's
models, fetched once), `wavix-cert` (the relay's certificate), `wavix-relay` and
`wavix-agent`. Both Rust images are built from the public Wavix repository at the
commit `WAVIX_REF` (no image is published yet; the first build takes a while).
`deploy.sh` enables the profile only when the Cloudflare DNS token file exists,
so a deploy without it works as before. The old `whisper` and `piper` stay until
live voice is verified.

**The owner's one action.** Create a Cloudflare API token with the single
permission `Zone / DNS / Edit` on the one zone that holds the relay's name, and
save it on the VPS as a certbot credentials file, mode 0600, owned by the deploy
user:

```
# ~/.config/secrets/ruxia-wavix/cloudflare.ini (WAVIX_DNS_TOKEN_FILE)
dns_cloudflare_api_token = <the token>
```

Also create the relay's DNS record (the `WAVIX_RELAY_HOSTNAME` of `.env`) as an
A record to the VPS that is **DNS only** (not proxied): QUIC (UDP 443) does not
pass through Cloudflare's proxy or tunnel. Open UDP 443 on the VPS firewall.

**The secrets** are made on the VPS by `wavix/provision.sh` (deploy.sh runs it,
or run it alone): an Ed25519 JWK for the session tokens and the agent's bearer
secret, written by rename from a throwaway container, never printed, each file
mode 0600 and owned by the uid of the container that reads it. Existing files are
never replaced. The directory is `WAVIX_SECRETS_DIR` (default
`~/.config/secrets/ruxia-wavix`):

| File                     | Owner / mode | Read by                      |
| ------------------------ | ------------ | ---------------------------- |
| `api/wavix-key.json`     | 1000, 0600   | the API (signs the tokens)   |
| `api/wavix-agent-secret` | 1000, 0600   | the API (control, brain)     |
| `agent/agent-secret`     | 10001, 0600  | the agent (same value)       |
| `relay/jwks.json`        | root, 0644   | the relay (public key only)  |
| `relay/events-key.json`  | 65532, 0600  | the relay (signs its events) |
| `relay/events-public`    | root, 0644   | deploy.sh (public half)      |
| `cloudflare.ini`         | the owner's  | `wavix-cert`                 |

To rotate the key, add the new public key to `jwks.json`, change `WAVIX_KEY_ID`
and the key file, and remove the old entry after a minute (see the Wavix docs).

**Session events.** The relay posts who joined and left a room, signed, to
`http://ruxia-api:3000/integration/relay/events` (the `events_url` of
`jwks.json`, on the `proxy` network; `WAVIX_EVENTS_URL` of provision.sh changes
it). `deploy.sh` passes the public half to the API as `WAVIX_RELAY_EVENTS_KEYS`
unless `.env` sets it, so start the stack with `deploy.sh`: a bare `docker
compose up` leaves it empty, and the API then refuses every event. The API closes
a participant's session through the relay's ops listener, `WAVIX_RELAY_ADMIN_URL`
(default `http://ruxia-wavix-relay:9100` once the hostname is set, never
published).

**Network.** The relay publishes UDP 443 (WebTransport). The WebSocket fallback is
TCP 443 on the same hostname: traefik routes `Host(WAVIX_RELAY_HOSTNAME)` to the
relay's plain HTTP port 8080 on the `proxy` network (no port published). Because
the name is DNS only, traefik's TCP 443 on the VPS must be reachable for it, and
traefik must hold a certificate for it (its usual resolver). The API and the UI
get `WAVIX_RELAY_URL` / `VOICE_RELAY_URL` from the same hostname. The agent
reaches the relay at the host's gateway address (`extra_hosts`) and the API at
`http://ruxia-api:3000/voice/brain` on `voice`.

**Call transcription.** The API asks the same agent for a transcribe-only
session (`mode: "transcribe"`), and the agent posts each sentence to its sink
`captions`, `http://ruxia-api:3000/calls/transcripts`, with the same bearer as
the brain (`WAVIX_AGENT_SINKS`, `WAVIX_AGENT_SINK_SECRETS`,
`WAVIX_AGENT_SINK_PLAINTEXT_HOSTS`). It shares the speech-to-text model with the
voice conversations and runs two transcribe sessions at once by default
(`WAVIX_AGENT_MAX_TRANSCRIBE_SESSIONS`); a third is 503.

**Healthchecks** use the images' own `health` subcommands (the relay's image has
no shell, `wget` or `curl`), every 30 s.

To check once deployed: `docker compose --profile voice ps` (all healthy);
`docker logs ruxia-wavix-cert` (the certificate was issued, once per hostname:
Let's Encrypt limits apply); that nothing else already binds UDP 443 on the host
(traefik's HTTP/3 would); that the agent reaches the relay through the host
gateway (otherwise drop `extra_hosts`); and a voice session from the UI.

## UI

The `ui` service builds ruxia-ui (`UI_CONTEXT`, default `../../ruxia-ui`, a checkout of
`feat/v1` or `develop` beside this one) with the same `npm_read` BuildKit secret, and waits for the API to be
healthy. It publishes no port: traefik reaches it by label on the external `proxy` network
(`Host(UI_HOSTNAME)`, default `ruxia.softistx.com`, websecure, TLS) and it reaches the API
at `http://ruxia-api:3000/graphql`.

- **Before the first build**, the checkout's `public/assets/icons/sprites/` must hold the Font
  Awesome Pro sprites (licensed, git-ignored, never committed here or there); the image
  build fails otherwise. See ruxia-ui's README, "Docker image".
- **Variables**: `UI_ORIGIN` (also the API's CORS and mail origin; becomes the UI's `APP_ORIGIN`),
  `UI_HOSTNAME`, `UI_CONTEXT`, `CONTACT_EMAIL`, and `API_PROXY_SECRET`, shared with the API
  (a secret). Optional: `TRAEFIK_HTTP_ENTRYPOINTS`, `TRAEFIK_USE_TLS`.
- **Feedback widget**: `deploy/pulsarix.env` (git-ignored, mode 600, optional) holds
  `PULSARIX_PROJECT_KEY` and optionally `PULSARIX_API_BASE` (default
  `https://pulsarix.softistx.com`), loaded into the `ui` service by `env_file`. Without it
  the pulsarix widget renders nothing. On the host, copy it from the file pulsarix provisioned
  (`install -m 600 ~/.config/secrets/ruxia-pulsarix.env deploy/pulsarix.env`).
- **Reverse proxy timeouts.** Traefik's read timeout is an entrypoint setting, not a router
  label, so none is set here: raise it past 130 s on the `websecure` entrypoint (see the
  voice routes in "Whisper" above) or the voice requests are cut.

## MinIO: the API never holds the root account

`minio-init` (Chainguard minio-client in a wolfi-base image, `deploy/minio/init.sh`) runs once per deploy,
idempotently: it makes the `ruxia-media` bucket, the policy
`deploy/minio/ruxia-media-policy.json` (list, get, put and delete on that bucket
alone) and the user `S3_ACCESS_KEY` / `S3_SECRET_KEY` bound to it. The API gets
only that user; `MINIO_ROOT_*` stay on `minio` and `minio-init`. Check after the
first deploy: `docker logs ruxia-minio-init`, and that the API reads and writes
a file while the API's key cannot list buckets (`mc ls local` as that user).
