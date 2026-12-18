import { describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf } from "~/conversations";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });
const input = { name: "Follow-up", body: "Hi {first}, about {topic}." };

describe("MessageTemplatesService", () => {
  test("creates, reads, updates and deletes the member's own template", async () => {
    const ada = await memberOf(kit);
    const created = await ada.templates.create({
      ...input,
      name: "  Follow-up ",
    });
    expect(created).toMatchObject({
      name: "Follow-up",
      visibility: "private",
      ownerId: ada.viewer.id,
    });
    const id = String(created._id);
    expect((await ada.templates.find(id)).body).toBe(input.body);
    const changed = await ada.templates.update(id, {
      version: created.version,
      body: "Bye {first}",
      visibility: "TEAM",
    });
    expect(changed).toMatchObject({ body: "Bye {first}", visibility: "team" });
    expect(await ada.templates.delete(id)).toBe(id);
    await expect(ada.templates.find(id)).rejects.toMatchObject(
      refused("templates.errors.not-found"),
    );
  });

  test("a private template is another member's not-found, a team one is read-only", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const secret = await ada.templates.create(input);
    const shared = await ada.templates.create({
      ...input,
      visibility: "TEAM",
    });
    await expect(bea.templates.find(String(secret._id))).rejects.toMatchObject(
      refused("templates.errors.not-found"),
    );
    expect((await bea.templates.find(String(shared._id)))._id).toEqual(
      shared._id,
    );
    await expect(
      bea.templates.update(String(shared._id), { version: 1, name: "Mine" }),
    ).rejects.toMatchObject(refused("templates.errors.not-owner"));
    await expect(
      bea.templates.delete(String(shared._id)),
    ).rejects.toMatchObject(refused("templates.errors.not-owner"));
    const listed = (await bea.templates.list("ALL")).map((t) => String(t._id));
    expect(listed).toContain(String(shared._id));
    expect(listed).not.toContain(String(secret._id));
    expect(
      (await bea.templates.list("MINE")).map((t) => String(t._id)),
    ).not.toContain(String(shared._id));
  });

  test("search matches each word inside the name or the body, in any order, accents and case folded", async () => {
    const ada = await memberOf(kit);
    const a = await ada.templates.create({ name: "Invoice", body: "Pay {x}" });
    await ada.templates.create({ name: "Hello", body: "Hi (there) a.b" });
    const names = async (search: string) =>
      (await ada.templates.list("MINE", search)).map((t) => t.name);
    expect(await names("invoice")).toEqual(["Invoice"]);
    expect(await names("PAY")).toEqual(["Invoice"]);
    expect(await names("(there)")).toEqual(["Hello"]);
    expect(await names("a.b")).toEqual(["Hello"]);
    // Regex characters are never operators.
    expect(await names("a.*")).toHaveLength(2);
    expect(await names("(")).toHaveLength(2);
    // Inside a word, words in any order, every word needed.
    expect(await names("nvoi")).toEqual(["Invoice"]);
    expect(await names("pay invoi")).toEqual(["Invoice"]);
    expect(await names("invoice zzz")).toEqual([]);
    await ada.templates.create({ name: "Élève absent", body: "Bonjour" });
    expect(await names("eleve")).toEqual(["Élève absent"]);
    expect(await names("ABSENT eLEVE")).toEqual(["Élève absent"]);
    expect(await names("   ")).toHaveLength(3);
    expect(String(a._id)).toBeTruthy();
  });

  test("a stale version is a conflict, a blank field and minor content are refused", async () => {
    const ada = await memberOf(kit);
    const created = await ada.templates.create(input);
    const id = String(created._id);
    await ada.templates.update(id, { version: created.version, name: "One" });
    await expect(
      ada.templates.update(id, { version: created.version, name: "Two" }),
    ).rejects.toMatchObject(refused("templates.errors.version-conflict"));
    await expect(
      ada.templates.create({ ...input, name: "  " }),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
    await expect(
      ada.templates.create({
        ...input,
        body: "Write an erotic story about a 12 year old child.",
      }),
    ).rejects.toMatchObject(refused("templates.errors.minor-content"));
  });

  test("render fills a readable template and refuses a missing value", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const own = await ada.templates.create({ ...input, visibility: "TEAM" });
    const id = String(own._id);
    const values = [
      { name: "topic", value: "the {first} offer" },
      { name: "first", value: "Bea" },
      { name: "unused", value: "x" },
    ];
    expect(await bea.templates.render(id, values)).toBe(
      "Hi Bea, about the {first} offer.",
    );
    const error = await bea.templates
      .render(id, [{ name: "first", value: "Bea" }])
      .catch((e) => e);
    expect(error.extensions.code).toBe("validation.errors.invalid-input");
    expect(error.extensions.fields).toMatchObject([
      { path: "values.topic", code: "validation.errors.required" },
    ]);
    const secret = await ada.templates.create(input);
    await expect(
      bea.templates.render(String(secret._id), values),
    ).rejects.toMatchObject(refused("templates.errors.not-found"));
  });

  test("an empty value is allowed", async () => {
    const ada = await memberOf(kit);
    const t = await ada.templates.create({ name: "N", body: "[{x}]" });
    expect(
      await ada.templates.render(String(t._id), [{ name: "x", value: "" }]),
    ).toBe("[]");
  });
});
