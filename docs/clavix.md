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

## The profile is read live

A member's name, given and family names and photo are Clavix's: they are edited on
the Clavix account page (`<issuer>/account`), never here, and the API keeps **no copy**
of them in its database (a migration, `2026-12-06-members-clavix-profile`, unset the
stored ones). It reads them with the machine client (`machine.user({ id: sub })`,
`src/config/clavix-profiles.ts`):

- through a cache of five minutes (`redis.cache.profiles`, in memory without Redis);
- batched: `MembersService` reads a list through one DataLoader and
  `ClavixProfiles.of(subs)` asks Clavix for each id once, eight at a time, so a
  list of friends, direct messages, groups or members never makes one call per row;
- a read that fails is logged, not cached, and answers no profile: the name falls back
  to the part of the address before the `@` and the photo is absent (initials in the
  UI), so a list never fails for a name;
- Clavix's signed events `user.profileUpdated`, `user.avatarChanged` and
  `user.avatarRemoved` (`POST /webhooks/clavix`, Standard Webhooks, no access token:
  `clavixRoutes` leaves the path out) only **clear that member's cache entry**
  (`forgetProfile`); the next read is fresh. The handler is idempotent, deduplicated in
  Redis (memory in development). The signing secret is the file
  `CLAVIX_WEBHOOK_SECRET_FILE`; without it the route answers 503 and Clavix retries.

What stays the app's own: the `@pseudo` and bio (`profiles`), the persona avatars, the
language (`updateMemberSettings`, not Clavix's `locale`). `Member.name`, `Viewer.name`,
`Viewer.pictureUrl` and `Member.pictureUrl` (deprecated) carry the live values. The photo itself is
served by the API: `GET /media/accounts/:accountId/picture?v=<pictureVersion>`, the shared
`@softistx/alxia-clavix/picture` handler (`src/config/clavix-picture.ts`,
`src/modules/social/social.pictures.route.ts`). It reads the picture's URL from the live
profiles (their cache, cleared by the webhooks) and streams the image from the issuer's origin
only, with an `ETag` and a year-long private cache when `v` is given. A consumer app relays the
route from its own origin and builds the avatar `src` from the member's `id` (`memberId` on a
`Profile`) and `pictureVersion` (`Viewer`, `Member` and `Profile` have the field; it changes when
the picture does). Who may see whom (`PictureAccess`) is the visibility the GraphQL cards apply:
the member's own, their friends', the other side of a direct conversation, the members of a
group or of a Cercle they share, and every member for an administrator; a member either side
blocked sees none. A refusal, a member without a role, a missing picture and an unknown account
all answer 404 (the avatar shows initials); an unreachable Clavix answers 503. No operation
edits a name or a photo.

## Removed

Sign-in (and the `SignInPayload` type), sign-out, password reset, step-up, second factor and passkey operations are
Clavix's now: the GraphQL operations are gone. Kept: `viewer`, the invitations, and the
roles (keyed on `sub`).

## First sign-in (just-in-time provisioning)

Access is the Clavix tenant's: any user who presents a valid access token and has no
account here gets one on the first request (`src/modules/invitations/invitations.provision.ts`,
hooked in `clavixViewerOf`). It reads the user from Clavix (machine client) and requires
`emailVerified`; it makes the janus account keyed on the `sub`, grants the ordinary `member`
role (never `admin`) and records the member, as an accepted invitation does. One run per `sub`
(the acceptance's queue), idempotent; an account with no role and no member is completed.
An address held by another account, an unverified address or an unknown user is not
provisioned: a warning is logged where an address is taken, and the viewer stays provisional
(the UI shows its invitation-only page; the refusal is remembered 60 s). A Clavix that cannot
answer leaves the viewer provisional and is retried on the next request.

An invited person who signs in first is simply provisioned; accepting a still-pending
invitation afterwards succeeds for that member (role of the invitation, inviter befriended),
never lowers an administrator, and a spent token stays `already-member`.

## Invitations

An invitation grants a role (and friendship with the inviter). The invitee signs up or in at Clavix first,
then the UI posts the mailed token with `acceptInvitation(token)`, which needs that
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

The notice texts (`src/config/notify.ts`) read names through a second
`ClavixProfiles` instance, because `serverNotify` is built at import. With
Redis both instances share one cache, so a webhook's `forget` clears both;
without Redis (a development run) each keeps its own in-memory cache and a
change shows in a notice after at most five minutes. A webhook arriving while
a read is in flight can let the older profile be cached until the five minutes
end.
