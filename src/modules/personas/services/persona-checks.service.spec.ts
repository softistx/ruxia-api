import { describe, expect, test } from "bun:test";
import { PersonaChecksService } from "./persona-checks.service";

describe("PersonaChecksService: minors", () => {
  const checks = new PersonaChecksService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    null,
  );

  test("a text pairing sexual content with a minor is refused", () => {
    expect(() =>
      checks.requireNoMinorContent(["A 12 year old, naked."]),
    ).toThrow();
    expect(() =>
      checks.requireNoMinorContent(["A 30 year old pilot.", null]),
    ).not.toThrow();
  });
});
