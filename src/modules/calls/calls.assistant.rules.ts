// How an assistant is called by name in a call. Pure.

// Answers one assistant may give in one call.
export const ASSISTANT_TURNS_MAX = 200;

const NAME_MIN_LETTERS = 3;
const FUZZY_MIN_LETTERS = 5;
const ADDRESS_WORDS = 4;

const fold = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

const wordsOf = (text: string) =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const letters = (text: string) => fold(text).match(/\p{L}/gu)?.length ?? 0;

// The name to say to call the persona, as written: its first word, else its
// full name. Null when neither is long enough to be told from ordinary speech.
export function wakeNameOf(persona: { name: string }): string | null {
  const name = persona.name.trim().replace(/\s+/g, " ");
  const first = name.split(" ")[0] ?? "";
  if (letters(first) >= NAME_MIN_LETTERS) return first;
  return letters(name) >= NAME_MIN_LETTERS ? name : null;
}

// The forms it answers to, folded: the full name and its first word.
export function wakeNamesOf(persona: { name: string }): string[] {
  const words = wordsOf(persona.name);
  const forms = [words.join(" "), words[0] ?? ""];
  return [...new Set(forms)].filter((f) => letters(f) >= NAME_MIN_LETTERS);
}

// Whether two words differ by one letter added, dropped or changed at most.
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return endA - start <= 1 && endB - start <= 1;
}

// Whether a sentence calls one of the names in its first words. A long name
// forgives one letter, as speech-to-text misses them.
export function addressedTo(text: string, names: string[]): boolean {
  const words = wordsOf(text);
  return names.some((name) => {
    const size = name.split(" ").length;
    const fuzzy = letters(name) >= FUZZY_MIN_LETTERS;
    return words.slice(0, ADDRESS_WORDS).some((_, at) => {
      const heard = words.slice(at, at + size).join(" ");
      return heard === name || (fuzzy && oneEditApart(heard, name));
    });
  });
}

// How long the voice agent keeps listening to the same speaker without the
// name, after an answer.
export const ASSISTANT_FOLLOW_UP_MS = 8000;
// The sentences heard before the addressed one the agent hands the brain.
export const ASSISTANT_CONTEXT_UTTERANCES = 8;
export const AGENT_START_TIMEOUT_MS = 10_000;
export const AGENT_STOP_TIMEOUT_MS = 5000;
