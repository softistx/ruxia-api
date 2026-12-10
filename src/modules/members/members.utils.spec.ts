import { describe, expect, test } from "bun:test";
import {
  displayName,
  fallbackName,
  pictureVersionOf,
  settingsPatch,
  settingsView,
} from "./members.utils";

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

describe("fallbackName and displayName", () => {
  test("the fallback is the part of the address before the @", () => {
    expect(fallbackName("ada@example.test")).toBe("ada");
    expect(fallbackName("@odd")).toBe("@odd");
  });

  test("Clavix's name wins, trimmed; a blank or missing one falls back", () => {
    expect(displayName({ name: " Ada Lovelace " }, "a@x.test")).toBe(
      "Ada Lovelace",
    );
    expect(displayName({ name: " " }, "a@x.test")).toBe("a");
    expect(displayName(null, "a@x.test")).toBe("a");
    expect(displayName(undefined, "a@x.test")).toBe("a");
  });
});

describe("pictureVersionOf", () => {
  test("none without a picture, stable, and different for another URL", () => {
    expect(pictureVersionOf(null)).toBeNull();
    const a = pictureVersionOf("https://id.example.test/p/1.png");
    expect(a).toBe(pictureVersionOf("https://id.example.test/p/1.png"));
    expect(a).not.toBe(pictureVersionOf("https://id.example.test/p/2.png"));
    expect(String(a)).toMatch(/^\d{1,10}$/);
  });
});
