import { describe, expect, test } from "bun:test";
import type { Viewer } from "../../../auth/viewer";
import { appMongo } from "../../../config/db";
import { minorContent } from "../../personas/personas.errors";
import { MAX_TEMPLATES } from "../models";
import { TemplatesService } from "./templates.service";

const viewerOf = (locale: "en" | "fr" = "en") =>
  ({ id: crypto.randomUUID(), locale }) as Viewer;
const noMinors = {
  requireNoMinorContent: (texts: readonly (string | null | undefined)[]) => {
    if (texts.some((text) => text?.includes("MINOR"))) throw minorContent();
  },
};
const servicesOf = (viewer: Viewer) =>
  new TemplatesService(appMongo, noMinors, viewer);

describe("TemplatesService", () => {
  test("a template with sexual minor content is refused at creation", async () => {
    const service = servicesOf(viewerOf());
    await expect(
      service.create({ label: "ok", prompt: "a MINOR scene", kind: "text" }),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.minor-content" },
    });
    await expect(
      service.create({ label: "MINOR", prompt: "ok", kind: "text" }),
    ).rejects.toMatchObject({
      extensions: { code: "personas.errors.minor-content" },
    });
  });

  test("lists the provided templates first, in the member's language", async () => {
    const service = servicesOf(viewerOf("fr"));
    await service.create({ label: "Mine", prompt: "Write it", kind: "text" });
    const list = await service.list();
    const provided = list.filter((template) => template.provided);
    expect(provided.map((template) => template.label)).toContain(
      "Prompt de photo de profil",
    );
    expect(
      provided.find((t) => t.label === "Prompt de photo de profil"),
    ).toMatchObject({
      kind: "IMAGE_PROMPT",
    });
    expect(list.slice(0, provided.length).every((t) => t.provided)).toBe(true);
    expect(list.at(-1)).toMatchObject({ label: "Mine", provided: false });
  });

  test("a member's own templates are theirs alone", async () => {
    const owner = servicesOf(viewerOf());
    const other = servicesOf(viewerOf());
    const created = await owner.create({
      label: "Mine",
      prompt: "Write it",
      kind: "image-prompt",
    });
    expect(created).toMatchObject({ kind: "IMAGE_PROMPT", provided: false });
    expect((await other.list()).some((t) => t.id === created.id)).toBe(false);
    await expect(other.get(created.id)).rejects.toMatchObject({
      extensions: { code: "generations.errors.template-not-found" },
    });
    await expect(other.remove(created.id)).rejects.toMatchObject({
      extensions: { code: "generations.errors.template-not-found" },
    });
  });

  test("a blank label or prompt is refused", async () => {
    await expect(
      servicesOf(viewerOf()).create({ label: " ", prompt: "", kind: "text" }),
    ).rejects.toMatchObject({
      extensions: { code: "validation.errors.invalid-input" },
    });
  });

  test("deletes its own, never a provided one", async () => {
    const service = servicesOf(viewerOf());
    const created = await service.create({
      label: "A",
      prompt: "B",
      kind: "text",
    });
    expect(await service.remove(created.id)).toBe(created.id);
    await expect(service.get(created.id)).rejects.toMatchObject({
      extensions: { code: "generations.errors.template-not-found" },
    });
    const provided = (await service.list()).find((t) => t.provided);
    await expect(service.remove(provided?.id ?? "")).rejects.toMatchObject({
      extensions: { code: "generations.errors.template-not-found" },
    });
  });

  test("an unknown or malformed id is not found", async () => {
    await expect(servicesOf(viewerOf()).get("nope")).rejects.toMatchObject({
      extensions: { code: "generations.errors.template-not-found" },
    });
  });

  test("keeps at most fifty templates per member", async () => {
    const viewer = viewerOf();
    const service = servicesOf(viewer);
    await appMongo.db.generationTemplates.createMany(
      Array.from({ length: MAX_TEMPLATES }, (_, n) => ({
        ownerId: viewer.id,
        slug: null,
        kind: "text" as const,
        labels: { fr: `T${n}`, en: `T${n}` },
        prompts: { fr: "p", en: "p" },
      })),
    );
    await expect(
      service.create({ label: "One more", prompt: "p", kind: "text" }),
    ).rejects.toMatchObject({
      extensions: { code: "generations.errors.templates-full" },
    });
  });
});
