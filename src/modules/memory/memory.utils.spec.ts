import { describe, expect, test } from "bun:test";
import { graphqlKindOf, kindOf } from "./memory.utils";

describe("kindOf", () => {
  test("maps the enum to the stored kind and keeps an absent one absent", () => {
    expect(kindOf("MOMENT")).toBe("moment");
    expect(kindOf("FACT")).toBe("fact");
    expect(kindOf(undefined)).toBeUndefined();
    expect(kindOf(null)).toBeUndefined();
  });

  test("graphqlKindOf maps back", () => {
    expect(graphqlKindOf("moment")).toBe("MOMENT");
    expect(graphqlKindOf("fact")).toBe("FACT");
  });
});
