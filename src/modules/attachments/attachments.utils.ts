import type {
  DocumentPart,
  ImagePart,
  Part,
  TextPart,
} from "@softistx/ai-core";
import { notAttachable } from "./attachments.errors";
import type { AttachmentDocument, AttachmentPart } from "./attachments.model";
import { IMAGE_MAX_BASE64, PAGE_MARK, TEXT_LIMIT } from "./attachments.rules";

// The reference a message keeps of an attachment.
export const partOf = (file: AttachmentDocument): AttachmentPart => ({
  type: "attachment",
  key: file.key,
  kind: file.kind,
  name: file.name,
  mime: file.mime,
  bytes: file.bytes,
  ...(file.pages !== null && { pages: file.pages }),
});

// An attachment as text, for what reads text alone (the summary of an older
// part of a conversation): its name, or a voice message's words.
export const standIn = (part: AttachmentPart): TextPart => ({
  type: "text",
  text:
    part.transcript === undefined
      ? `[Attachment: ${part.name}]`
      : `[Voice message] ${part.transcript}`,
});

// Whether a part is an attachment reference.
export const isAttachment = (part: { type: string }): part is AttachmentPart =>
  part.type === "attachment";

// Whether a part is a voice message.
export const isVoice = (part: { type: string }) =>
  isAttachment(part) && part.kind === "audio";

// The words of the voice messages among `parts`.
export const transcriptsOf = (parts: readonly { type: string }[]) =>
  parts.filter(isAttachment).flatMap((part) => part.transcript ?? []);

// The issues of a send that carries voice messages where they are not taken
// (an assistant's conversation): one per voice message, on its id.
export const voiceIssues = (
  parts: readonly { type: string }[],
  taken: boolean,
) =>
  taken
    ? []
    : parts.flatMap((part, index) =>
        isVoice(part) ? [notAttachable(index)] : [],
      );

// The issue of a send with no words: a text left out or empty is taken only
// when a voice message carries them (otherwise the text needs a character).
export const wordsIssues = (
  path: string,
  text: string | null | undefined,
  parts: readonly { type: string }[],
) =>
  (text ?? "") !== "" || parts.some(isVoice)
    ? []
    : [
        {
          path,
          code: "validation.errors.too-short" as const,
          params: { min: 1 },
        },
      ];

// What a model call can take of attachments: Claude reads images and PDFs;
// an Ollama model reads images only when it has the `vision` capability.
export type Reader = { provider: "anthropic" | "ollama"; sees: boolean };

// Whether this reader takes a PDF as a document (Claude); any other needs its
// text.
export const readsDocuments = (reader: Reader) =>
  reader.provider === "anthropic";

export const readerOf = (model: {
  provider: "anthropic" | "ollama";
  capabilities: readonly string[];
}): Reader => ({
  provider: model.provider,
  sees: model.provider === "anthropic" || model.capabilities.includes("vision"),
});

// A block of text of its own (ai-ollama joins a message's text parts with a
// blank line).
const block = (text: string): TextPart => ({ type: "text", text });

// The parts a text file or a PDF's extracted text becomes: its content under
// its name, bounded, with a note when it was cut. A PDF's text says so (it is
// text taken from the file, without images, layout or tables).
function textParts(part: AttachmentPart, file: AttachmentDocument): Part[] {
  if (file.extractedText === null) {
    return [block(`[File "${part.name}" has no readable text.]`)];
  }
  const tail = file.truncated
    ? `\n[Truncated: only the first ${TEXT_LIMIT} characters of the file are shown.]`
    : "";
  const head =
    part.kind === "pdf"
      ? `PDF "${part.name}" (text extracted from the file; images and layout are not included):`
      : `File "${part.name}":`;
  return [block(`${head}\n${file.extractedText}${tail}`)];
}

// What the model reads of a voice message: the words Whisper heard, as the
// member's own. Without them (a message from before the transcription), a note.
function voiceParts(part: AttachmentPart): Part[] {
  if (part.transcript === undefined) {
    return [block(`[Voice message "${part.name}" has no transcript.]`)];
  }
  return [block(`[Voice message, transcribed]\n${part.transcript}`)];
}

// What a model request needs of one attachment's bytes: whether this reader
// takes the file itself (an image it can see, a PDF Claude reads).
export const needsBytes = (part: AttachmentPart, reader: Reader) =>
  (part.kind === "image" && reader.sees) ||
  (part.kind === "pdf" && readsDocuments(reader));

// What `modelParts` is given of the file's bytes: the base64 read (undefined
// when the bucket no longer holds the object) and whether the request's size
// budget left it out.
export type Loaded = { data: string | undefined; skipped: boolean };

// What the model reads in place of one attachment reference. A file that is
// gone (no record, or no object in the bucket), left out by the request's size
// budget, or that this model cannot read, becomes a short text note.
export function modelParts(
  part: AttachmentPart,
  file: AttachmentDocument | undefined,
  reader: Reader,
  loaded: Loaded,
): Part[] {
  // The words are in the message: the file itself is never sent.
  if (part.kind === "audio") return voiceParts(part);
  if (file === undefined) {
    return [block(`[Attachment "${part.name}" is no longer available.]`)];
  }
  if (part.kind === "text") return textParts(part, file);
  if (part.kind === "image" && !reader.sees) {
    return [
      block(`[Image "${part.name}" omitted: this model cannot see images.]`),
    ];
  }
  if (part.kind === "pdf" && !readsDocuments(reader)) {
    if (file.extractedText !== null) return textParts(part, file);
    return [
      block(`[PDF "${part.name}" omitted: this model cannot read PDF files.]`),
    ];
  }
  if (loaded.skipped) {
    return [
      block(`[Attachment "${part.name}" omitted: the request is too large.]`),
    ];
  }
  if (loaded.data === undefined) {
    return [block(`[Attachment "${part.name}" is no longer available.]`)];
  }
  if (part.kind === "image" && loaded.data.length > IMAGE_MAX_BASE64) {
    return [block(`[Image "${part.name}" omitted: it is too large to send.]`)];
  }
  const source = {
    kind: "base64" as const,
    mediaType: part.mime,
    data: loaded.data,
  };
  if (part.kind === "image") return [{ type: "image", source } as ImagePart];
  return [{ type: "document", source, title: part.name } as DocumentPart];
}

// Runs `work` over `items`, at most `limit` at a time, and answers the results
// in the order of `items`.
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await work(items[at] as T);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, lane),
  );
  return results;
}

// The pages of a PDF read as a stream, bounded: each chunk is scanned as
// latin1 with the tail of the last one, so a mark split between chunks is
// found once.
export async function countPages(stream: AsyncIterable<Uint8Array>) {
  const tail = 64;
  const decoder = new TextDecoder("latin1");
  let carry = "";
  let pages = 0;
  const scan = (text: string, until: number) => {
    for (const match of text.matchAll(PAGE_MARK)) {
      if (match.index < until) pages += 1;
    }
  };
  for await (const chunk of stream) {
    const text = carry + decoder.decode(chunk, { stream: true });
    scan(text, text.length - tail);
    carry = text.slice(-tail);
  }
  scan(carry, carry.length);
  return Math.max(pages, 1);
}
