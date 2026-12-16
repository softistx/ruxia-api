import { MAX_CHAT_TEXT } from "./integration.calls.chat.model";

// The chat's rules: pure, no I/O.

// A message's text as stored: trimmed, 1 to 2000 characters; null otherwise.
export const chatText = (text: string) => {
  const trimmed = text.trim();
  if (trimmed === "" || [...trimmed].length > MAX_CHAT_TEXT) return null;
  return trimmed;
};
