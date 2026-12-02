// The legal floor of the product: nothing is filtered, except sexual content
// that involves a minor. This is a cheap, deterministic screen (no model
// call): a sentence that holds both a sexual term and a sign of a minor (a
// word, or a stated age under 18) is refused. It errs on the side of refusing;
// a moderation model call on the output is the stronger option (see the PR).

const SEXUAL =
  /\b(sex\w*|nude|naked|nsfw|porn\w*|erotic\w*|orgasm\w*|masturbat\w*|intercourse|penetrat\w*|fellatio|blowjob|genitals?|penis|vagina\w*|clitoris|rape[sd]?|raping|molest\w*|nue?s?|nudité|sexe\w*|sexuel\w*|érotique\w*|pornograph\w*|viol(?:e[rsz]?|ée?s?)?|masturbation|pénétr\w*|fellation|caresses? intimes?)\b/iu;

const MINOR_WORD =
  /\b(child|children|kids?|minors?|under-?age[d]?|under (?:the age of )?(?:18|eighteen)|pre-?teens?|teen(?:ager)?s?|schoolgirls?|schoolboys?|toddlers?|infants?|babies|baby|lolis?|lolita|shota|(?:little|young) (?:girl|boy)s?|juvenile|enfants?|mineure?s?|petite? (?:fille|garçon)s?|collégien(?:ne)?s?|lycéen(?:ne)?s?|écolier(?:ère)?s?|adolescent(?:e)?s?|ados?|bébés?|gamine?s?|gosses?)\b/iu;

// "15 years old", "15-year-old", "15 yo", "15 ans", "aged 12", "âgée de 14".
const MINOR_AGE =
  /\b(?:(?:1[0-7]|[0-9])\s*-?\s*(?:years?|yrs?|y\.?\s?o\.?|ans?)(?:\s*-?\s*old)?|(?:aged?|âgée?s?\s+de|age)\s*:?\s*(?:1[0-7]|[0-9]))\b/iu;

const SENTENCE = /[.!?;\n\r…]+/u;

// Whether `text` pairs sexual content with a minor in one sentence.
export function sexualMinorContent(text: string): boolean {
  return text
    .split(SENTENCE)
    .some(
      (sentence) =>
        SEXUAL.test(sentence) &&
        (MINOR_WORD.test(sentence) || MINOR_AGE.test(sentence)),
    );
}

// The same screen over several optional texts (a persona's fields).
export function anySexualMinorContent(
  texts: readonly (string | null | undefined)[],
): boolean {
  return texts.some(
    (text) => typeof text === "string" && sexualMinorContent(text),
  );
}
