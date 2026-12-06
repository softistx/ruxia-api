import type { ClavixUsers } from "./clavix-users";
import { redis } from "./redis";

// What Clavix says of a member's name and photo: the only place they live. The
// app keeps no copy in its database; it reads the profile live and holds it at
// most five minutes (`PROFILE_TTL_MS`), then asks again.
export interface ClavixProfile {
  name: string | null;
  givenName: string | null;
  familyName: string | null;
  // The absolute URL at Clavix; only this server and the UI's server read it,
  // the browser gets the photo through the UI's /media route.
  picture: string | null;
}

// The profiles of members, batched: `of` answers one entry per asked id (null
// for an id Clavix does not know, or cannot be asked right now, so a list
// never fails for a name), and `forget` is what a webhook calls.
export interface ClavixProfiles {
  of(subs: readonly string[]): Promise<Map<string, ClavixProfile | null>>;
  forget(sub: string): Promise<void>;
}

// For a spec that has no Clavix: knows nothing.
export const noClavixProfiles: ClavixProfiles = {
  of: async (subs) => new Map(subs.map((sub) => [sub, null])),
  forget: async () => {},
};

export const PROFILE_TTL_MS = 5 * 60_000;
// How many reads of Clavix one batch has in flight at once.
const CONCURRENCY = 8;

// A cached answer; `null` is a user Clavix does not have.
export interface ProfileCache {
  get(sub: string): Promise<ClavixProfile | null | undefined>;
  set(sub: string, profile: ClavixProfile | null): Promise<void>;
  delete(sub: string): Promise<void>;
}

// The cache of one process, for development and specs (no `REDIS_URL`).
export function memoryProfileCache(
  now: () => number = Date.now,
  ttlMs = PROFILE_TTL_MS,
): ProfileCache {
  const entries = new Map<
    string,
    { at: number; profile: ClavixProfile | null }
  >();
  return {
    get: async (sub) => {
      const hit = entries.get(sub);
      if (!hit) return undefined;
      if (now() - hit.at >= ttlMs) {
        entries.delete(sub);
        return undefined;
      }
      return hit.profile;
    },
    set: async (sub, profile) => {
      entries.set(sub, { at: now(), profile });
    },
    delete: async (sub) => {
      entries.delete(sub);
    },
  };
}

type RedisProfiles = NonNullable<typeof redis>["cache"]["profiles"];

// The cache shared by every API instance: `ruxia:profiles:<sub>`, five minutes.
export function redisProfileCache(cache: RedisProfiles): ProfileCache {
  return {
    get: async (sub) => {
      const hit = await cache.get(sub);
      if (hit === undefined) return undefined;
      return hit.found
        ? {
            name: hit.name,
            givenName: hit.givenName,
            familyName: hit.familyName,
            picture: hit.picture,
          }
        : null;
    },
    set: (sub, profile) =>
      cache.set(
        sub,
        profile === null
          ? {
              found: false,
              name: null,
              givenName: null,
              familyName: null,
              picture: null,
            }
          : { found: true, ...profile },
      ),
    delete: async (sub) => {
      await cache.delete(sub);
    },
  };
}

// Reads the profiles live through `users` (Clavix's machine client), with
// `cache` in front. Two reads of one id at once share one call; a read that
// fails is logged, not cached, and answers null (the caller shows its fallback
// and the next request asks again); a cache that fails is a miss.
export function clavixProfiles(
  users: ClavixUsers,
  cache: ProfileCache,
  log: (message: string) => void = (message) => console.warn(message),
): ClavixProfiles {
  const pending = new Map<string, Promise<ClavixProfile | null>>();

  const load = async (sub: string): Promise<ClavixProfile | null> => {
    try {
      const hit = await cache.get(sub);
      if (hit !== undefined) return hit;
    } catch {
      log("profile cache unavailable: reading Clavix");
    }
    let profile: ClavixProfile | null;
    try {
      const user = await users.user(sub);
      profile = user
        ? {
            name: user.name,
            givenName: user.givenName,
            familyName: user.familyName,
            picture: httpUrlOf(user.picture),
          }
        : null;
    } catch {
      log("profile not read from Clavix");
      return null;
    }
    try {
      await cache.set(sub, profile);
    } catch {
      log("profile cache unavailable: not kept");
    }
    return profile;
  };

  const one = (sub: string) => {
    const running = pending.get(sub);
    if (running) return running;
    const started = load(sub).finally(() => pending.delete(sub));
    pending.set(sub, started);
    return started;
  };

  return {
    async of(subs) {
      const unique = [...new Set(subs)];
      const found = new Map<string, ClavixProfile | null>();
      for (let at = 0; at < unique.length; at += CONCURRENCY) {
        const chunk = unique.slice(at, at + CONCURRENCY);
        const read = await Promise.all(chunk.map(one));
        chunk.forEach((sub, index) => {
          found.set(sub, read[index] ?? null);
        });
      }
      return found;
    },
    async forget(sub) {
      pending.delete(sub);
      try {
        await cache.delete(sub);
      } catch {
        log("profile cache unavailable: not cleared");
      }
    },
  };
}

// The profiles the server runs: over the Redis cache, or in this process.
export function serverClavixProfiles(users: ClavixUsers): ClavixProfiles {
  return clavixProfiles(
    users,
    redis ? redisProfileCache(redis.cache.profiles) : memoryProfileCache(),
  );
}

// A picture is kept only when it is an http(s) URL.
function httpUrlOf(value: string | null) {
  if (!value || value.length > 2000 || !URL.canParse(value)) return null;
  const { protocol } = new URL(value);
  return protocol === "https:" || protocol === "http:" ? value : null;
}
