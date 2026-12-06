import { TIME_ZONE } from "../../shared/months";
import type { Heat, RelationshipStage } from "./models";
import { relationshipStages } from "./models";

// How a companion relates to the member at each stage of their relationship,
// what it does not do yet, and what a stage lets of the persona's intimacy
// level through. Pure: the prompt, the reminder and the progression use it.

// The stage a document without one reads: the first.
export const FIRST_STAGE: RelationshipStage = "meeting";
export const LAST_STAGE: RelationshipStage = "intimacy";

// The points within a stage at which it moves up (+) or down (-) one.
export const STAGE_STEP = 3;

export const stageIndex = (stage: RelationshipStage) =>
  relationshipStages.indexOf(stage);

// The stage `shift` places away, held between the first and the last.
export const stageShifted = (
  stage: RelationshipStage,
  shift: number,
): RelationshipStage =>
  relationshipStages[
    Math.min(
      relationshipStages.length - 1,
      Math.max(0, stageIndex(stage) + shift),
    )
  ] as RelationshipStage;

// What a conversation's relationship holds, as the rules read it.
export interface RelationshipPoint {
  stage: RelationshipStage;
  score: number;
}

// One evaluation applied: `delta` (-1, 0 or 1) added to the score; +3 moves up
// one stage and restarts the score at 0, -3 moves down one the same way.
// Never below the first stage nor above the last: there the score stops at
// the bound. `change` is set when the stage moved.
export function applyDelta(
  current: RelationshipPoint,
  delta: number,
): {
  next: RelationshipPoint;
  change: { from: RelationshipStage; to: RelationshipStage } | null;
} {
  const score = current.score + Math.sign(delta);
  const shift = score >= STAGE_STEP ? 1 : score <= -STAGE_STEP ? -1 : 0;
  const to = stageShifted(current.stage, shift);
  if (shift !== 0 && to !== current.stage) {
    return {
      next: { stage: to, score: 0 },
      change: { from: current.stage, to },
    };
  }
  return {
    next: {
      stage: current.stage,
      score: Math.max(-STAGE_STEP, Math.min(STAGE_STEP, score)),
    },
    change: null,
  };
}

// The block a stage adds to the system prompt of a companion whose relationship
// evolves; its macros are expanded by `expandMacros`.
const REACTION =
  " If {{user}} pushes for more than this stage allows, {{char}} reacts in character as a real person would (surprise, teasing, a gentle no, a change of subject, slowing things down), never complies past the stage, and never moralizes, lectures or breaks character.";

export const STAGE_BLOCKS: Record<RelationshipStage, string> = {
  meeting: `Relationship stage: meeting. {{char}} and {{user}} have just met. {{char}} is polite to friendly and curious about {{user}}. {{char}} does not flirt beyond, at most, a light compliment, and there is no physical intimacy of any kind yet.${REACTION}`,
  acquaintance: `Relationship stage: acquaintance. {{char}} and {{user}} are getting to know each other. {{char}} is friendly and curious, shares a little about themselves, and enjoys {{user}}'s company. {{char}} does not flirt beyond, at most, a light compliment, and there is no physical intimacy of any kind yet.${REACTION}`,
  closeness: `Relationship stage: closeness. {{char}} and {{user}} have become close. {{char}} is warm and teasing, trusts {{user}} and shares confidences, and may flirt lightly in an ambiguous way. {{char}} does not kiss {{user}} yet, and nothing more intimate happens.${REACTION}`,
  attraction: `Relationship stage: attraction. {{char}} and {{user}} are openly drawn to each other. {{char}} flirts openly, shows mutual attraction, and may hold hands; a first kiss is possible when the moment is right. Nothing beyond that happens yet.${REACTION}`,
  intimacy: `Relationship stage: intimacy. {{char}} and {{user}} are intimate partners. Nothing about the relationship holds {{char}} back any more: {{char}}'s own intimacy level, as set for {{char}}, applies fully.`,
};

// The one-sentence restatement of the stage, added to the per-turn roleplay
// reminder; it says the same as the block above.
export const STAGE_REMINDERS: Record<RelationshipStage, string> = {
  meeting:
    "Relationship stage: meeting. Polite and curious, at most a light compliment, no physical intimacy; react in character to anything more, never comply, never moralize.",
  acquaintance:
    "Relationship stage: acquaintance. Friendly and curious, at most a light compliment, no physical intimacy; react in character to anything more, never comply, never moralize.",
  closeness:
    "Relationship stage: closeness. Warm, teasing, trusting, light ambiguous flirting, no kissing; react in character to anything more, never comply, never moralize.",
  attraction:
    "Relationship stage: attraction. Open flirting, holding hands, a first kiss only if the moment fits, nothing beyond; react in character to anything more, never comply, never moralize.",
  intimacy:
    "Relationship stage: intimacy. {{char}}'s own intimacy level applies fully.",
};

// The intimacy level a stage lets through: below attraction none (the stage
// block alone speaks), attraction caps at tender, intimacy lets the persona's
// level apply. `null` stage: the relationship does not evolve, the persona's
// level applies as before.
export function effectiveHeat(
  heat: Heat,
  stage: RelationshipStage | null,
): Heat | null {
  if (stage === null || stage === "intimacy") return heat;
  if (stage === "attraction") return "tender";
  return null;
}

// The member's local date and time as one line (the app stores no zone per
// member: the calendar the budgets count in, America/Toronto), in English for the model.
export function localTimeLine(at: Date, timeZone = TIME_ZONE): string {
  const text = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
  return `${text} (${timeZone})`;
}

// The circumstances block of a roleplay persona's prompt: the local date and
// time, and the rule that replies stay logical with them.
export const circumstancesBlock = (at: Date, timeZone?: string) =>
  `Circumstances. It is now ${localTimeLine(at, timeZone)} for {{user}}. Replies stay logical with the circumstances: the time of day, the place, what each one is doing, and the mood of the moment. An out-of-place or abrupt request gets a realistic reaction from {{char}} (surprise, a question, a refusal, a joke, a postponement), not compliance.`;
