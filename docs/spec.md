# ruxia-api: specification (v1)

The GraphQL API of ruxia, a messaging app whose contacts are AI personas. This document
is the v1 contract: modules, entities, rules and what each slice must deliver. The UI's
side is `ruxia-ui/docs/spec.md`; the slices are the issues listed in the tracking issue.

## 1. Scope and principles

- **Single tenant**: one team, no workspaces. Accounts are janus accounts with one role,
  `admin` or `member`. No public sign-up: an admin invites by e-mail, the invitation is
  proved by its token.
- **Privacy**: a conversation, its messages, attachments, memory and projects belong to
  their user. **The admin cannot read a member's conversations** (no resolver, script or
  admin view exposes them; a leak spec proves it). The admin sees usage figures only.
- **Retention**: kept until the user deletes them (soft delete, then a purge job after
  30 days). Export as Markdown or JSON.
- **Stack**: Bun, alxia (`@alxia/core`, `@alxia/graphql`, `@alxia/i18n`), GraphQL Yoga,
  `@softistx/mongo` (MongoDB 8), `@softistx/redis`, `@softistx/s3`, `@softistx/janus`,
  `@softistx/mail`, and the house AI SDK `@softistx/ai-*` (see §3). Conventions are the
  `alxia-graphql-api` plugin's (module per role, guards first, error codes inventory,
  committed `schema.graphql`, data migrations that only grow).
- **Transport**: GraphQL for everything; a run's events stream as Server-Sent Events
  through `@softistx/ai-alxia` (`agentEvents`). Media go through `@alxia/media` routes over
  a private bucket (keys in the schema, never URLs). The API has no public hostname: the
  UI's BFF calls it server side.
- **Deploy**: the VPS, Docker compose with `deploy.resources.limits` on every service
  (api, mongo, redis, seaweedfs or minio, searxng, whisper, piper, ollama-embed), light
  healthchecks, old images pruned after each deploy.

## 2. Models

| Provider                  | Package                  | Notes                                                                                                                 |
| ------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Claude                    | `@softistx/ai-anthropic` | streaming, thinking, prompt caching, vision; web search via the Anthropic server tool                                 |
| Ollama on the owner's Mac | `@softistx/ai-ollama`    | reached through a Cloudflare Tunnel behind Cloudflare Access; free (no cost counted); **offline** when the Mac is off |

- A **model catalogue** (`models` module) lists the enabled models: id, provider, label,
  capabilities (`tools`, `vision`, `thinking`, `webSearch`), context window, prices per
  million tokens (Claude only). The admin enables or disables models.
- **Availability**: Ollama models carry `available: Boolean!` from a cached health probe
  (every 30 s, Redis, short timeout). The UI greys an unavailable model as "offline"; a
  send to an offline model is refused with `models.errors.offline`.
- Each conversation picks its model (defaulting to its persona's), and may switch it
  between turns.

## 3. Reuse of the house AI SDK

| Need                                                                          | Package                                        | Status                                                          |
| ----------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------- |
| agent loop, zod tools, proposed actions (confirmed writes), structured output | `@softistx/ai-core`                            | shipped                                                         |
| Claude adapter                                                                | `@softistx/ai-anthropic`                       | shipped; server web search tool: **upstream**                   |
| Ollama adapter                                                                | `@softistx/ai-ollama`                          | shipped; health and installed models, image parts: **upstream** |
| conversation store and compaction                                             | `@softistx/ai-memory/mongo`                    | shipped (threads and messages scoped by owner)                  |
| MCP servers' tools as agent tools, confirmation for writes                    | `@softistx/ai-mcp/client`                      | shipped                                                         |
| request middleware (abort, language), SSE reply                               | `@softistx/ai-alxia`                           | shipped                                                         |
| run spans with `gen_ai.*` attributes                                          | `@softistx/ai-telemetry`                       | shipped                                                         |
| fake model in specs                                                           | `@softistx/ai-testing`                         | shipped                                                         |
| embeddings for RAG                                                            | `@softistx/ai-core` + `@softistx/ai-ollama`    | **upstream** (an embeddings port)                               |
| web search for Ollama models                                                  | —                                              | **upstream** (SearXNG tool)                                     |
| cost of a usage                                                               | `@softistx/ai-anthropic`                       | **upstream** (price table)                                      |
| a run that outlives its client, resumable SSE                                 | `@softistx/ai-alxia`                           | **upstream**                                                    |
| PDF attachments sent whole                                                    | `@softistx/ai-core` + `@softistx/ai-anthropic` | **upstream** (softistx/ai#154)                                  |

No app-side replacement is written for an upstream gap: the slice that needs it waits for
the release (`Temporary, until` only if the owner asks for a stopgap).

Branches, long-term memory, budgets, projects and the vector index are ruxia's own domain
(the SDK's roadmap leaves retrieval and cross-thread search to applications).

## 4. Modules

Each module: model, collections, SDL, service with spec, resolver, error codes, e2e spec.

### 4.1 `auth` and `members` (slice 1)

- Identity is Clavix's (password and passkey sign-in, second factor, sessions): the API
  verifies its DPoP-bound access tokens and reads the member from `sub`
  ([docs/clavix.md](clavix.md)). janus keeps only the accounts, roles and invitations.
- `Member { id, name, email, role: ADMIN | MEMBER, avatarKey, locale, createdAt, disabledAt }`.
- Admin: `inviteMember(email, role)`, `revokeInvitation`, `setMemberRole`,
  `disableMember`, `enableMember`. The last admin cannot be demoted or disabled.
- `acceptInvitation(token, name, password)` (anonymous, throttled per address).
- `viewer` query: the signed-in member, their role and budget status.
- Guards: `requireMember`, `requireAdmin` (in `src/auth` only).
- Bootstrap: `bun run admin:create <email>` creates the first admin.

### 4.2 `models`

`models` query (enabled models with availability), admin `setModelEnabled`, the health
probe, the price table (from upstream; overridable by a migration).

### 4.3 `personas`

- `Persona { id, ownerId, name, avatarKey, tagline, description, scenario, defaultModelId,
tools: { webSearch, artifacts, memory, mcpServerIds[] }, projectIds[], voiceId,
visibility: PRIVATE | TEAM, featured: Boolean, createdAt, updatedAt, version }`.
- A member creates, edits, duplicates and deletes their own personas; `visibility: TEAM`
  shares one read-only with the team (others may start a conversation or duplicate it).
- **Catalogue**: `catalogue(filter)` lists the team-visible personas; the admin curates
  `featured` personas and their order (`setPersonaFeatured`, `reorderFeatured`).
- Deleting a persona deletes its conversations too (soft delete, every owner's, with the
  purge delay to restore): none stays listed without its persona. The conversation keeps its
  snapshot of the persona's name and avatar, so a restored one still reads. Migration
  `2026-12-23-conversations-deleted-personas` applies it to the conversations of personas
  deleted before.
- **v1 additions**: `type: ASSISTANT | COMPANION`, `mature` and `age`, one free
  `description` (role, traits, interests, story, style, pronouns and instructions in one text;
  `{{char}}`/`{{persona}}` and `{{user}}` are macros replaced when the prompt is built, the text stored as written), an optional `scenario` (at most 2000 characters, its own
  section of the prompt), a `greeting`, an optional one-line `tagline` (at most 120; the catalogue
  falls back to the description's first sentence) compiled into the system prompt, and media keys (`coverKey`, `chatBackgroundKey`, a `gallery` of at most 12).
- **Gallery** (companions): up to 12 pictures `{ id, key, caption, sensitive }` in order, added several at once (all or nothing; the 13th is `gallery-full`), reordered (`reorderPersonaGallery`), captioned and flagged (`updatePersonaGalleryItem`, caption one line of at most 140 characters), removed (`removePersonaGalleryItem`); the avatar, the cover and the chat background are chosen from the gallery without copying the file (`setPersonaMediaRole`; `Persona.mediaRoles` says which picture holds each) or uploaded apart. Removing a picture clears the roles that used it. Only the owner changes the gallery; readers see it all, sensitive flag included. See CONTEXT.md, "Gallery".
  A mature persona needs `age >= 18`, a team that allows it (`allowMaturePersonas`), a member who
  called `confirmAdult` and a model an administrator marked `unfiltered`. The team allows them by
  default (owner, 2026-12-02); an administrator may forbid them. "Mode Play" (header
  `x-ruxia-mode: play`, the later Play Store app) refuses mature personas, their files and
  unfiltered models. Sexual content involving a minor is refused whatever the flags (persona text,
  member message, model output). See CONTEXT.md.
- **Nickname**: a member sets how a persona calls them (`setPersonaNickname`, read as
  `Persona.myNickname`), per member and persona, also on a shared one: the value of `{{user}}`,
  else their display name. Trimmed, one line, at most 60 characters; blank clears it. The rows
  outlive a soft-deleted persona. The member never sees raw macros in shown text:
  `Persona.greetingShown` and the listing `tagline` are expanded (`greeting` and `description`
  stay raw for editing).
- **One conversation per companion** (owner, 2026-12-02): a member has one thread with each COMPANION persona (`openCompanionConversation`, or `startConversation`, returns it); assistants keep several. `resetCompanionConversation(personaId, scenario?)` erases it for good (messages, attachments, memory of that persona, scene, pins) and starts it afresh; older companion threads stay stored but unlisted. See CONTEXT.md.
- **Roleplay convention**: a COMPANION always, an ASSISTANT with `roleplay: true` (the "Jeu de role" switch of Comportement; default false, migration `2026-12-12-personas-roleplay` backfills false), ends its system prompt with one block (`roleplayBlock(adult)`, worded with `{{char}}`/`{{user}}`). Two styles only: speech is plain text (no quotation marks), and the narration goes between single asterisks (`*...*`): it tells the actions AND the inner thoughts (first person is fine inside it), with no other marker. Its register follows the persona's settings: for a mature persona on an unfiltered model (`roleplayBlock(true)`) the narration may be as explicit as the speech, within the persona's intimacy level; otherwise it stays within the persona's limits; never any sexual content involving a minor. Another character's line starts with its name in bold (`**Marc :** ...`, or `**Marc**: ...`). **Several characters** (owner, 2026-12-03; no field, schema or flag): when a persona's name, description or scenario presents several characters (a duo, a trio…), a general rule of the block makes {{char}} all of them, for any number: one reply per turn in which any of them may act and speak, the model deciding who intervenes; each speech line starts with `**Name :** ` at the start of the reply and at each change of voice, the marker left out when the narration just before already names the speaker (`*Léa leans in.* Hi.`); each character keeps its own personality, temper, vocabulary, tone and short inner thoughts; a single-character persona keeps no marker for itself. The AI persona draft writes such a persona from a request that speaks of several characters (joint name, a description presenting each, a greeting in several voices). The member's `*...*` are seen by the model; only the legacy `((thoughts))` of older messages are still parsed and cut from the member messages sent to the model (stored messages are untouched); read-aloud keeps only speech (narration, thoughts and legacy `((...))` dropped, other characters' lines kept in the persona's voice, the `**Name :**` marker removed). The one parser, shared with the UI, is `src/modules/personas/personas.roleplay.rules.ts` (`parseRoleplay`, `withoutThoughts`, `spokenText`).
- **Creation is minimal**: name, type, optional avatar, a short description (the start of
  `description`), the mature flag and age, and the model (prefilled server-side). Everything else
  is set through `updatePersona`. Migration `2026-12-09-personas-description` merged the old
  profile fields and `personality` into `description` as labelled paragraphs.
- Errors: `personas.errors.not-found`, `.not-owner`, `.model-unavailable`, `.version-conflict`,
  `.mature-age-required`, `.mature-not-allowed`, `.adult-not-confirmed`, `.mature-model-filtered`,
  `.mature-play-mode`, `.minor-content`.

### 4.4 `conversations`

- `Conversation { id, ownerId, personaId, personaSnapshot, modelId, title, pinned,
archivedAt, deletedAt, lastMessageAt, activeLeafId, projectId?, scenario? }`.
- **Own scenario**: a conversation may carry its own `scenario` (at most 2000 characters,
  macros allowed), set at `startConversation` or later by `setConversationScenario`; it replaces
  the persona's scenario in that conversation's prompt only. Null (or cleared with a blank value)
  uses the persona's, and follows its later changes; the persona is never written.
  `Conversation.scenarioOverridden` says which applies.
- List: cursor connection, pinned first then by `lastMessageAt`, filters (persona, unread, archived),
  full-text **search** over titles and message text (MongoDB text index, owner-scoped).
- Title generated after the first exchange (a short `generateObject` on a cheap model).
- `exportConversation(id, format: MARKDOWN | JSON)` returns a media key of the file;
  `deleteConversation` (soft), `restoreConversation` within 30 days, purge job after.

### 4.5 `messages` and branches

- Messages form a **tree**: `Message { id, conversationId, parentId?, role: USER | ASSISTANT,
parts (text, image, attachment refs, tool calls and results, proposed actions,
citations, artifact refs), modelId, usage, cost, status: STREAMING | DONE | FAILED | STOPPED,
reactions[], pinned, createdAt }`.
- `sendMessage(conversationId, parentId?, text, attachmentIds[])` starts a run and returns
  its `runId`; the reply streams at `GET /runs/:runId/events` (SSE, through ai-alxia's
  detached runs, with a heartbeat). A run **continues when the client leaves** (a phone
  locks, a tab closes) and its events are buffered so a reconnect resumes from
  `Last-Event-ID`.
- `stopRun(runId)` aborts; the partial reply is kept with `status: STOPPED`.
- **Edit**: `editMessage(messageId, text)` creates a sibling user message and a new reply
  (a new branch). **Regenerate**: `regenerate(messageId, modelId?)` creates a sibling
  assistant message. `siblings` and `activeLeafId` let the UI switch branches
  (`setActiveBranch`).
- The model context is the path root → leaf, compacted by `@softistx/ai-memory`'s
  `compact` when it nears the window.
- **Reactions** (`react(messageId, emoji)`, one per user per emoji) and **pins**
  (`pinMessage`, `pinnedMessages(conversationId)`).
- **Typing indicator**: in a conversation it comes from the stream's own events
  (thinking, text, tool); for lists and push, `Conversation.runState: IDLE | THINKING |
TYPING | TOOL` is read from the live run's state in Redis.

### 4.6 `attachments`

- Upload through `@alxia/media` over a private `@softistx/s3` bucket: images (jpeg, png,
  webp, gif, ≤ 10 MB), PDF and text files (≤ 20 MB). MIME type sniffed server side.
- Images go to the model as `image` parts (Claude; Ollama vision once upstream). PDF:
  sent whole to Claude; for a model without document input its text is extracted (bounded,
  cached on the attachment) and a PDF with no readable text is refused.
- Voice messages (companions only): audio (webm, ogg, mp4, mp3, wav; ≤ 10 MB, ≤ 5 min) is
  transcribed at send; the model reads the transcript as the member's words, the part keeps
  `transcript` and `durationSeconds`, and a companion's reply to one is `Message.spoken`.
- Per-user upload throttle; keys only in the schema.

### 4.7 `projects` and RAG

- `Project { id, ownerId, name, instructions, documents[], personaIds[] }`: a member
  groups documents and conversations; a persona may be bound to projects.
- Documents: uploaded files (PDF, Markdown, text, docx later) chunked (~800 tokens,
  overlap 100), **embedded with Ollama `nomic-embed-text` on the VPS** (Assumed, not
  answered) through the upstream embeddings port, stored in `chunks` with a MongoDB 8
  vector index (768 dims, cosine), filtered by `ownerId` and `projectId`.
- Indexing is a background job (Redis queue through `@softistx/redis`); `Document.status:
PENDING | INDEXED | FAILED`.
- Retrieval is an agent tool `search_project(query)` given to runs in a project (top 6
  chunks, citations returned as parts), plus the project's `instructions` in the system
  prompt.

### 4.8 `memory` (long-term, per persona and user)

- `MemoryItem { id, ownerId, personaId, text, source: MODEL | USER, kind: FACT | MOMENT, createdAt, updatedAt }`:
  the relationship journal. A fact is lasting; a moment is something shared, shown to the
  model with its date. No affinity gauge.
- Tools given to a run when the persona enables memory: `remember(text, kind)` (a proposed
  action shown to the user, auto-confirmed when the user set "remember without asking"),
  `forget(id)`. The persona's memory items are injected in the system prompt (capped,
  newest first).
- The user lists (optionally by kind), edits, deletes and adds items (`memoryItems(personaId, kind)`,
  `updateMemoryItem`, `deleteMemoryItem`, `clearMemory(personaId)`).

### 4.9 `mcp-servers`

- Admin registers servers: `McpServer { id, name, slug, url (Streamable HTTP), authHeader
(sealed at rest, never returned), allowList[], enabled }`; stdio servers are not allowed
  on the VPS. A member reads the enabled ones; `url` and the header's name are the admin's.
- `testMcpServer(id)` lists its tools (never throws; a failure is the answer). Each persona
  enables the servers it uses (`tools.mcpServerIds`), for its owner's own conversations only.
- Tools come from `@softistx/ai-mcp/client` (`mcpTools`) with the prefix `mcp_<slug>_`;
  **every tool that is not annotated read-only is proposed and runs only once the user
  confirms** (`confirmAction(actionId)`, `rejectAction(actionId)`; TTL 15 min).
- Outbound requests go through an SSRF guard: https only, no private address after the DNS,
  no redirect, a 4 MiB body cap; `MCP_ALLOWED_HOSTS` lists the exceptions.
- Output framed as untrusted data (the SDK does it).

### 4.10 Web search

- Claude: the Anthropic server web search tool (upstream), citations kept as parts.
- Ollama: a SearXNG instance on the VPS (compose, limits), through the upstream tool.
- Enabled per persona (`tools.webSearch`); the search count is part of usage and cost.

### 4.11 Artifacts

- A tool `create_artifact({ kind: HTML | SVG | MARKDOWN | CODE | MERMAID, title, language?, content })`
  and `update_artifact(id, content)`; each update is a new version (at most 50 versions,
  100,000 characters, 50 artifacts per conversation). Offered when the persona has
  `tools.artifacts`; not a confirmed action (it writes the member's own conversation).
- `Artifact { id, conversationId, messageId, kind, title, language, latestVersion, versions[] }`
  with `artifact(id)` and `conversationArtifacts(conversationId)`, owner only; a message
  shows an artifact part (`MessageArtifactPart`); served to the UI
  as content (never executed by the API). The UI renders HTML and SVG in a sandboxed
  iframe on a separate origin-less `srcdoc` with a strict CSP (see UI spec).

### 4.12 Budgets and usage

- Every assistant message stores `usage` (input, output, cache read/write, searches) and
  `cost` in USD (Claude via the upstream price table; Ollama 0).
- `Budget { memberId, monthlyUsd }` set by the admin (default from settings). The month
  is the calendar month in America/Toronto.
- At **80 %** the member is alerted once (in-app notice and push, mail to the member);
  at **100 %** a send to a paid model is refused with `budgets.errors.exhausted` (Ollama
  stays usable). The admin may raise the budget at once.
- A run in flight is allowed to finish; its cost may overshoot slightly (documented).
- `usage(month)` for the viewer; admin `teamUsage(month)` per member and per model
  (figures only, never content).

### 4.13 Voice

- **Speech to text**: `transcribe(mediaKey)` → text, through a Whisper server on the VPS
  (faster-whisper HTTP, compose with limits).
- **Text to speech**: `GET /speech/:messageId` streams audio from Piper on the VPS with
  the persona's `voiceId` (a list of installed Piper voices per language).
- Recordings are a `voice-clips` media kind (uploader-only, throttled, removed after transcription), not attachments. A voice message sent in a conversation is an attachment instead (4.6), kept with the message.

### 4.14 Push

- Web Push (VAPID keys from the environment): `subscribePush(subscription)`,
  `unsubscribePush`. A push is sent when a reply finishes and the member has no open
  stream on it, and for budget alerts. Payloads carry no message text unless the member
  opts in ("show previews").

### 4.15 `admin`

- Members and invitations (§4.1), budgets (§4.12), model enablement (§4.2), MCP servers
  (§4.9), featured catalogue (§4.3), team usage, default settings (default budget,
  default model, retention purge delay).
- Audit log of admin actions (who, what, when). No access to conversations, messages,
  attachments, memory or projects of others.

### 4.16 `settings` (per member)

Language (fr, en), default persona, "remember without asking", push previews, voice
auto-play.

## 5. Security

- Guards first in every resolver; owner scoping on every owner collection (`ownerId` in
  every query; a spec per module proves another member gets `not-found`).
- Prompt injection: tool outputs (MCP, web, RAG chunks) are framed untrusted; writes go
  through proposed actions; artifacts never run on the app origin.
- Secrets: MCP auth headers encrypted with a key from the environment; never returned.
- Rate limits through the Throttle port (Redis): sign-in, invitation, sends per minute,
  uploads, transcriptions, companion resets (6 an hour, burst 3).

## 6. Out of v1

Proactive messages; persona groups (v1.1); conversations with humans (v2); native apps;
public sign-up; several tenants.
