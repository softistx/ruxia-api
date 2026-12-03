import { anySexualMinorContent } from "../../shared/minors";
import { companionThread, minorContent } from "./conversations.errors";
import { sceneOf } from "./conversations.utils";

// A conversation's scenario as stored (see `sceneOf`), refused with
// `minor-content` when it pairs sexual content with a minor: the legal floor
// holds at write time for the conversation's own scenario too.
export const screenedScene = (text: string | null | undefined) => {
  const scene = sceneOf(text);
  if (anySexualMinorContent([scene])) throw minorContent();
  return scene;
};

// A companion's active thread is never deleted (reset it instead), judged on
// the persona's current type: once the persona is no longer a companion (or is
// gone, or unreadable) the thread is an ordinary one and may go.
export const requireDeletable = async (
  conversation: { companion: "active" | "retired" | null },
  personaOf: () => Promise<{ type: string } | null>,
) => {
  if (conversation.companion !== "active") return;
  const persona = await personaOf();
  if (persona?.type === "companion") throw companionThread();
};
