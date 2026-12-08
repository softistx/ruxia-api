# Roadmap

A direction, not a commitment: entries carry no dates. The issues are the detail; the
tracking issue lists the v1 slices.

## Now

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

## Next

- **v1.1: persona groups**: a conversation with several personas, each answering in turn
  or when named, with its own model, tools and memory.

- **House stack**: feedback through the pulsarix widget, mail through bumail (Mail API or SMTP), Clavix identity after its pilot (#36).

## Later

- Proactive messages from a persona (reminders, follow-ups).

## Not planned

- Public sign-up or several tenants: ruxia serves one invited team.
- Admin access to members' conversations.

## Shipped

- **Refocus: assistants only** ([ruxia-api#168](https://github.com/softistx/ruxia-api/issues/168)). The app is
  an assistant and messaging app: companion personas, the 18+ layer (mature personas,
  unfiltered models, adult groups and Cercles, Play mode) and the generation studio are
  removed, and a migration deletes their data. AI persona drafts, assistants, voice, calls
  and social groups with persona guests stay.

- **Persona page and media (v1 fix)**. A member gets:
  - a minimal persona creation, then the rest on the persona's own page;
  - one Description field, with a scenario and a tagline beside it;
  - `{{char}}` and `{{user}}` macros in the persona's texts, `{{user}}` being the nickname
    the member chose for that persona (their own, also on a shared persona), else their
    display name;
  - a per-conversation scene (scenario) set when a conversation starts.
