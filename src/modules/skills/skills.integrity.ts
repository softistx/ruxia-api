import type { SkillDocument } from "./skills.model";

// What the other modules need of the skills, as ports the registry passes
// (never defaulted). `SkillsService` implements them.

// What an assistant checks when a skill is attached: the skill is one the
// viewer may read.
export interface PersonaSkills {
  // The ids that name a skill the viewer may read (their own, or a team one).
  usable(ids: readonly string[]): Promise<ReadonlySet<string>>;
  // The same, as documents, in the order given.
  readable(ids: readonly string[]): Promise<SkillDocument[]>;
}
