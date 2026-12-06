import { describe, expect, test } from "bun:test";
import { HEAT_REMINDERS } from "./personas.heat.rules";
import { REPLY_LENGTH_PLANS } from "./personas.reply-length.rules";
import {
  isRoleplay,
  parseRoleplay,
  ROLEPLAY_BLOCK,
  ROLEPLAY_REMINDER,
  roleplayBlock,
  roleplayReminder,
  spokenText,
  withoutThoughts,
} from "./personas.roleplay.rules";

// The kinds and texts of a message, for short assertions.
const shape = (text: string) =>
  parseRoleplay(text).map((s) => [s.kind, s.text, s.speaker] as const);
const kinds = (text: string) => parseRoleplay(text).map((s) => s.kind);

describe("parseRoleplay: speech, actions, thoughts", () => {
  test("plain text is one speech segment", () => {
    expect(shape("Bonjour, ça va ?")).toEqual([
      ["speech", "Bonjour, ça va ?", null],
    ]);
    expect(parseRoleplay("")).toEqual([]);
  });

  test("*text* is an action, its asterisks are markers", () => {
    expect(shape("Salut *sourit* ça va")).toEqual([
      ["speech", "Salut ", null],
      ["action", "sourit", null],
      ["speech", " ça va", null],
    ]);
    expect(parseRoleplay("*sourit*")[0]?.raw).toBe("*sourit*");
  });

  test("((text)) is a thought", () => {
    expect(shape("Oui. ((Il ment.)) Bien sûr.")).toEqual([
      ["speech", "Oui. ", null],
      ["thought", "Il ment.", null],
      ["speech", " Bien sûr.", null],
    ]);
  });

  test("the raws of the segments give the input back", () => {
    const text =
      "Hi *waves ((hm)) twice*\n**Marc :** yo *nods* ((x))\n2*3*4 **bold** ((open";
    expect(
      parseRoleplay(text)
        .map((s) => s.raw)
        .join(""),
    ).toBe(text);
  });

  test("an action may span lines", () => {
    expect(shape("*Elle entre.\nElle sourit.*")).toEqual([
      ["action", "Elle entre.\nElle sourit.", null],
    ]);
  });

  test("a multi-line message mixes the kinds line by line", () => {
    expect(kinds("Salut\n*sourit*\n((hm))\nAu revoir")).toEqual([
      "speech",
      "action",
      "speech",
      "thought",
      "speech",
    ]);
  });
});

describe("parseRoleplay: thoughts", () => {
  test("a thought never closed runs to the end of the text", () => {
    expect(shape("Ok ((je me demande")).toEqual([
      ["speech", "Ok ", null],
      ["thought", "je me demande", null],
    ]);
  });

  test("a thought wins inside an action and splits it", () => {
    expect(shape("*soupire ((fatigué)) et s'assoit*")).toEqual([
      ["action", "soupire ", null],
      ["thought", "fatigué", null],
      ["action", " et s'assoit", null],
    ]);
  });

  test("asterisks inside a thought are plain thought text", () => {
    expect(shape("((il *dit* vrai))")).toEqual([
      ["thought", "il *dit* vrai", null],
    ]);
  });

  test("a thought ends at the first closing pair", () => {
    expect(shape("((a (b) c)) d")).toEqual([
      ["thought", "a (b) c", null],
      ["speech", " d", null],
    ]);
    expect(kinds("(((a)))")).toEqual(["thought", "speech"]);
    expect(spokenText("(((a)))")).toBe(")");
  });

  test("a single parenthesis is speech", () => {
    expect(shape("Oui (enfin non)")).toEqual([
      ["speech", "Oui (enfin non)", null],
    ]);
  });

  test("a thought crossing a line stays one thought", () => {
    expect(shape("((ligne un\nligne deux)) fin")).toEqual([
      ["thought", "ligne un\nligne deux", null],
      ["speech", " fin", null],
    ]);
  });
});

describe("parseRoleplay: asterisks", () => {
  test("an asterisk inside a word is not a marker", () => {
    expect(kinds("2*3*4 = 24")).toEqual(["speech"]);
    expect(kinds("a*b et c*d")).toEqual(["speech"]);
  });

  test("an asterisk followed by a space opens nothing", () => {
    expect(kinds("5 * 3 * 2")).toEqual(["speech"]);
    expect(kinds("* un item\n* un autre")).toEqual(["speech"]);
  });

  test("an asterisk never closed stays speech", () => {
    expect(shape("*sourit sans fin")).toEqual([
      ["speech", "*sourit sans fin", null],
    ]);
  });

  test("a closing asterisk must follow a non-space and not precede a letter", () => {
    // `*puis` is no closer (a space before it), the last `*` is.
    expect(shape("*sourit *puis rit*")).toEqual([
      ["action", "sourit *puis rit", null],
    ]);
    // `*this` is followed by a letter: no closer, so no action at all.
    expect(shape("*like*this")).toEqual([["speech", "*like*this", null]]);
    expect(shape("*like*this ok*")).toEqual([["action", "like*this ok", null]]);
  });

  test("an action may be followed by punctuation", () => {
    expect(shape("*rit*, puis *part*.")).toEqual([
      ["action", "rit", null],
      ["speech", ", puis ", null],
      ["action", "part", null],
      ["speech", ".", null],
    ]);
  });

  test("**bold** is speech, not an action", () => {
    expect(shape("C'est **vraiment** bien")).toEqual([
      ["speech", "C'est **vraiment** bien", null],
    ]);
    expect(kinds("***très*** bien")).toEqual(["speech"]);
  });

  test("bold inside an action is stepped over", () => {
    expect(shape("*dit **fort** et part*")).toEqual([
      ["action", "dit **fort** et part", null],
    ]);
  });

  test("bold and action side by side", () => {
    expect(shape("**Attention** *recule*")).toEqual([
      ["speech", "**Attention** ", null],
      ["action", "recule", null],
    ]);
  });
});

describe("parseRoleplay: another character", () => {
  test("a line starting with **Name :** belongs to that character", () => {
    expect(shape("**Marc :** Salut Léa")).toEqual([
      ["name", "Marc", "Marc"],
      ["speech", "Salut Léa", "Marc"],
    ]);
  });

  test("the colon may sit outside the bold", () => {
    expect(shape("**Marc**: Salut")).toEqual([
      ["name", "Marc", "Marc"],
      ["speech", "Salut", "Marc"],
    ]);
  });

  test("its actions and thoughts carry the speaker", () => {
    expect(shape("**Marc :** Hey *sourit* ((méfiant))")).toEqual([
      ["name", "Marc", "Marc"],
      ["speech", "Hey ", "Marc"],
      ["action", "sourit", "Marc"],
      ["speech", " ", "Marc"],
      ["thought", "méfiant", "Marc"],
    ]);
  });

  test("the next line is back to no speaker", () => {
    expect(shape("**Marc :** Salut\nMoi : bonjour")).toEqual([
      ["name", "Marc", "Marc"],
      ["speech", "Salut", "Marc"],
      ["speech", "\nMoi : bonjour", null],
    ]);
  });

  test("two characters on two lines", () => {
    expect(shape("**A :** un\n**B :** deux")).toEqual([
      ["name", "A", "A"],
      ["speech", "un", "A"],
      ["speech", "\n", null],
      ["name", "B", "B"],
      ["speech", "deux", "B"],
    ]);
  });

  test("bold in the middle of a line is not a speaker", () => {
    expect(kinds("Il dit **Marc :** non")).toEqual(["speech"]);
  });

  test("a bold without a colon is not a speaker", () => {
    expect(kinds("**Titre**\ntexte")).toEqual(["speech"]);
  });

  test("a name is 1 to 40 characters", () => {
    expect(kinds(`**${"x".repeat(41)} :** a`)).toEqual(["speech"]);
    expect(kinds(`**${"x".repeat(40)} :** a`)).toEqual(["name", "speech"]);
  });

  test("a name with an accent and a space", () => {
    expect(parseRoleplay("**Jean-Éric Dupont :** oui")[0]?.text).toBe(
      "Jean-Éric Dupont",
    );
  });
});

describe("withoutThoughts", () => {
  test("removes the thoughts and keeps speech and actions", () => {
    expect(withoutThoughts("Salut ((il va rater)) *sourit* ça va")).toBe(
      "Salut *sourit* ça va",
    );
  });

  test("removes an unclosed thought to the end", () => {
    expect(withoutThoughts("Oui ((et si je")).toBe("Oui");
  });

  test("removes a thought inside an action", () => {
    expect(withoutThoughts("*sourit ((fake)) puis part*")).toBe(
      "*sourit puis part*",
    );
  });

  test("a message that is only a thought leaves nothing", () => {
    expect(withoutThoughts("((rien à dire))")).toBe("");
  });

  test("removes the thoughts of every line", () => {
    expect(withoutThoughts("a ((x))\nb ((y))")).toBe("a\nb");
  });

  test("a text with no thought is returned as written", () => {
    expect(withoutThoughts("  Salut  *a*  ")).toBe("  Salut  *a*  ");
  });
});

describe("spokenText", () => {
  test("keeps only speech", () => {
    expect(spokenText("Salut *sourit* ça va ((hm)) bien ?")).toBe(
      "Salut ça va bien ?",
    );
  });

  test("keeps other characters' lines as speech, without the marker", () => {
    expect(
      spokenText("Bonjour\n**Marc :** Salut *rit* Léa\n((hm))\nAdieu"),
    ).toBe("Bonjour\nSalut Léa\n\nAdieu");
  });

  test("a message of actions only is empty", () => {
    expect(spokenText("*sourit*\n((hm))")).toBe("");
  });

  test("keeps the text of an unclosed asterisk and drops the bold marks", () => {
    expect(spokenText("C'est **bien** *non")).toBe("C'est bien *non");
  });

  test("drops an unclosed thought", () => {
    expect(spokenText("Oui ((peut-être")).toBe("Oui");
  });
});

describe("isRoleplay and the block", () => {
  test("a companion, or an assistant with the switch", () => {
    expect(isRoleplay({ type: "companion", roleplay: false })).toBe(true);
    expect(isRoleplay({ type: "assistant", roleplay: true })).toBe(true);
    expect(isRoleplay({ type: "assistant", roleplay: false })).toBe(false);
    expect(isRoleplay({})).toBe(false);
  });

  test("the block is worded with the macros and one example per rule", () => {
    expect(ROLEPLAY_BLOCK).toContain("{{char}}");
    expect(ROLEPLAY_BLOCK).toContain("{{user}}");
    expect(ROLEPLAY_BLOCK).toContain("*{{char}} smiles and sits down.*");
    expect(ROLEPLAY_BLOCK).toContain("((I hope {{user}} stays.))");
    expect(ROLEPLAY_BLOCK).toContain("**Marc :**");
    expect(ROLEPLAY_REMINDER).toContain("double parentheses ((...))");
  });

  test("actions and thoughts never address the member as you", () => {
    expect(ROLEPLAY_BLOCK).toContain('never as "you" (no tu, no vous)');
    expect(ROLEPLAY_BLOCK).toContain(
      'the third person for {{user}} (by name, or he or she), never "you"',
    );
    expect(ROLEPLAY_BLOCK).toContain(
      "Speech still addresses {{user}} directly",
    );
    expect(roleplayReminder(false)).toContain("never tu or vous");
    expect(roleplayReminder(false)).toContain(
      '{{user}} in the third person, never "you"',
    );
  });

  test("speech dominates and a thought is optional", () => {
    expect(ROLEPLAY_BLOCK).toContain("speech is the heart of every reply");
    expect(ROLEPLAY_BLOCK).toContain("most replies have none");
    expect(ROLEPLAY_BLOCK).toContain("A ((thought)) is optional");
    expect(ROLEPLAY_REMINDER).toContain("Mostly speech");
    expect(ROLEPLAY_REMINDER).toContain("none in most replies");
    expect(ROLEPLAY_REMINDER).not.toContain("now and then add one");
    const example = (
      ROLEPLAY_BLOCK.split("Example of a correct reply")[1] ?? ""
    )
      .split("\n")
      .slice(1, 4);
    expect(example).toHaveLength(3);
    const marked = example.filter(
      (line) => line.startsWith("*") || line.startsWith("(("),
    );
    expect(example.length - marked.length).toBeGreaterThan(marked.length);
  });

  test("the block and the reminder carry the several-characters rule", () => {
    expect(ROLEPLAY_BLOCK).toContain("presents several characters");
    expect(ROLEPLAY_BLOCK).toContain("**Léa :** Hi.");
    expect(ROLEPLAY_BLOCK).toContain("*Léa leans in.* Hi.");
    expect(ROLEPLAY_BLOCK).toContain("own personality, temper, vocabulary");
    expect(ROLEPLAY_BLOCK).toContain("no name marker for itself");
    expect(ROLEPLAY_REMINDER).toContain("several characters");
    expect(ROLEPLAY_REMINDER).toContain("**Léa :**");
  });

  test("a two-speaker text parses into name and speech segments for both", () => {
    expect(shape("**Léa :** Salut *sourit*\n**Mia :** Coucou")).toEqual([
      ["name", "Léa", "Léa"],
      ["speech", "Salut ", "Léa"],
      ["action", "sourit", "Léa"],
      ["speech", "\n", null],
      ["name", "Mia", "Mia"],
      ["speech", "Coucou", "Mia"],
    ]);
  });

  test("the narration may be explicit only for an adult persona; minors never", () => {
    expect(roleplayBlock(false)).toContain("settings and limits");
    expect(roleplayBlock(false)).not.toContain("explicit adult language");
    expect(roleplayBlock(true)).toContain("explicit adult language");
    expect(roleplayReminder(true)).toContain(
      "the thoughts may be as explicit and unfiltered as the speech",
    );
    expect(roleplayBlock(true)).toContain(
      "inner thoughts may use the same explicit adult language",
    );
    expect(roleplayBlock(false)).toContain("now and then");
    expect(roleplayBlock(false)).toContain(
      "follows logically from the previous messages",
    );
    expect(roleplayReminder(false)).toContain(
      "Follow logically and concretely from the previous messages",
    );
    expect(roleplayReminder(false)).toContain("settings and limits");
    for (const adult of [false, true]) {
      expect(roleplayBlock(adult)).toContain("involving a minor");
      expect(roleplayReminder(adult)).toContain("involving a minor");
    }
  });

  test("the reminder restates the reply length, none for long", () => {
    expect(roleplayReminder(false, "concise")).toContain(
      REPLY_LENGTH_PLANS.concise.instruction as string,
    );
    expect(roleplayReminder(false, "long")).not.toContain("Reply in");
    expect(roleplayReminder(false, "long")).not.toContain("paragraphs at most");
    expect(ROLEPLAY_REMINDER).toContain(
      REPLY_LENGTH_PLANS.normal.instruction as string,
    );
  });

  test("the reminder restates the heat only for an adult run", () => {
    expect(roleplayReminder(true, "normal", "hot")).toContain(
      HEAT_REMINDERS.hot,
    );
    expect(roleplayReminder(true, "normal", "tender")).toContain(
      HEAT_REMINDERS.tender,
    );
    expect(roleplayReminder(false, "normal", "hot")).not.toContain(
      "Intimacy level",
    );
    expect(ROLEPLAY_REMINDER).not.toContain("Intimacy level");
  });

  test("nothing asks for as rich or as detailed as the first replies", () => {
    expect(roleplayReminder(true, "short", "hot")).not.toContain(
      "as richly as the first ones",
    );
    expect(roleplayBlock(true)).not.toContain("as vivid and detailed");
    expect(roleplayBlock(true)).toContain("within the reply length");
  });
});

describe("roleplayReminder: model note", () => {
  test("restates the model's note last, and adds nothing without one", () => {
    expect(roleplayReminder(false, "normal", "warm", " No lists. ")).toEndWith(
      " Model note: No lists.]",
    );
    expect(roleplayReminder(false)).not.toContain("Model note");
  });
});
