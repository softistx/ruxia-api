import { isObjectIdString } from "@softistx/mongo";
import type { AppMongo } from "../../config/db";
import type { CallLiveEvent, CallLiveEvents } from "./integration.calls.live";
import type { LiveAccess } from "./integration.calls.live.access";
import { closesStream } from "./integration.calls.live.events";
import { participantKey } from "./integration.calls.rules";
import { liveUnauthorized } from "./integration.errors";

type Ports = {
  mongo: Pick<AppMongo, "db">;
  events: CallLiveEvents;
  access: LiveAccess;
};

// The live stream of an open call, for one participant: the token proves the
// app, the call and who they are; the call must be open and still list them.
// 401 `live-unauthorized` for anything else (the reason is never told).
export class IntegrationCallsLive {
  constructor(private readonly ports: Ports) {}

  async open(
    token: string,
    callId: string,
    signal: AbortSignal,
  ): Promise<AsyncGenerator<CallLiveEvent>> {
    const claims = this.ports.access.verify(token);
    if (!claims || claims.call !== callId || !isObjectIdString(callId)) {
      throw liveUnauthorized();
    }
    // Subscribe before the check, so that no event falls between the two.
    const stop = new AbortController();
    signal.addEventListener("abort", () => stop.abort());
    const events = this.ports.events.subscribe(callId, stop.signal);
    const first = events.next();
    const call = await this.ports.mongo.db.integrationCalls.findFirst({
      _id: callId,
      appId: claims.app,
    });
    if (
      !call ||
      call.state !== "OPEN" ||
      !call.participants.some((p) => p.key === claims.key)
    ) {
      stop.abort();
      first.catch(() => undefined);
      throw liveUnauthorized();
    }
    return this.stream(events, first, claims.key);
  }

  private async *stream(
    events: AsyncGenerator<CallLiveEvent>,
    first: Promise<IteratorResult<CallLiveEvent>>,
    key: string,
  ) {
    let step = await first;
    while (!step.done) {
      yield step.value;
      if (closesStream(step.value, key, participantKey)) return;
      step = await events.next();
    }
  }
}
