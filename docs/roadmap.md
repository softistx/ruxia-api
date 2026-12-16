# Roadmap

A direction, not a commitment: entries carry no dates. The issues are the detail; the
tracking issue lists the v1 slices.

## Now

- **Studio** (integration branch `feat/refocus`). Members describe an assistant, a skill or a message template in a few words and get a draft written by the model, which they edit by hand, rewrite in whole or one text at a time, then save as the real item. Drafts are private to their author and expire 30 days after their last change. Generation is not streamed field by field yet.
- **Skills** (integration branch `feat/refocus`). Members write skills (a name, a description, instructions and text reference files, private or shared with the team) and attach up to ten to an assistant. At each reply the assistant applies the attached skills that match the message, and the member can force any skill they can read for one message; the reply shows which skills it used. v1 skills are text only and have no tools of their own.
- **Message templates** (integration branch `feat/refocus`). Members save messages with `{variable}` placeholders, private or shared with the team, search them, and fill one in with values to get the finished text. Only the owner edits or deletes a template; a missing value is refused rather than left blank.
- **v1: chat with AI personas** (integration branch `feat/v1`). The team gets:
  - invited accounts with the admin and member roles, no public sign-up;
  - personas of their own, shared with the team, and a featured catalogue the admin curates;
  - conversations with Claude or a local model, picked per conversation, the local ones
    shown offline when the Mac is off;
  - streamed replies that survive a lost connection, edit and regenerate with branches,
    search, export as Markdown or JSON;
  - attachments and vision, projects whose documents the persona can search (RAG), web
    search, MCP tools whose every write is confirmed, artifacts;
  - long-term memory per persona that each member can read and edit;
  - reactions, pins, a typing state, push notifications and voice (speech to text, text
    to speech);
  - a monthly budget per member with an alert at 80 % and a stop at 100 % for paid
    models, and team usage figures for the admin, who never reads members' conversations;
  - team settings the admin sets (default model, how long deleted items are kept before
    their purge) and an audit log of every admin action.

- **Studio de génération** : les membres écrivent librement un texte (biographie, scénario, message d'accueil, prompt d'image en anglais traduit) avec un persona en contexte, le regénèrent ou l'affinent, retrouvent leur historique et appliquent le résultat à un persona.

- **Human-to-human messaging**. Slice 1 (profiles, friends, invitations) is in progress. A member gets:
  - a profile with a `@pseudo` and a bio;
  - friends: requests by pseudo, a shareable link, accept, decline, remove and block;
  - invitations to the team by e-mail, within a quota the admin sets (5 by default), the inviter becoming a friend.

  Next slices: one-to-one conversations, then groups that mix members and personas.

- **Class mode for integration calls** (integration branch `feat/class-mode`, tracking [#207](https://github.com/softistx/ruxia-api/issues/207)). A consumer app can run a class, not only a meeting, on the same call API. It gets:
  - a call `mode` (`MEETING` by default, or `CLASS`) and a `participantCount`;
  - classes of 1 to 250 people with at least one host, where hosts publish their camera, microphone and screen and guests only listen;
  - roster changes while the class is open: add or remove up to 100 people at once, all or nothing, never the last host;
  - join answers that say what each person may send (`publish`) and where their screen share goes (`screenUser`).

- **Integration API: calls and messages for other in-house apps** (integration branch `feat/integration`, tracking [#183](https://github.com/softistx/ruxia-api/issues/183)). Another application's API, holding a service key, gets:
  - audio and video calls on the wavix relay between its own users: a room per call, a join token per participant, and metadata only (who, when, how long), never a recording;
  - conversations and messages between its users, with read state, closing and retention;
  - its records kept apart under its own namespaces, and signed webhooks for new messages and ended calls.

  Built, and waiting to land in `develop`; the contract for the consumer teams is [docs/integration.md](integration.md).

## Next

- **Companions**: companion personas (AI-companion style) in the same app, as a persona
  type: Assistant or Compagnon. Starts after v1 reaches staging; the v1 data model
  (ruxia-api#48) lands before. Tracking: [ruxia-api#49](https://github.com/softistx/ruxia-api/issues/49),
  slices #50 to #58. A member gets:
  - a structured profile compiled into the prompt;
  - media: avatar, cover, a chat background with a veil, and a gallery whose sensitive
    photos are blurred;
  - an 18+ gate for mature personas, with an admin team policy and unfiltered models only;
  - a relationship journal the member can edit;
  - presence: typing, online status and a mood on each reply;
  - photos sent by the model (`send_photo`) and voice messages;
  - opt-in proactive messages through notify (at most one a day, with quiet hours);
  - sharing with the team, and an admin catalogue.

- **v1.1: persona groups**: a conversation with several personas, each answering in turn
  or when named, with its own model, tools and memory.

- **House stack**: feedback through the pulsarix widget, mail through bumail (Mail API or SMTP), Clavix identity after its pilot (#36).

## Later

- Proactive messages from a persona (reminders, follow-ups).

## Not planned

- Public sign-up or several tenants: ruxia serves one invited team.
- Admin access to members' conversations.

## Shipped

- **Persona page and media (v1 fix)**. A member gets:
  - a minimal persona creation, then the rest on the persona's own page;
  - one Description field, with a scenario and a tagline beside it;
  - `{{char}}` and `{{user}}` macros in the persona's texts, `{{user}}` being the nickname
    the member chose for that persona (their own, also on a shared persona), else their
    display name;
  - gallery management for a persona's pictures;
  - a per-conversation scene (scenario) set when a conversation starts.
