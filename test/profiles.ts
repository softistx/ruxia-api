import type {
  ClavixProfile,
  ClavixProfiles,
} from "../src/config/clavix-profiles";

// What Clavix says of the members in a spec: one registry for the run (ids are
// unique, specs never clear it). `signedInAccount` registers the name it
// creates; a spec that needs a photo or another name calls `setProfile`.
const known = new Map<string, ClavixProfile>();

export function setProfile(
  sub: string,
  profile: Partial<ClavixProfile> & { name: string | null },
) {
  known.set(sub, {
    givenName: null,
    familyName: null,
    picture: null,
    ...profile,
  });
}

// The live read as a spec has it: the registry, no Clavix, no cache.
export const specProfiles: ClavixProfiles = {
  of: async (subs) => new Map(subs.map((sub) => [sub, known.get(sub) ?? null])),
  forget: async () => {},
};

// The names port of the social module over the registry (an unknown id has an
// empty name, as the real port).
export const specNames = async (ids: readonly string[]) =>
  ids.map((id) => ({ id, name: known.get(id)?.name ?? "" }));

export const specPictures = async (ids: readonly string[]) =>
  ids.map((id) => ({ id, url: known.get(id)?.picture ?? null }));
