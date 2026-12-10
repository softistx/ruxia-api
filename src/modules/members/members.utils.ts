import type { MemberSettingsInput } from "../../generated/graphql/resolvers";
import type { MemberDocument } from "./members.model";

// The `v` of `GET /media/accounts/:accountId/picture?v=`: a number that changes
// when the picture's URL at Clavix does (a 31-bit FNV-1a hash of it, nothing
// stored), so a new picture busts the year-long cache. null without a picture.
export function pictureVersionOf(url: string | null): number | null {
  if (url === null) return null;
  let hash = 0x811c9dc5;
  for (let i = 0; i < url.length; i += 1) {
    hash = Math.imul(hash ^ url.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 1) + 1;
}

// The update that applies a settings input to a member: only what the input
// names changes (`defaultPersonaId: null` clears it, absent keeps it). The
// language is the document's `locale`, answered back so the caller can mirror
// it on the account.
export function settingsPatch(
  member: Pick<MemberDocument, "settings">,
  input: MemberSettingsInput,
) {
  const { settings } = member;
  return {
    ...(input.language !== undefined &&
      input.language !== null && {
        locale: input.language === "EN" ? ("en" as const) : ("fr" as const),
      }),
    settings: {
      pushPreviews: input.pushPreviews ?? settings.pushPreviews,
      voiceAutoPlay: input.voiceAutoPlay ?? settings.voiceAutoPlay,
      defaultPersonaId:
        input.defaultPersonaId === undefined
          ? settings.defaultPersonaId
          : input.defaultPersonaId,
      rememberWithoutAsking:
        input.rememberWithoutAsking ?? settings.rememberWithoutAsking,
    },
  };
}

// A member's settings as the GraphQL type shows them.
export function settingsView(member: MemberDocument) {
  return {
    language: member.locale === "en" ? ("EN" as const) : ("FR" as const),
    adultConfirmedAt: member.adultConfirmedAt,
    ...member.settings,
  };
}

// What a member is called when Clavix gives no name (it is unreachable, or the
// account has none): the part of the address before the `@`.
export function fallbackName(email: string) {
  const local = email.split("@")[0]?.trim();
  return local ? local : email;
}

// The name to show: Clavix's live one, else the fallback.
export function displayName(
  profile: { name: string | null } | null | undefined,
  email: string,
) {
  return profile?.name?.trim() || fallbackName(email);
}
