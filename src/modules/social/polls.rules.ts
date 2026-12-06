// Polls: their limits and the clean-up of a question and its options.

export const POLL_QUESTION_MAX = 200;
export const POLL_OPTION_MAX = 80;
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 10;
// A closing time is at least a minute away and at most a year.
export const POLL_CLOSE_MIN_MS = 60 * 1000;
export const POLL_CLOSE_MAX_MS = 365 * 24 * 60 * 60 * 1000;

export type PollDraft = {
  question: string;
  options: { id: string; text: string }[];
};

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

// The question and options trimmed, blanks dropped, duplicates (ignoring case)
// kept once; null when what remains is not a poll (an empty or too long
// question, fewer than two or more than ten options, a too long option).
export function cleanPoll(
  question: string,
  options: readonly string[],
): PollDraft | null {
  const q = squash(question);
  if (q === "" || q.length > POLL_QUESTION_MAX) return null;
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of options) {
    const text = squash(raw);
    if (text === "") continue;
    if (text.length > POLL_OPTION_MAX) return null;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
  }
  if (kept.length < POLL_OPTIONS_MIN || kept.length > POLL_OPTIONS_MAX) {
    return null;
  }
  return {
    question: q,
    options: kept.map((text, i) => ({ id: `o${i + 1}`, text })),
  };
}

// Whether a closing time is allowed from `now`.
export function closeTimeOk(closesAt: Date, now: Date) {
  const delta = closesAt.getTime() - now.getTime();
  return delta >= POLL_CLOSE_MIN_MS && delta <= POLL_CLOSE_MAX_MS;
}

// Whether a poll takes votes now.
export function isOpen(
  poll: { closesAt: Date | null; closedAt: Date | null },
  now: Date,
) {
  return (
    poll.closedAt === null &&
    (poll.closesAt === null || poll.closesAt.getTime() > now.getTime())
  );
}

// The ids a vote keeps: each known option once; null when one is unknown or a
// single-choice poll gets several.
export function cleanVote(
  poll: { options: readonly { id: string }[]; multiple: boolean },
  optionIds: readonly string[],
): string[] | null {
  const known = new Set(poll.options.map((o) => o.id));
  const unique = [...new Set(optionIds)];
  if (unique.some((id) => !known.has(id))) return null;
  if (!poll.multiple && unique.length > 1) return null;
  return unique;
}
