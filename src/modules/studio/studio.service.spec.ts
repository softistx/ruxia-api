import { describe, expect, test } from "bun:test";
import type { Viewer } from "../../auth/viewer";
import { appMongo } from "../../config/db";
import { StudioService } from "./studio.service";

const codeOf = (error: unknown) =>
  (error as { extensions?: { code?: string } }).extensions?.code;
const refusal = (run: () => Promise<unknown>) =>
  run().then(
    () => undefined,
    (error: unknown) => codeOf(error),
  );

function setup(generated: Record<string, string> = { name: "N", body: "B" }) {
  const viewer = { id: crypto.randomUUID(), locale: "en" } as Viewer;
  const requests: unknown[] = [];
  const created: unknown[] = [];
  const service = (who: Viewer = viewer) =>
    new StudioService(
      appMongo,
      who,
      {
        generate: async (request) => {
          requests.push(request);
          return generated;
        },
      },
      {
        create: async (kind, fields) => {
          created.push({ kind, fields });
          return "item-1";
        },
      },
    );
  return { viewer, requests, created, service };
}

describe("StudioService", () => {
  test("create keeps the generated fields of the kind and rejects a blank or oversized brief", async () => {
    const { service } = setup({ name: "N", body: "B", junk: "x" });
    const draft = await service().create("TEMPLATE", "  a recap  ");
    expect(draft.brief).toBe("a recap");
    expect(draft.fields).toEqual({ name: "N", body: "B" });
    expect(await refusal(() => service().create("TEMPLATE", "  "))).toBe(
      "validation.errors.invalid-input",
    );
    expect(
      await refusal(() => service().create("TEMPLATE", "x".repeat(2001))),
    ).toBe("validation.errors.invalid-input");
  });

  test("regenerating one field keeps the other texts as the member left them", async () => {
    const { service, requests } = setup({ name: "New", body: "ignored" });
    const draft = await service().create("TEMPLATE", "b");
    await service().update(draft._id.toString(), { fields: { body: "Mine" } });
    const again = await service().regenerate(draft._id.toString(), "NAME");
    expect(again.fields).toEqual({ name: "New", body: "Mine" });
    expect(requests.at(-1)).toMatchObject({ field: "name" });
    expect(
      await refusal(() =>
        service().regenerate(draft._id.toString(), "TAGLINE"),
      ),
    ).toBe("validation.errors.invalid-input");
  });

  test("update clears an optional text, refuses a blank required one and a stale version", async () => {
    const { service } = setup({
      name: "N",
      tagline: "T",
      description: "D",
    });
    const draft = await service().create("ASSISTANT", "b");
    const id = draft._id.toString();
    const cleared = await service().update(id, {
      version: draft.version,
      fields: { tagline: "" },
    });
    expect(cleared.fields["tagline"]).toBeUndefined();
    expect(
      await refusal(() => service().update(id, { fields: { name: " " } })),
    ).toBe("validation.errors.invalid-input");
    expect(
      await refusal(() => service().update(id, { version: draft.version })),
    ).toBe("studio.errors.version-conflict");
  });

  test("save creates the item through the target, then removes the draft", async () => {
    const { service, created } = setup({ name: "N", body: "B" });
    const draft = await service().create("TEMPLATE", "b");
    const id = draft._id.toString();
    const saved = await service().save(id);
    expect(saved).toEqual({ kind: "template", id: "item-1" });
    expect(created).toHaveLength(1);
    expect(await refusal(() => service().find(id))).toBe(
      "studio.errors.not-found",
    );
  });

  test("another member's draft is not found", async () => {
    const { service } = setup();
    const draft = await service().create("TEMPLATE", "b");
    const other = { id: crypto.randomUUID(), locale: "en" } as Viewer;
    expect(await refusal(() => service(other).find(draft._id.toString()))).toBe(
      "studio.errors.not-found",
    );
  });
});
