import { describe, expect, test } from "bun:test";
import { authApp, uniqueEmail } from "~/auth";
import type { ClavixUser } from "../../config/clavix-users";
import { appMongo } from "../../config/db";
import { memberJoiner } from "../members/members.joiner";
import { createProvisioner } from "./invitations.provision";

const uuidv7 = () => Bun.randomUUIDv7();

const user = (over: Partial<ClavixUser> = {}): ClavixUser => ({
  email: uniqueEmail("tenant"),
  emailVerified: true,
  name: "Ada Lovelace",
  givenName: null,
  familyName: null,
  locale: "en",
  picture: null,
  ...over,
});

function setup(known: ClavixUser | null | Error, refusalMs?: number) {
  const kit = authApp();
  const warnings: string[] = [];
  let reads = 0;
  const provision = createProvisioner({
    mongo: appMongo,
    auth: kit.auth,
    clavixUsers: {
      user: async () => {
        reads += 1;
        if (known instanceof Error) throw known;
        return known;
      },
    },
    joined: memberJoiner(appMongo),
    warn: (message) => warnings.push(message),
    now: () => new Date(),
    ...(refusalMs === undefined ? {} : { refusalMs }),
  });
  return { kit, provision, warnings, reads: () => reads };
}

describe("provisioning", () => {
  test("a verified user of the tenant gets an account, the member role and a member", async () => {
    const found = user();
    const { kit, provision } = setup(found);
    const sub = uuidv7();
    expect(await provision(sub)).toBe(true);
    const account = await kit.auth.accounts.findUser(sub);
    expect(account).toMatchObject({ email: found.email, name: "Ada Lovelace" });
    expect(await kit.auth.roles.rolesOf(sub)).toEqual(["member"]);
    expect(await appMongo.db.members.findOne({ _id: sub })).toMatchObject({
      email: found.email,
      locale: "en",
    });
  });

  test("an unverified address provisions nothing", async () => {
    const { kit, provision } = setup(user({ emailVerified: false }));
    const sub = uuidv7();
    expect(await provision(sub)).toBe(false);
    expect(await kit.auth.accounts.findUser(sub)).toBeNull();
    expect(await appMongo.db.members.count({ _id: sub })).toBe(0);
  });

  test("a user Clavix does not know provisions nothing", async () => {
    const { provision } = setup(null);
    expect(await provision(uuidv7())).toBe(false);
  });

  test("an address held by another account is a warning, never a merge", async () => {
    const found = user();
    const { kit, provision, warnings } = setup(found);
    const old = uuidv7();
    await kit.auth.accounts.user.create(
      { email: found.email, name: "Old" },
      { id: old },
    );
    const sub = uuidv7();
    expect(await provision(sub)).toBe(false);
    expect(await kit.auth.accounts.findUser(sub)).toBeNull();
    expect(await kit.auth.roles.rolesOf(old)).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("another account");
  });

  test("concurrent first requests make one account and one member", async () => {
    const found = user();
    const { kit, provision } = setup(found);
    const sub = uuidv7();
    const answers = await Promise.all([
      provision(sub),
      provision(sub),
      provision(sub),
    ]);
    expect(answers).toEqual([true, true, true]);
    expect(await appMongo.db.members.count({ _id: sub })).toBe(1);
    expect(await kit.auth.roles.rolesOf(sub)).toEqual(["member"]);
  });

  test("an account left with no role and no member is completed", async () => {
    const found = user();
    const { kit, provision } = setup(found);
    const sub = uuidv7();
    await kit.auth.accounts.user.create(
      { email: found.email, name: "Half" },
      { id: sub },
    );
    expect(await provision(sub)).toBe(true);
    expect(await kit.auth.roles.rolesOf(sub)).toEqual(["member"]);
    expect(await appMongo.db.members.count({ _id: sub })).toBe(1);
  });

  test("an account that already holds a role is left alone", async () => {
    const found = user();
    const { kit, provision } = setup(found);
    const sub = uuidv7();
    await kit.auth.accounts.user.create(
      { email: found.email, name: "Boss" },
      { id: sub },
    );
    await kit.auth.roles.setRole(sub, "admin");
    expect(await provision(sub)).toBe(true);
    expect(await kit.auth.roles.rolesOf(sub)).toEqual(["admin"]);
  });

  test("a Clavix that cannot answer rejects and creates nothing", async () => {
    const { kit, provision } = setup(new Error("clavix down"));
    const sub = uuidv7();
    await expect(provision(sub)).rejects.toThrow("clavix down");
    expect(await kit.auth.accounts.findUser(sub)).toBeNull();
  });

  test("a refusal is remembered for a minute, so Clavix is not read each request", async () => {
    const { provision, reads } = setup(user({ emailVerified: false }), 60_000);
    const sub = uuidv7();
    await provision(sub);
    await provision(sub);
    expect(reads()).toBe(1);
  });
});
