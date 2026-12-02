import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel, stallingModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { makePersona } from "~/personas";
import { conversationsRuntime } from "../conversations.runtime";
import { RunsService } from "./runs.service";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });

type Member = Awaited<ReturnType<typeof memberOf>>;

async function startedBy(ada: Member) {
  const sage = await makePersona(ada.personas, {
    name: "Sage",
    defaultModelId: sonnet,
    description: "You are Sage.",
  });
  const conversation = await ada.conversations.start({
    personaId: String(sage._id),
  });
  return String(conversation._id);
}

describe("RunsService: the server goes down", () => {
  test("a run aborted by the shutdown ends FAILED INTERRUPTED with what it wrote", async () => {
    const runtime = conversationsRuntime({ maxRunMs: 60_000 });
    const ada = await memberOf(kit, {
      runtime,
      adapters: adaptersByModel({ [sonnet]: stallingModel("so far") }),
    });
    const id = await startedBy(ada);
    const sent = await ada.runs.send({ conversationId: id, text: "Hi" });
    await runtime.abortAll();
    expect(await ada.runMessages.ofRun(sent.runId)).toMatchObject({
      status: "failed",
      errorCode: "INTERRUPTED",
      parts: [{ type: "text", text: "so far" }],
    });
    expect((await ada.conversations.find(id)).activeRunId).toBeNull();
  });
});

// A send held inside `launch`, until `open()`: the summary of its context is
// awaited by the test.
function held(ada: Member, method: "context" | "path" = "context") {
  let open: () => void = () => {};
  let reached: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const arrived = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const calls = { context: 0 };
  const messages = Object.assign(Object.create(ada.messages), {
    context: async (...args: Parameters<typeof ada.messages.context>) => {
      calls.context++;
      if (method === "context") {
        reached();
        await gate;
      }
      return ada.messages.context(...args);
    },
    path: async (...args: Parameters<typeof ada.messages.path>) => {
      if (method === "path") {
        reached();
        await gate;
      }
      return ada.messages.path(...args);
    },
  });
  return { messages, open, arrived, calls };
}

describe("RunsService: the claim", () => {
  test("a second send while the first prepares its run is run-in-progress, and the first ends DONE", async () => {
    const ada = await memberOf(kit, {
      adapters: adaptersByModel({ [sonnet]: fakeModel([{ text: "Hi" }]) }),
    });
    const pause = held(ada);
    const first = new RunsService(
      { ...ada.deps, messages: pause.messages },
      ada.viewer,
    );
    const id = await startedBy(ada);
    const sending = first.send({ conversationId: id, text: "One" });
    await pause.arrived;
    await expect(
      ada.runs.send({ conversationId: id, text: "Two" }),
    ).rejects.toMatchObject(refused("conversations.errors.run-in-progress"));
    pause.open();
    const sent = await sending;
    await ada.runtime.settled(sent.runId);
    expect(await ada.runMessages.ofRun(sent.runId)).toMatchObject({
      status: "done",
      errorCode: null,
    });
    expect((await ada.conversations.find(id)).activeRunId).toBeNull();
  });

  test("a claim held past the bound: the shutdown goes on, and the send fails fast before its model call", async () => {
    const runtime = conversationsRuntime({ maxRunMs: 60_000, claimWaitMs: 50 });
    const ada = await memberOf(kit, {
      runtime,
      adapters: adaptersByModel({ [sonnet]: fakeModel([{ text: "Hi" }]) }),
    });
    const pause = held(ada, "path");
    const first = new RunsService(
      { ...ada.deps, messages: pause.messages },
      ada.viewer,
    );
    const id = await startedBy(ada);
    const sending = first.send({ conversationId: id, text: "One" });
    await pause.arrived;
    const before = Date.now();
    await runtime.abortAll();
    expect(Date.now() - before).toBeLessThan(2_000);
    // The shutdown did not wait: the send is still preparing its run.
    expect(
      runtime.running(String((await ada.conversations.find(id)).activeRunId)),
    ).toBe(true);
    pause.open();
    const sent = await sending;
    expect(pause.calls.context).toBe(0);
    expect(sent.reply).toMatchObject({
      status: "failed",
      errorCode: "INTERRUPTED",
    });
    expect(sent.conversation.activeRunId).toBeNull();
  });

  test("a send refused by the shutdown is 503, and one caught by it ends INTERRUPTED", async () => {
    const runtime = conversationsRuntime({ maxRunMs: 60_000 });
    const ada = await memberOf(kit, {
      runtime,
      adapters: adaptersByModel({ [sonnet]: fakeModel([{ text: "Hi" }]) }),
    });
    const pause = held(ada);
    const first = new RunsService(
      { ...ada.deps, messages: pause.messages },
      ada.viewer,
    );
    const id = await startedBy(ada);
    const sending = first.send({ conversationId: id, text: "One" });
    await pause.arrived;
    const stopping = runtime.abortAll();
    pause.open();
    const sent = await sending;
    await stopping;
    expect(sent.reply).toMatchObject({
      status: "failed",
      errorCode: "INTERRUPTED",
    });
    expect(sent.conversation.activeRunId).toBeNull();
    await expect(
      ada.runs.send({ conversationId: id, text: "Two" }),
    ).rejects.toMatchObject(refused("auth.errors.unavailable"));
  });
});

describe("RunsService: how an abort ends", () => {
  test("a run past the ceiling ends FAILED TIMEOUT", async () => {
    const runtime = conversationsRuntime({ maxRunMs: 100 });
    const ada = await memberOf(kit, {
      runtime,
      adapters: adaptersByModel({ [sonnet]: stallingModel("so far") }),
    });
    const id = await startedBy(ada);
    const sent = await ada.runs.send({ conversationId: id, text: "Hi" });
    await runtime.settled(sent.runId);
    expect(await ada.runMessages.ofRun(sent.runId)).toMatchObject({
      status: "failed",
      errorCode: "TIMEOUT",
      parts: [{ type: "text", text: "so far" }],
    });
    expect((await ada.conversations.find(id)).activeRunId).toBeNull();
  });

  test("a member's stop whose end lands after the shutdown stays STOPPED", async () => {
    const runtime = conversationsRuntime({ maxRunMs: 60_000 });
    const ada = await memberOf(kit, {
      runtime,
      adapters: adaptersByModel({ [sonnet]: stallingModel("so far") }),
    });
    const id = await startedBy(ada);
    const sent = await ada.runs.send({ conversationId: id, text: "Hi" });
    expect(runtime.cancel(sent.runId, ada.id)).toBe(true);
    await runtime.abortAll();
    expect(await ada.runMessages.ofRun(sent.runId)).toMatchObject({
      status: "stopped",
      errorCode: null,
    });
  });
});
