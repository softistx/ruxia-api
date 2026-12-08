import { beforeAll, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { sessionViewer } from "~/execute";
import { avatarMaturityOf, maturityOf } from "~/maturity";
import { mcpServiceOf, noMcpConnector } from "~/mcp";
import { makePersona } from "~/personas";
import { appMongo } from "../../../config/db";
import { PersonaConversationsService } from "../../conversations";
import { ProjectsService } from "../../projects";
import { SkillsService } from "../../skills";
import { AvatarsService } from "./avatars.service";
import { NicknamesService } from "./nicknames.service";
import { PersonasService } from "./personas.service";

const kit = authApp();
const avatars = new AvatarsService(appMongo, avatarMaturityOf());
const model = "claude-sonnet-5-5";

beforeAll(async () => {
  await appMongo.db.personas.raw.deleteMany({});
});

async function member(confirmed = true) {
  const account = await signedInAccount(kit, {});
  const viewer = await sessionViewer(kit, account.token);
  const projects = new ProjectsService(
    appMongo,
    viewer,
    () => new Date(),
    async () => 0,
  );
  const service = new PersonasService(
    appMongo,
    {
      enabled: async () => true,
      unfiltered: async () => false,
      usage: async () => "both",
    },
    avatars,
    projects,
    mcpServiceOf(viewer, noMcpConnector),
    new SkillsService(appMongo, viewer),
    viewer,
    async (id) => ({ id, name: "Ada" }),
    async () => null,
    maturityOf({ confirmed }),
    new NicknamesService(appMongo, viewer, async () => viewer?.name ?? ""),
    new PersonaConversationsService(appMongo, viewer, () => new Date()),
  );
  return { id: account.userId, service };
}

// A persona and `count` uploaded files of its owner, as add-inputs.
async function setup(count = 3) {
  const ada = await member();
  const persona = await makePersona(ada.service, {
    name: "Lea",
    defaultModelId: model,
  });
  const files = await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const key = crypto.randomUUID();
      await avatars.record(ada.id, key);
      return { key, caption: `photo ${index}` };
    }),
  );
  return { ada, id: String(persona._id), files };
}

const refused = (code: string) => ({ extensions: { code } });
const keys = (gallery: readonly { key: string }[]) =>
  gallery.map((item) => item.key);

describe("GalleryService", () => {
  test("adds a batch at the end, with ids, trimmed captions and the sensitive flag", async () => {
    const { ada, id, files } = await setup();
    const first = await ada.service.gallery.add(id, [
      { key: files[0]?.key ?? "", caption: "  Beach  ", sensitive: true },
    ]);
    expect(first.gallery).toHaveLength(1);
    expect(first.gallery[0]).toMatchObject({
      caption: "Beach",
      sensitive: true,
    });
    const both = await ada.service.gallery.add(id, files.slice(1));
    expect(keys(both.gallery)).toEqual(keys(files));
    expect(new Set(both.gallery.map((item) => item.id)).size).toBe(3);
  });

  test("a batch past twelve is refused whole; twelve fit", async () => {
    const { ada, id, files } = await setup(13);
    await expect(ada.service.gallery.add(id, files)).rejects.toMatchObject(
      refused("personas.errors.gallery-full"),
    );
    expect((await ada.service.view(id)).gallery).toHaveLength(0);
    const full = await ada.service.gallery.add(id, files.slice(0, 12));
    expect(full.gallery).toHaveLength(12);
    await expect(
      ada.service.gallery.add(id, files.slice(12)),
    ).rejects.toMatchObject(refused("personas.errors.gallery-full"));
  });

  test("refuses a key the member did not upload, a repeated one and a line break, adding nothing", async () => {
    const { ada, id, files } = await setup(1);
    const first = files[0] ?? { key: "" };
    for (const items of [
      [first, { key: crypto.randomUUID() }],
      [first, first],
      [{ ...first, caption: "a\nb" }],
    ]) {
      await expect(ada.service.gallery.add(id, items)).rejects.toMatchObject(
        refused("validation.errors.invalid-input"),
      );
    }
    expect((await ada.service.view(id)).gallery).toHaveLength(0);
    await ada.service.gallery.add(id, [first]);
    await expect(ada.service.gallery.add(id, [first])).rejects.toMatchObject(
      refused("validation.errors.invalid-input"),
    );
  });

  test("reorder persists and answers the new order; a set that differs changes nothing", async () => {
    const { ada, id, files } = await setup();
    const added = await ada.service.gallery.add(id, files);
    const ids = added.gallery.map((item) => item.id);
    const reversed = [...ids].reverse();
    const done = await ada.service.gallery.reorder(id, reversed);
    expect(done.gallery.map((item) => item.id)).toEqual(reversed);
    expect((await ada.service.view(id)).gallery.map((item) => item.id)).toEqual(
      reversed,
    );
    for (const bad of [
      reversed.slice(1),
      [...reversed, crypto.randomUUID()],
      [reversed[0] ?? "", reversed[0] ?? "", reversed[1] ?? ""],
    ]) {
      await expect(ada.service.gallery.reorder(id, bad)).rejects.toMatchObject(
        refused("validation.errors.invalid-input"),
      );
    }
    expect((await ada.service.view(id)).gallery.map((item) => item.id)).toEqual(
      reversed,
    );
  });

  test("updates a caption and a flag on their own, and refuses an unknown picture", async () => {
    const { ada, id, files } = await setup(1);
    const added = await ada.service.gallery.add(id, files);
    const itemId = added.gallery[0]?.id ?? "";
    const changed = await ada.service.gallery.update(id, itemId, {
      sensitive: true,
    });
    expect(changed.gallery[0]).toMatchObject({
      caption: "photo 0",
      sensitive: true,
    });
    const cleared = await ada.service.gallery.update(id, itemId, {
      caption: "  ",
    });
    expect(cleared.gallery[0]).toMatchObject({ caption: "", sensitive: true });
    await expect(
      ada.service.gallery.update(id, itemId, { caption: "a\nb" }),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
    await expect(
      ada.service.gallery.update(id, crypto.randomUUID(), { caption: "x" }),
    ).rejects.toMatchObject(refused("personas.errors.gallery-item-not-found"));
  });

  test("a role points at a picture's file without copying it; the persona says which picture", async () => {
    const { ada, id, files } = await setup(2);
    const added = await ada.service.gallery.add(id, files);
    const [a, b] = added.gallery;
    await ada.service.gallery.setRole(id, "AVATAR", a?.id);
    await ada.service.gallery.setRole(id, "COVER", a?.id);
    const set = await ada.service.gallery.setRole(id, "CHAT_BACKGROUND", b?.id);
    expect(set).toMatchObject({
      avatarKey: a?.key,
      coverKey: a?.key,
      chatBackgroundKey: b?.key,
    });
    const cleared = await ada.service.gallery.setRole(id, "COVER", null);
    expect(cleared.coverKey).toBeNull();
    await expect(
      ada.service.gallery.setRole(id, "AVATAR", crypto.randomUUID()),
    ).rejects.toMatchObject(refused("personas.errors.gallery-item-not-found"));
  });

  test("removing a picture clears the roles that used it and keeps the others and the file", async () => {
    const { ada, id, files } = await setup(2);
    const added = await ada.service.gallery.add(id, files);
    const [a, b] = added.gallery;
    await ada.service.gallery.setRole(id, "AVATAR", a?.id);
    await ada.service.gallery.setRole(id, "CHAT_BACKGROUND", b?.id);
    const after = await ada.service.gallery.remove(id, a?.id ?? "");
    expect(keys(after.gallery)).toEqual([b?.key ?? ""]);
    expect(after.avatarKey).toBeNull();
    expect(after.chatBackgroundKey).toBe(b?.key ?? "");
    // The file is kept: its uploader still reads it.
    expect(await avatars.uploadedBy(ada.id, a?.key ?? "")).toBe(true);
    await expect(
      ada.service.gallery.remove(id, a?.id ?? ""),
    ).rejects.toMatchObject(refused("personas.errors.gallery-item-not-found"));
  });

  test("only the owner changes the gallery; a team reader reads it, sensitive flag included", async () => {
    const { ada, id, files } = await setup(1);
    const bea = await member();
    await ada.service.gallery.add(id, [
      { key: files[0]?.key ?? "", sensitive: true },
    ]);
    // Private: not found for everyone else.
    await expect(
      bea.service.gallery.add(id, [{ key: crypto.randomUUID() }]),
    ).rejects.toMatchObject(refused("personas.errors.not-found"));
    await ada.service.update(id, { visibility: "TEAM" });
    expect((await bea.service.view(id)).gallery[0]?.sensitive).toBe(true);
    const gallery = (await bea.service.view(id)).gallery;
    const itemId = gallery[0]?.id ?? "";
    for (const attempt of [
      () => bea.service.gallery.add(id, [{ key: crypto.randomUUID() }]),
      () => bea.service.gallery.reorder(id, [itemId]),
      () => bea.service.gallery.update(id, itemId, { caption: "x" }),
      () => bea.service.gallery.remove(id, itemId),
      () => bea.service.gallery.setRole(id, "AVATAR", itemId),
    ]) {
      await expect(attempt()).rejects.toMatchObject(
        refused("personas.errors.not-owner"),
      );
    }
    expect((await ada.service.view(id)).gallery).toHaveLength(1);
  });

  test("the files of the gallery are read by the persona's readers only", async () => {
    const { ada, id, files } = await setup(1);
    const bea = await member();
    const key = files[0]?.key ?? "";
    await ada.service.gallery.add(id, files);
    expect(await avatars.mayRead(ada.id, key, false)).toBe(true);
    expect(await avatars.mayRead(bea.id, key, false)).toBe(false);
    await ada.service.update(id, { visibility: "TEAM" });
    expect(await avatars.mayRead(bea.id, key, false)).toBe(true);
  });

  test("a copy has its own picture ids over the same files", async () => {
    const { ada, id, files } = await setup(2);
    const original = await ada.service.gallery.add(id, files);
    const copy = await ada.service.duplicate(id);
    expect(keys(copy.gallery)).toEqual(keys(original.gallery));
    expect(copy.gallery.map((item) => item.id)).not.toEqual(
      original.gallery.map((item) => item.id),
    );
  });

  test("a stale write loses: two adds racing on one gallery cannot both pass", async () => {
    const { ada, id, files } = await setup(2);
    const results = await Promise.allSettled(
      files.map((file) => ada.service.gallery.add(id, [file])),
    );
    const done = results.filter((result) => result.status === "fulfilled");
    expect((await ada.service.view(id)).gallery).toHaveLength(done.length);
    for (const result of results) {
      if (result.status === "rejected") {
        expect(result.reason).toMatchObject(
          refused("personas.errors.version-conflict"),
        );
      }
    }
  });

  test("an update that changes nothing keeps the version", async () => {
    const { ada, id, files } = await setup(1);
    const added = await ada.service.gallery.add(id, files);
    const item = added.gallery[0];
    const same = await ada.service.gallery.update(id, item?.id ?? "", {
      caption: item?.caption ?? "",
      sensitive: item?.sensitive ?? false,
    });
    expect(same.version).toBe(added.version);
    const bare = await ada.service.gallery.update(id, item?.id ?? "", {});
    expect(bare.version).toBe(added.version);
  });

  test("a mature persona's pictures are sealed to a viewer who may not open it", async () => {
    const { ada, id } = await setup(1);
    const persona = await ada.service.find(id);
    const other = await member(false);
    const mature = { ...persona, mature: true };
    expect(await ada.service.sealed(mature)).toBe(false);
    expect(await other.service.sealed(mature)).toBe(true);
    expect(await other.service.sealed({ ...persona, mature: false })).toBe(
      false,
    );
  });
});
