# ruxia-api: rules for agents and contributors

The GraphQL API of ruxia, a messaging app whose contacts are AI personas: Bun, alxia,
GraphQL Yoga, `@softistx/mongo`, `@softistx/redis`, `@softistx/s3`, `@softistx/janus` (accounts, roles, invitations; sign-in is Clavix's, see
[docs/clavix.md](docs/clavix.md)) and
the house AI SDK `@softistx/ai-*`. The specification is [docs/spec.md](docs/spec.md), the
roadmap [docs/roadmap.md](docs/roadmap.md).

The owner's rules for every repository are in `~/.claude/CLAUDE.md`; this file states
only what is ruxia-api's own. The stack's conventions are the `alxia-graphql-api` plugin's
(`build-an-alxia-graphql-api`, `add-a-module`, its `conventions-reviewer`), and they
apply here **in full**: every rule of those skills counts as stated in this file, so the
`conventions-reviewer` counts it, except where a line below departs from it (single
tenant: no `scoped()` tenancy). Background jobs that keep a module's data current while
the server runs (such as `models.probe.ts`) are the `reload` role under another name.
**System jobs**: the boot `sweep` (`sweepRuns`) and the daily `purge`
(`ConversationsPurge`) are started from `server.ts` only, never by a request or a
spec (specs call `tick` themselves), through an explicit ticker port that is
unref'd. They may read and delete across owners (raw, no viewer), because no
member owns them, but they never expose content: nothing they read is logged,
returned or mailed beyond ids and counts. The purge takes each conversation by a
conditional claim (`purgingAt`) that a restore cannot pass. It also hard-deletes the messages a member deleted past the restore window, in live conversations. The purge never touches
`spend` (the figures ledger that budgets read).
The voice module adds one more, the daily `VoiceClipsPurge` (same ticker port): it deletes the clips older than the retention across owners (raw, `voiceClips` only, no viewer), and logs and returns no content. The personas add the daily `PersonaAvatarsPurge` (same ticker port): it removes the `persona-avatars` uploads older than 24 h that no persona, conversation snapshot or member carries (the record claimed first, then its files; raw, no viewer, no content). The studio adds the daily `StudioDraftsPurge` (same ticker port): it deletes the AI drafts last changed more than 30 days ago across owners (raw, `studioDrafts` only, no viewer), and logs and returns no content. The projects add two more system jobs, started from `server.ts` only: the
`IndexingWorker` (the `indexing` queue of `@softistx/redis`, or `localQueues` in
this process without `REDIS_URL`) and the daily `ProjectsPurge` (same ticker port
and `purgingAt` claim as the conversations'). They read and write across owners
(raw, no viewer) and never log or return content. Vector search is behind the
`VectorIndex` port (MongoDB `$vectorSearch` in production, in-memory cosine in
specs): every search names the owner and one project.
The **budget alert** is a background notice, not a ticker job: it runs after a run's end
without a request viewer, writes only `budgetAlerts`, and mails the member through
`auth.mailer` in the background (a failed send is logged, never retried).

The **calls** module (`src/modules/calls`, person-to-person audio and video) adds `CallsSweep`
(same ticker port, started from `server.ts` only, specs call `tick`): every 10 seconds it
misses the calls that rang their 30 seconds across members (raw, no viewer), tells both
parties on the live stream and gives the callee a `call-missed` notice; it exposes no content.
`CallsPurge.ofMember` deletes a member's calls, the transcripts of those calls and what the member said
in group calls, on account deletion (no flow calls it yet). Deleting a group, Cercle or channel deletes
its transcripts too.
A finished transcribed call posts one `CALL_SUMMARY` message from the `call-summaries` queue
(`CallSummaries`, `CallSummaryPosts`); the transcript is read through that message, never copied.
Calls raise two notices through the `NoticePort` (the way the social module does):
`call-incoming` (sensitive, push; `/calls?incoming=<callId>`) and `call-missed` (`/calls`).
The `call-incoming` notice is withdrawn (`NoticePort.withdraw`, deleted from the centre) as soon as
the call stops ringing (answered, declined, cancelled or missed), so a missed call leaves one notice;
`startCall` is counted by `Throttle.callStarts` (10 a minute, fails open).
The **integration calls** (`integrationCalls`, `src/modules/integration`) add `IntegrationCallsSweep` (same
ticker port, started from `server.ts` only, specs call `tick`): every 5 minutes it ends the open calls of
consumer apps that saw no join for 24 hours (raw, across apps, no viewer); it exposes and logs no content.
Their relay rooms are `i-<appId>-<callId>`, apart from the member calls' `c-<id>`.
The **integration conversations** (`integrationMessages`, same module) add `IntegrationMessagesPurge` (same ticker port,
started from `server.ts` only, specs call `tick`): daily it soft-deletes the conversations idle past an app's
`messageRetentionDays` and removes for good, with their messages, those deleted over 7 days ago (raw, across apps,
no viewer); it exposes and logs no content, only counts.
The **integration webhooks** (`integration.webhook.*`, same module) add `IntegrationWebhookWorker`, the `integration-webhooks`
`@softistx/redis` queue worker (started from `server.ts` only, concurrency 4; specs call `WebhookDelivery.deliver`
themselves). Services never deliver: they tell a `WebhookEvents` port (`WebhookPublisher`, built by `createApp`, and by
`server.ts` for the sweep) once the change is written; it records a delivery and enqueues its id, never throws and
logs no content. The secret is sealed with `sealerFor(env.TOTP_KEYS, "ruxia/integration-webhook-secret")` under the app's
id and is returned by `set` (first time) and `rotate` only; neither it nor a body is logged or put in an error.

The **group call rooms** (`calls.rooms.*`, same module) add `CallRoomsSweep` (same ticker
port and interval): it reads the open `callRooms` across members, drops the participants
silent for 90 seconds and ends the empty rooms and those past `CALL_SECONDS`; ids only.
The **call assistant** (`calls.assistant.*`, same module) invites one assistant persona into a
call or room. Its fields live on the call and the room, and every write that ends one clears
them with `assistantUnset`; a new end path must too. The voice agent is the `AssistantAgent`
port (`wavixAssistant` by default: one session that listens to everyone, publishes as `agent`
and answers when named; a refused start, a full agent included, leaves the assistant in
writing with `voice: false`); every end path stops its session. `CallAssistantBrain` answers
its turns, in silence unless the speaker is in the call and has not opted out of AI, the
persona was named (or is being followed up), and the inviter's budget and the cap of turns
allow it; turns are kept sealed for 7 days (`callAssistantTurns`).
Its written answers (`CallAssistantChatService`) go through `personaAnswer`, shared with the
group personas, from the message's after-send hook in the background, and, for a sentence of
the transcript (`CallAssistantCaptionsService`, the transcript ingest's `onLine` port, a
voiced assistant left alone), with the last transcript sentences as its context; the turn is taken by one
conditional write, and the answer is stored under the inviter with `personaId`, so any reader of
`directMessages` tells a persona's words from a member's by `personaId`, never by `senderId`.
The cap of 8 and one open room per conversation are held by the database (one conditional
write, a unique partial index), never by a read before a write. Membership is the social
module's (`GroupsService.require`); a room id of another conversation is `calls.errors.not-found`.

- **Single-item deletes**: `deleteMcpServer(id)` answers the id of the one server it soft-deletes (an admin's one-at-a-time list; the slug stays taken). `deleteConversation(id)` and `restoreConversation(id)`
  return the conversation (an app departure from the bulk form of the stack
  skills: soft delete with a 30-day restore, one item at a time, the UI needs the
  entity for its undo). `deleteAttachment(id)` is single-item too: it is the UI's
  per-chip remove of one unsent upload, answers the id, and is refused once a message
  carries the file (Assumed, not answered: the recommended option, taken in the
  night window). The same holds for `deleteProject(id)` and `restoreProject(id)`
  (the project, as the conversation's: soft delete with a 30-day restore),
  `deleteProjectDocument(id)` (answers the id), `deletePersona(id)` and
  `deleteMemoryItem(id)`: per-item UI actions, not bulk ones (Assumed, not
  answered: the recommended option, taken in the night window).

- **Coordination**: the ruxia session in `~/workspace/dev/ruxia/` coordinates; send it
  status, merges, blockers and owner questions with a recommended option.
- **Branches**: `develop` is the default branch and there is no `main`. v1 is built on
  `feat/v1`: each slice is `feat/v1-<slice>` off it, PR'd with `--base feat/v1`.
- **Single tenant**: no workspaces and no `scoped()` tenancy; every owner collection is
  read with its `ownerId`, and a spec per module proves another member gets `not-found`.
- **Privacy**: the admin never reads members' conversations, messages, attachments,
  memory or projects; no resolver or script exposes them (a leak spec guards it).
  **The one exception is a report**: when a member reports a message, a snapshot of that
  message (sealed at rest, the report's id as context) is kept and shown to the admin as
  a 400-character excerpt, only while the report is open. No other message is ever read.
- **AI through `@softistx/ai-*` only**: no provider SDK, no hand-made SSE writer, no
  app-side embeddings or search client (`$vectorSearch` of our own MongoDB is not a
  search client). A gap is filed on softistx/ai and the slice waits.
- **Transports**: `/graphql` is the entry point; `POST /voice/brain` (the Wavix voice agent's brain: an SSE of `delta`/`done`/`error` over the persona's runs, bearer `WAVIX_AGENT_SECRET_FILE`, scoped by a live `voiceSessions` record of the room, or, for a `c-`/`r-` room, by the assistant's session on the live call); `POST /calls/transcripts` (the transcribing agent posts one sentence, behind the same bearer as `/voice/brain`; both are for the internal voice network only, so the public proxy must not forward them); `POST /integration/relay/events` (the relay's signed session events: presence and attendance of integration calls, verified with `WAVIX_RELAY_EVENTS_KEYS`); `/media` (the private bucket's `persona-avatars`, `attachments`, `project-documents`, `voice-clips` and `conversation-exports`),
  `GET /runs/:runId/events` (the SSE stream of a run, spec §1 and §4.5) and
  `GET /speech/:messageId` (the audio of a message read aloud, spec §4.13),
  `GET /direct/events` (the member's one live stream of direct and group messages, typing, presence and
  read receipts; the owner asked for realtime over one SSE stream per member, social slice 2) and
  `GET /integration/calls/:callId/live` (the live SSE stream of a class call; its bearer is a janus-signed live
  token scoped to the call and the participant, so it has no other guard; a refusal is a 401) are the transports
  beside it, through `@softistx/alxia-media`, `@softistx/ai-alxia` and `@softistx/alxia`. Any other route is
  asked about first.
- **Writes by a model are proposed actions** confirmed by the user (MCP, memory). The one departure is the artifact tools (`create_artifact`, `update_artifact`): they write only the member's own conversation, as text the API never runs, so they run inside the run.
- **Dynamic `import()` in `src/scripts/admin-create`** is deliberate (a bad argument is refused before the env or the database is loaded) and exempt from the static-import rule.
- **Wiring**: `src/app.ts` only chains `createApp`; its parts are in `src/wiring/` (`ports.ts` resolves the defaults, `services.ts` builds a request's services, `base.ts` the callers and probes, `*.routes.ts` and `graphql.route.ts` the routes). `src/app.ts` is the only importer.
- **Entry-point defaults**: `createApp` may default `adapters` (the provider seam, `serverModels`), beside `throttle`, `now`, `titleModelId`, `runtime` (the runs' host, one per app), `observers` (`aiTelemetry`, no content), `heartbeatMs` and `maxRunMs` (10 minutes), and the ports of the infrastructure it hands to the services: `media` (the private bucket), `statuses` (the Ollama probe's store), `mcp` (the MCP connector, `serverMcp`: the SSRF-guarded http transport), `webSearch` (`WebSearchTools`, an Ollama model's SearXNG tool, `SEARXNG_URL`), `embedder` (the embeddings, `EMBED_BASE_URL`), `vectors` (the `VectorIndex`) and `indexQueue` (the indexing queue), `webhookQueue` (the `integration-webhooks` queue, `serverWebhookQueue`), `callSummaries` (the `call-summaries` queue, `serverCallSummaryQueue`) and `voice` (`VoicePorts`: the Whisper and Piper servers of `WHISPER_URL` and `PIPER_URL` and the `gate` that bounds concurrent transcriptions, `serverVoice`, unavailable when unset), `callLiveEvents`, `liveAccess`, `relayAdmin`, `assistantAgent` (the call assistant's voice, `wavixAssistant` over `wavix`), `relayEventKeys` (`WAVIX_RELAY_EVENTS_KEYS`; none refuses every relay event) and `classMaxParticipants` (the integration calls' live stream: the Redis fan-out, the token and address, the relay's session closing (wavix-server's `closeParticipant` at `WAVIX_RELAY_ADMIN_URL`, a logging no-op when unset), and the class ceiling from `INTEGRATION_CLASS_MAX_PARTICIPANTS`; Assumed, not answered), `wavix` (`WavixPorts`: the live voice agent's minter, control API and relay address from the `WAVIX_*` variables, `serverWavix`, unavailable when unset), `clavixUsers` (`ClavixUsers`: what Clavix says of a user, read by its machine client, `serverClavixUsers`, 503 when unconfigured or down) and `clavixProfiles` (`ClavixProfiles`: members' names and photos read live from Clavix over `clavixUsers`, 5-minute cache, `serverClavixProfiles`), `accountPictures` (the shared Clavix account-picture handler behind `GET /media/accounts/:accountId/picture`, `serverAccountPictures`, visibility by `PictureAccess`) `machineTokens` (the `MachineTokens` port of the integration API's Clavix machine tokens: the integration audience and a verifier of the tenant's access tokens, `serverMachineTokens`, `null` when `CLAVIX_INTEGRATION_AUDIENCE` or `CLAVIX_ISSUER` is unset, so every machine token is refused and the keys still work) and and `clavix` (the `ClavixResource` that reads every route's viewer, `clavixViewer` by default; a spec's `resolveViewer` replaces it) (Assumed, not answered: the recommended option, taken in the night window, with `media` and `statuses` as precedent); no module defaults a port.
- **Module file roles**: beside `.model`, `.service`, `.resolver`, `.errors`, `.utils` and `.graphqls`, a module may hold a `.generator.ts` (which model writes for a member, shared by the drafts and the studio, `personas.generator.ts`), a `.janus.ts` (its reads of the janus ids a re-keyed record keeps, `members.janus.ts`) and a `.acceptance.ts` (one multi-step flow split from its service, `invitations.acceptance.ts`).
- **CI**: no workflow yet; the local green bar is the proof until one is added.
