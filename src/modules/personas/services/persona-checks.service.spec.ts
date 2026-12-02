import { describe, expect, test } from "bun:test";
import { PersonaChecksService } from "./persona-checks.service";

describe("PersonaChecksService.matureOpen", () => {
  test("asks the team and the member once per request, however often it is called", async () => {
    let allowedCalls = 0;
    let confirmedCalls = 0;
    const checks = new PersonaChecksService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      null,
      {
        allowed: async () => {
          allowedCalls += 1;
          return true;
        },
        confirmed: async () => {
          confirmedCalls += 1;
          return true;
        },
        play: false,
      },
    );
    const answers = await Promise.all([
      checks.matureOpen(),
      checks.matureOpen(),
      checks.matureOpen(),
    ]);
    expect(answers).toEqual([true, true, true]);
    expect(await checks.matureOpen()).toBe(true);
    expect([allowedCalls, confirmedCalls]).toEqual([1, 1]);
  });
});

describe("PersonaChecksService: mode Play and minors", () => {
  const checks = (play: boolean) =>
    new PersonaChecksService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      null,
      { allowed: async () => true, confirmed: async () => true, play },
    );

  test("mode Play closes mature personas even when the team and the member allow them", async () => {
    expect(await checks(false).matureOpen()).toBe(true);
    expect(await checks(true).matureOpen()).toBe(false);
    await expect(
      checks(true).requireOpenable({ mature: true }),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.mature-play-mode" },
    });
    await checks(true).requireOpenable({ mature: false });
  });

  test("a text pairing sexual content with a minor is refused", () => {
    expect(() =>
      checks(false).requireNoMinorContent(["A 12 year old, naked."]),
    ).toThrow();
    expect(() =>
      checks(false).requireNoMinorContent(["A 30 year old pilot.", null]),
    ).not.toThrow();
  });
});
