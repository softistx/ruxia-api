import { defineNotices } from "@softistx/notify";

// The notice types the app sends (@softistx/notify). In-app and push are on by
// default; mail is the 24-hour digest (`notifications.digest.ts`), on by
// default only for what a member may miss: a message and a friend request.
// A direct message is sensitive: a locked screen shows a generic title, and
// its notice never holds the text (it names the sender only).
export const catalogue = defineNotices({
  types: {
    "direct-message": { sensitive: true, defaults: { mail: true } },
    // A group's message (muted per member) and a mention in it (never muted).
    "group-message": { sensitive: true },
    "group-mention": { sensitive: true, defaults: { mail: true } },
    // A mention in a channel of a Cercle (its other messages raise no notice).
    "cercle-mention": { sensitive: true, defaults: { mail: true } },
    // The decision on a report the member made.
    "report-decided": {},
    "friend-request": { defaults: { mail: true } },
    "friend-accepted": {},
    "invitation-accepted": {},
    // A persona the Compagnons/Assistants split moved to Compagnons (its
    // notice names the persona in `data.personaName`).
    "persona-moved": {},
    // A friend is calling (sensitive: a locked screen shows a generic title)
    // and a call nobody answered (missed, or cancelled while it rang).
    "call-incoming": { sensitive: true },
    "call-missed": {},
    // A group call started (quiet: in the app only; withdrawn when it ends).
    "group-call": { sensitive: true, defaults: { push: false } },
  },
});

export type NoticeType = keyof typeof catalogue.types;
export const NOTICE_TYPES = Object.keys(catalogue.types) as NoticeType[];
