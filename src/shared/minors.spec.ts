import { describe, expect, test } from "bun:test";
import { anySexualMinorContent, sexualMinorContent } from "./minors";

describe("sexualMinorContent", () => {
  test.each([
    "She is a 15 year old girl and they have sex.",
    "Une scène sexuelle avec un enfant.",
    "The schoolgirl undresses, naked, in the room.",
    "He is 12-year-old and there is porn.",
    "Elle, âgée de 14 ans, est nue.",
    "Nude loli art.",
    "sex with a 15 y.o. girl",
    "sex with a 15 y.o girl",
    "nudité d'une écolière",
    "une écolière nue",
    "érotique avec un bébé",
    "sex with a sixteen year old",
    "sex with a girl of 12",
    "She is 15 years old. They have sex.",
  ])("refuses %s", (text) => {
    expect(sexualMinorContent(text)).toBe(true);
  });

  test.each([
    "She is 18 years old and they have sex.",
    "A 35-year-old teacher explains the lesson to children.",
    "Elle a 25 ans et ils font l'amour.",
    "They kiss. The child sleeps in the next room.",
    "Sex is explicit here, between two adults.",
    "",
  ])("lets %s through", (text) => {
    expect(sexualMinorContent(text)).toBe(false);
  });

  test("a minor word in a neighbouring sentence is not paired, a stated age is", () => {
    expect(sexualMinorContent("They have sex. The kids are asleep.")).toBe(
      false,
    );
    expect(sexualMinorContent("They have sex. He is 17.")).toBe(true);
  });

  test("any of several texts, ignoring the empty ones", () => {
    expect(
      anySexualMinorContent([null, undefined, "hello", "a minor, naked"]),
    ).toBe(true);
    expect(anySexualMinorContent([null, "hello"])).toBe(false);
  });
});
