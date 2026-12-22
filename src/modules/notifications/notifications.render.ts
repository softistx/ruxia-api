import type { Render } from "@softistx/notify";
import type { NoticeType } from "./notifications.catalogue";

type Locale = "fr" | "en";

type CallKindWord = "AUDIO" | "VIDEO";

// The words of each notice. `name` is the sender's name when the channel may
// show it. A direct message never carries its text: the notice names the
// sender at most (the thread holds the words, sealed at rest).
const words = {
  fr: {
    generic: "Vous avez une notification",
    "direct-message": (name: string | null) =>
      name === null ? "Nouveau message" : `Nouveau message de ${name}`,
    "group-message": (name: string | null) =>
      name === null
        ? "Nouveau message dans un groupe"
        : `${name} a écrit dans un groupe`,
    "group-mention": (name: string | null) =>
      name === null ? "Vous avez été mentionné" : `${name} vous a mentionné`,
    "cercle-mention": (name: string | null) =>
      name === null
        ? "Vous avez été mentionné dans une Communauté"
        : `${name} vous a mentionné dans une Communauté`,
    "report-decided": () => "Votre signalement a été examiné",
    "friend-request": (name: string | null) =>
      name === null ? "Nouvelle demande d'ami" : `${name} veut être votre ami`,
    "friend-accepted": (name: string | null) =>
      name === null
        ? "Une demande d'ami a été acceptée"
        : `${name} a accepté votre demande`,
    "invitation-accepted": (name: string | null) =>
      name === null
        ? "Une invitation a été acceptée"
        : `${name} a rejoint Ruxia grâce à vous`,
    // `name` is the persona's name here, not a sender's.
    "persona-moved": (name: string | null) =>
      name === null
        ? "Un de vos personas a rejoint les Compagnons"
        : `${name} a rejoint les Compagnons`,
    // A call's notices say its kind; the incoming one's generic title (a
    // locked screen) names nobody.
    "call-incoming": (name: string | null, kind: CallKindWord) =>
      name === null
        ? "Appel entrant"
        : `Appel ${kind === "VIDEO" ? "vidéo" : "audio"} de ${name}`,
    "call-missed": (name: string | null, kind: CallKindWord) =>
      name === null
        ? "Appel manqué"
        : `Appel ${kind === "VIDEO" ? "vidéo" : "audio"} manqué de ${name}`,
    "group-call": (name: string | null) =>
      name === null
        ? "Appel de groupe en cours"
        : `${name} a lancé un appel de groupe`,
  },
  en: {
    generic: "You have a notification",
    "direct-message": (name: string | null) =>
      name === null ? "New message" : `New message from ${name}`,
    "group-message": (name: string | null) =>
      name === null ? "New message in a group" : `${name} wrote in a group`,
    "group-mention": (name: string | null) =>
      name === null ? "You were mentioned" : `${name} mentioned you`,
    "cercle-mention": (name: string | null) =>
      name === null
        ? "You were mentioned in a Community"
        : `${name} mentioned you in a Community`,
    "report-decided": () => "Your report has been reviewed",
    "friend-request": (name: string | null) =>
      name === null ? "New friend request" : `${name} wants to be friends`,
    "friend-accepted": (name: string | null) =>
      name === null
        ? "A friend request was accepted"
        : `${name} accepted your request`,
    "invitation-accepted": (name: string | null) =>
      name === null
        ? "An invitation was accepted"
        : `${name} joined Ruxia through you`,
    "persona-moved": (name: string | null) =>
      name === null
        ? "One of your personas moved to Companions"
        : `${name} moved to Companions`,
    "call-incoming": (name: string | null, kind: CallKindWord) =>
      name === null
        ? "Incoming call"
        : `${kind === "VIDEO" ? "Video" : "Audio"} call from ${name}`,
    "call-missed": (name: string | null, kind: CallKindWord) =>
      name === null
        ? "Missed call"
        : `Missed ${kind === "VIDEO" ? "video" : "audio"} call from ${name}`,
    "group-call": (name: string | null) =>
      name === null ? "Group call in progress" : `${name} started a group call`,
  },
} as const;

const localeOf = (value: string): Locale => (value === "en" ? "en" : "fr");

// Where a notice opens, an app path: a thread, or the contacts.
export function hrefOf(type: NoticeType, ref: string | null): string {
  if (type === "direct-message" && ref) return `/d/${encodeURIComponent(ref)}`;
  if ((type === "group-message" || type === "group-mention") && ref) {
    return `/g/${encodeURIComponent(ref)}`;
  }
  // A group call opens its thread: a group's, or a channel's.
  if (type === "group-call" && ref && !ref.includes("/")) {
    return `/g/${encodeURIComponent(ref)}`;
  }
  if ((type === "cercle-mention" || type === "group-call") && ref) {
    const [cercleId, channelId] = ref.split("/");
    return `/c/${encodeURIComponent(cercleId ?? "")}/${encodeURIComponent(channelId ?? "")}`;
  }
  // An incoming call opens the calls screen on that call; a missed one, the list.
  if (type === "call-incoming" && ref) {
    return `/calls?incoming=${encodeURIComponent(ref)}`;
  }
  if (type === "call-missed") return "/calls";
  if (type === "report-decided") return "/";
  if (type === "persona-moved") return "/compagnons";
  // A friend request names its sender, so the bell can answer it in place.
  if (type === "friend-request" && ref) {
    return `/contacts?from=${encodeURIComponent(ref)}`;
  }
  return "/contacts";
}

// The `render` of @softistx/notify. Without `preview` (a sensitive type, or a
// member who turned previews off) a push or a mail words a generic title; the
// in-app centre is the member's own screen and always names the sender.
// The sender's name is read live from the members when it is worded (only
// `fromId` is stored in a notice), never kept in the notice.
export type NamesOf = (
  ids: readonly string[],
) => Promise<{ id: string; name: string }[]>;

export const createRender =
  (names: NamesOf): Render<NoticeType> =>
  async (notice, context) => {
    const text = words[localeOf(context.locale)];
    const from = notice.data["fromId"];
    const shownName =
      typeof from === "string" && from !== ""
        ? ((await names([from]))[0]?.name ?? "")
        : "";
    // A persona's move names the persona, not a sender.
    const persona = notice.data["personaName"];
    const name =
      notice.type === "persona-moved"
        ? typeof persona === "string" && persona !== ""
          ? persona
          : null
        : shownName !== ""
          ? shownName
          : null;
    const href = hrefOf(notice.type, notice.ref);
    const kind: CallKindWord =
      notice.data["kind"] === "VIDEO" ? "VIDEO" : "AUDIO";
    const shown = context.channel === "inApp" || context.preview;
    if (
      !shown &&
      (notice.type === "direct-message" ||
        notice.type === "group-message" ||
        notice.type === "group-mention" ||
        notice.type === "cercle-mention" ||
        notice.type === "group-call")
    ) {
      return { title: text[notice.type](null), href };
    }
    if (notice.type === "call-incoming" || notice.type === "call-missed") {
      return { title: text[notice.type](shown ? name : null, kind), href };
    }
    if (!shown) return { title: text.generic, href };
    return { title: text[notice.type](name), href };
  };
