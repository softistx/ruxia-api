import { clipsOf, voiceServices } from "../voice";
import type { chatSide } from "./chat.side";
import { type ServiceDeps, statusWarning } from "./deps";

// The voice services, over the member's messages and conversations.
export function voiceSide(
  deps: ServiceDeps,
  chat: Pick<ReturnType<typeof chatSide>, "messages" | "conversations">,
) {
  return voiceServices({
    clips: clipsOf(
      deps.media,
      (message) => statusWarning("voice", message),
      deps.now,
    ),
    voice: deps.voice,
    wavix: deps.wavix,
    now: deps.now,
    throttle: deps.throttle,
    messages: chat.messages,
    conversations: chat.conversations,
    viewer: deps.viewer,
    signal: deps.request.signal,
  });
}
