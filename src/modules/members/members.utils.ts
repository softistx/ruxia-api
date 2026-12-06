import type { MemberSettingsInput } from "../../generated/graphql/resolvers";
import type { MemberDocument } from "./members.model";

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

// What Clavix says of a user's profile.
export interface ClavixProfile {
  name: string | null;
  givenName: string | null;
  familyName: string | null;
  picture: string | null;
}

// The update that makes a member's copy of the profile Clavix's. The name
// follows Clavix when it has one (never blanked); the given and family names
// and the picture follow it exactly, a removed picture included. The picture
// is kept only when it is an http(s) URL. The language stays the member's own
// setting (updateMemberSettings), never overwritten from Clavix's locale.
export function profilePatch(profile: ClavixProfile) {
  const name = profile.name?.trim();
  return {
    ...(name ? { name: name.slice(0, 200) } : {}),
    givenName: profile.givenName?.trim().slice(0, 200) || null,
    familyName: profile.familyName?.trim().slice(0, 200) || null,
    picture: httpUrlOf(profile.picture),
  };
}

function httpUrlOf(value: string | null) {
  if (!value || value.length > 2000 || !URL.canParse(value)) return null;
  const { protocol } = new URL(value);
  return protocol === "https:" || protocol === "http:" ? value : null;
}
