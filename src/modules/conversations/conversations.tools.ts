import type { AgentObserver, AnyTool } from "@softistx/ai-core";
import type { ObjectId } from "mongodb";
import type { PersonaDocument } from "../personas/models";
import type {
  ConversationArtifacts,
  ConversationMcp,
  ConversationMemory,
  ConversationProjects,
} from "./conversations.integrity";
import { searchesAtProvider } from "./conversations.rules";
import type { WebSearchTools } from "./conversations.web-search";
import type {
  ConversationDocument,
  MessageDocument,
  StoredPart,
} from "./models";
import type { Model } from "./services/run-end.service";

// What a run is given besides the model: the facts for the system prompt, the
// project's instructions, the tools (the memory's, the artifacts', `search_project`, the MCP
// servers' and the web search), the memory's observer and the closing of the
// MCP connections, called once when the run is over.
export interface RunKit {
  tools: AnyTool[];
  facts: string | null;
  instructions: string | null;
  observer: AgentObserver;
  close(): Promise<void>;
}

// The kit of a run, over the ports the registry passes. The memory counts the
// run as untrusted from the start when it searches at the provider (no observer
// hook sees that search) or when a message of the path ended untrusted (a
// stopped or failed run keeps no part that would say so).
export async function kitOf(
  ports: {
    memory: ConversationMemory;
    artifacts: ConversationArtifacts;
    projects: ConversationProjects;
    mcp: ConversationMcp;
    webSearch: WebSearchTools;
  },
  input: {
    conversation: ConversationDocument;
    persona: PersonaDocument;
    model: Model;
    path: readonly MessageDocument[];
    // The assistant message the run writes: the artifacts it makes belong to it.
    messageId: ObjectId;
    locale: string;
  },
): Promise<RunKit> {
  const { conversation, persona, model, path } = input;
  const memory = await ports.memory.kit(
    persona,
    path.flatMap((doc): StoredPart[] => doc.parts),
    {
      untrusted:
        searchesAtProvider(model, persona) ||
        path.some((message) => message.untrusted === true),
    },
  );
  const project = await ports.projects.kit(conversation, persona);
  const mcp = await ports.mcp.kit({ persona, conversation, model });
  const artifacts = ports.artifacts.kit({
    persona,
    conversation,
    messageId: input.messageId,
    model,
  });
  return {
    tools: [
      ...memory.tools,
      ...project.tools,
      ...artifacts.tools,
      ...mcp.tools,
      ...ports.webSearch.toolsFor(model, persona, input.locale),
    ],
    facts: memory.facts,
    instructions: project.instructions,
    observer: memory.observer,
    close: mcp.close,
  };
}
