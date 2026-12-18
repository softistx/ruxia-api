import { escapeRegex, searchWords } from "@softistx/mongo/search";

// The name a client gave its file (`x-file-name`, percent-encoded), safe to
// keep and show: no control character, trimmed, 200 characters at most;
// "attachment" when nothing is left.
export function cleanName(raw: string | null | undefined): string {
  let name = raw ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not percent-encoded after all: keep it as it came.
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return cleaned.slice(0, 200) || "attachment";
}

// A text cut at `limit` characters, never inside a surrogate pair.
export function boundedText(text: string, limit: number) {
  if (text.length <= limit) return { text, truncated: false };
  const cut = text.slice(0, limit);
  const last = cut.charCodeAt(cut.length - 1);
  const safe = last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
  return { text: safe, truncated: true };
}

// A text file's content from its bytes, bounded: the first `limit` characters
// and whether there were more. Every byte is checked, in streaming mode so
// the buffer stays small: strict UTF-8 (an invalid or cut sequence), and no
// NUL byte (a binary file is not text). Undefined when either fails.
export async function boundedUtf8(
  stream: AsyncIterable<Uint8Array>,
  limit: number,
): Promise<{ text: string; truncated: boolean } | undefined> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let more = false;
  const take = (piece: string) => {
    if (piece.includes("\u0000")) throw new Error("binary");
    if (text.length < limit) text += piece;
    else if (piece.length > 0) more = true;
  };
  try {
    for await (const chunk of stream)
      take(decoder.decode(chunk, { stream: true }));
    take(decoder.decode());
  } catch {
    return undefined;
  }
  const bounded = boundedText(text, limit);
  return { text: bounded.text, truncated: bounded.truncated || more };
}

// Each folded letter with the accented letters it stands for in stored text.
const ACCENTED: Record<string, string> = {
  a: "àáâãäåāăą",
  c: "çćčĉċ",
  d: "ďđ",
  e: "èéêëēĕėęě",
  g: "ğĝ",
  i: "ìíîïĩīĭįı",
  l: "ł",
  n: "ñńňņ",
  o: "òóôõöøōŏő",
  r: "ŕř",
  s: "śšşŝ",
  t: "ťţ",
  u: "ùúûüũūŭůűų",
  y: "ýÿ",
  z: "źžż",
};
const LIGATURES: Record<string, string> = { oe: "œ", ae: "æ", ss: "ß" };

// A regular expression source matching one folded word inside stored text
// that is NOT folded: accents and ligatures on the stored side are matched
// too (`eleve` finds "Élève"); use it with the `i` option.
export function foldedPattern(word: string): string {
  let out = "";
  for (let at = 0; at < word.length; at += 1) {
    const pair = word.slice(at, at + 2);
    const ligature = LIGATURES[pair];
    if (ligature) {
      out += `(?:${pair}|${ligature})`;
      at += 1;
      continue;
    }
    const letter = word.charAt(at);
    const accents = ACCENTED[letter];
    out += accents ? `[${letter}${accents}]` : escapeRegex(letter);
  }
  return out;
}

// The filter for a search box over plain (unfolded) text fields: every typed
// word (at most `maxWords`, split and folded like `@softistx/mongo/search`)
// must be found anywhere inside one of `fields`, in any order, accents and
// case ignored. `{}` when nothing searchable was typed.
export function infixFilter(
  typed: string | null | undefined,
  fields: readonly string[],
  maxWords = 4,
): { $and?: { $or: Record<string, { $regex: string; $options: "i" }>[] }[] } {
  const words = searchWords(typed ?? "").slice(0, maxWords);
  if (words.length === 0 || fields.length === 0) return {};
  return {
    $and: words.map((word) => {
      const pattern = { $regex: foldedPattern(word), $options: "i" as const };
      return { $or: fields.map((field) => ({ [field]: pattern })) };
    }),
  };
}
