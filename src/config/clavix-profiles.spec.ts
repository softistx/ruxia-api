import { describe, expect, test } from "bun:test";
import {
  type ClavixProfile,
  clavixProfiles,
  memoryProfileCache,
  PROFILE_TTL_MS,
} from "./clavix-profiles";
import type { ClavixUser, ClavixUsers } from "./clavix-users";

const user = (over: Partial<ClavixUser> = {}): ClavixUser => ({
  email: "ada@example.test",
  emailVerified: true,
  name: "Ada Lovelace",
  givenName: "Ada",
  familyName: "Lovelace",
  locale: "fr",
  picture: "https://id.example.test/p/1.png",
  ...over,
});

// Clavix as a spec has it: the users by `sub`, and the calls made.
function clavix(users: Record<string, ClavixUser | Error | null>) {
  const calls: string[] = [];
  const port: ClavixUsers = {
    user: async (sub) => {
      calls.push(sub);
      const found = users[sub] ?? null;
      if (found instanceof Error) throw found;
      return found;
    },
  };
  return { calls, port };
}

describe("clavixProfiles", () => {
  test("reads the name and photo live and keeps no more than the profile", async () => {
    const { port } = clavix({ a: user() });
    const profiles = clavixProfiles(port, memoryProfileCache());
    const found = await profiles.of(["a"]);
    expect(found.get("a")).toEqual({
      name: "Ada Lovelace",
      givenName: "Ada",
      familyName: "Lovelace",
      picture: "https://id.example.test/p/1.png",
    } satisfies ClavixProfile);
  });

  test("a list reads each member once, however often it is repeated", async () => {
    const { calls, port } = clavix({ a: user(), b: user({ name: "Bo" }) });
    const profiles = clavixProfiles(port, memoryProfileCache());
    const found = await profiles.of(["a", "b", "a", "b", "a"]);
    expect(found.size).toBe(2);
    expect(calls.sort()).toEqual(["a", "b"]);
  });

  test("two reads of one id at once share one call", async () => {
    const { calls, port } = clavix({ a: user() });
    const profiles = clavixProfiles(port, memoryProfileCache());
    await Promise.all([profiles.of(["a"]), profiles.of(["a"])]);
    expect(calls).toEqual(["a"]);
  });

  test("the cache holds the profile five minutes, then Clavix is asked again", async () => {
    let at = 0;
    const { calls, port } = clavix({ a: user() });
    const profiles = clavixProfiles(
      port,
      memoryProfileCache(() => at),
    );
    await profiles.of(["a"]);
    at = PROFILE_TTL_MS - 1;
    await profiles.of(["a"]);
    expect(calls).toHaveLength(1);
    at = PROFILE_TTL_MS;
    await profiles.of(["a"]);
    expect(calls).toHaveLength(2);
  });

  test("forget clears the cache so the next read is fresh", async () => {
    const users: Record<string, ClavixUser> = { a: user() };
    const { calls, port } = clavix(users);
    const profiles = clavixProfiles(port, memoryProfileCache());
    await profiles.of(["a"]);
    users["a"] = user({ name: "Ada L.", picture: null });
    await profiles.forget("a");
    const found = await profiles.of(["a"]);
    expect(calls).toHaveLength(2);
    expect(found.get("a")).toMatchObject({ name: "Ada L.", picture: null });
  });

  test("a user Clavix does not have is null, and cached as such", async () => {
    const { calls, port } = clavix({});
    const profiles = clavixProfiles(port, memoryProfileCache());
    expect((await profiles.of(["x"])).get("x")).toBeNull();
    await profiles.of(["x"]);
    expect(calls).toHaveLength(1);
  });

  test("a failed read is null, logged and not cached", async () => {
    const logs: string[] = [];
    const users: Record<string, ClavixUser | Error> = {
      a: new Error("clavix down"),
    };
    const { calls, port } = clavix(users);
    const profiles = clavixProfiles(port, memoryProfileCache(), (m) =>
      logs.push(m),
    );
    expect((await profiles.of(["a"])).get("a")).toBeNull();
    expect(logs).toHaveLength(1);
    users["a"] = user();
    expect((await profiles.of(["a"])).get("a")).toMatchObject({
      name: "Ada Lovelace",
    });
    expect(calls).toHaveLength(2);
  });

  test("a broken cache is a miss, never a failure", async () => {
    const { port } = clavix({ a: user() });
    const broken = {
      get: async () => {
        throw new Error("redis down");
      },
      set: async () => {
        throw new Error("redis down");
      },
      delete: async () => {
        throw new Error("redis down");
      },
    };
    const profiles = clavixProfiles(port, broken, () => {});
    expect((await profiles.of(["a"])).get("a")).toMatchObject({
      name: "Ada Lovelace",
    });
    await profiles.forget("a");
  });

  test("keeps only an http(s) photo URL", async () => {
    const { port } = clavix({
      a: user({ picture: "javascript:alert(1)" }),
      b: user({ picture: "not a url" }),
    });
    const found = await clavixProfiles(port, memoryProfileCache()).of([
      "a",
      "b",
    ]);
    expect(found.get("a")?.picture).toBeNull();
    expect(found.get("b")?.picture).toBeNull();
  });

  test("a large list is read in bounded batches", async () => {
    let running = 0;
    let peak = 0;
    const port: ClavixUsers = {
      user: async () => {
        running += 1;
        peak = Math.max(peak, running);
        await Bun.sleep(2);
        running -= 1;
        return user();
      },
    };
    const subs = Array.from({ length: 40 }, (_, i) => `s${i}`);
    const found = await clavixProfiles(port, memoryProfileCache()).of(subs);
    expect(found.size).toBe(40);
    expect(peak).toBeLessThanOrEqual(8);
  });
});
