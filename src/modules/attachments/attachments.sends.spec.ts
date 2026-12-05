import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { ObjectId } from "mongodb";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { clearBudgets, spent } from "~/budgets";
import { memberOf, sonnet } from "~/conversations";
import { memoryBucket, png } from "~/media";
import { makePdf } from "~/pdf";
import { memoryStatuses, ollamaUp } from "~/statuses";
import { appMongo } from "../../config/db";
import type { MessageDocument } from "../conversations";
import { filePlace } from "./attachments.media";

const kit = authApp();
const haiku = "claude-haiku-5-5";
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
const seeingId = "spec-att:vision";
const blindId = "spec-att:blind";

beforeAll(async () => {
  await clearBudgets();
  await appMongo.db.models.createMany(
    [
      [seeingId, "att:vision", ["vision"]],
      [blindId, "att:blind", []],
    ].map(([_id, providerModel, capabilities]) => ({
      _id: _id as string,
      provider: "ollama" as const,
      providerModel: providerModel as string,
      label: "Local",
      capabilities: capabilities as ("vision" | "tools")[],
      contextWindow: 32_768,
      enabled: true,
    })),
  );
});
afterAll(() =>
  appMongo.db.models.raw.deleteMany({ _id: { $in: [seeingId, blindId] } }),
);

type Member = Awaited<ReturnType<typeof memberOf>>;

// A file `ada` uploaded: the record and the bytes in the bucket.
async function uploaded(
  ada: Member,
  bucket: ReturnType<typeof memoryBucket>["bucket"],
  file: {
    kind: "image" | "pdf" | "text" | "audio";
    mime: string;
    name: string;
    body: Uint8Array;
    extractedText?: string;
  },
) {
  const key = crypto.randomUUID();
  await bucket.put(filePlace({ key, mime: file.mime }), file.body, {
    type: file.mime,
  });
  return appMongo.as(ada.id).db.attachments.create({
    ownerId: ada.id,
    key,
    kind: file.kind,
    mime: file.mime,
    bytes: file.body.byteLength,
    name: file.name,
    extractedText: file.extractedText ?? null,
  });
}

// A member whose Ollama model `att:blind` takes no document, and Claude's two
// scripted models; `blind` and `claude` record what they are sent.
async function pdfMember() {
  const { bucket } = memoryBucket();
  const blind = fakeModel([
    { text: "ok", usage },
    { text: "ok", usage },
  ]);
  const claude = fakeModel([{ text: "ok", usage }]);
  const ada = await memberOf(kit, {
    media: bucket,
    statuses: memoryStatuses(ollamaUp(["att:blind"])),
    adapters: adaptersByModel({
      "att:blind": blind,
      [sonnet]: claude,
      [haiku]: fakeModel([
        { object: { title: "T" } },
        { object: { title: "T" } },
      ]),
    }),
  });
  return { bucket, ada, blind, claude };
}

async function conversationOf(ada: Member, modelId = sonnet) {
  const sage = await ada.personas.create({
    name: "Sage",
    defaultModelId: sonnet,
  });
  const conversation = await ada.conversations.start({
    personaId: String(sage._id),
    modelId,
  });
  return String(conversation._id);
}

const image = (name = "cat.png") => ({
  kind: "image" as const,
  mime: "image/png",
  name,
  body: png,
});
const pdf = {
  kind: "pdf" as const,
  mime: "application/pdf",
  name: "doc.pdf",
  body: new TextEncoder().encode("%PDF-1.4"),
};
// A real PDF holding the given page texts, for a model without document input.
const textPdf = (pages: string[]) => ({
  kind: "pdf" as const,
  mime: "application/pdf",
  name: "report.pdf",
  body: makePdf(pages),
});
const notes = {
  kind: "text" as const,
  mime: "text/plain",
  name: "notes.txt",
  body: new TextEncoder().encode("line one"),
  extractedText: "line one",
};

const partTypes = (
  request:
    | { messages: readonly { parts: readonly { type: string }[] }[] }
    | undefined,
) =>
  request?.messages.flatMap((message) =>
    message.parts.map((part) => part.type),
  );

describe("a send with attachments", () => {
  test("Claude gets the image and the whole PDF as parts, the text file as text; the message keeps references and links the files", async () => {
    const { bucket } = memoryBucket();
    const model = fakeModel([{ text: "Seen", usage }]);
    const ada = await memberOf(kit, {
      media: bucket,
      adapters: adaptersByModel({
        [sonnet]: model,
        [haiku]: fakeModel([{ object: { title: "T" } }]),
      }),
    });
    const id = await conversationOf(ada);
    const files = [
      await uploaded(ada, bucket, image()),
      await uploaded(ada, bucket, pdf),
      await uploaded(ada, bucket, notes),
    ];
    const sent = await ada.runs.send({
      conversationId: id,
      text: "Look",
      attachmentIds: files.map((file) => String(file._id)),
    });
    await ada.runtime.settled(sent.runId);
    expect(sent.userMessage.parts).toEqual([
      { type: "text", text: "Look" },
      ...files.map((file) => ({
        type: "attachment" as const,
        key: file.key,
        kind: file.kind,
        name: file.name,
        mime: file.mime,
        bytes: file.bytes,
      })),
    ]);
    const request = model.requests[0];
    expect(partTypes(request)).toEqual(["text", "image", "document", "text"]);
    const text = request?.messages[0]?.parts.at(-1);
    expect(text).toMatchObject({
      text: 'File "notes.txt":\nline one',
    });
    const linked = await appMongo.db.attachments.findMany({
      filter: { ownerId: ada.id },
    });
    expect(
      linked.every(
        (file) => String(file.messageId) === String(sent.userMessage._id),
      ),
    ).toBe(true);
    expect(linked.every((file) => String(file.conversationId) === id)).toBe(
      true,
    );
  });

  test("a vision model gets the image; another Ollama model gets a note and no image or document", async () => {
    const { bucket } = memoryBucket();
    const vision = fakeModel([{ text: "ok", usage }]);
    const blind = fakeModel([{ text: "ok", usage }]);
    const ada = await memberOf(kit, {
      media: bucket,
      statuses: memoryStatuses(ollamaUp(["att:vision", "att:blind"])),
      adapters: adaptersByModel({
        "att:vision": vision,
        "att:blind": blind,
        [haiku]: fakeModel([
          { object: { title: "T" } },
          { object: { title: "T" } },
        ]),
      }),
    });
    const files = [
      await uploaded(ada, bucket, image()),
      await uploaded(ada, bucket, pdf),
    ];
    const ids = files.map((file) => String(file._id));
    const first = await conversationOf(ada, seeingId);
    const a = await ada.runs.send({
      conversationId: first,
      text: "Look",
      attachmentIds: [ids[0] as string],
    });
    await ada.runtime.settled(a.runId);
    expect(partTypes(vision.requests[0])).toEqual(["text", "image"]);
    const second = await conversationOf(ada, blindId);
    const b = await ada.runs.send({
      conversationId: second,
      text: "Look",
      attachmentIds: [],
    });
    await ada.runtime.settled(b.runId);
    // The same files, sent in another conversation: refused while linked elsewhere.
    await expect(
      ada.runs.send({
        conversationId: second,
        text: "Again",
        attachmentIds: ids,
      }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
    const fresh = await uploaded(ada, bucket, image("dog.png"));
    const c = await ada.runs.send({
      conversationId: second,
      text: "Look",
      attachmentIds: [String(fresh._id)],
    });
    await ada.runtime.settled(c.runId);
    const request = blind.requests.at(-1);
    const types = partTypes(request) ?? [];
    expect(types).not.toContain("image");
    expect(types).not.toContain("document");
    expect(JSON.stringify(request?.messages)).toContain("cannot see images");
  });

  test("a model without document input gets a PDF's text with a marker, and the text is kept on the attachment", async () => {
    const { bucket, ada, blind } = await pdfMember();
    const id = await conversationOf(ada, blindId);
    const file = await uploaded(ada, bucket, textPdf(["Quarterly figures"]));
    const sent = await ada.runs.send({
      conversationId: id,
      text: "Summarise",
      attachmentIds: [String(file._id)],
    });
    await ada.runtime.settled(sent.runId);
    const request = JSON.stringify(blind.requests.at(-1)?.messages);
    expect(partTypes(blind.requests.at(-1))).not.toContain("document");
    expect(request).toContain("text extracted from the file");
    expect(request).toContain("Quarterly figures");
    const kept = await appMongo.db.attachments.raw.findOne({ _id: file._id });
    expect(kept?.extractedText).toContain("Quarterly figures");
    const again = await ada.runs.send({
      conversationId: id,
      text: "And?",
      attachmentIds: [],
    });
    await ada.runtime.settled(again.runId);
    expect(JSON.stringify(blind.requests.at(-1)?.messages)).toContain(
      "Quarterly figures",
    );
  });

  test("Claude still gets the whole PDF as a document, with no extraction", async () => {
    const { bucket, ada, claude } = await pdfMember();
    const id = await conversationOf(ada);
    const file = await uploaded(ada, bucket, textPdf(["Quarterly figures"]));
    const sent = await ada.runs.send({
      conversationId: id,
      text: "Summarise",
      attachmentIds: [String(file._id)],
    });
    await ada.runtime.settled(sent.runId);
    expect(partTypes(claude.requests.at(-1))).toContain("document");
    const kept = await appMongo.db.attachments.raw.findOne({ _id: file._id });
    expect(kept?.extractedText).toBeNull();
  });

  test.each([
    ["a scan with no text", textPdf([""]), "attachments.errors.pdf-no-text"],
    ["damaged bytes", pdf, "attachments.errors.pdf-unreadable"],
    [
      "more than 100 pages",
      textPdf(Array.from({ length: 101 }, () => "x")),
      "attachments.errors.pdf-too-large",
    ],
  ])(
    "%s sent to a model without document input is refused whole, writing nothing",
    async (_name, file, code) => {
      const { bucket, ada } = await pdfMember();
      const id = await conversationOf(ada, blindId);
      const upload = await uploaded(ada, bucket, file);
      await expect(
        ada.runs.send({
          conversationId: id,
          text: "Read",
          attachmentIds: [String(upload._id)],
        }),
      ).rejects.toMatchObject({ extensions: { code } });
      const kept = await appMongo.db.attachments.raw.findOne({
        _id: upload._id,
      });
      expect(kept?.messageId).toBeNull();
      expect(kept?.extractedText).toBeNull();
      expect(
        await appMongo.db.messages.raw.countDocuments({
          conversationId: new ObjectId(id),
        }),
      ).toBe(0);
    },
  );

  test("all or nothing: one id that is not the member's own refuses the send, writes nothing and links nothing", async () => {
    const { bucket } = memoryBucket();
    const ada = await memberOf(kit, { media: bucket });
    const bea = await memberOf(kit, { media: bucket, name: "Bea" });
    const id = await conversationOf(ada);
    const mine = await uploaded(ada, bucket, notes);
    const hers = await uploaded(bea, bucket, notes);
    const before = await appMongo.db.messages.raw.countDocuments({});
    await expect(
      ada.runs.send({
        conversationId: id,
        text: "Hi",
        attachmentIds: [String(mine._id), String(hers._id), "nope"],
      }),
    ).rejects.toMatchObject({
      extensions: {
        code: "validation.errors.invalid-input",
        fields: [
          {
            path: "attachmentIds.1",
            code: "attachments.errors.not-attachable",
          },
          {
            path: "attachmentIds.2",
            code: "attachments.errors.not-attachable",
          },
        ],
      },
    });
    expect(await appMongo.db.messages.raw.countDocuments({})).toBe(before);
    const still = await appMongo.db.attachments.findFirst({ key: mine.key });
    expect(still?.messageId).toBeNull();
    expect((await ada.conversations.find(id)).activeRunId).toBeNull();
  });

  test("an edit takes its own attachments, and a file already in the conversation may be sent again", async () => {
    const { bucket } = memoryBucket();
    const ada = await memberOf(kit, {
      media: bucket,
      adapters: adaptersByModel({
        [sonnet]: fakeModel([
          { text: "a", usage },
          { text: "b", usage },
        ]),
        [haiku]: fakeModel([{ object: { title: "T" } }]),
      }),
    });
    const id = await conversationOf(ada);
    const file = await uploaded(ada, bucket, notes);
    const first = await ada.runs.send({
      conversationId: id,
      text: "One",
      attachmentIds: [String(file._id)],
    });
    await ada.runtime.settled(first.runId);
    const edited = await ada.runs.edit(
      String(first.userMessage._id),
      "One, again",
      [String(file._id)],
    );
    await ada.runtime.settled(edited.runId);
    expect(edited.userMessage.parts).toHaveLength(2);
    const record = await appMongo.db.attachments.findFirst({ key: file.key });
    expect(String(record?.messageId)).toBe(String(first.userMessage._id));
  });

  test("the budget check runs before the attachments are looked at", async () => {
    const { bucket } = memoryBucket();
    const ada = await memberOf(kit, { media: bucket });
    const id = await conversationOf(ada);
    await spent(ada.id, { cost: 25 });
    await expect(
      ada.runs.send({
        conversationId: id,
        text: "Hi",
        attachmentIds: ["nope"],
      }),
    ).rejects.toMatchObject({
      extensions: { code: "budgets.errors.exhausted" },
    });
    await clearBudgets();
  });
});

describe("the model context", () => {
  test("the kept messages that carry an attachment get its real parts", async () => {
    const { bucket } = memoryBucket();
    const ada = await memberOf(kit, { media: bucket });
    const id = await conversationOf(ada);
    const conversation = await ada.conversations.find(id);
    const file = await uploaded(ada, bucket, pdf);
    const made = await ada.runMessages.insertExchange({
      assistantId: new ObjectId(),
      conversation,
      parentId: null,
      text: "Read this",
      modelId: sonnet,
      attachments: await ada.attachments.require(
        [String(file._id)],
        conversation._id,
      ),
    });
    const path = await ada.messages.path(conversation, made.user._id);
    const summaries: number[] = [];
    const context = await ada.messages.context(path, {
      window: 8_000,
      systemTokens: 0,
      summarize: async (messages) => {
        summaries.push(messages.length);
        return "folded";
      },
      expand: (lists) =>
        ada.attachments.expand(lists, { provider: "anthropic", sees: true }),
    });
    expect(summaries).toEqual([]);
    expect(JSON.stringify(context.messages)).toContain("document");
  });

  test("a record whose file is gone from the bucket is a note and the run still ends DONE", async () => {
    const { bucket, objects } = memoryBucket();
    const model = fakeModel([{ text: "ok", usage }]);
    const ada = await memberOf(kit, {
      media: bucket,
      adapters: adaptersByModel({
        [sonnet]: model,
        [haiku]: fakeModel([{ object: { title: "T" } }]),
      }),
    });
    const id = await conversationOf(ada);
    const file = await uploaded(ada, bucket, image());
    objects.clear();
    const sent = await ada.runs.send({
      conversationId: id,
      text: "Look",
      attachmentIds: [String(file._id)],
    });
    await ada.runtime.settled(sent.runId);
    expect((await ada.runMessages.ofRun(sent.runId))?.status).toBe("done");
    expect(JSON.stringify(model.requests[0]?.messages)).toContain(
      "no longer available",
    );
  });

  test("the attachments of a fold's kept messages count, so many images do not force a near-total fold", async () => {
    const ada = await memberOf(kit);
    const id = await conversationOf(ada);
    const conversation = await ada.conversations.find(id);
    let parent: ObjectId | null = null;
    for (let i = 0; i < 12; i += 1) {
      const user = i % 2 === 0;
      const made: MessageDocument = await appMongo.db.messages.create({
        ownerId: ada.id,
        conversationId: conversation._id,
        parentId: parent,
        role: user ? "user" : "assistant",
        parts: user
          ? [
              { type: "text", text: "look" },
              {
                type: "attachment",
                key: crypto.randomUUID(),
                kind: "image",
                name: `i${i}`,
                mime: "image/webp",
                bytes: 10,
              },
            ]
          : [{ type: "text", text: "seen" }],
        status: "done",
      });
      parent = made._id;
    }
    const path = await ada.messages.path(conversation, parent);
    const summaries: number[] = [];
    const context = await ada.messages.context(path, {
      // Budget 20000 * 0.75 - 4096 = 10904: six images (9600) fit with the text.
      window: 20_000,
      systemTokens: 0,
      summarize: async (messages) => {
        summaries.push(messages.length);
        return "folded";
      },
      expand: (lists) =>
        ada.attachments.expand(lists, { provider: "anthropic", sees: true }),
    });
    expect(summaries).toEqual([]);
    expect(context.messages).toHaveLength(12);
  });

  test("past what is left of the budget once the kept attachments count, the context is folded again", async () => {
    const ada = await memberOf(kit);
    const id = await conversationOf(ada);
    const conversation = await ada.conversations.find(id);
    let parent: ObjectId | null = null;
    for (let i = 0; i < 14; i += 1) {
      const user = i % 2 === 0;
      const made: MessageDocument = await appMongo.db.messages.create({
        ownerId: ada.id,
        conversationId: conversation._id,
        parentId: parent,
        role: user ? "user" : "assistant",
        parts: user
          ? [
              { type: "text", text: "look" },
              {
                type: "attachment",
                key: crypto.randomUUID(),
                kind: "pdf",
                name: `d${i}`,
                mime: "application/pdf",
                bytes: 10,
              },
            ]
          : [{ type: "text", text: "seen" }],
        status: "done",
      });
      parent = made._id;
    }
    const path = await ada.messages.path(conversation, parent);
    const summaries: number[] = [];
    const context = await ada.messages.context(path, {
      // 7 documents (21000) are far past 10904: the second fold keeps fewer.
      window: 20_000,
      systemTokens: 0,
      summarize: async (messages) => {
        summaries.push(messages.length);
        return "folded";
      },
      expand: (lists) =>
        ada.attachments.expand(lists, { provider: "anthropic", sees: true }),
    });
    expect(summaries).toHaveLength(1);
    expect(context.messages.length).toBeLessThan(14);
  });
});

describe("a send with a voice message", () => {
  const voice = {
    kind: "audio" as const,
    mime: "audio/webm",
    name: "voice.webm",
    body: new Uint8Array([1, 2, 3]),
  };

  async function voiceMember() {
    const { bucket } = memoryBucket();
    const model = fakeModel([{ text: "Mm", usage }]);
    const heard: string[] = [];
    const ada = await memberOf(kit, {
      media: bucket,
      transcriber: async () => {
        heard.push("heard");
        return { text: "good morning", durationSeconds: 4 };
      },
      adapters: adaptersByModel({
        [sonnet]: model,
        [haiku]: fakeModel([{ object: { title: "T" } }]),
      }),
    });
    return { bucket, ada, model, heard };
  }

  test("a companion hears the words, the message keeps the audio and the reply is spoken", async () => {
    const { bucket, ada, model, heard } = await voiceMember();
    const lia = await ada.personas.create({
      name: "Lia",
      type: "COMPANION",
      defaultModelId: sonnet,
    });
    const conversation = await ada.conversations.start({
      personaId: String(lia._id),
      modelId: sonnet,
    });
    const file = await uploaded(ada, bucket, voice);
    const sent = await ada.runs.send({
      conversationId: String(conversation._id),
      text: "Listen",
      attachmentIds: [String(file._id)],
    });
    await ada.runtime.settled(sent.runId);
    expect(heard).toEqual(["heard"]);
    expect(sent.userMessage.parts).toContainEqual(
      expect.objectContaining({
        type: "attachment",
        kind: "audio",
        transcript: "good morning",
        durationSeconds: 4,
      }),
    );
    const request = model.requests[0];
    expect(JSON.stringify(request?.messages)).toContain("good morning");
    const replies = await appMongo.db.messages.findMany({
      filter: { conversationId: conversation._id, role: "assistant" },
    });
    expect(replies.map((reply) => reply.spoken)).toEqual([true]);
  });

  test("an assistant's conversation refuses it and hears nothing", async () => {
    const { bucket, ada, heard } = await voiceMember();
    const id = await conversationOf(ada);
    const file = await uploaded(ada, bucket, voice);
    await expect(
      ada.runs.send({
        conversationId: id,
        text: "Hi",
        attachmentIds: [String(file._id)],
      }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
    expect(heard).toEqual([]);
  });

  test("the text may be empty or left out with a voice message, never without one", async () => {
    const { bucket, ada, heard } = await voiceMember();
    const lia = await ada.personas.create({
      name: "Lia",
      type: "COMPANION",
      defaultModelId: sonnet,
    });
    const conversation = await ada.conversations.start({
      personaId: String(lia._id),
      modelId: sonnet,
    });
    const id = String(conversation._id);
    const file = await uploaded(ada, bucket, voice);
    const sent = await ada.runs.send({
      conversationId: id,
      attachmentIds: [String(file._id)],
    });
    await ada.runtime.settled(sent.runId);
    expect(heard).toEqual(["heard"]);
    expect(sent.userMessage.parts.map((part) => part.type)).toEqual([
      "attachment",
    ]);
    const note = await uploaded(ada, bucket, notes);
    for (const text of [undefined, null, ""]) {
      await expect(
        ada.runs.send({
          conversationId: id,
          ...(text !== undefined && { text }),
          attachmentIds: [String(note._id)],
        }),
      ).rejects.toMatchObject({
        extensions: {
          code: "validation.errors.invalid-input",
          fields: [{ path: "input.text", code: "validation.errors.too-short" }],
        },
      });
    }
    await expect(
      ada.runs.send({ conversationId: id, text: "", attachmentIds: [] }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
  });
});
