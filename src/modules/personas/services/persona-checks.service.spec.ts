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
