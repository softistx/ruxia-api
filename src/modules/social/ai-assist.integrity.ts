import type { Usage } from "@softistx/ai-core";
import type { ModelAdapters } from "../conversations";
import type { ModelDocument } from "../models";
import type { DirectPorts } from "./direct.integrity";
import type { GroupPorts } from "./groups.integrity";
import type { DirectMessageDocument } from "./models";

// What the model calls of the AI helpers take of the models and the budgets.
export interface AiModelPorts {
  models: {
    // The enabled models the helpers may use: local first, then Claude Haiku.
    candidates: () => Promise<{
      local: ModelDocument[];
      claude: ModelDocument[];
    }>;
    requireAvailable: (id: string) => Promise<ModelDocument>;
  };
  adapters: ModelAdapters;
  // Counts the call as a message of the requester's spend (never throws).
  spend: (ownerId: string, model: ModelDocument, usage: Usage) => Promise<void>;
  withinBudget: (memberId: string, provider: string) => Promise<boolean>;
  warn: (message: string) => void;
}

// What the AI helpers take of the others, passed explicitly (never defaulted).
export interface AiAssistPorts
  extends Pick<DirectPorts, "seal" | "unseal" | "now">,
    Pick<GroupPorts, "names"> {
  // Whether a message stays out of every AI helper whatever its sender chose.
  // Ephemeral messages (a timer or view-once) stay out of them all.
  excluded: (message: DirectMessageDocument) => boolean;
}
