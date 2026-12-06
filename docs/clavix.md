# Clavix

ruxia-api is a Clavix resource server. ruxia-ui's BFF signs the user in at Clavix
(PAR, PKCE, DPoP) and sends the access token with its DPoP proof on every call.

## What the API verifies

`src/config/clavix.ts` (`clavixResource` of `@softistx/alxia-clavix`) on `/graphql`,
`/media`, `/runs/:id/events` and `/speech/:id` (everything but `/health` and `/ready`):

- the token is a Clavix access token for the audience (the API's bare origin, with a
  trailing slash), bound to a DPoP key whose proof matches the method and URL; a proof
  replay is refused (Redis store, memory in dev);
- `sub` is the member's id; a missing or deactivated account is 401 `inactive`; a failing
  lookup is 503, never 401;
- `auth_time` stands for the session's authentication instant, `amr` (`mfa`, `otp`,
  `hwk`, `swk`, `passkey`) for the second factor. The token carries no address, name or
  `email_verified`: an existing member's come from the janus account, an invitee's from
  Clavix's machine client (below).

Environment: `CLAVIX_ISSUER`, `CLAVIX_AUDIENCE`, `CLAVIX_API_ORIGIN`, `CLAVIX_SCOPE`,
and for `acceptInvitation` `CLAVIX_MACHINE_CLIENT_ID` and `CLAVIX_MACHINE_SECRET_FILE`
(the file mounted at `/run/secrets/ruxia-machine-client-secret`; scope `clavix:users.read`), `CLAVIX_WEBHOOK_SECRET_FILE` for the profile events. A janus bearer is refused, and so is a token with no DPoP key (`cnf.jkt`): 401
(Temporary: alxia-clavix has no require-bound option yet).

## Keeping the profile current

A member's name, given and family names and picture are Clavix's: they are edited on
the Clavix account page, never here. The API keeps a copy on the `members` document
(`name`, `givenName`, `familyName`, `picture`, the picture's absolute URL):

- at acceptance, from what the machine client reads of the user;
- afterwards, from Clavix's signed events `user.profileUpdated`, `user.avatarChanged`
  and `user.avatarRemoved` (`POST /webhooks/clavix`, Standard Webhooks, no access
  token: `clavixRoutes` leaves the path out). The handler reads the user again with the
  machine client and stores the result; it is idempotent, deduplicated in Redis
  (memory in development). The signing secret is the file `CLAVIX_WEBHOOK_SECRET_FILE`;
  without it the route answers 503 and Clavix retries.

The language stays the member's own setting (`updateMemberSettings`), not Clavix's
`locale`. `Viewer.pictureUrl` and `Member.pictureUrl` carry the picture URL for the
UI's server to fetch and serve from its own `/media` route; a browser never loads it.

## Removed

Sign-in (and the `SignInPayload` type), sign-out, password reset, step-up, second factor and passkey operations are
Clavix's now: the GraphQL operations are gone. Kept: `viewer`, the invitations, and the
roles (keyed on `sub`).

## Invitations

An account exists only through an invitation. The invitee signs up or in at Clavix first,
then the UI posts the mailed token with `acceptInvitation(token, name?)`, which needs that
signed-in viewer (401 otherwise). A Clavix user with no account yet has a provisional
viewer (`role` null, no address: every member operation is 403, `viewer` is null). The
acceptance reads the user from Clavix with the machine client (`src/config/clavix-users.ts`,
`machine.user({ id: sub })`: address, `emailVerified`, name; nothing from the BFF or the
token is believed), checks the token and that the verified address is the invitation's
(403 `invitations.errors.email-mismatch`), makes the janus account keyed on the `sub` (no
usable password), grants the role, records the member and answers the viewer. An address
that already has an account is 409 `already-member`; an account of the `sub` left with no
role and no member by an acceptance that stopped half-way is resumed, and a failure after
the account was made removes it. Clavix unreachable or the machine
client unset is 503 `auth.errors.unavailable`.

## Migration

`2026-12-20-clavix-subs` re-keys the records from the janus id to `sub` using the
import's `mapping.jsonl` (`CLAVIX_USER_MAPPING_FILE`). A mapping where `sub` is the old
id (the import keeps UUIDv7 ids) changes nothing. Nothing is deleted: the old `members`
and `memberBudgets` documents stay, marked `movedTo` (a member's address becomes a
placeholder) and left out of every read; the new member keeps the old id in
`members.janusId` until the cut-over is confirmed. `down` writes back the other way
(`janusId` null), and a new `up` reuses the documents.

## Gaps

- The janus password and role tuples keep the old id; `clavixViewerOf` finds them through
  `members.janusId`.
- No admin freshness or second-factor gate exists yet; `auth_time` and `amr` are carried
  on the viewer for it.
