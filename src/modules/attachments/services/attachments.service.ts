import type { Part } from "@softistx/ai-core";
import type { MediaBucket } from "@softistx/alxia-media";
import { isObjectIdString } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { invalidInput } from "../../../shared/errors";
import { boundedBytes } from "../../../shared/streams";
import type { Tx } from "../../../shared/tx";
import {
  attachmentInUse,
  attachmentNotFound,
  notAttachable,
  pdfRefused,
} from "../attachments.errors";
import { filePlace } from "../attachments.media";
import type { AttachmentDocument, AttachmentPart } from "../attachments.model";
import { type PdfRefusal, type PdfText, pdfText } from "../attachments.pdf";
import {
  FILE_MAX_BYTES,
  MAX_AUDIO_PER_MESSAGE,
  MAX_IMAGES_PER_REQUEST,
  MAX_PAGES_PER_REQUEST,
  MAX_PER_MESSAGE,
  READ_CONCURRENCY,
  REQUEST_BYTES_BUDGET,
} from "../attachments.rules";
import {
  isAttachment,
  mapLimit,
  modelParts,
  needsBytes,
  partOf,
  type Reader,
  readsDocuments,
} from "../attachments.utils";

// The bucket calls an attachment makes: reading and removing a stored file.
export type AttachmentBucket = Pick<MediaBucket, "open" | "delete">;

// The speech-to-text call a send makes on a voice message: the voice module's
// (its throttle, its gate, its deadline), passed by the registry. It throws the
// voice refusals (`unavailable`, `clip-too-long`, `no-speech`).
export type AudioTranscriber = (audio: {
  bytes: Uint8Array;
  type: string;
}) => Promise<{ text: string; durationSeconds: number }>;

// What a part list holds: attachment references among the other parts.
export type Expandable = readonly (AttachmentPart | { type: string })[];

// The attachments of the viewer, for one request. Every read is bound to the
// viewer (`ownerId`), so another member's file, the admin's included, is
// `not-found`.
export class AttachmentsService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly bucket: AttachmentBucket,
    private readonly viewer: Viewer | null,
    private readonly warn: (message: string) => void,
    private readonly transcriber: AudioTranscriber,
  ) {}

  private get actor() {
    if (!this.viewer)
      throw new Error("attachments: an operation needs a viewer");
    return this.viewer.id;
  }

  private get files() {
    return this.mongo.as(this.actor).db.attachments;
  }

  // One of the viewer's attachments, while the conversation it was sent in
  // (if any) is live.
  async find(id: string): Promise<AttachmentDocument> {
    const file = isObjectIdString(id)
      ? await this.files.findFirst({ _id: id, ownerId: this.actor })
      : undefined;
    const live =
      file !== undefined &&
      (file.conversationId === null ||
        (await this.mongo.db.conversations.exists({
          _id: file.conversationId,
          ownerId: this.actor,
        })));
    if (file === undefined || !live) throw attachmentNotFound();
    return file;
  }

  // Removes an upload no message carries: the record is claimed first, by one
  // conditional delete a send's link cannot pass, and only then the file (one
  // that cannot be removed is logged and left: nothing reads it).
  async remove(id: string) {
    const file = await this.find(id);
    const claimed = await this.files.raw.deleteOne({
      _id: file._id,
      ownerId: this.actor,
      messageId: null,
    });
    if (claimed.deletedCount !== 1) throw attachmentInUse();
    try {
      await this.bucket.delete(filePlace(file));
    } catch (error) {
      this.warn(
        `attachment file not removed: ${(error as Error).name} ${file.key} ${String(file._id)}`,
      );
    }
    return String(file._id);
  }

  // The references a send carries, from the ids it names: each is the viewer's
  // own unlinked upload or one already in this conversation. All or nothing:
  // every id that cannot be attached (a repeat is refused at its own index) is
  // an issue on `attachmentIds.<i>`.
  async require(
    ids: readonly string[],
    conversationId: ObjectId,
  ): Promise<AttachmentPart[]> {
    if (ids.length === 0) return [];
    if (ids.length > MAX_PER_MESSAGE) {
      throw invalidInput([
        {
          path: "attachmentIds",
          code: "validation.errors.out-of-range",
          params: { bound: "max", max: MAX_PER_MESSAGE },
        },
      ]);
    }
    const found = await this.files.findMany({
      filter: {
        _id: {
          $in: ids.filter(isObjectIdString).map((id) => new ObjectId(id)),
        },
        ownerId: this.actor,
      },
      limit: ids.length,
    });
    const byId = new Map(found.map((file) => [String(file._id), file]));
    const seen = new Set<string>();
    let voices = 0;
    const issues = ids.flatMap((id, index) => {
      const file = byId.get(id);
      const repeated = seen.has(id);
      seen.add(id);
      // A message carries one voice message: the second is refused.
      if (file?.kind === "audio") voices += 1;
      const sound =
        file !== undefined &&
        !repeated &&
        (file.kind !== "audio" || voices <= MAX_AUDIO_PER_MESSAGE) &&
        (file.messageId === null ||
          String(file.conversationId) === String(conversationId));
      return sound ? [] : [notAttachable(index)];
    });
    if (issues.length > 0) throw invalidInput(issues);
    return ids.map((id) => partOf(byId.get(id) as AttachmentDocument));
  }

  // Links the attachments to the message, in the exchange's transaction: the
  // unlinked ones take the conversation and message; the ones already in the
  // conversation stay with the message that first carried them. A file that
  // stopped being attachable since `require` (swept, sent elsewhere) refuses
  // the whole send, and so does a call outside a transaction.
  async link(
    tx: Tx,
    parts: readonly AttachmentPart[],
    conversationId: ObjectId,
    messageId: ObjectId,
  ) {
    if (parts.length === 0) return;
    if (tx.session === undefined) {
      throw new Error("attachments: link needs a transaction");
    }
    const options = { session: tx.session };
    const keys = parts.map((part) => part.key);
    const mine = { key: { $in: keys }, ownerId: this.actor };
    const raw = tx.db.attachments.raw;
    const usable = await raw.countDocuments(
      { ...mine, $or: [{ messageId: null }, { conversationId }] },
      options,
    );
    const free = await raw.countDocuments(
      { ...mine, messageId: null },
      options,
    );
    const linked = await raw.updateMany(
      { ...mine, messageId: null },
      { $set: { conversationId, messageId, updatedAt: new Date() } },
      options,
    );
    if (usable !== keys.length || linked.modifiedCount !== free) {
      throw invalidInput(keys.map((_, index) => notAttachable(index)));
    }
  }

  // The text of the PDFs among `parts`, for a model that cannot read
  // documents, extracted (bounded, see `pdfText`) and kept on the attachment
  // for the next send. A PDF that has no text, is past the caps or cannot be
  // read refuses the send (`attachments.errors.pdf-*`, nothing written). A
  // reader that takes documents needs none.
  async prepare(parts: readonly { type: string }[], reader: Reader) {
    if (readsDocuments(reader)) return;
    const keys = parts
      .filter(isAttachment)
      .filter((part) => part.kind === "pdf")
      .map((part) => part.key);
    if (keys.length === 0) return;
    const found = await this.files.findMany({
      filter: { key: { $in: keys }, ownerId: this.actor },
      limit: keys.length,
    });
    await mapLimit(
      found.filter((file) => file.extractedText === null),
      READ_CONCURRENCY,
      async (file) => {
        if (file.textRefusal !== null) throw pdfRefused(file.textRefusal);
        const text = await this.extract(file);
        if (!text.ok) throw pdfRefused(text.reason);
      },
    );
  }

  // The text of a stored PDF, read once: the first extraction, or the reason
  // there is none, is kept on the record (two sends racing both read it; the
  // conditional write keeps the first answer, which is intended).
  private async extract(file: AttachmentDocument) {
    const refuse = (reason: PdfRefusal) =>
      ({ ok: false, reason }) as const satisfies PdfText;
    if (file.bytes > FILE_MAX_BYTES)
      return this.keep(file, refuse("too-large"));
    const opened = await this.bucket.open(filePlace(file));
    if (opened === undefined) return refuse("unreadable");
    const bytes = await boundedBytes(opened.stream, FILE_MAX_BYTES);
    const text =
      bytes === undefined ? refuse("too-large") : await pdfText(bytes);
    return this.keep(file, text);
  }

  private async keep(file: AttachmentDocument, text: PdfText) {
    // A timeout is load, not the file: this send is refused, the next retries.
    if (!text.ok && text.transient) return text;
    const set = text.ok
      ? { extractedText: text.text, truncated: text.truncated }
      : { textRefusal: text.reason };
    await this.files.raw.updateOne(
      {
        _id: file._id,
        ownerId: this.actor,
        extractedText: null,
        textRefusal: null,
      },
      { $set: { ...set, updatedAt: new Date() } },
    );
    if (text.ok) {
      file.extractedText = text.text;
      file.truncated = text.truncated;
    } else {
      file.textRefusal = text.reason;
    }
    return text;
  }

  // The parts of several messages as the model reads them: every attachment
  // reference becomes what the model can take (see `modelParts`), the other
  // parts pass through. The files are read from the bucket now, once each and
  // four at a time, not stored in the messages. One request carries at most
  // `REQUEST_BYTES_BUDGET` raw bytes of files, 20 images and 100 PDF pages,
  // counted per occurrence, newest first: older ones past a limit become a
  // text note.
  async expand(
    lists: readonly Expandable[],
    reader: Reader,
  ): Promise<Part[][]> {
    const refs = lists.flat().filter(isAttachment);
    const found =
      refs.length === 0
        ? []
        : await this.files.findMany({
            filter: {
              key: { $in: refs.map((ref) => ref.key) },
              ownerId: this.actor,
            },
            limit: refs.length,
          });
    const byKey = new Map(found.map((file) => [file.key, file]));
    await this.fill(byKey, refs, reader);
    const { read, skipped } = this.budgeted(refs, byKey, reader);
    const loaded = new Map(
      await mapLimit(
        read,
        READ_CONCURRENCY,
        async (file) => [file.key, await this.base64(file)] as const,
      ),
    );
    let occurrence = 0;
    return lists.map((parts) =>
      parts.flatMap((part) => {
        if (!isAttachment(part)) return [part as unknown as Part];
        const at = occurrence++;
        return modelParts(part, byKey.get(part.key), reader, {
          data: loaded.get(part.key),
          skipped: skipped.has(at),
        });
      }),
    );
  }

  // The voice messages of `parts` with their words and length, heard once by
  // the speech-to-text port before the send writes anything (one that is
  // already transcribed, or another kind, is left as it is). A refusal of the
  // port stops the send.
  async transcribe(
    parts: readonly AttachmentPart[],
  ): Promise<AttachmentPart[]> {
    return mapLimit(parts, 1, async (part) => {
      if (part.kind !== "audio" || part.transcript !== undefined) return part;
      const opened = await this.bucket.open(filePlace(part));
      if (opened === undefined) throw attachmentNotFound();
      const bytes = await new Response(opened.stream).bytes();
      const heard = await this.transcriber({ bytes, type: part.mime });
      return {
        ...part,
        transcript: heard.text,
        durationSeconds: heard.durationSeconds,
      };
    });
  }

  // Gives the PDFs of older messages their text when the model cannot read
  // documents (the model changed since they were sent). One that yields none
  // stays a note: only the send itself refuses (`prepare`).
  private async fill(
    byKey: ReadonlyMap<string, AttachmentDocument>,
    refs: readonly AttachmentPart[],
    reader: Reader,
  ) {
    if (readsDocuments(reader)) return;
    const pdfs = new Map<string, AttachmentDocument>();
    for (const ref of refs) {
      const file = byKey.get(ref.key);
      if (
        ref.kind === "pdf" &&
        file?.extractedText === null &&
        file.textRefusal === null
      ) {
        pdfs.set(ref.key, file);
      }
    }
    await mapLimit([...pdfs.values()], READ_CONCURRENCY, (file) =>
      this.extract(file),
    );
  }

  // The files to read (each once) and the occurrences, by position among the
  // request's references, that the limits left out: bytes, images and pages,
  // newest occurrence first.
  private budgeted(
    refs: readonly AttachmentPart[],
    byKey: ReadonlyMap<string, AttachmentDocument>,
    reader: Reader,
  ) {
    const read = new Map<string, AttachmentDocument>();
    const skipped = new Set<number>();
    const used = { bytes: 0, images: 0, pages: 0 };
    for (let at = refs.length - 1; at >= 0; at -= 1) {
      const ref = refs[at] as AttachmentPart;
      const file = byKey.get(ref.key);
      if (file === undefined || !needsBytes(ref, reader)) continue;
      const pages = file.pages ?? 1;
      const over =
        used.bytes + file.bytes > REQUEST_BYTES_BUDGET ||
        (ref.kind === "image" && used.images >= MAX_IMAGES_PER_REQUEST) ||
        (ref.kind === "pdf" && used.pages + pages > MAX_PAGES_PER_REQUEST);
      if (over) {
        skipped.add(at);
        continue;
      }
      used.bytes += file.bytes;
      if (ref.kind === "image") used.images += 1;
      else used.pages += pages;
      read.set(file.key, file);
    }
    return { read: [...read.values()], skipped };
  }

  // A stored file as base64; undefined when the bucket has no such object.
  private async base64(file: AttachmentDocument) {
    const opened = await this.bucket.open(filePlace(file));
    if (opened === undefined) return undefined;
    return (await new Response(opened.stream).bytes()).toBase64();
  }
}
