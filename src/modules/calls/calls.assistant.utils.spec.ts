import { describe, expect, test } from "bun:test";
import {
  addressNames,
  assistantFieldNames,
  assistantOf,
  personaIds,
} from "./calls.assistant.utils";
import { assistantFields } from "./calls.model";

describe("assistantUnset", () => {
  test("clears every assistant field of the models", () => {
    expect(assistantFieldNames.toSorted()).toEqual(
      (Object.keys(assistantFields) as typeof assistantFieldNames).toSorted(),
    );
  });
});

describe("call assistant helpers", () => {
  test("skip what is not an id", () => {
    expect(personaIds(["nope", "65f000000000000000000001"])).toHaveLength(1);
  });

  test("keep four names an agent can be addressed by", () => {
    expect(
      addressNames(["Al", "I", "x".repeat(41), "Iris", "Sage", "Nova", "Léo"]),
    ).toEqual(["Al", "Iris", "Sage", "Nova"]);
  });

  test("read an absent assistant as none", () => {
    expect(assistantOf({})).toEqual({
      personaId: null,
      by: null,
      sessionId: null,
    });
  });
});
