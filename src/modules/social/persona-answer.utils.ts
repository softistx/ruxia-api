import type { Message } from "@softistx/ai-core";

export type ChatLine = {
  own: boolean;
  from: string;
  body: string;
};

// A thread as a chat of two roles: the persona's own lines are `assistant`,
// the others `user` prefixed with their name, consecutive ones of a role
// merged. Empty when there is nothing left for the persona to answer.
export function chatTurns(lines: readonly ChatLine[]): Message[] {
  const out: Message[] = [];
  for (const { own, from, body } of lines) {
    if (body === "") continue;
    const role = own ? "assistant" : "user";
    const text = own ? body : `${from}: ${body}`;
    const last = out[out.length - 1];
    if (last && last.role === role) {
      const part = last.parts[0];
      if (part?.type === "text") part.text += `\n${text}`;
    } else {
      out.push({ role, parts: [{ type: "text", text }] });
    }
  }
  while (out[0]?.role === "assistant") out.shift();
  if (out[out.length - 1]?.role === "assistant") return [];
  return out;
}
