import type { GraphQLError } from "graphql";

// `fr-CA` and `fr` are one language to a reader.
const baseOf = (tag: string) => tag.split("-")[0]?.toLowerCase() ?? "";

export const sameLanguage = (a: string, b: string) => baseOf(a) === baseOf(b);

// The languages a sentence is to be translated into, each with the
// participants who read it, in their order: those reading captions in another
// language than the sentence's.
export function translationTargets(
  participants: readonly string[],
  captions: Record<string, string> | null | undefined,
  source: string,
) {
  const targets = new Map<string, string[]>();
  for (const id of participants) {
    const language = captions?.[id];
    if (language === undefined || sameLanguage(language, source)) continue;
    targets.set(language, [...(targets.get(language) ?? []), id]);
  }
  return [...targets];
}

export const isAiBudget = (error: unknown) =>
  (error as GraphQLError).extensions?.["code"] === "social.errors.ai-budget";

export const isCallNotFound = (error: unknown) =>
  (error as GraphQLError).extensions?.["code"] === "calls.errors.not-found";

export type StoredSentence = {
  _id: unknown;
  speakerId: string;
  language: string;
  text: string;
  startedAt: Date;
  translations?: Record<string, string> | null | undefined;
};

export type CaptionView = {
  segmentId: string;
  memberId: string;
  language: string;
  text: string;
  translated: boolean;
  at: Date;
};

// A stored sentence as a reader of `language` gets it: its kept translation,
// else what was said. Null when nothing opens.
export function captionOf(
  sentence: StoredSentence,
  language: string | null,
  unseal: (context: string, sealed: string) => string | null,
): CaptionView | null {
  const segmentId = String(sentence._id);
  const view = {
    segmentId,
    memberId: sentence.speakerId,
    at: sentence.startedAt,
  };
  if (language !== null && !sameLanguage(language, sentence.language)) {
    const kept = Object.entries(sentence.translations ?? {});
    const found =
      kept.find(([tag]) => tag === language) ??
      kept.find(([tag]) => sameLanguage(tag, language));
    const text = found ? unseal(`${segmentId}:${found[0]}`, found[1]) : null;
    if (found && text !== null) {
      return { ...view, language: found[0], text, translated: true };
    }
  }
  const text = unseal(segmentId, sentence.text);
  if (text === null) return null;
  return { ...view, language: sentence.language, text, translated: false };
}
