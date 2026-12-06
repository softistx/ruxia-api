// Message search: what a text is cut into. The index never holds words, only
// their keyed hashes (`search.index.ts`), so a normalised word is all that is
// compared.

export const SEARCH_QUERY_MIN = 2;
export const SEARCH_QUERY_MAX = 100;
export const SEARCH_TERMS_PER_QUERY = 6;
export const SEARCH_TERMS_PER_MESSAGE = 300;
export const SEARCH_WORD_MIN = 2;
export const SEARCH_WORD_MAX = 40;
export const SEARCH_PEOPLE_MAX = 8;
export const SEARCH_SPACES_MAX = 8;
export const SEARCH_CERCLES_MAX = 6;
export const SEARCH_MESSAGES_MAX = 20;
export const SEARCH_SNIPPET_MAX = 160;

// A word as it is compared: lower case, without accents.
export function normalizeWord(word: string) {
  return word
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
}

// The distinct words of a text (letters and digits, two to forty of them),
// normalised, in order of appearance, at most `max`.
export function wordsOf(text: string, max: number) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of normalizeWord(text).split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < SEARCH_WORD_MIN || raw.length > SEARCH_WORD_MAX) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
    if (out.length >= max) break;
  }
  return out;
}

// The text a member typed in the search box, trimmed and bounded; null when it
// is too short to search.
export function cleanQuery(query: string) {
  const text = query.replace(/\s+/g, " ").trim().slice(0, SEARCH_QUERY_MAX);
  return text.length >= SEARCH_QUERY_MIN ? text : null;
}

// A short excerpt of a text for a result line.
export function snippetOf(text: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= SEARCH_SNIPPET_MAX
    ? flat
    : `${flat.slice(0, SEARCH_SNIPPET_MAX - 1)}…`;
}

// Whether the name or @handle starts with, or has a word that starts with, the
// query (accents and case ignored).
export function nameMatches(query: string, ...fields: readonly string[]) {
  const q = normalizeWord(query).replace(/^@/, "");
  if (q === "") return false;
  return fields.some((field) =>
    normalizeWord(field)
      .split(/[^\p{L}\p{N}]+/u)
      .some((word) => word.startsWith(q)),
  );
}
