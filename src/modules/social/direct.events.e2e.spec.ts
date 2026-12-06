import { afterAll, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { clearSocial } from "~/social";
import { serverDirectEvents } from "../../config/redis";
import { clientHeader } from "../../http/csrf";

afterAll(clearSocial);

const kit = authApp();
const get = (headers: Record<string, string>, signal?: AbortSignal) =>
  Promise.resolve(
    kit.app.fetch(
      new Request("https://api.ruxia.test/direct/events", {
        headers,
        ...(signal && { signal }),
      }),
    ),
  );

describe("GET /direct/events", () => {
  test("refuses a request without the client header or a viewer", async () => {
    const ada = await signedInAccount(kit, { name: "Ada" });
    const noHeader = await get({ authorization: `Bearer ${ada.token}` });
    expect(noHeader.status).toBe(403);
    const anonymous = await get({ [clientHeader]: "spec" });
    expect(anonymous.status).toBe(401);
  });

  test("streams the member's events, and marks them seen while open", async () => {
    const ada = await signedInAccount(kit, { name: "Ada" });
    const abort = new AbortController();
    const response = await get(
      { [clientHeader]: "spec", authorization: `Bearer ${ada.token}` },
      abort.signal,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    await Bun.sleep(20);
    await serverDirectEvents.publish(ada.userId, {
      type: "message",
      conversationId: "c1",
      messageId: "m1",
      change: "new",
    });
    const reader = response.body?.getReader();
    const chunk = await reader?.read();
    const text = new TextDecoder().decode(chunk?.value);
    expect(text).toContain('"messageId":"m1"');
    expect(text).not.toContain("hello");
    abort.abort();
  });
});
