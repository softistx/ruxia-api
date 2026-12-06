import { beforeAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { authApp, signedInAccount } from "~/auth";
import { sessionViewer } from "~/execute";
import { appMongo } from "../../../config/db";
import { NicknamesService } from "./nicknames.service";

const kit = authApp();

beforeAll(() => appMongo.db.personaNicknames.raw.deleteMany({}));

async function member(name: string) {
  const account = await signedInAccount(kit, { name });
  const viewer = await sessionViewer(kit, account.token);
  return new NicknamesService(appMongo, viewer, async () => viewer.name);
}

const persona = () => new ObjectId().toHexString();
const refused = (code: string) => ({ extensions: { code } });

describe("NicknamesService", () => {
  test("each member has their own nickname for a persona, else their name", async () => {
    const ada = await member("Ada");
    const bea = await member("Bea");
    const id = persona();
    expect(await bea.userNameFor(id)).toBe("Bea");
    expect(await bea.set(id, "  Bee  ")).toBe("Bee");
    expect(await ada.set(id, "Captain")).toBe("Captain");
    const fresh = await member("Bea");
    expect(await fresh.of(id)).toBeNull();
    expect(await bea.userNameFor(id)).toBe("Bee");
    expect(await ada.userNameFor(id)).toBe("Captain");
  });

  test("without a nickname, the persona calls the member by first name", async () => {
    const ada = await member("Ada Lovelace");
    expect(await ada.userNameFor(persona())).toBe("Ada");
  });

  test("clearing after a read drops the cached value", async () => {
    const ada = await member("Ada");
    const id = persona();
    await ada.set(id, "Cap");
    expect(await ada.of(id)).toBe("Cap");
    expect(await ada.set(id, "   ")).toBeNull();
    expect(await ada.of(id)).toBeNull();
    expect(await ada.userNameFor(id)).toBe("Ada");
    expect(await ada.set(id, null)).toBeNull();
  });

  test("reads for several personas are batched into one query", async () => {
    const account = await signedInAccount(kit, { name: "Ada" });
    const viewer = await sessionViewer(kit, account.token);
    const [a, b, c] = [persona(), persona(), persona()];
    let reads = 0;
    const counting = {
      db: appMongo.db,
      as: (id: string) => {
        const scoped = appMongo.as(id);
        const collection = scoped.db.personaNicknames;
        return {
          db: {
            personaNicknames: {
              findMany: (...args: Parameters<typeof collection.findMany>) => {
                reads += 1;
                return collection.findMany(...args);
              },
              upsert: collection.upsert.bind(collection),
              deleteMany: collection.deleteMany.bind(collection),
            },
          },
        };
      },
    };
    const writer = new NicknamesService(
      counting as never,
      viewer,
      async () => viewer?.name ?? "",
    );
    await writer.set(a, "A");
    await writer.set(c, "C");
    const reader = new NicknamesService(
      counting as never,
      viewer,
      async () => viewer?.name ?? "",
    );
    const read = await Promise.all([a, b, c].map((id) => reader.of(id)));
    expect(read).toEqual(["A", null, "C"]);
    expect(reads).toBe(1);
  });

  test("a nickname is one line of at most 60 characters", async () => {
    const ada = await member("Ada");
    const id = persona();
    for (const bad of ["a\nb", "x".repeat(61)]) {
      await expect(ada.set(id, bad)).rejects.toMatchObject(
        refused("validation.errors.invalid-input"),
      );
    }
    expect(await ada.set(id, "x".repeat(60))).toHaveLength(60);
  });
});
