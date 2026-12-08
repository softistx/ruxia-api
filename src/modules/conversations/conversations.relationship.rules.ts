import type { RelationshipStage } from "../personas";
import { FIRST_STAGE } from "../personas";
import type { ConversationDocument } from "./models";

// The progression of a companion's relationship in one conversation: when it
// is judged, what the judge is asked, how its answer is read. Pure.

// The member's messages between two evaluations, and how many of the last
// messages the evaluation reads.
export const EVALUATE_EVERY = 4;
export const EVALUATION_WINDOW = 12;
// The most stage changes a conversation keeps.
export const CHANGES_KEPT = 50;

// Whether the member's `count`-th message is one that triggers an evaluation.
export const evaluationDue = (count: number) =>
  count > 0 && count % EVALUATE_EVERY === 0;

// What a conversation holds of its relationship, as the rules read it: a
// document without one (or with a null) stands at the persona's start stage.
export function relationshipOf(
  conversation: Pick<ConversationDocument, "relationship">,
  start: RelationshipStage = FIRST_STAGE,
) {
  const stored = conversation.relationship ?? null;
  return stored === null
    ? { stage: start, score: 0, updatedAt: null, changes: [] }
    : {
        stage: stored.stage,
        score: stored.score,
        updatedAt: stored.updatedAt as Date | null,
        changes: stored.changes ?? [],
      };
}

export const EVALUATION_SYSTEM =
  'You judge how the relationship between two people in a roleplay conversation is going. Read the exchange and answer with ONLY a JSON object {"delta": -1}, {"delta": 0} or {"delta": 1}. 1: the relationship has deepened (shared moments, trust, respect, consent, a natural pace). 0: it stayed about the same. -1: it has cooled (disrespect, pressure, ignored limits, rushing, coldness, a conflict). Judge what happened in this exchange only. Answer nothing but the JSON.';

export interface HistoryLine {
  role: "user" | "assistant";
  text: string;
}

// The exchange the judge reads: the last messages, in order, each under its
// speaker's name, with the stage the relationship was at.
export function evaluationTranscript(
  lines: readonly HistoryLine[],
  names: { char: string; user: string },
  stage: RelationshipStage,
) {
  const kept = lines
    .filter((line) => line.text.trim() !== "")
    .slice(-EVALUATION_WINDOW)
    .map(
      (line) =>
        `${line.role === "user" ? names.user : names.char}: ${line.text.trim()}`,
    );
  return `Relationship stage so far: ${stage}.\n\n${kept.join("\n\n")}\n\nHas the relationship between ${names.char} and ${names.user} deepened (1), stayed (0) or cooled (-1)? Answer with the JSON only.`;
}

// The judge's answer as a delta: the first JSON object of the text whose
// `delta` is -1, 0 or 1 (a number or a numeric string). Anything else is 0.
export function parseDelta(text: string): -1 | 0 | 1 {
  const match = /\{[^{}]*\}/.exec(text);
  if (match === null) return 0;
  try {
    const value = (JSON.parse(match[0]) as { delta?: unknown }).delta;
    const delta = typeof value === "string" ? Number(value) : value;
    return delta === 1 || delta === -1 ? delta : 0;
  } catch {
    return 0;
  }
}

// The stage a run plays at: the conversation's, or the persona's start, for a
// companion whose relationship evolves; null for any other persona (it plays
// as before: no stage, its own heat).
export function stageFor(
  conversation: Pick<ConversationDocument, "relationship">,
  persona: {
    type?: string;
    relationshipEvolves?: boolean;
    relationshipStart: RelationshipStage;
  },
): RelationshipStage | null {
  return persona.type === "companion" && persona.relationshipEvolves === true
    ? relationshipOf(conversation, persona.relationshipStart).stage
    : null;
}
