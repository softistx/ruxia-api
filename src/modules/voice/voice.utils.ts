// The text a message is read as: its text parts, in order, one paragraph each.
// Never the reasoning, a tool's input or output, a citation or an attachment.
export function speechText(parts: readonly { type: string }[]) {
  return parts
    .flatMap((part) =>
      part.type === "text" && "text" in part && typeof part.text === "string"
        ? [part.text.trim()]
        : [],
    )
    .filter((text) => text !== "")
    .join("\n\n");
}
