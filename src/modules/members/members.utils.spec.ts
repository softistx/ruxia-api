import { describe, expect, test } from "bun:test";
import { profilePatch, settingsPatch, settingsView } from "./members.utils";

const base = {
  settings: {
    pushPreviews: true,
    voiceAutoPlay: false,
    defaultPersonaId: "p1",
    rememberWithoutAsking: false,
  },
};

describe("settingsPatch", () => {
  test("keeps what the input leaves out", () => {
    expect(settingsPatch(base, {})).toEqual({ settings: base.settings });
  });

  test("changes only what it names, the language as the locale", () => {
    const patch = settingsPatch(base, { language: "EN", voiceAutoPlay: true });
    expect(patch.locale).toBe("en");
    expect(patch.settings.voiceAutoPlay).toBe(true);
    expect(patch.settings.pushPreviews).toBe(true);
  });

  test("null clears the default persona", () => {
    expect(
      settingsPatch(base, { defaultPersonaId: null }).settings.defaultPersonaId,
    ).toBeNull();
  });
});

describe("settingsView", () => {
  test("shows the locale as the language beside the settings", () => {
    const view = settingsView({
      locale: "en",
      adultConfirmedAt: null,
      ...base,
    } as never);
    expect(view).toEqual({
      language: "EN",
      adultConfirmedAt: null,
      ...base.settings,
    });
  });
});

describe("profilePatch", () => {
  const profile = {
    name: " Ada Lovelace ",
    givenName: "Ada",
    familyName: "Lovelace",
    picture: "https://id.example.test/p/1.png",
  };

  test("takes the trimmed name, the names and the picture", () => {
    expect(profilePatch(profile)).toEqual({
      name: "Ada Lovelace",
      givenName: "Ada",
      familyName: "Lovelace",
      picture: "https://id.example.test/p/1.png",
    });
  });

  test("never blanks the name, but clears a removed picture and names", () => {
    expect(
      profilePatch({
        name: null,
        givenName: null,
        familyName: " ",
        picture: null,
      }),
    ).toEqual({ givenName: null, familyName: null, picture: null });
  });

  test("keeps only an http(s) picture URL", () => {
    expect(
      profilePatch({ ...profile, picture: "javascript:alert(1)" }).picture,
    ).toBeNull();
    expect(
      profilePatch({ ...profile, picture: "not a url" }).picture,
    ).toBeNull();
  });
});
