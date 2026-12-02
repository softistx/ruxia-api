import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { appMongo } from "../config/db";
import en from "./2026-12-10-personas-gallery/translations.en.json";
import fr from "./2026-12-10-personas-gallery/translations.fr.json";
import {
  galleryItemOf,
  id,
  personasGallery,
} from "./2026-12-10-personas-gallery.migration";

let db: Db;
beforeEach(async () => {
  db = appMongo.db.client.db("ruxia-migrations-test");
  await db.dropDatabase();
  await db.createCollection("translations");
});

const personas = () => db.collection("personas");
const store = (_id: string, gallery: unknown[]) =>
  personas().insertOne({ _id: _id as never, name: "P", gallery });

describe("galleryItemOf", () => {
  test("keeps the description as a one-line caption of at most 140 characters", () => {
    const item = galleryItemOf(
      { key: "k", description: ` a\n  b ${"x".repeat(200)}`, sensitive: true },
      () => "new-id",
    );
    expect(item.id).toBe("new-id");
    expect(item.sensitive).toBe(true);
    expect(item.caption.startsWith("a b xxx")).toBe(true);
    expect(item.caption).toHaveLength(140);
  });

  test("keeps an id it already has", () => {
    expect(galleryItemOf({ id: "i", key: "k" }, () => "n")).toEqual({
      id: "i",
      key: "k",
      caption: "",
      sensitive: false,
    });
  });
});

describe(id, () => {
  test("French and English name the same keys", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
  });

  test("up gives each picture an id and a caption, in the same order", async () => {
    await store("p", [
      { key: "a", description: "Beach", sensitive: false },
      { key: "b", description: "", sensitive: true },
    ]);
    await migrate(db, [personasGallery]);
    const gallery = (await personas().findOne({ _id: "p" as never }))?.[
      "gallery"
    ] as { id: string; key: string; caption: string; sensitive: boolean }[];
    expect(
      gallery.map(({ key, caption, sensitive }) => [key, caption, sensitive]),
    ).toEqual([
      ["a", "Beach", false],
      ["b", "", true],
    ]);
    expect(new Set(gallery.map((item) => item.id)).size).toBe(2);
    expect(gallery[0]).not.toHaveProperty("description");
    expect(
      await db.collection("translations").findOne({
        _id: "personas.errors.gallery-full" as never,
      }),
    ).not.toBeNull();
  });

  test("running it twice changes nothing", async () => {
    await store("p", [{ key: "a", description: "Beach" }]);
    await migrate(db, [personasGallery]);
    const once = await personas().findOne({ _id: "p" as never });
    await personasGallery.up({ db, session: undefined } as never);
    expect(await personas().findOne({ _id: "p" as never })).toEqual(once);
  });

  test("an empty gallery is left alone", async () => {
    await store("e", []);
    await migrate(db, [personasGallery]);
    expect(await personas().findOne({ _id: "e" as never })).toMatchObject({
      gallery: [],
    });
  });
});
