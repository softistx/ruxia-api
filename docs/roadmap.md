# Roadmap

A direction, not a commitment: entries carry no dates. The issues are the detail.

## Now

- **Calls v2** — calls grow beyond two people. Members get:
  - group calls of up to 8 from a group or a Cercle channel, a room they join and leave rather than a ringing call ([#237](https://github.com/softistx/ruxia-api/issues/237));
  - screen sharing, one screen at a time ([#238](https://github.com/softistx/ruxia-api/issues/238));
  - live transcription, visible to everyone in the call, with captions translated into each participant's language ([#239](https://github.com/softistx/ruxia-api/issues/239));
  - a call summary posted in the conversation, with the transcript ([#240](https://github.com/softistx/ruxia-api/issues/240));
  - an assistant in the call that answers when named ([#241](https://github.com/softistx/ruxia-api/issues/241)).

## Next

## Later

- Proactive messages from a persona (reminders, follow-ups).

## Not planned

- Public sign-up or several tenants: ruxia serves one team, and its Clavix tenant decides who gets in.
- Admin access to members' conversations.
- Companions and an 18+ layer for members: the product is centred on assistants. A private companions space remains for the super admin.

## Shipped

- **Class mode for integration calls** — a consumer app runs a class of up to 250 people on the call API: hosts publish camera, microphone and screen, with roster changes, raised hands and floor, mute, a class chat, presence and attendance ([#207](https://github.com/softistx/ruxia-api/issues/207)).
- **Integration API: calls and messages for other in-house apps** — audio and video calls, conversations and messages between an app's own users, with service keys or machine tokens and signed webhooks ([#183](https://github.com/softistx/ruxia-api/issues/183), [contract](integration.md)).
- **Studio, skills and message templates** — members describe an assistant, a skill or a template and edit the model's draft; skills attach to assistants and apply when they match or when forced; templates have `{variable}` placeholders.
- **Calls between friends** — 1:1 audio and video calls, with call history and call notices.
- **Voice** — voice messages, spoken replies and live voice conversations.
- **Human-to-human messaging** — profiles with a `@pseudo`, friends and invitations, direct messages, groups, Cercles with channels and moderation, notifications, polls, ephemeral and scheduled messages, search, and AI catch-up, translation and reply suggestions.
- **Clavix identity** — members sign in with Clavix, their name and photo come live from it, and mail goes through the in-house mail service.
- **v1: chat with AI personas** — personas, streamed conversations with branches, attachments, projects with document search, web search, MCP tools with confirmed writes, artifacts, long-term memory, budgets and administration.
- **Persona page and media** — a minimal persona creation, then the rest on the persona's own page, with `{{char}}` and `{{user}}` macros and a per-conversation scene.
