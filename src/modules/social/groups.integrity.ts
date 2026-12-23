import type { Usage } from "@softistx/ai-core";
import type { SocialLimit } from "../../limits/ports";
import type { Background } from "../../shared/background";
import type { ModelAdapters } from "../conversations";
import type { ModelDocument } from "../models";
import type { DirectPorts } from "./direct.integrity";

// What the groups take of the others, passed explicitly (never defaulted).
export interface GroupPorts
  extends Pick<
    DirectPorts,
    "seal" | "unseal" | "events" | "voice" | "notices" | "search" | "now"
  > {
  // The names of these members, in the order asked.
  names: (ids: readonly string[]) => Promise<{ id: string; name: string }[]>;
  // Counts a join by link against the member's social limit.
  limit: (viewerId: string) => SocialLimit;
  // Which of these members confirmed being 18 or older.
  adults: (ids: readonly string[]) => Promise<Set<string>>;
  // Work a request starts and does not wait for (notices, a persona's answer).
  background: Pick<Background, "run">;
  // Takes a member who is no longer in a group, or a Cercle, out of its open
  // calls.
  leaveCalls: (
    scope: { conversationId: string } | { cercleId: string },
    memberId: string,
  ) => Promise<void>;
}

// What a persona's answer in a group takes of the models and the budgets.
export interface GroupPersonaPorts {
  models: {
    requireAvailable: (id: string) => Promise<ModelDocument>;
    // A model that is not unfiltered: what a persona uses outside an 18+ group.
    firstFiltered: () => Promise<ModelDocument | null>;
  };
  adapters: ModelAdapters;
  // Counts the answer as a message of the member's spend (never throws).
  spend: (ownerId: string, model: ModelDocument, usage: Usage) => Promise<void>;
  // Whether the member who invited the persona may still spend this month.
  withinBudget: (memberId: string, provider: string) => Promise<boolean>;
  warn: (message: string) => void;
  // Ends an assistant of an open group call that the removed persona was.
  dismissCallAssistant: (groupId: string, personaId: string) => Promise<void>;
}
