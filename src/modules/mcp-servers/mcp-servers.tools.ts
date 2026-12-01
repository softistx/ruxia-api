import type { AnyTool } from "@softistx/ai-core";
import type { ConversationDocument } from "../conversations/models";
import type { McpPersonas } from "./mcp-servers.integrity";
import type { McpServersService } from "./mcp-servers.service";

// The tools a proposed action is confirmed with, for the conversation that
// proposed it: the allow-listed tools of the servers the persona it started
// with (a deleted one included) enables, when the persona is the conversation
// owner's own. The caller closes them once the action ran.
export const mcpActionTools = (
  mcp: Pick<McpServersService, "kitFor">,
  personas: McpPersonas,
) => ({
  toolsFor: async (
    conversation: Pick<ConversationDocument, "personaId" | "ownerId">,
  ): Promise<{ tools: AnyTool[]; close(): Promise<void> }> => {
    const persona = await personas.findIncludingDeleted(
      String(conversation.personaId),
    );
    return mcp.kitFor(persona, conversation);
  },
});
