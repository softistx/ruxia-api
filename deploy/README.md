# Deploying ruxia-api

`deploy.sh` builds the image and runs `docker-compose.yaml` (mongo with its search
component `mongot`, redis, minio, `ollama-embed`, `searxng`, the API and its
migration one-shot). Fill `deploy/.env` from `.env.example` first (mode 600).

## Mail

Production mail leaves through bumail: its SMTP submission (`SMTP_HOST` set to the host
bumail gives the app, port 465 or 587, `SMTP_USER` and `SMTP_PASSWORD` of the app's
bumail account, `SMTP_TLS_SERVERNAME` when the host is an internal alias) or its Mail API
(`@softistx/mail-bumail`). `MAIL_URL` is for development and Mailpit only; do not set it in
`deploy/.env`. No other mail provider or relay.

## Pinned images and where the tags come from

Checked on 2026-11-26 on Docker Hub.

| Image                              | Tag                    | Source                                                                                                     |
| ---------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `mongo`                            | `8.3.17`               | https://hub.docker.com/_/mongo/tags (the docs ask for MongoDB 8.3 or later for self-managed Search)        |
| `mongodb/mongodb-community-search` | `1.79.1`               | https://hub.docker.com/r/mongodb/mongodb-community-search/tags                                             |
| `ollama/ollama`                    | `0.40.18`              | https://hub.docker.com/r/ollama/ollama/tags (the newest tag that is not a release candidate)               |
| `searxng/searxng`                  | `2026.11.30-ac80ddb03` | https://hub.docker.com/r/searxng/searxng/tags (the newest dated tag on 2026-12-01; `latest` is not pinned) |

The search component's setup follows
https://www.mongodb.com/docs/search/self-managed/current/installation/docker/.
That page gives `docker run` commands, not a compose file, and its sample is
"insecure, for local experimentation": the compose here is a translation of it.

## To check before the first deploy

None of these has been run: the compose was only validated with
`docker compose config`.

1. **`setParameter` names.** mongod is started with `mongotHost`,
   `searchIndexManagementHostAndPort`, `useGrpcForSearch` and `searchTLSMode`
   as `--setParameter`. Check each is accepted by `mongo:8.3.17` (`docker logs
   ruxia-mongo`), and whether `skipAuthenticationToSearchIndexManagementServer`
   is needed: our mongod has no access control, and the docs' sample sets it to
   `false`.
2. **mongot config path.** `./mongot/mongot.yml` is mounted at
   `/mongot-community/config.default.yml`, the path the docs use. Check mongot
   starts from it (`docker logs ruxia-mongot`).
3. **`curl` (or `wget`) in the mongot image.** Its healthcheck tries both
   against `localhost:8080/health`. The docs run the check from the host, so
   neither is guaranteed. If both are missing, `mongot` stays unhealthy and
   `api-migrate` never starts: replace the check (a TCP probe) or
   `depends_on` `service_started`.
4. **Secret file mode.** `MONGOT_PASSWORD` is mounted at
   `/run/secrets/mongot_password`; the docs say `chmod 400` and no trailing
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
   ollama list` shows it, and that nothing else is on `egress`.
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
