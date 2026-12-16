import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { noWebhookEvents } from "~/webhooks";
import { quietLive } from "../../../test/call-live";
import { appMongo } from "../../config/db";
import { noWavix } from "../voice/voice.wavix";
import { IntegrationCallsChat } from "./integration.calls.chat.service";
import {
  type CallLiveEvent,
  localCallLiveEvents,
} from "./integration.calls.live";
import { IntegrationCallsService } from "./integration.calls.service";
import type { IntegrationViewer } from "./integration.service";

const app: IntegrationViewer = {
  appId: `test-chat-${crypto.randomUUID()}`,
  appName: "chat",
  keyId: "0".repeat(16),
  scopes: ["calls"],
};
const ISS = "https://id.example";
const person = (sub: string, role: "HOST" | "GUEST" = "GUEST") => ({
  iss: ISS,
  sub,
  displayName: `Person ${sub}`,
  role,
});
const who = (sub: string) => ({ iss: ISS, sub });

const live = localCallLiveEvents();
const calls = new IntegrationCallsService({
  mongo: appMongo,
  wavix: noWavix,
  events: noWebhookEvents,
  ...quietLive,
  live,
  now: () => new Date(),
});
const chat = new IntegrationCallsChat({
  mongo: appMongo,
  live,
  warn: () => {},
  now: () => new Date(),
});

const codeOf = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return (error as { extensions?: { code?: string } }).extensions?.code;
  }
  return undefined;
};

const clean = async () => {
  await appMongo.db.integrationCalls.raw.deleteMany({ appId: app.appId });
  await appMongo.db.integrationCallMessages.raw.deleteMany({
    appId: app.appId,
  });
};
beforeEach(clean);
afterAll(clean);

let n = 0;
const make = (options: { chat?: boolean; mode?: "CLASS" | "MEETING" } = {}) =>
  calls.create(app, {
    namespace: "school",
    ref: `chat-${++n}`,
    kind: "VIDEO",
    mode: options.mode ?? "CLASS",
    chat: options.chat ?? true,
    participants: [person("teacher", "HOST"), person("kid"), person("kid2")],
  });
const idOf = (call: { _id: unknown }) => String(call._id);

describe("sending and reading", () => {
  test("a listed person sends, the chat lists oldest first", async () => {
    const call = await make();
    const first = await chat.send(app, idOf(call), who("kid"), "  hello  ");
    await chat.send(app, idOf(call), who("teacher"), "welcome");
    expect(first).toMatchObject({
      text: "hello",
      sender: { sub: "kid", displayName: "Person kid" },
    });
    const page = await chat.list(app, idOf(call), { first: 1, after: null });
    expect(page.edges.map((e) => e.node.text)).toEqual(["hello"]);
    expect(page.totalCount).toBe(2);
    const next = await chat.list(app, idOf(call), {
      first: 5,
      after: page.pageInfo.endCursor,
    });
    expect(next.edges.map((e) => e.node.text)).toEqual(["welcome"]);
  });

  test("a meeting can have a chat too", async () => {
    const call = await make({ mode: "MEETING" });
    await chat.send(app, idOf(call), who("kid"), "hi");
    expect((await chat.list(app, idOf(call), { after: null })).totalCount).toBe(
      1,
    );
  });

  test("a blank or too long text is refused, 2000 characters fit", async () => {
    const call = await make();
    const code = (text: string) =>
      codeOf(chat.send(app, idOf(call), who("kid"), text));
    expect(await code("  \n ")).toBe("integration.errors.invalid-call-message");
    expect(await code("a".repeat(2001))).toBe(
      "integration.errors.invalid-call-message",
    );
    const ok = await chat.send(app, idOf(call), who("kid"), "a".repeat(2000));
    expect(ok.text).toHaveLength(2000);
  });
});

describe("who may send", () => {
  test("someone the call does not list is refused", async () => {
    const call = await make();
    expect(
      await codeOf(chat.send(app, idOf(call), who("stranger"), "hi")),
    ).toBe("integration.errors.not-participant");
  });

  test("a call without chat refuses sends and reads", async () => {
    const call = await make({ chat: false });
    expect(call.chat).toBe(false);
    expect(await codeOf(chat.send(app, idOf(call), who("kid"), "hi"))).toBe(
      "integration.errors.chat-disabled",
    );
    expect(await codeOf(chat.list(app, idOf(call), { after: null }))).toBe(
      "integration.errors.chat-disabled",
    );
  });

  test("the roster decides: a removed person is refused, an added one may send", async () => {
    const call = await make();
    await calls.removeParticipants(app, idOf(call), [who("kid")]);
    expect(await codeOf(chat.send(app, idOf(call), who("kid"), "hi"))).toBe(
      "integration.errors.not-participant",
    );
    await calls.addParticipants(app, idOf(call), [person("late")]);
    await chat.send(app, idOf(call), who("late"), "here");
    expect((await chat.list(app, idOf(call), { after: null })).totalCount).toBe(
      1,
    );
  });

  test("another app's call and a bad id are 404", async () => {
    const call = await make();
    const other = { ...app, appId: "another-app" };
    expect(await codeOf(chat.send(other, idOf(call), who("kid"), "hi"))).toBe(
      "integration.errors.call-not-found",
    );
    expect(await codeOf(chat.send(app, "nope", who("kid"), "hi"))).toBe(
      "integration.errors.call-not-found",
    );
  });
});

describe("the end of the call", () => {
  test("an ended call refuses sends and keeps its lines readable", async () => {
    const call = await make();
    await chat.send(app, idOf(call), who("kid"), "before");
    await calls.end(app, idOf(call));
    expect(await codeOf(chat.send(app, idOf(call), who("kid"), "after"))).toBe(
      "integration.errors.call-ended",
    );
    const page = await chat.list(app, idOf(call), { after: null });
    expect(page.edges.map((e) => e.node.text)).toEqual(["before"]);
  });
});

describe("deleting a line", () => {
  test("a HOST takes a line out, a GUEST may not", async () => {
    const call = await make();
    const line = await chat.send(app, idOf(call), who("kid"), "oops");
    const id = String(line._id);
    expect(await codeOf(chat.remove(app, idOf(call), who("kid2"), id))).toBe(
      "integration.errors.not-host",
    );
    expect(await chat.remove(app, idOf(call), who("teacher"), id)).toBe(true);
    expect((await chat.list(app, idOf(call), { after: null })).totalCount).toBe(
      0,
    );
    expect(await codeOf(chat.remove(app, idOf(call), who("teacher"), id))).toBe(
      "integration.errors.call-message-not-found",
    );
  });
});

describe("the live stream", () => {
  test("a sent line is pushed as a message event", async () => {
    const call = await make();
    const abort = new AbortController();
    const stream = live.subscribe(idOf(call), abort.signal);
    const next: Promise<IteratorResult<CallLiveEvent>> = stream.next();
    await Bun.sleep(5);
    const line = await chat.send(app, idOf(call), who("kid"), "hi all");
    const event = (await next).value as CallLiveEvent;
    expect(event).toMatchObject({
      type: "message",
      id: String(line._id),
      from: { iss: ISS, sub: "kid", displayName: "Person kid" },
      text: "hi all",
    });
    expect(event.at).toBe(line.createdAt.toISOString());
    abort.abort();
  });
});
