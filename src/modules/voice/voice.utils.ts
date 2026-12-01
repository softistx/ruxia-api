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

// A stream read up to `limit` bytes; more is undefined and the stream is closed.
export async function boundedBytes(
  stream: ReadableStream<Uint8Array>,
  limit: number,
) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
