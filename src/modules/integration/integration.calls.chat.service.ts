import { InvalidCursorError, isObjectIdString } from "@softistx/mongo";
import type { AppMongo } from "../../config/db";
import { cursorScopeOf, toConnection } from "../../shared/pagination";
import type { IntegrationCallMessageDocument } from "./integration.calls.chat.model";
import { chatText } from "./integration.calls.chat.rules";
import type { CallLiveEvents } from "./integration.calls.live";
import { messageLive, tellLive } from "./integration.calls.live.events";
import type { IntegrationCallDocument } from "./integration.calls.model";
import { expired, participantKey } from "./integration.calls.rules";
import {
  callEnded,
  callMessageNotFound,
  callNotFound,
  chatDisabled,
  invalidCallMessage,
  invalidCursor,
  notHost,
  notParticipant,
} from "./integration.errors";
import type { IntegrationViewer } from "./integration.service";

type Ports = {
  mongo: Pick<AppMongo, "db">;
  live: CallLiveEvents;
  warn: (message: string) => void;
  now: () => Date;
};

type Person = { iss: string; sub: string };

// The chat tied to an integration call (`chat: true` when it was made): text
// lines between the people the call lists, a MEETING's or a CLASS's. The
// members are the call's roster read at each send, so adding or removing
// people needs no write here. Each line is also pushed on the call's live
// stream. It closes with the call: no more sends, the lines stay readable.
// No webhook is sent for a line.
export class IntegrationCallsChat {
  constructor(private readonly ports: Ports) {}

  private get messages() {
    return this.ports.mongo.db.integrationCallMessages;
  }

  // The app's call, whatever its state: 404 for another app's or a bad id.
  private async call(viewer: IntegrationViewer, callId: string) {
    if (!isObjectIdString(callId)) throw callNotFound();
    const call = await this.ports.mongo.db.integrationCalls.findFirst({
      _id: callId,
      appId: viewer.appId,
    });
    if (!call) throw callNotFound();
    return call;
  }

  // The call as a writer needs it: with a chat, open (an open call nobody
  // joined for a day counts as over, the sweep ends it), the person listed.
  private async writable(
    viewer: IntegrationViewer,
    callId: string,
    person: Person,
  ) {
    const call = await this.call(viewer, callId);
    if (!call.chat) throw chatDisabled();
    if (call.state !== "OPEN" || expired(call.activeAt, this.ports.now())) {
      throw callEnded();
    }
    const key = participantKey(person.iss, person.sub);
    const who = call.participants.find((p) => p.key === key);
    if (!who) throw notParticipant();
    return { call, who };
  }

  // Sends a line as a listed person. 400 `invalid-call-message`, 403
  // `not-participant`, 404 `call-not-found`, 409 `chat-disabled`, 410
  // `call-ended`.
  async send(
    viewer: IntegrationViewer,
    callId: string,
    from: Person,
    text: string,
  ): Promise<IntegrationCallMessageDocument> {
    const { call, who } = await this.writable(viewer, callId, from);
    const clean = chatText(text);
    if (clean === null) throw invalidCallMessage();
    const message = await this.messages.create({
      appId: call.appId,
      callId: String(call._id),
      sender: {
        key: who.key,
        iss: who.iss,
        sub: who.sub,
        displayName: who.displayName,
      },
      text: clean,
      deletedAt: null,
    });
    await this.tell(call, message);
    return message;
  }

  private async tell(
    call: IntegrationCallDocument,
    message: IntegrationCallMessageDocument,
  ) {
    await tellLive(
      this.ports.live,
      String(call._id),
      [messageLive({ ...message, id: String(message._id) }, message.createdAt)],
      this.ports.warn,
    );
  }

  // The chat of a call, oldest line first, a page at a time (the cursor goes
  // forward). Readable after the call ends; 404 `call-not-found`, 409
  // `chat-disabled`, 400 `invalid-cursor`.
  async list(
    viewer: IntegrationViewer,
    callId: string,
    args: { first?: number | null; after: string | null },
  ) {
    const call = await this.call(viewer, callId);
    if (!call.chat) throw chatDisabled();
    const filter = { callId: String(call._id), deletedAt: null };
    try {
      const [page, total] = await Promise.all([
        this.messages.paginateByCursor({
          filter,
          orderBy: "createdAt",
          direction: "asc",
          limit: args.first ?? 50,
          after: args.after,
          scope: cursorScopeOf("integrationCallMessages", [
            viewer.appId,
            filter.callId,
          ]),
        }),
        this.messages.count(filter),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  // A HOST takes a line out of the chat (a line already gone is 404). 403 `not-host` / `not-participant`, 404 `call-message-not-found`.
  async remove(
    viewer: IntegrationViewer,
    callId: string,
    by: Person,
    messageId: string,
  ): Promise<boolean> {
    const { call, who } = await this.writable(viewer, callId, by);
    if (who.role !== "HOST") throw notHost();
    if (!isObjectIdString(messageId)) throw callMessageNotFound();
    const message = await this.messages.findFirst({
      _id: messageId,
      callId: String(call._id),
      deletedAt: null,
    });
    if (!message) throw callMessageNotFound();
    const now = this.ports.now();
    await this.messages.raw.updateOne(
      { _id: message._id, deletedAt: null },
      { $set: { deletedAt: now, updatedAt: now } },
    );
    return true;
  }
}
