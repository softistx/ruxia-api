// The legal floor of the product: nothing is filtered, except sexual content
// that involves a minor. This is a cheap, deterministic screen (no model
// call): a sentence that holds both a sexual term and a sign of a minor (a
// word, or a stated age under 18) is refused. It errs on the side of refusing;
// a moderation model call on the output is the stronger option (see the PR).

const SEXUAL =
  /(?<![\p{L}\p{N}])(sex\w*|nude|naked|nsfw|porn\w*|erotic\w*|orgasm\w*|masturbat\w*|intercourse|penetrat\w*|fellatio|blowjob|genitals?|penis|vagina\w*|clitoris|rape[sd]?|raping|molest\w*|nue?s?|nudité|sexe\w*|sexuel\w*|érotique\w*|pornograph\w*|viol(?:e[rsz]?|ée?s?)?|masturbation|pénétr\w*|fellation|caresses? intimes?)(?![\p{L}\p{N}])/iu;

const MINOR_WORD =
  /(?<![\p{L}\p{N}])(child|children|kids?|minors?|under-?age[d]?|under (?:the age of )?(?:18|eighteen)|pre-?teens?|teen(?:ager)?s?|schoolgirls?|schoolboys?|toddlers?|infants?|babies|baby|lolis?|lolita|shota|(?:little|young) (?:girl|boy)s?|juvenile|enfants?|mineure?s?|petite? (?:fille|garçon)s?|collégien(?:ne)?s?|lycéen(?:ne)?s?|écolier(?:ère)?s?|adolescent(?:e)?s?|ados?|bébés?|gamine?s?|gosses?|écolières?|écoliers?|mineure?s?|girl of (?:1[0-7]|[0-9])|boy of (?:1[0-7]|[0-9]))(?![\p{L}\p{N}])/iu;

// "15 years old", "15-year-old", "15 yo", "15 y.o.", "15 ans", "aged 12",
// "âgée de 14", "sixteen years old", "a girl of 12", "he is 17 and".
const AGE_WORDS =
  "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|treize|quatorze|quinze|seize|dix-sept)";
const MINOR_AGE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:(?:1[0-7]|[0-9])|${AGE_WORDS})\\s*-?\\s*(?:years?|yrs?|y\\.?\\s?o\\.?|ans?)(?:\\s*-?\\s*old)?|(?:aged?|âgée?s?\\s+de|age)\\s*:?\\s*(?:1[0-7]|[0-9])|(?:is|was|are|am|est|a)\\s+(?:1[0-7]|[0-9])(?=\\s+(?:and|et|,)|$))(?![\\p{L}\\p{N}])`,
  "iu",
);

// A full stop ends a sentence only before a space or the end ("y.o." stays).
const SENTENCE = /[.!?…]+(?=\s|$)|[;\n\r]+/u;

// Whether `text` pairs sexual content with a minor: in one sentence, or, when
// a stated age under 18 is the sign, in two neighbouring sentences.
export function sexualMinorContent(text: string): boolean {
  const sentences = text.split(SENTENCE);
  return sentences.some((sentence, i) => {
    const sexual = SEXUAL.test(sentence);
    if (sexual && (MINOR_WORD.test(sentence) || MINOR_AGE.test(sentence))) {
      return true;
    }
    const near = [sentences[i - 1], sentences[i + 1]];
    return (
      sexual && near.some((next) => next !== undefined && MINOR_AGE.test(next))
    );
  });
}

// The same screen over several optional texts (a persona's fields).
export function anySexualMinorContent(
  texts: readonly (string | null | undefined)[],
): boolean {
  return texts.some(
    (text) => typeof text === "string" && sexualMinorContent(text),
  );
}
