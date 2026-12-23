import type { Message } from "@softistx/ai-core";
import { ObjectId } from "mongodb";
import type { AppMongo } from "../../../config/db";
import { isUnfiltered } from "../../models";
import {
  type PersonaDocument,
  promptOf,
  withoutThoughts,
} from "../../personas";
import { liveFilter } from "../ephemeral.rules";
import type { GroupPersonaPorts, GroupPorts } from "../groups.integrity";
import { PERSONA_HISTORY, PERSONA_RUN_MS } from "../groups.rules";
import type { DirectMessageDocument } from "../models";
import { type ChatLine, chatTurns } from "../persona-answer.utils";

const CHUNK = 24;
const FLUSH_MS = 250;

export type PersonaAnswerPorts = Pick<
  GroupPorts,
  "unseal" | "events" | "names" | "now"
> &
  Pick<
    GroupPersonaPorts,
    "models" | "adapters" | "spend" | "withinBudget" | "warn"
  >;

export type PersonaQuestion = {
  persona: PersonaDocument;
  conversationId: string;
  threadRootId: string | null;
  memberIds: readonly string[];
  // The personas whose messages may be in the thread, to name them.
  personaIds: readonly string[];
  adultsOnly: boolean;
  // Whose budget the answer is spent on.
  payerId: string;
  // What the prompt calls the other side.
  user: string;
  // Where the persona is, after its own description.
  setting: (memberNames: string[]) => Promise<(string | false)[]>;
  // Which of the thread's messages the persona may read.
  keep?: (message: DirectMessageDocument) => boolean;
  // What it reads instead of the thread: what was said in a call.
  lines?: readonly ChatLine[];
  // Asked last, once there is something to answer and before the model runs.
  admit?: () => Promise<boolean>;
  // Starts the warnings this run logs.
  label: string;
};

type Usage = Parameters<GroupPersonaPorts["spend"]>[2];
type Model = Parameters<GroupPersonaPorts["spend"]>[1];

const oids = (ids: readonly string[]) =>
  ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));

// What a persona writes to the last message of a thread, shown to its members
// while it is written; "" when it stays silent. The caller stores it.
export async function personaAnswer(
  mongo: AppMongo,
  ports: PersonaAnswerPorts,
  question: PersonaQuestion,
): Promise<string> {
  const { persona, payerId } = question;
  const model = await modelFor(ports, question, persona.defaultModelId);
  if (!model) return "";
  if (!(await ports.withinBudget(payerId, model.provider))) return "";
  const names = new Map(
    (await ports.names([...question.memberIds])).map((n) => [n.id, n.name]),
  );
  const system = [
    promptOf(
      persona,
      question.user,
      null,
      question.adultsOnly && isUnfiltered(model),
    ),
    ...(await question.setting([...names.values()])),
  ]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join("\n\n");
  const messages = question.lines
    ? chatTurns(question.lines)
    : await historyOf(mongo, ports, question, names);
  if (messages.length === 0) return "";
  if (question.admit && !(await question.admit())) return "";
  const { text, usage } = await written(ports, question, model, {
    system,
    messages,
  });
  if (usage) await ports.spend(payerId, model, usage);
  return withoutThoughts(text).trim();
}

// The persona's model: its own, or a filtered one outside an 18+ group.
async function modelFor(
  ports: PersonaAnswerPorts,
  question: PersonaQuestion,
  modelId: string,
) {
  try {
    const model = await ports.models.requireAvailable(modelId);
    if (question.adultsOnly || !isUnfiltered(model)) return model;
    return await ports.models.firstFiltered();
  } catch {
    ports.warn(`${question.label}: its model is not available`);
    return null;
  }
}

// Streams the answer, telling the members what is being typed.
async function written(
  ports: PersonaAnswerPorts,
  question: PersonaQuestion,
  model: Model,
  input: { system: string; messages: Message[] },
) {
  const { conversationId, memberIds } = question;
  const memberId = String(question.persona._id);
  const messageId = new ObjectId().toHexString();
  const publish = async (
    event: Parameters<GroupPorts["events"]["publish"]>[1],
  ) => {
    for (const to of memberIds) {
      await ports.events.publish(to, event).catch(() => undefined);
    }
  };
  await publish({ type: "typing", conversationId, memberId, on: true });
  let text = "";
  let sent = 0;
  let flushedAt = Date.now();
  let usage: Usage | undefined;
  const flush = async () => {
    if (text.length === sent) return;
    const chunk = text.slice(sent);
    sent = text.length;
    flushedAt = Date.now();
    await publish({
      type: "delta",
      conversationId,
      messageId,
      memberId,
      text: chunk,
    });
  };
  try {
    const adapter = ports.adapters.adapterFor(model);
    for await (const event of adapter.stream(
      {
        system: [{ text: input.system }],
        messages: input.messages,
        maxTokens: 700,
      },
      AbortSignal.timeout(PERSONA_RUN_MS),
    )) {
      if (event.type === "text-delta") {
        text += event.text;
        if (text.length - sent >= CHUNK || Date.now() - flushedAt > FLUSH_MS) {
          await flush();
        }
      } else if (event.type === "usage") {
        usage = event.usage;
      }
    }
  } catch (error) {
    ports.warn(
      `${question.label} failed: ${error instanceof Error ? error.name : "error"}`,
    );
  } finally {
    await publish({ type: "typing", conversationId, memberId, on: false });
  }
  return { text, usage };
}

// The last messages of the thread the question belongs to.
async function historyOf(
  mongo: AppMongo,
  ports: PersonaAnswerPorts,
  question: PersonaQuestion,
  names: Map<string, string>,
) {
  const { conversationId, threadRootId } = question;
  const found = await mongo.db.directMessages.findMany({
    filter: {
      conversationId,
      deletedAt: null,
      kind: { $ne: "CALL_SUMMARY" },
      // A view-once message never reaches a persona; an expired one is gone.
      viewOnce: false,
      $and: [
        liveFilter(ports.now()),
        threadRootId === null
          ? { threadRootId: null }
          : {
              $or: [{ threadRootId }, { _id: new ObjectId(threadRootId) }],
            },
      ],
    } as never,
    sort: { _id: -1 },
    limit: PERSONA_HISTORY,
  });
  const personas = new Map(
    (
      await mongo.db.personas.findMany({
        filter: { _id: { $in: oids(question.personaIds) } },
      })
    ).map((p) => [String(p._id), p.name]),
  );
  const own = String(question.persona._id);
  const kept = question.keep ? found.filter(question.keep) : found;
  return chatTurns(
    kept.reverse().map((message) => ({
      own: message.personaId === own,
      from:
        message.personaId !== null
          ? (personas.get(message.personaId) ??
            message.personaName ??
            "A character")
          : (names.get(message.senderId) ?? "Someone"),
      body: bodyOf(ports, message),
    })),
  );
}

// A message's text: a voice message is read through its transcript.
function bodyOf(ports: PersonaAnswerPorts, message: DirectMessageDocument) {
  const id = String(message._id);
  if (message.kind !== "VOICE") return ports.unseal(id, message.body) ?? "";
  if (message.transcript === null) return "";
  return ports.unseal(`${id}:t`, message.transcript) ?? "";
}
