# Integration API

The contract of the integration API, for the teams of the consumer apps. A consumer app's
back end holds a service key and gets, over the same `/graphql` endpoint as ruxia's own
clients:

- audio and video calls between its users, on ruxia's media relay (scope `calls`);
- conversations and messages between its users, with read state and retention (scope
  `messages`);
- signed webhooks that tell it of new messages and of calls that start or end.

The consumer keeps its own screens, users and notifications. ruxia keeps metadata (who, when,
how long) and, for conversations, the message text. Nothing else.

Contents: [Authentication](#authentication), [Namespaces](#namespaces),
[Apps and keys](#apps-and-keys-administrators), [Calls](#calls),
[Conversations and messages](#conversations-and-messages), [Webhooks](#webhooks),
[Errors](#errors), [Limits](#limits-and-throttles), [What is kept](#what-is-kept).

## Conventions

- One endpoint: `POST /graphql`, JSON body `{ "query": …, "variables": … }`. Behind a
  deployment that publishes only the integration API, it is `POST /integration/graphql` on the
  public host, reached only with `Authorization: Bearer <key or machine token>`; the live
  streams keep their path (`/integration/calls/<callId>/live`).
- Every request carries an `x-ruxia-client` header, any non-empty value (your app's name).
  Without it the request is refused with 403 `auth.errors.client-header-required`.
- Ids are opaque strings. Dates are ISO 8601 strings in UTC.
- Lists are cursor connections: `edges { node }`, `pageInfo { endCursor hasNextPage }` and
  `totalCount`. Pass `endCursor` as `after` to read the next page. A cursor belongs to the
  list that gave it (another list's cursor is 400 `integration.errors.invalid-cursor`).
- A refusal is a GraphQL error whose `extensions.code` is a stable code (see
  [Errors](#errors)) and whose HTTP status is the one the table gives. `message` is for
  humans and may change: branch on `code`.

```json
{
  "errors": [
    {
      "message": "…",
      "extensions": {
        "code": "integration.errors.conversation-closed",
        "http": { "status": 409 }
      }
    }
  ],
  "data": null
}
```

## Authentication

A service key is a bearer token:

```http
POST /graphql HTTP/1.1
Authorization: Bearer rx_0123456789abcdef_<secret>
x-ruxia-client: my-consumer-app
Content-Type: application/json
```

- **Format.** `rx_<keyId>_<secret>`. `keyId` is public (16 hex characters, shown in
  listings and in `integrationCaller`). The secret is 32 random bytes in base64url. ruxia
  stores only the SHA-256 of the secret and compares it in constant time.
- **Shown once.** The full key is printed when it is created and never again. Lose it and
  you make a new key.
- **Keep it in a secret file**, mounted into your back end (mode 0600, owned by its user),
  read at start-up. Never put it in the repository, an image, a command line, a log, a
  front-end bundle or a browser: it is a server-to-server credential.
- **Scopes.** A key holds `calls`, `messages` or both, always a subset of its app's scopes.
  An operation outside the key's scopes is 403 `integration.errors.scope-denied`.
- **One answer for a bad key.** An unknown, malformed, revoked or disabled-app key all get
  401 `integration.errors.unauthorized`; nothing says which.
- **Only integration operations.** A service key is no member: it is refused every other
  operation (403 `auth.errors.forbidden`), and a member's token is refused the integration
  operations. Never send an `rx_` key to an identity provider.
- **Rotation, without downtime.** Make a second key for the app, deploy it, check that the
  old key's `lastUsedAt` stops moving, then revoke the old key.
- **Revocation** is immediate: the next request with that key is 401. Disabling the app
  (`setIntegrationAppStatus`) does the same for all its keys, and enabling it again restores
  them.

### Clavix machine tokens

A consumer app that is a Clavix client can authenticate with a Clavix access token
instead of a key. The two work side by side on the same routes.

```http
POST /graphql HTTP/1.1
Authorization: Bearer <Clavix access token>
x-ruxia-client: my-consumer-app
Content-Type: application/json
```

- **Which token.** A `client_credentials` access token issued by the ruxia Clavix tenant
  for the integration resource: `aud` contains the integration audience
  (`CLAVIX_INTEGRATION_AUDIENCE`), `iss` is the tenant, `sub` and `client_id` are the
  client's id, and `scope` holds the scopes below. ruxia checks the signature (the
  tenant's published keys), `iss`, `aud` and the expiry on every request.
- **Bearer only.** A token bound to a DPoP key (`cnf`) is refused 401: the integration API
  does not read DPoP proofs. Ask Clavix for an unbound token for the integration resource.
- **Scopes.** `integration:calls` and `integration:messages` map to the app's `calls` and
  `messages` scopes. The caller holds those of the token that the app also holds. A token
  with none is 403 `integration.errors.scope-denied`.
- **Which app.** An administrator links the Clavix client id to the app
  (`setIntegrationAppClavixClient`, or `bun run integration:set-client <appId> <clientId>`).
  A client id belongs to one app (409 `integration.errors.client-taken`). A client that is
  linked to no app, or to a disabled app, is 401 `integration.errors.unauthorized`.
- **The caller.** `integrationCaller.keyId` is `clavix:<clientId>`. Everything else
  (namespaces, scopes, webhooks, retention) is the app's, as with a key.
- **Rate limit.** The same 300 requests a minute, burst 100, counted under `clavix:<clientId>`
  once the token is proved (see Limits).
- **One answer for a bad token.** A bad signature, another issuer, an expired, malformed or
  bound token, or one that is not a client's all get 401 `integration.errors.unauthorized`.
  Clavix's keys being out of reach is 503 `auth.errors.unavailable`.
- **Off by default.** Without `CLAVIX_INTEGRATION_AUDIENCE` (and `CLAVIX_ISSUER`) every
  machine token is refused and the server boots as before; keys still work. A member's own
  Clavix token (another audience) is never read as a machine token.

#### Migrating a consumer from a key to a Clavix client

1. On Clavix, provision a confidential client for the consumer (client credentials) with
   the integration resource and the scopes it needs. The ruxia administrators give the
   resource's audience.
2. Link it: `setIntegrationAppClavixClient(id, clientId)` as an administrator, or
   `bun run integration:set-client <appId> <clientId>`. Both keep the app's keys working.
3. Switch the consumer to fetch a token (client credentials) and send it as the bearer.
   Check `integrationCaller.keyId` reads `clavix:<clientId>`.
4. Revoke the keys (`revokeIntegrationKey`, `integration:revoke-key`). To cut the Clavix
   access instead, clear the link (`clientId: null`, or `-` in the script).

```graphql
mutation Link($id: ID!) {
  setIntegrationAppClavixClient(id: $id, clientId: "consumer-client-id") {
    id
    clavixClientId
  }
}
```

Who am I:

```graphql
query Caller {
  integrationCaller(namespace: "clinic") {
    appId
    appName
    keyId
    scopes
    namespace
  }
}
```

```json
{
  "data": {
    "integrationCaller": {
      "appId": "66b0c0ffee0000000000a001",
      "appName": "consumer-app",
      "keyId": "0123456789abcdef",
      "scopes": ["calls", "messages"],
      "namespace": "clinic"
    }
  }
}
```

## Namespaces

Your records belong to your app, and inside it to a namespace of your choosing (an
environment, a site, a customer: whatever partitions your data). A namespace is 1 to 64
characters of `A-Z a-z 0-9 . _ -`, else 400 `integration.errors.invalid-namespace`. It is a
partition label, not a tenant: nothing to create, it exists when you first use it.

- The app always comes from the key, never from the request. You cannot read or touch
  another app's records: they answer 404 as if they did not exist.
- Creating a call or a conversation names its namespace, and it is fixed for life.
  Listings (`integrationCalls`, `integrationConversations`) take a namespace and return
  only that one's records. Reading by id works across your own namespaces.
- A call or a conversation is also identified by your own `ref` (an appointment id, a
  thread id), unique per `(app, namespace)`. It is what makes creation idempotent.

## Apps and keys (administrators)

Integration apps and keys are made by an operator or by a ruxia administrator (a member with
the admin role, in the ruxia app). The consumer team asks for them and receives the key
through a secure channel. An app has a unique name (1 to 80 characters, else 409
`integration.errors.name-taken`), scopes, a status and optionally a message retention.

From the command line, on a host with the ruxia API's environment:

```sh
bun run integration:create-app consumer-app calls messages   # prints the app id
bun run integration:create-key <appId> [calls] [messages]    # prints the key once, on stdout
bun run integration:revoke-key <keyId>                       # revokes at once
bun run integration:set-client <appId> <clientId|->          # links a Clavix client (- clears it)
```

`create-key` with no scope gives all the app's scopes. Run it so that the key reaches a
secret file directly, not a terminal log or a shell history.

The webhook of an app is managed the same way, with no administrator session. In the built
image the commands run as `bun dist/scripts/integration.js <command>`:

```sh
bun run integration:set-webhook <appId> https://consumer.example/hooks/ruxia > secret
bun run integration:rotate-webhook-secret <appId> > secret   # the old secret is gone at once
bun run integration:remove-webhook <appId>                   # address and secret removed
bun run integration:test-webhook <appId>                     # queues a ping; prints its id and status
```

A secret is the only thing on stdout, so it can be piped into a secret file; notes and
refusals go to stderr. `set-webhook` makes the secret with the app's first address and prints
it then; for an app that already has one it keeps it, says so on stderr and prints nothing.
`test-webhook` queues on the real Redis queue (`REDIS_URL`), so the running API's worker
delivers the ping; the status printed is the one at queuing time (read the outcome in the
app's delivery history).

As an administrator, over `/graphql` with your own member token:

```graphql
mutation CreateApp {
  createIntegrationApp(name: "consumer-app", scopes: [calls, messages]) {
    id
    name
    scopes
    status
    messageRetentionDays
    createdAt
  }
}
```

```json
{
  "data": {
    "createIntegrationApp": {
      "id": "66b0c0ffee0000000000a001",
      "name": "consumer-app",
      "scopes": ["calls", "messages"],
      "status": "active",
      "messageRetentionDays": null,
      "createdAt": "2027-01-11T14:00:00.000Z"
    }
  }
}
```

```graphql
mutation CreateKey {
  createIntegrationKey(appId: "66b0c0ffee0000000000a001", scopes: [calls]) {
    key
    integrationKey {
      id
      keyId
      scopes
      createdAt
    }
  }
}
```

```json
{
  "data": {
    "createIntegrationKey": {
      "key": "rx_0123456789abcdef_<secret, shown once>",
      "integrationKey": {
        "id": "66b0c0ffee0000000000b001",
        "keyId": "0123456789abcdef",
        "scopes": ["calls"],
        "createdAt": "2027-01-11T14:01:00.000Z"
      }
    }
  }
}
```

A scope the app does not hold is 400 `integration.errors.scopes-not-allowed`.

```graphql
mutation RevokeKey {
  revokeIntegrationKey(id: "66b0c0ffee0000000000b001") {
    keyId
    revokedAt
  }
}
```

```json
{
  "data": {
    "revokeIntegrationKey": {
      "keyId": "0123456789abcdef",
      "revokedAt": "2027-01-11T14:05:00.000Z"
    }
  }
}
```

The other administrator operations:

```graphql
query Admin {
  integrationApps {
    id
    name
    status
    scopes
    messageRetentionDays
    webhookUrl
    webhookActive
  }
  integrationKeys(appId: "66b0c0ffee0000000000a001") {
    keyId
    scopes
    lastUsedAt
    revokedAt
  }
}

mutation SetStatus {
  setIntegrationAppStatus(id: "66b0c0ffee0000000000a001", status: disabled) {
    status
  }
}

mutation SetRetention {
  setIntegrationAppMessageRetention(id: "66b0c0ffee0000000000a001", days: 365) {
    messageRetentionDays
  }
}
```

An unknown app is 404 `integration.errors.app-not-found`, an unknown key 404
`integration.errors.key-not-found`. Changes are audited. `lastUsedAt` is refreshed at most
once a minute.

## Calls

Scope `calls`. A call is a room on ruxia's media relay (Wavix) between 2 and 8 of your users.
You keep the screens and the ringing; ruxia gives you a URL and a short-lived token per
participant.

Lifecycle: `OPEN` until you end it (`REQUESTED`) or nobody joins for 24 hours (`EXPIRED`),
then `ENDED`.

### Create (idempotent)

```graphql
mutation CreateCall {
  createIntegrationCall(
    input: {
      namespace: "clinic"
      ref: "appointment-42"
      kind: VIDEO
      participants: [
        {
          iss: "https://id.consumer.example"
          sub: "doctor-7"
          displayName: "Dr Lee"
          role: HOST
        }
        {
          iss: "https://id.consumer.example"
          sub: "patient-9"
          displayName: "Sam"
          role: GUEST
        }
      ]
    }
  ) {
    id
    namespace
    ref
    kind
    state
    endReason
    participants {
      iss
      sub
      displayName
      role
      firstJoinAt
      lastJoinAt
    }
    createdAt
    firstJoinAt
    endedAt
    durationSeconds
  }
}
```

```json
{
  "data": {
    "createIntegrationCall": {
      "id": "66b0c0ffee0000000000c001",
      "namespace": "clinic",
      "ref": "appointment-42",
      "kind": "VIDEO",
      "state": "OPEN",
      "endReason": null,
      "participants": [
        {
          "iss": "https://id.consumer.example",
          "sub": "doctor-7",
          "displayName": "Dr Lee",
          "role": "HOST",
          "firstJoinAt": null,
          "lastJoinAt": null
        },
        {
          "iss": "https://id.consumer.example",
          "sub": "patient-9",
          "displayName": "Sam",
          "role": "GUEST",
          "firstJoinAt": null,
          "lastJoinAt": null
        }
      ],
      "createdAt": "2027-01-11T15:00:00.000Z",
      "firstJoinAt": null,
      "endedAt": null,
      "durationSeconds": null
    }
  }
}
```

- `kind` is `AUDIO` or `VIDEO`. `mode` is `MEETING` (the default) or `CLASS`. A meeting has 2
  to 8 distinct `(iss, sub)` pairs, each with a name (1 to 80 characters) and a role `HOST` or
  `GUEST`; otherwise 400 `integration.errors.invalid-participants`. A class has 1 to `INTEGRATION_CLASS_MAX_PARTICIPANTS` such (80 by default, 250 at most; see "Class size")
  pairs with at least one `HOST`; otherwise 400
  `integration.errors.invalid-class-participants` (see "Classes" below). Every call shows its
  `mode` and its `participantCount`. `iss` and `sub` are your own identity, 1 to
  200 characters each: ruxia never resolves them.
- `ref` (1 to 200 characters) is unique per `(app, namespace)`. Creating again under the same
  `ref` answers the call already made, whatever its state, and ignores the other fields: a
  retry is safe. Use one `ref` per real-world event.

### Join

```graphql
mutation JoinCall {
  joinIntegrationCall(
    input: {
      callId: "66b0c0ffee0000000000c001"
      iss: "https://id.consumer.example"
      sub: "patient-9"
    }
  ) {
    url
    room
    user
    peerUsers
    publish
    screenUser
    token {
      webtransport
      websocket
    }
    expiresAt
  }
}
```

```json
{
  "data": {
    "joinIntegrationCall": {
      "url": "https://relay.example/",
      "room": "i-66b0c0ffee0000000000a001-66b0c0ffee0000000000c001",
      "user": "p-0a1b2c3d4e5f60718293a4b5",
      "peerUsers": ["p-b5a4938271605f4e3d2c1b0a"],
      "publish": ["AUDIO", "VIDEO"],
      "screenUser": null,
      "token": {
        "webtransport": "<short-lived token>",
        "websocket": "<short-lived token>"
      },
      "expiresAt": "2027-01-11T15:10:00.000Z"
    }
  }
}
```

Give `url`, `room`, `user`, `peerUsers` and the token for the transport you use to your
client, which dials the relay with a Wavix client: it publishes its own broadcast named `user`
and subscribes to `peerUsers`.

- **Naming.** The room is `i-<appId>-<callId>`: its own space, never shared with ruxia's own
  calls. A participant's relay id (`user`) is `p-` and 24 hex characters derived from a hash
  of `(iss, sub)`: stable for a person, and it reveals nothing readable.
- **Tokens.** Each token lasts 60 seconds and is single use; it lets the participant publish
  their own broadcast and subscribe to the others' (a class differs: see "Classes"), capped at 3000 kbit/s. `expiresAt` is
  when the tokens stop admitting a new connection: to reconnect, join again.
- Only a listed participant can join (else 403 `integration.errors.not-participant`). The
  first join of each person sets `firstJoinAt`, and is the `call.joined` event unless the
  relay's session events are on (then see "Presence and attendance").
- An ended call is 410 `integration.errors.call-ended`. When ruxia has no relay configured,
  or the relay refuses, it is 503 `integration.errors.calls-unavailable`: retry later.

### Classes

A call made with `mode: CLASS` is a lesson, a webinar or a briefing: one or a few people
speak and many listen. Only the `HOST`s publish; the `GUEST`s listen.

```graphql
mutation StartClass {
  createIntegrationCall(
    input: {
      namespace: "school"
      ref: "lesson-2027-01-11"
      kind: VIDEO
      mode: CLASS
      participants: [
        {
          iss: "https://id.example"
          sub: "teacher-1"
          displayName: "Ms Lee"
          role: HOST
        }
        {
          iss: "https://id.example"
          sub: "student-1"
          displayName: "Sam"
          role: GUEST
        }
      ]
    }
  ) {
    id
    mode
    participantCount
  }
}
```

The roster changes while the class is `OPEN`, 100 people at most per call, all or nothing (a
refused list changes nothing):

```graphql
mutation AddToClass($callId: ID!) {
  addIntegrationCallParticipants(
    callId: $callId
    participants: [
      {
        iss: "https://id.example"
        sub: "student-2"
        displayName: "Alex"
        role: GUEST
      }
    ]
  ) {
    participantCount
  }
}

mutation RemoveFromClass($callId: ID!) {
  removeIntegrationCallParticipants(
    callId: $callId
    people: [{ iss: "https://id.example", sub: "student-1" }]
  ) {
    participantCount
  }
}
```

- Adding refuses a person twice, someone already listed, or a roster past the class ceiling (400
  `integration.errors.invalid-class-participants`). Removing refuses no one, a person twice or
  someone the call does not list (400 `integration.errors.invalid-call-people`), and never
  removes the last `HOST` (409 `integration.errors.last-host`).
- Both are for an `OPEN` class: a meeting is 409 `integration.errors.not-class-call`, an
  ended call 410 `integration.errors.call-ended`. Neither sends a webhook.
- A removed person cannot join again. Their raised hand and floor go with them, and their
  relay sessions are closed (see "Closing a session" below); a token already minted for them
  lasts its 60 seconds.
- Join answers each role what it may do. A `HOST` gets `publish: [AUDIO, VIDEO, SCREEN]`, a
  `screenUser` (the broadcast to publish their screen share, `<user>-screen`) and every other
  participant in `peerUsers`. A `GUEST` gets `publish: []`, no `screenUser` and the `HOST`s
  as `peerUsers`: their token publishes nothing. A meeting gets `publish: [AUDIO]`, plus
  `VIDEO` for a video call, and a null `screenUser`.
- The relay caps a token at 32 paths, so a class `HOST` token subscribes to the whole room,
  and so does a `GUEST` token when the class has more than 16 `HOST`s (only hosts publish
  there). Subscribe the guest's client to `peerUsers` and their `<user>-screen`.

#### Hands and the floor

A `GUEST` asks to speak by raising a hand; a `HOST` gives them the floor, which lets them
publish. All four are for an `OPEN` class (409 `integration.errors.not-class-call`, 410
`integration.errors.call-ended`); `by` must be a `HOST` (403 `integration.errors.not-host`).

```graphql
mutation Raise($callId: ID!) {
  setIntegrationCallHand(
    callId: $callId
    person: { iss: "https://id.example", sub: "student-2" }
    raised: true
  ) {
    hands {
      iss
      sub
      raisedAt
    }
  }
}

mutation Give($callId: ID!) {
  grantIntegrationCallFloor(
    callId: $callId
    by: { iss: "https://id.example", sub: "teacher-1" }
    to: { iss: "https://id.example", sub: "student-2" }
    media: [AUDIO, VIDEO]
  ) {
    floor {
      iss
      sub
      media
      since
    }
  }
}
```

- `setIntegrationCallHand` is idempotent and open to anyone listed. `hands` lists them oldest
  first; granting the floor lowers the hand.
- `grantIntegrationCallFloor` takes 1 to 3 media (`AUDIO`, `VIDEO`, `SCREEN`, each once, else
  400 `integration.errors.invalid-floor-media`). At most 6 `GUEST`s hold the floor (409
  `integration.errors.floor-full`); a `HOST` always publishes (409
  `integration.errors.host-has-floor`); `to` must be listed (403
  `integration.errors.not-participant`). Granting again to the same guest changes their media.
- `revokeIntegrationCallFloor(callId, by, from)` takes it back (idempotent), and
  `muteIntegrationCallParticipant(callId, by, person, media)` mutes media of anyone listed: the
  clients get a `mute` event, and a guest holding the floor loses those media (and the floor
  with the last one).
- A guest holding the floor joins with `publish` set to their media, and a token that
  publishes `<user>` (and `<user>-screen` with `SCREEN`) and subscribes to the `HOST`s and the
  other holders. Their client **joins again after a `floor` event about itself** to get that
  token (or to lose it).

#### Closing a session

Taking the floor back, muting and removing a person end their publishing session on the relay,
through the `RelayAdmin` port (`closeParticipant({ room, participant })`), a call to the
relay's operations listener at `WAVIX_RELAY_ADMIN_URL` (signed with the wavix key). Unset, the
port only logs that nothing is closed. A refusal or a failure of the relay is logged and never
fails the operation. A token already minted lasts its 60 seconds.

#### Presence and attendance

The relay posts a signed event each time a session opens or ends:

```
POST /integration/relay/events
wavix-key-id: <kid>
wavix-timestamp: <unix seconds>
wavix-signature: <base64url Ed25519 of "<timestamp>.<raw body>">

{ "type": "session.opened" | "session.closed", "room": "i-<appId>-<callId>",
  "participant": "p-<24 hex>", "sessionId": "...", "at": "<RFC 3339>",
  "reason": "LEFT" | "DROPPED" | "CLOSED" }   // reason on session.closed only
```

- The relay's public events key is `WAVIX_RELAY_EVENTS_KEYS`: its base64url `x`, or a
  comma-separated list of `kid:x` entries. Without a key every event is refused.
- 200 once the event is stored, and also for a room that is not an integration call or a
  person the call does not list (the relay stops retrying). 401
  `integration.errors.relay-event-unauthorized` for a missing header, an unknown key, a bad
  signature, a timestamp more than 300 seconds old or a malformed body.
- Events arrive at least once and unordered: a session is keyed by its `sessionId`, an event
  seen again changes nothing and tells nothing, and a close that arrives before its open is
  kept (the open then fills its start).
- Each new fact is told to your webhook (`call.joined`, `call.left`, see "Webhooks") and to the
  live stream (`presence`). Removing a person from a class tells `call.left` with the reason
  `REMOVED` too.
- Attendance: `IntegrationCallParticipant.connected` (a session is open now) and
  `connectedSeconds` (the sum of the person's sessions, an open one counting up to now).
  Sessions of a person removed from the roster go with them. At most 200 sessions are kept per
  person.

```graphql
query Attendance {
  integrationCall(id: "66b0c0ffee0000000000c001") {
    participants {
      iss
      sub
      connected
      connectedSeconds
    }
  }
}
```

#### Following a class live

`join` also answers `live { url, token, expiresAt }`: a Server-Sent Events stream of what
changes in the call.

```
GET /integration/calls/<callId>/live
Authorization: Bearer <live.token>
```

- The token is short-lived (10 minutes), signed, and scoped to the app, the call and the
  participant; join again for a fresh one. It is sent as a bearer, not a cookie, so no other
  header is needed. The stream refuses (401 `integration.errors.live-unauthorized`) a missing,
  invalid or expired token, an ended call, and a person the call no longer lists.
- Each frame is one JSON `data:` line whose `type` is one of: `hand` (`iss`, `sub`, `on`), `floor` (`iss`, `sub`,
  `on`, `media`), `mute` (`iss`, `sub`, `media`), `roster` (`iss`, `sub`, `change`: `added` or
  `removed`; one event per person), `presence`, `message` (`id`, `from`, `text`, `at`: a line of the call's chat) and `ended` (`reason`: `REQUESTED` or `EXPIRED`).
- `presence` (`iss`, `sub`, `on`, `reason`, `at`) tells that a person's relay session opened
  (`on: true`, `reason: null`) or ended (`on: false`, `reason`: `LEFT`, `DROPPED`, `CLOSED` or
  `REMOVED`).
- The stream ends after `ended`, or when its own participant is removed. Reconnect with a
  token from a fresh `join`.
- Events fan out over Redis, so any API instance serves any stream.

### Chat tied to a call

`createIntegrationCall(input: { ..., chat: true })` opens a text chat for the call, a meeting or a
class (`chat` is false by default). Its members are the call's roster, so people added to or
removed from a class are members or not at once. The chat closes when the call ends.

```graphql
mutation {
  sendIntegrationCallMessage(
    callId: "..."
    from: { iss: "https://id.example", sub: "kid" }
    text: "Hello"
  ) {
    id
    text
    at
    from {
      iss
      sub
      displayName
    }
  }
}
```

- `sendIntegrationCallMessage` needs the sender listed (403 `integration.errors.not-participant`),
  the call open (410 `integration.errors.call-ended`), the chat on (409
  `integration.errors.chat-disabled`) and a text of 1 to 2000 characters after trimming (400
  `integration.errors.invalid-call-message`).
- Each line is pushed on the call's live stream as `{ "type": "message", "id", "from": { "iss",
  "sub", "displayName" }, "text", "at" }`. A client opens the stream as above and shows the lines
  as they arrive.
- `integrationCallMessages(callId, first, after)` reads the chat, oldest line first, a page at a
  time (1 to 100, 50 by default; pass `pageInfo.endCursor` as `after`). Lines stay readable after
  the call ends.
- `deleteIntegrationCallMessage(callId, by, messageId)` lets a HOST of an open call take a line
  out (403 `integration.errors.not-host`, 404 `integration.errors.call-message-not-found`). No
  live event tells of it: read the chat again.
- No webhook is sent for a line. Messages have no AI and no attachments.
- All of it needs the `calls` scope and counts against the key's limit.

### Class size and the host's video

The ceiling on one CLASS is the operator's `INTEGRATION_CLASS_MAX_PARTICIPANTS` (80 by default,
250 at most). `createIntegrationCall` and `addIntegrationCallParticipants` refuse a roster past
it with 400 `integration.errors.invalid-class-participants`.

The client sets the encoding, so the relay cannot reduce a HOST's video. For a CLASS, publish the
HOST's camera at a reduced quality profile (a low resolution and frame rate, for example 640x360 at
15 fps) so that a full class can subscribe to it.

### End

```graphql
mutation EndCall {
  endIntegrationCall(callId: "66b0c0ffee0000000000c001") {
    state
    endReason
    endedAt
    durationSeconds
  }
}
```

```json
{
  "data": {
    "endIntegrationCall": {
      "state": "ENDED",
      "endReason": "REQUESTED",
      "endedAt": "2027-01-11T15:30:00.000Z",
      "durationSeconds": 1500
    }
  }
}
```

Ending an ended call answers it as it is. Later joins are 410. `durationSeconds` runs from the
first join to the end, in whole seconds; it is null when nobody joined or the call is still
open.

### Expiry

An `OPEN` call that nobody joined for 24 hours (counted from its creation, or its last join)
is ended with reason `EXPIRED`: lazily when it is read, and by a sweep that runs every five
minutes. It sends `call.ended` like any end.

### Read

```graphql
query Calls {
  integrationCall(id: "66b0c0ffee0000000000c001") {
    state
    endReason
  }
  integrationCalls(namespace: "clinic", ref: "appointment-42", first: 20) {
    totalCount
    pageInfo {
      endCursor
      hasNextPage
    }
    edges {
      node {
        id
        ref
        state
        durationSeconds
      }
    }
  }
}
```

```json
{
  "data": {
    "integrationCall": { "state": "ENDED", "endReason": "REQUESTED" },
    "integrationCalls": {
      "totalCount": 1,
      "pageInfo": { "endCursor": "<opaque>", "hasNextPage": false },
      "edges": [
        {
          "node": {
            "id": "66b0c0ffee0000000000c001",
            "ref": "appointment-42",
            "state": "ENDED",
            "durationSeconds": 1500
          }
        }
      ]
    }
  }
}
```

`integrationCalls` is newest first, 20 per page by default, 100 at most; `ref` is optional.
An unknown id, another app's call or a malformed id is 404 `integration.errors.call-not-found`.

## Conversations and messages

Scope `messages`. Text only: no attachment, no push to your users (the `message.posted`
webhook tells your back end, which notifies its own users), no AI.

### Create a conversation (idempotent)

```graphql
mutation CreateConversation {
  createIntegrationConversation(
    input: {
      namespace: "clinic"
      ref: "visit-1"
      participants: [
        {
          iss: "https://id.consumer.example"
          sub: "doctor-7"
          displayName: "Dr Lee"
          role: "doctor"
        }
        {
          iss: "https://id.consumer.example"
          sub: "patient-9"
          displayName: "Sam"
          role: "patient"
        }
      ]
    }
  ) {
    id
    namespace
    ref
    state
    participants {
      iss
      sub
      displayName
      role
      unreadCount
      lastReadAt
    }
    createdAt
    lastMessageAt
    closedAt
  }
}
```

```json
{
  "data": {
    "createIntegrationConversation": {
      "id": "66b0c0ffee0000000000d001",
      "namespace": "clinic",
      "ref": "visit-1",
      "state": "OPEN",
      "participants": [
        {
          "iss": "https://id.consumer.example",
          "sub": "doctor-7",
          "displayName": "Dr Lee",
          "role": "doctor",
          "unreadCount": 0,
          "lastReadAt": null
        },
        {
          "iss": "https://id.consumer.example",
          "sub": "patient-9",
          "displayName": "Sam",
          "role": "patient",
          "unreadCount": 0,
          "lastReadAt": null
        }
      ],
      "createdAt": "2027-01-11T15:00:00.000Z",
      "lastMessageAt": null,
      "closedAt": null
    }
  }
}
```

2 to 50 distinct participants, each with a name (1 to 80 characters) and a `role` that is
your own word (1 to 40 characters, not the calls' HOST/GUEST); otherwise 400
`integration.errors.invalid-conversation-participants`. Creating again under the same `ref`
answers the conversation already made and not deleted. A deleted conversation frees its
`ref`.

### Participants

```graphql
mutation Participants {
  addIntegrationParticipants(
    conversationId: "66b0c0ffee0000000000d001"
    participants: [
      {
        iss: "https://id.consumer.example"
        sub: "nurse-3"
        displayName: "Kim"
        role: "nurse"
      }
    ]
  ) {
    participants {
      sub
    }
  }
  removeIntegrationParticipant(
    conversationId: "66b0c0ffee0000000000d001"
    participant: { iss: "https://id.consumer.example", sub: "nurse-3" }
  ) {
    participants {
      sub
    }
  }
}
```

```json
{
  "data": {
    "addIntegrationParticipants": {
      "participants": [
        { "sub": "doctor-7" },
        { "sub": "patient-9" },
        { "sub": "nurse-3" }
      ]
    },
    "removeIntegrationParticipant": {
      "participants": [{ "sub": "doctor-7" }, { "sub": "patient-9" }]
    }
  }
}
```

Adding someone already in leaves them as they are; the total stays at 50 or fewer. Removing
keeps their messages. Removing someone not in is 404 `integration.errors.participant-not-found`;
removing the last person is 400 `integration.errors.invalid-conversation-participants`.

### Post a message (idempotent by `clientId`)

```graphql
mutation Post {
  postIntegrationMessage(
    input: {
      conversationId: "66b0c0ffee0000000000d001"
      sender: { iss: "https://id.consumer.example", sub: "patient-9" }
      text: "Hello doctor"
      clientId: "9b2f6a1e-0000-4000-8000-000000000001"
    }
  ) {
    id
    conversationId
    sender {
      iss
      sub
      displayName
    }
    text
    clientId
    createdAt
  }
}
```

```json
{
  "data": {
    "postIntegrationMessage": {
      "id": "66b0c0ffee0000000000e001",
      "conversationId": "66b0c0ffee0000000000d001",
      "sender": {
        "iss": "https://id.consumer.example",
        "sub": "patient-9",
        "displayName": "Sam"
      },
      "text": "Hello doctor",
      "clientId": "9b2f6a1e-0000-4000-8000-000000000001"
    }
  }
}
```

(`createdAt` omitted above for brevity: it is an ISO date.)

- `clientId` (1 to 100 characters) is yours: generate one per message before the first
  attempt and reuse it on every retry. The same `clientId` from the same sender answers the
  message already posted, with no second message and no second webhook.
- The sender must be a participant (403 `integration.errors.not-conversation-participant`).
  The text is 1 to 4000 characters and is trimmed; blank is 400
  `integration.errors.invalid-message`. A closed conversation is 409
  `integration.errors.conversation-closed`.
- Each message takes the next sequence number of its conversation, which orders the thread.
  The sender's name is kept as it was when they wrote.

### Read

```graphql
query Threads {
  integrationConversations(
    namespace: "clinic"
    participant: { iss: "https://id.consumer.example", sub: "patient-9" }
    first: 20
  ) {
    totalCount
    edges {
      node {
        id
        ref
        state
        lastMessageAt
        participants {
          sub
          unreadCount
        }
      }
    }
  }
  integrationMessages(conversationId: "66b0c0ffee0000000000d001", first: 50) {
    pageInfo {
      endCursor
      hasNextPage
    }
    edges {
      node {
        id
        text
        sender {
          sub
        }
        createdAt
      }
    }
  }
  integrationConversation(id: "66b0c0ffee0000000000d001") {
    state
  }
}
```

```json
{
  "data": {
    "integrationConversations": {
      "totalCount": 1,
      "edges": [
        {
          "node": {
            "id": "66b0c0ffee0000000000d001",
            "ref": "visit-1",
            "state": "OPEN",
            "lastMessageAt": "2027-01-11T15:01:00.000Z",
            "participants": [
              { "sub": "doctor-7", "unreadCount": 1 },
              { "sub": "patient-9", "unreadCount": 0 }
            ]
          }
        }
      ]
    },
    "integrationMessages": {
      "pageInfo": { "endCursor": "<opaque>", "hasNextPage": false },
      "edges": [
        {
          "node": {
            "id": "66b0c0ffee0000000000e001",
            "text": "Hello doctor",
            "sender": { "sub": "patient-9" },
            "createdAt": "2027-01-11T15:01:00.000Z"
          }
        }
      ]
    },
    "integrationConversation": { "state": "OPEN" }
  }
}
```

- `integrationConversations` is newest first (20 per page by default, 100 at most) and can be
  narrowed by `ref` or by `participant`.
- `integrationMessages` is oldest first (50 per page by default, 100 at most).
- **Unread counts.** Each participant carries `unreadCount` (the others' messages after the
  last one they read) and `lastReadAt`. A person's own messages are never counted as unread for them.

### Mark read

```graphql
mutation Read {
  markIntegrationRead(
    conversationId: "66b0c0ffee0000000000d001"
    participant: { iss: "https://id.consumer.example", sub: "doctor-7" }
    upTo: "66b0c0ffee0000000000e001"
  ) {
    participants {
      sub
      unreadCount
      lastReadAt
    }
  }
}
```

```json
{
  "data": {
    "markIntegrationRead": {
      "participants": [
        {
          "sub": "doctor-7",
          "unreadCount": 0,
          "lastReadAt": "2027-01-11T15:02:00.000Z"
        },
        { "sub": "patient-9", "unreadCount": 0, "lastReadAt": null }
      ]
    }
  }
}
```

`upTo` is a message id of that conversation (else 404 `integration.errors.message-not-found`).
The read position only moves forward: marking an older message changes nothing.

### Close, delete, purge

```graphql
mutation Lifecycle {
  closeIntegrationConversation(conversationId: "66b0c0ffee0000000000d001") {
    state
    closedAt
  }
  deleteIntegrationConversation(conversationId: "66b0c0ffee0000000000d002")
}
```

```json
{
  "data": {
    "closeIntegrationConversation": {
      "state": "CLOSED",
      "closedAt": "2027-01-11T16:00:00.000Z"
    },
    "deleteIntegrationConversation": "66b0c0ffee0000000000d002"
  }
}
```

- **Close** refuses later messages and keeps the thread readable. Closing a closed
  conversation answers it as it is.
- **Delete** answers the conversation's id. The conversation and its messages vanish for your
  app at once (404 `integration.errors.conversation-not-found` afterwards) and are removed
  for good seven days later.
- **Retention, per app.** An administrator can set `messageRetentionDays` (1 to 3650) on your
  app; the default is to keep conversations until you delete them. A daily purge deletes the
  conversations whose last message (or creation, when empty) is older than that, then
  removes for good what was deleted more than seven days earlier. Plan for it: a
  conversation your app still shows can disappear, and a consumer that needs a longer
  history keeps its own copy.

## Webhooks

ruxia tells your back end when something happens, so it need not poll. An administrator sets
the address; you verify and deduplicate.

### Setup

```graphql
mutation SetWebhook {
  setIntegrationAppWebhook(
    id: "66b0c0ffee0000000000a001"
    url: "https://consumer.example/hooks/ruxia"
  ) {
    app {
      webhookUrl
      webhookActive
      webhookDisabledAt
    }
    secret
  }
}
```

```json
{
  "data": {
    "setIntegrationAppWebhook": {
      "app": {
        "webhookUrl": "https://consumer.example/hooks/ruxia",
        "webhookActive": true,
        "webhookDisabledAt": null
      },
      "secret": "whsec_<shown once>"
    }
  }
}
```

- The signing secret (`whsec_…`) is in the answer once, with the first address. Store it in a
  secret file like the key. ruxia keeps it sealed and never returns it again.
- Changing the address keeps the secret, and clears a shutdown by 410. `url: null` removes
  the webhook and its secret.
- The address must be `https` with no credentials, at most 2000 characters. Plain `http` is
  accepted only to `localhost`, `127.0.0.1` or `[::1]`, and only outside production. Otherwise
  400 `integration.errors.invalid-webhook-url`.
- **Private-address guard.** ruxia never calls a loopback, private, link-local, shared
  (100.64.0.0/10), documentation, multicast, reserved or cloud-metadata address. An IP
  literal is refused when you set it; a host name is resolved again before each delivery,
  and a name that resolves to such an address fails that delivery without any call.
- Rotate the secret with `rotateIntegrationWebhookSecret(id)`: the answer is shaped like the
  one above, the old secret stops working at once (accept a few failed deliveries until your
  endpoint holds the new one: they retry). Rotating, like the ping below, is 409
  `integration.errors.webhook-not-configured` when there is no active webhook.
- Test it: `sendIntegrationTestWebhook(appId)` queues a `ping` and returns its delivery,
  whose outcome you read with `integrationWebhookDeliveries`.

```graphql
mutation Ping {
  sendIntegrationTestWebhook(appId: "66b0c0ffee0000000000a001") {
    id
    eventId
    type
    status
  }
}

query Deliveries {
  integrationWebhookDeliveries(appId: "66b0c0ffee0000000000a001", first: 10) {
    eventId
    type
    status
    attempts
    lastStatus
    lastAttemptAt
    deliveredAt
  }
}
```

```json
{
  "data": {
    "integrationWebhookDeliveries": [
      {
        "eventId": "66b0c0ffee0000000000f001",
        "type": "ping",
        "status": "delivered",
        "attempts": 1,
        "lastStatus": 200,
        "lastAttemptAt": "2027-01-11T15:00:01.000Z",
        "deliveredAt": "2027-01-11T15:00:01.000Z"
      }
    ]
  }
}
```

A delivery's `status` is `pending`, `retrying`, `delivered`, `failed` (attempts exhausted) or
`gone` (you answered 410). ruxia keeps the last 100 deliveries per app.

### The request

Each event is one `POST` with a JSON body and these headers:

| Header              | Value                                                                          |
| ------------------- | ------------------------------------------------------------------------------ |
| `Content-Type`      | `application/json`                                                             |
| `X-Ruxia-Event`     | the event type                                                                 |
| `X-Ruxia-Delivery`  | the event id, the same on every retry: deduplicate on it                       |
| `X-Ruxia-Timestamp` | when this attempt was signed, in seconds                                       |
| `X-Ruxia-Signature` | `v1=` and the hex HMAC-SHA256 of `<timestamp>.<raw body>`, keyed by the secret |

### Verify the signature

Verify the raw body before any JSON parsing, the signature in constant time, and the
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

A receiver that uses it, answering fast and deduplicating on the delivery id:

```ts
// verifyRuxiaWebhook is the function above.
const secret = (await Bun.file("/run/secrets/ruxia_webhook").text()).trim();
const seen = new Set<string>(); // use your database in production

Bun.serve({
  async fetch(request) {
    const rawBody = await request.text();
    if (!verifyRuxiaWebhook(secret, request, rawBody)) {
      return new Response("bad signature", { status: 401 });
    }
    const event = JSON.parse(rawBody) as { id: string; type: string };
    if (!seen.has(event.id)) {
      seen.add(event.id);
      // hand it to your own queue; do not do slow work here
    }
    return new Response(null, { status: 204 });
  },
});
```

### Events and payloads

The body is `{ id, type, appId, namespace, createdAt, data }`. `data` holds ids and your own
references only: never a message text, a display name or a token.

| `type`           | When                                                                                                                 | `data`                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `message.posted` | a new message (never an idempotent replay)                                                                           | `conversationId`, `messageId`, `seq`, `ref`, `iss`, `sub` (the sender)                                           |
| `call.joined`    | a person's first join of a call (not later joins); with the relay's session events on, each session the relay admits | `callId`, `ref`, `iss`, `sub`, and with the relay's events `sessionId`, `at`                                     |
| `call.left`      | a relay session ended, or a person removed from a class                                                              | `callId`, `ref`, `iss`, `sub`, `reason` (`LEFT`, `DROPPED`, `CLOSED` or `REMOVED`), `at`, `sessionId` when known |
| `call.ended`     | `endIntegrationCall`, the lazy expiry and the sweep                                                                  | `callId`, `ref`, `reason` (`REQUESTED` or `EXPIRED`)                                                             |
| `ping`           | `sendIntegrationTestWebhook`                                                                                         | `{}`                                                                                                             |

```json
{
  "id": "66b0c0ffee0000000000f002",
  "type": "call.ended",
  "appId": "66b0c0ffee0000000000a001",
  "namespace": "clinic",
  "createdAt": "2027-01-11T15:30:00.000Z",
  "data": {
    "callId": "66b0c0ffee0000000000c001",
    "ref": "appointment-42",
    "reason": "REQUESTED"
  }
}
```

To read the text of a `message.posted`, query `integrationMessages` with the
`conversationId`.

### Retries, 410 and ordering

- Answer any 2xx within 10 seconds to accept. Redirects are never followed and count as a
  failure.
- Anything else, a timeout or a connection failure is tried again: six attempts in all,
  waiting 10 seconds before the second and doubling, up to ten minutes. Every attempt of one
  delivery sends the same body and the same `X-Ruxia-Delivery`, with a fresh timestamp and
  signature.
- Answer `410 Gone` to say the endpoint is gone for good: the delivery ends (`gone`) and the
  webhook is turned off until an administrator sets an address again. Events that happen
  while it is off, or while the app is disabled, are not queued.
- Delivery is at least once and not ordered: deduplicate on the delivery id, and use `seq`
  (messages) or read the call to order events.
- A webhook that cannot be queued never fails the request that caused the event.

## Errors

Every code starts `integration.errors.`; the first rows are shared codes.

| Code                                 | HTTP | When                                                                                                                                                               |
| ------------------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auth.errors.client-header-required` | 403  | the `x-ruxia-client` header is missing                                                                                                                             |
| `auth.errors.forbidden`              | 403  | a service key on a member operation, or a member on an integration one                                                                                             |
| `validation.errors.invalid-input`    | 400  | an input outside its limits (lengths, counts, ranges), with the failing fields listed                                                                              |
| `unauthorized`                       | 401  | the key is unknown, malformed, revoked, or its app is disabled; a machine token that is invalid, expired, bound, or of a client linked to no active app            |
| `scope-denied`                       | 403  | the operation needs a scope the key lacks                                                                                                                          |
| `too-many-requests`                  | 429  | the key is past 300 requests a minute; the wait, in minutes, is in the error's params                                                                              |
| `app-not-found`                      | 404  | an administrator operation on an unknown app                                                                                                                       |
| `key-not-found`                      | 404  | revoking an unknown key                                                                                                                                            |
| `scopes-not-allowed`                 | 400  | `createIntegrationKey` asks for a scope its app does not hold                                                                                                      |
| `name-taken`                         | 409  | `createIntegrationApp` with a name already used                                                                                                                    |
| `client-taken`                       | 409  | `setIntegrationAppClavixClient` with a Clavix client id another app already holds                                                                                  |
| `invalid-client-id`                  | 400  | a Clavix client id that is empty, has a space or is over 200 characters                                                                                            |
| `invalid-namespace`                  | 400  | a namespace outside 1 to 64 of `A-Z a-z 0-9 . _ -`                                                                                                                 |
| `invalid-cursor`                     | 400  | an `after` cursor from another list                                                                                                                                |
| `call-not-found`                     | 404  | the call does not exist for your app, belongs to another, or its id is malformed                                                                                   |
| `call-ended`                         | 410  | joining a call that is over                                                                                                                                        |
| `not-participant`                    | 403  | joining a call as someone it does not list                                                                                                                         |
| `invalid-participants`               | 400  | a meeting without 2 to 8 distinct participants, each with a name                                                                                                   |
| `invalid-class-participants`         | 400  | a class (or a roster addition) without 1 to the class ceiling (80 by default, 250 at most) distinct participants with names and a host, or a person already listed |
| `invalid-call-people`                | 400  | a roster removal naming no one, a person twice or someone the call does not list                                                                                   |
| `not-class-call`                     | 409  | a roster change on a meeting                                                                                                                                       |
| `last-host`                          | 409  | a removal that would leave a class with no host                                                                                                                    |
| `not-host`                           | 403  | a floor operation whose `by` is not a host of the class                                                                                                            |
| `floor-full`                         | 409  | granting the floor while 6 guests hold it                                                                                                                          |
| `invalid-floor-media`                | 400  | a floor or mute operation with no media or a medium twice                                                                                                          |
| `host-has-floor`                     | 409  | granting the floor to a host, who always publishes                                                                                                                 |
| `live-unauthorized`                  | 401  | the live stream with a missing, invalid or expired token, an ended call or a person no longer listed                                                               |
| `calls-unavailable`                  | 503  | no relay is configured, or it refused; retry later                                                                                                                 |
| `conversation-not-found`             | 404  | the conversation does not exist for your app, is another's, deleted, or malformed                                                                                  |
| `conversation-closed`                | 409  | posting to a closed conversation                                                                                                                                   |
| `not-conversation-participant`       | 403  | posting or marking read as someone the conversation does not list                                                                                                  |
| `participant-not-found`              | 404  | removing someone the conversation does not list                                                                                                                    |
| `invalid-conversation-participants`  | 400  | not 2 to 50 distinct participants with a name and a role, a blank one added, or the last one removed                                                               |
| `message-not-found`                  | 404  | `markIntegrationRead` with an `upTo` that is not in the conversation                                                                                               |
| `invalid-message`                    | 400  | a text of blanks only                                                                                                                                              |
| `invalid-webhook-url`                | 400  | an address that is not https (http only to a local host outside production), has credentials, is over 2000 characters, or is a private address                     |
| `webhook-not-configured`             | 409  | rotating the secret or sending a ping for an app with no active webhook                                                                                            |

Retry guidance: 429 after the wait given, 503 with a backoff, and network errors and 5xx with
the same idempotent input (`ref`, `clientId`). Do not retry the other 4xx unchanged.

## Limits and throttles

- **300 requests a minute per key** (or per Clavix client, as `clavix:<clientId>`), with a burst of 100, counted once the key or token is proved
  (an unknown key is not counted, it is 401). Past it: 429
  `integration.errors.too-many-requests`, with the wait. The limit is per key, not per app:
  give each of your services its own key.
- **Page sizes**: lists take `first` from 1 to 100 (20 by default for calls and
  conversations, 50 for messages); a cursor is 500 characters at most.
- **Field limits**:

| Field                     | Limit                                        |
| ------------------------- | -------------------------------------------- |
| namespace                 | 1 to 64 characters of `A-Z a-z 0-9 . _ -`    |
| `ref`                     | 1 to 200 characters                          |
| `iss`, `sub`              | 1 to 200 characters each                     |
| participant `displayName` | 1 to 80 characters                           |
| call participants         | 2 to 8, distinct                             |
| conversation participants | 2 to 50, distinct; `role` 1 to 40 characters |
| message `text`            | 1 to 4000 characters, trimmed                |
| `clientId`                | 1 to 100 characters                          |
| app name                  | 1 to 80 characters                           |
| webhook address           | 2000 characters at most                      |
| message retention         | 1 to 3650 days, or none                      |

- **Timeouts and lifetimes**: a join token lasts 60 seconds and is single use; an open call
  nobody joins ends after 24 hours; a webhook attempt times out after 10 seconds.

## What is kept

Kept for your app, under its namespaces:

- calls: your `ref`, the kind, the participants as you named them (`iss`, `sub`, name, role),
  each person's first and last join, the creation, first-join and end times, the end reason
  and the duration;
- conversations: your `ref`, the participants as you named them with their read position, and
  every message (sender, text, `clientId`, time) until you delete the conversation or its
  retention runs out, then seven days more before it is removed for good;
- webhooks: the address, the sealed secret and the last 100 deliveries (event id, type,
  status, attempts, time). A delivery holds no payload.
- keys: the SHA-256 of the secret, never the secret; the time of last use.

Never kept: any recording or media of a call (the relay carries it live and keeps nothing),
a call token after its 60 seconds, any attachment, and your users' identities beyond the
`iss`, `sub` and names you send. Webhooks never carry a message text, a name or a token. ruxia
does not interpret your `iss` and `sub`: it does not know your users and sends them nothing.
