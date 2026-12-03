import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { memoryBucket, png } from "~/media";
import { appMongo } from "../../config/db";

const CREATE_PERSONA_MUTATION = graphql(`
  mutation CreatePersona($input: CreatePersonaInput!) {
    createPersona(input: $input) { id ownerId mine name avatarKey tagline description scenario roleplay
      defaultModelId tools { webSearch artifacts memory mcpServerIds }
      projectIds voiceId visibility featured featuredRank version }
  }
`);

const UPDATE_PERSONA_MUTATION = graphql(`
  mutation UpdatePersona($id: ID!, $input: UpdatePersonaInput!) {
    updatePersona(id: $id, input: $input) { id name visibility featured version roleplay
      description scenario tagline tools { webSearch mcpServerIds } projectIds }
  }
`);

const CREATE_MCP_SERVER_MUTATION = graphql(`
  mutation CreateMcpForPersona($input: CreateMcpServerInput!) {
    createMcpServer(input: $input) { id }
  }
`);

const DUPLICATE_PERSONA_MUTATION = graphql(`
  mutation DuplicatePersona($id: ID!) {
    duplicatePersona(id: $id) { id name mine visibility roleplay }
  }
`);

const DELETE_PERSONA_MUTATION = graphql(`
  mutation DeletePersona($id: ID!) {
    deletePersona(id: $id)
  }
`);

const SET_PERSONA_FEATURED_MUTATION = graphql(`
  mutation SetPersonaFeatured($id: ID!, $featured: Boolean!) {
    setPersonaFeatured(id: $id, featured: $featured) { id featured featuredRank }
  }
`);

const REORDER_FEATURED_MUTATION = graphql(`
  mutation ReorderFeatured($ids: [ID!]!) {
    reorderFeatured(ids: $ids) { id name featuredRank }
  }
`);

const PERSONAS_QUERY = graphql(`
  query Personas($first: Int, $after: String) {
    personas(first: $first, after: $after) {
      totalCount
      pageInfo { endCursor hasNextPage }
      edges { node { id name mine } }
    }
  }
`);

const PERSONA_QUERY = graphql(`
  query Persona($id: ID!) {
    persona(id: $id) { id name mine ownerId }
  }
`);

const CATALOGUE_QUERY = graphql(`
  query Catalogue($filter: PersonaCatalogueFilter, $first: Int) {
    catalogue(filter: $filter, first: $first) {
      totalCount
      edges { node { id name mine featured featuredRank owner { id name } } }
    }
  }
`);

const SET_PERSONA_NICKNAME_MUTATION = graphql(`
  mutation SetPersonaNickname($personaId: ID!, $nickname: String) {
    setPersonaNickname(personaId: $personaId, nickname: $nickname) { id name myNickname }
  }
`);

const MY_NICKNAME_QUERY = graphql(`
  query MyNickname($id: ID!) {
    persona(id: $id) { id myNickname greeting greetingShown tagline }
  }
`);

const SEALED_QUERY = graphql(`
  query Sealed($id: ID!) {
    persona(id: $id) {
      id name age avatarKey tagline description scenario greeting greetingShown
    }
  }
`);

const SEALED_FEATURED_MUTATION = graphql(`
  mutation SealedFeatured($id: ID!) {
    setPersonaFeatured(id: $id, featured: true) {
      id name age avatarKey tagline description scenario greeting greetingShown
    }
  }
`);
const SEALED_CONVERSATION_QUERY = graphql(`
  query SealedConversation($id: ID!) {
    conversation(id: $id) {
      personaSnapshot { name avatarKey }
      persona { name age avatarKey }
    }
  }
`);

const SEALED_START_MUTATION = graphql(`
  mutation SealedStart($input: StartConversationInput!) {
    startConversation(input: $input) { id }
  }
`);

const CREATE_PROJECT_MUTATION = graphql(`
  mutation PersonaSpecProject($name: String!) {
    createProject(input: { name: $name }) { id }
  }
`);

beforeAll(() => appMongo.db.personas.raw.deleteMany({}));

const model = "claude-sonnet-5-5";

describe("personas over /graphql", () => {
  test("the description given at creation takes up to 30000 characters, as the persona's own", async () => {
    const kit = authApp();
    const client = kit.client((await signedInAccount(kit)).token);
    const text = "x".repeat(30_000);
    const created = await client.query(CREATE_PERSONA_MUTATION, {
      variables: {
        input: { name: "Long", defaultModelId: model, description: text },
      },
    });
    expect(created.errors).toBeUndefined();
    expect(created.data?.createPersona.description).toBe(text);
    // The rest of the fiche still saves beside it, under the same cap.
    const updated = await client.query(UPDATE_PERSONA_MUTATION, {
      variables: {
        id: created.data?.createPersona.id ?? "",
        input: {
          version: created.data?.createPersona.version ?? 0,
          scenario: "A place",
        },
      },
    });
    expect(updated.errors).toBeUndefined();
    expect(updated.data?.updatePersona.description).toBe(text);
    const over = await client.query(CREATE_PERSONA_MUTATION, {
      variables: {
        input: {
          name: "Over",
          defaultModelId: model,
          description: `${text}x`,
        },
      },
    });
    expect(over.data).toBeNull();
  });

  test("a member creates, updates under the version lock, duplicates and deletes", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const client = kit.client(ada.token);
    const bound = await client.query(CREATE_PROJECT_MUTATION, {
      variables: { name: "P1" },
    });
    const p1 = bound.data?.createProject.id ?? "";
    const created = await client.query(CREATE_PERSONA_MUTATION, {
      variables: {
        input: { name: "Sage", defaultModelId: model },
      },
    });
    const first = created.data?.createPersona;
    const bind = await client.query(UPDATE_PERSONA_MUTATION, {
      variables: {
        id: first?.id ?? "",
        input: {
          version: first?.version ?? 0,
          tools: { webSearch: true },
          projectIds: [p1],
        },
      },
    });
    expect(bind.errors).toBeUndefined();
    expect(first).toMatchObject({
      ownerId: ada.userId,
      mine: true,
      name: "Sage",
      visibility: "PRIVATE",
      featured: false,
      description: "",
      scenario: "",
    });
    const persona = bind.data?.updatePersona;
    expect(persona).toMatchObject({
      tools: { webSearch: true, mcpServerIds: [] },
      projectIds: [p1],
    });
    const id = persona?.id ?? "";
    const stale = persona?.version ?? 0;
    const updated = await client.query(UPDATE_PERSONA_MUTATION, {
      variables: { id, input: { name: "Sage 2", version: stale } },
    });
    expect(updated.data?.updatePersona).toMatchObject({ name: "Sage 2" });
    const conflict = await client.query(UPDATE_PERSONA_MUTATION, {
      variables: { id, input: { name: "Sage 3", version: stale } },
    });
    expect(codeOf(conflict)).toBe("personas.errors.version-conflict");
    const copy = await client.query(DUPLICATE_PERSONA_MUTATION, {
      variables: { id },
    });
    expect(copy.data?.duplicatePersona).toMatchObject({
      name: "Sage 2 (copie)",
      mine: true,
      visibility: "PRIVATE",
    });
    const deleted = await client.query(DELETE_PERSONA_MUTATION, {
      variables: { id },
    });
    expect(deleted.data?.deletePersona).toBe(id);
    const list = await client.query(PERSONAS_QUERY, {
      variables: { first: 1 },
    });
    expect(list.data?.personas.totalCount).toBe(1);
    expect(list.data?.personas.edges[0]?.node.name).toBe("Sage 2 (copie)");
    expect(
      codeOf(await client.query(PERSONA_QUERY, { variables: { id } })),
    ).toBe("personas.errors.not-found");
  });

  test("another member, and the admin, get not-found on a private persona", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const bea = await signedInAccount(kit);
    const admin = await signedInAccount(kit, { role: "admin" });
    const made = await kit.client(ada.token).query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Secret", defaultModelId: model } },
    });
    const id = made.data?.createPersona.id ?? "";
    for (const other of [bea, admin]) {
      const client = kit.client(other.token);
      expect(
        codeOf(await client.query(PERSONA_QUERY, { variables: { id } })),
      ).toBe("personas.errors.not-found");
      const features = await client.query(SET_PERSONA_FEATURED_MUTATION, {
        variables: { id, featured: true },
      });
      expect(codeOf(features)).toBe(
        other === admin ? "personas.errors.not-found" : "auth.errors.forbidden",
      );
    }
  });

  test("the roleplay switch is off by default, set on create or update, kept by a copy, never nulled", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const client = kit.client(ada.token);
    const plain = await client.query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Plain", defaultModelId: model } },
    });
    expect(plain.data?.createPersona.roleplay).toBe(false);
    const made = await client.query(CREATE_PERSONA_MUTATION, {
      variables: {
        input: { name: "Actor", defaultModelId: model, roleplay: true },
      },
    });
    expect(made.data?.createPersona.roleplay).toBe(true);
    const id = made.data?.createPersona.id ?? "";
    const copy = await client.query(DUPLICATE_PERSONA_MUTATION, {
      variables: { id },
    });
    expect(copy.data?.duplicatePersona.roleplay).toBe(true);
    const off = await client.query(UPDATE_PERSONA_MUTATION, {
      variables: { id, input: { roleplay: false } },
    });
    expect(off.data?.updatePersona.roleplay).toBe(false);
    const cleared = await client.query(UPDATE_PERSONA_MUTATION, {
      variables: { id, input: { roleplay: null } },
    });
    expect(codeOf(cleared)).toBe("validation.errors.invalid-input");
  });

  test("a team persona is readable by others, never editable, and in the catalogue", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const bea = await signedInAccount(kit);
    const made = await kit.client(ada.token).query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Teamie", defaultModelId: model } },
    });
    const id = made.data?.createPersona.id ?? "";
    await kit.client(ada.token).query(UPDATE_PERSONA_MUTATION, {
      variables: {
        id,
        input: {
          version: made.data?.createPersona.version ?? 0,
          visibility: "TEAM",
        },
      },
    });
    const asBea = kit.client(bea.token);
    const read = await asBea.query(PERSONA_QUERY, { variables: { id } });
    expect(read.data?.persona).toMatchObject({
      mine: false,
      ownerId: ada.userId,
    });
    const edit = await asBea.query(UPDATE_PERSONA_MUTATION, {
      variables: { id, input: { name: "Mine" } },
    });
    expect(codeOf(edit)).toBe("personas.errors.not-owner");
    const gone = await asBea.query(DELETE_PERSONA_MUTATION, {
      variables: { id },
    });
    expect(codeOf(gone)).toBe("personas.errors.not-owner");
    const catalogue = await asBea.query(CATALOGUE_QUERY, {
      variables: { filter: { search: "teamie" } },
    });
    expect(catalogue.data?.catalogue.edges.map((e) => e.node.name)).toEqual([
      "Teamie",
    ]);
    expect(catalogue.data?.catalogue.edges[0]?.node.owner).toEqual({
      id: ada.userId,
      name: "Ada",
    });
    const copy = await asBea.query(DUPLICATE_PERSONA_MUTATION, {
      variables: { id },
    });
    expect(copy.data?.duplicatePersona).toMatchObject({
      mine: true,
      visibility: "PRIVATE",
    });
  });

  test("the admin features and reorders; a member cannot", async () => {
    await appMongo.db.personas.raw.deleteMany({});
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const admin = await signedInAccount(kit, { role: "admin" });
    const ids: string[] = [];
    for (const name of ["F1", "F2"]) {
      const made = await kit.client(ada.token).query(CREATE_PERSONA_MUTATION, {
        variables: { input: { name, defaultModelId: model } },
      });
      const madeId = made.data?.createPersona.id ?? "";
      await kit.client(ada.token).query(UPDATE_PERSONA_MUTATION, {
        variables: {
          id: madeId,
          input: {
            version: made.data?.createPersona.version ?? 0,
            visibility: "TEAM",
          },
        },
      });
      ids.push(madeId);
    }
    const asAdmin = kit.client(admin.token);
    for (const id of ids) {
      await asAdmin.query(SET_PERSONA_FEATURED_MUTATION, {
        variables: { id, featured: true },
      });
    }
    const [first, second] = ids as [string, string];
    const reordered = await asAdmin.query(REORDER_FEATURED_MUTATION, {
      variables: { ids: [second, first] },
    });
    expect(
      reordered.data?.reorderFeatured.map((p) => [p.name, p.featuredRank]),
    ).toEqual([
      ["F2", 0],
      ["F1", 1],
    ]);
    const shelf = await kit.client(ada.token).query(CATALOGUE_QUERY, {
      variables: { filter: { featuredOnly: true } },
    });
    expect(shelf.data?.catalogue.edges.map((e) => e.node.name)).toEqual([
      "F2",
      "F1",
    ]);
    const asAda = kit.client(ada.token);
    const refusals = [
      await asAda.query(REORDER_FEATURED_MUTATION, {
        variables: { ids: [first] },
      }),
      await asAda.query(SET_PERSONA_FEATURED_MUTATION, {
        variables: { id: first, featured: false },
      }),
    ];
    expect(refusals.map(codeOf)).toEqual([
      "auth.errors.forbidden",
      "auth.errors.forbidden",
    ]);
    const unknown = await asAdmin.query(REORDER_FEATURED_MUTATION, {
      variables: { ids: ["0123456789abcdef01234567"] },
    });
    expect(codeOf(unknown)).toBe("validation.errors.invalid-input");
  });

  test("anonymous is 401 on every operation", async () => {
    const kit = authApp();
    const anonymous = kit.client();
    const results = [
      await anonymous.query(PERSONAS_QUERY),
      await anonymous.query(CATALOGUE_QUERY),
      await anonymous.query(PERSONA_QUERY, { variables: { id: "x" } }),
      await anonymous.query(CREATE_PERSONA_MUTATION, {
        variables: { input: { name: "n", defaultModelId: model } },
      }),
    ];
    expect(results.map(codeOf)).toEqual(
      Array(4).fill("auth.errors.unauthenticated"),
    );
  });

  test("the limits of the schema refuse as one invalid input, and an unknown model is refused", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const client = kit.client(ada.token);
    for (const input of [
      { name: "n".repeat(81), defaultModelId: model },
      { name: "n", defaultModelId: model, description: "d".repeat(30_001) },
    ]) {
      const result = await client.query(CREATE_PERSONA_MUTATION, {
        variables: { input },
      });
      expect(codeOf(result)).toBe("validation.errors.invalid-input");
    }
    const unknown = await client.query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "n", defaultModelId: "no-such-model" } },
    });
    expect(codeOf(unknown)).toBe("personas.errors.model-unavailable");
  });

  test("description, scenario and tagline: the update limits and the tagline fallback", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const client = kit.client(ada.token);
    const made = await client.query(CREATE_PERSONA_MUTATION, {
      variables: {
        input: {
          name: "Mira",
          defaultModelId: model,
          description: "  A calm guide. She loves maps.  ",
        },
      },
    });
    const persona = made.data?.createPersona;
    expect(persona).toMatchObject({
      description: "A calm guide. She loves maps.",
      scenario: "",
      tagline: "A calm guide.",
    });
    const id = persona?.id ?? "";
    for (const input of [
      { tagline: "t".repeat(121) },
      { tagline: "one\ntwo" },
      { scenario: "s".repeat(2001) },
      { description: "d".repeat(30_001) },
    ]) {
      const refused = await client.query(UPDATE_PERSONA_MUTATION, {
        variables: { id, input: { version: persona?.version ?? 0, ...input } },
      });
      expect(codeOf(refused)).toBe("validation.errors.invalid-input");
    }
    const set = await client.query(UPDATE_PERSONA_MUTATION, {
      variables: {
        id,
        input: {
          version: persona?.version ?? 0,
          tagline: "Her own line",
          scenario: "A rainy harbour.",
          description: "x".repeat(2500),
        },
      },
    });
    expect(set.data?.updatePersona).toMatchObject({
      tagline: "Her own line",
      scenario: "A rainy harbour.",
    });
  });

  test("an avatar goes through the media route and links by key", async () => {
    const { bucket } = memoryBucket();
    const kit = authApp(undefined, { media: bucket });
    const ada = await signedInAccount(kit);
    const uploaded = await kit.app.fetch(
      new Request("https://ui.ruxia.test/media/persona-avatars", {
        method: "PUT",
        headers: {
          authorization: `Bearer ${ada.token}`,
          "content-type": "image/png",
          "content-length": String(png.byteLength),
        },
        body: png,
      }),
    );
    const { key } = (await uploaded.json()) as { key: string };
    const client = kit.client(ada.token);
    const made = await client.query(CREATE_PERSONA_MUTATION, {
      variables: {
        input: { name: "Pic", defaultModelId: model, avatarKey: key },
      },
    });
    expect(made.data?.createPersona.avatarKey).toBe(key);
    const foreign = await client.query(CREATE_PERSONA_MUTATION, {
      variables: {
        input: {
          name: "Pic",
          defaultModelId: model,
          avatarKey: crypto.randomUUID(),
        },
      },
    });
    expect(codeOf(foreign)).toBe("validation.errors.invalid-input");
  });
});

const READ_BOUND = graphql(`
  query PersonaBoundRead($id: ID!) {
    persona(id: $id) { id projectIds tools { mcpServerIds } }
  }
`);

describe("what a persona points at is its owner's", () => {
  test("another member reading a TEAM persona sees no project and no MCP server", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const bea = await signedInAccount(kit);
    const admin = await signedInAccount(kit, { role: "admin" });
    const server = await kit
      .client(admin.token)
      .query(CREATE_MCP_SERVER_MUTATION, {
        variables: {
          input: {
            name: "Docs",
            slug: `p${Date.now().toString(36)}`.slice(0, 12),
            url: "https://mcp.example.com/mcp",
            enabled: true,
          },
        },
      });
    const serverId = server.data?.createMcpServer.id ?? "";
    expect(serverId).not.toBe("");
    const owner = kit.client(ada.token);
    const project = await owner.query(CREATE_PROJECT_MUTATION, {
      variables: { name: "Secret" },
    });
    const projectId = project.data?.createProject.id ?? "";
    const created = await owner.query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Shared", defaultModelId: model } },
    });
    const id = created.data?.createPersona.id ?? "";
    await owner.query(UPDATE_PERSONA_MUTATION, {
      variables: {
        id,
        input: {
          version: created.data?.createPersona.version ?? 0,
          visibility: "TEAM",
          projectIds: [projectId],
          tools: { mcpServerIds: [serverId] },
        },
      },
    });
    const mine = await owner.query(READ_BOUND, { variables: { id } });
    expect(mine.data?.persona).toMatchObject({
      projectIds: [projectId],
      tools: { mcpServerIds: [serverId] },
    });
    const theirs = await kit
      .client(bea.token)
      .query(READ_BOUND, { variables: { id } });
    expect(theirs.errors).toBeUndefined();
    expect(theirs.data?.persona).toMatchObject({
      projectIds: [],
      tools: { mcpServerIds: [] },
    });
    expect(JSON.stringify(theirs.data)).not.toContain(projectId);
  });
});

describe("a member's nickname for a persona", () => {
  test("each member sets, reads and clears their own, on a shared persona", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const bea = await signedInAccount(kit);
    const made = await kit.client(ada.token).query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Shared", defaultModelId: model } },
    });
    const id = made.data?.createPersona.id ?? "";
    await kit.client(ada.token).query(UPDATE_PERSONA_MUTATION, {
      variables: {
        id,
        input: {
          version: made.data?.createPersona.version ?? 0,
          visibility: "TEAM",
          greeting: "Hi {{user}}, I am {{char}}",
          tagline: "{{char}} for {{user}}",
        },
      },
    });
    const asAda = kit.client(ada.token);
    const asBea = kit.client(bea.token);
    const set = await asBea.query(SET_PERSONA_NICKNAME_MUTATION, {
      variables: { personaId: id, nickname: "  Bee " },
    });
    expect(set.data?.setPersonaNickname).toEqual({
      id,
      name: "Shared",
      myNickname: "Bee",
    });
    const mine = await asAda.query(MY_NICKNAME_QUERY, { variables: { id } });
    expect(mine.data?.persona.myNickname).toBeNull();
    expect(mine.data?.persona.greeting).toBe("Hi {{user}}, I am {{char}}");
    expect(mine.data?.persona.greetingShown).toBe("Hi Ada, I am Shared");
    const theirs = await asBea.query(MY_NICKNAME_QUERY, { variables: { id } });
    expect(theirs.data?.persona.greetingShown).toBe("Hi Bee, I am Shared");
    expect(theirs.data?.persona.tagline).toBe("Shared for Bee");
    const cleared = await asBea.query(SET_PERSONA_NICKNAME_MUTATION, {
      variables: { personaId: id, nickname: null },
    });
    expect(cleared.data?.setPersonaNickname.myNickname).toBeNull();
    const long = await asBea.query(SET_PERSONA_NICKNAME_MUTATION, {
      variables: { personaId: id, nickname: "x".repeat(61) },
    });
    expect(codeOf(long)).toBe("validation.errors.invalid-input");
  });

  test("another member's private persona is not found, and anonymous is 401", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const bea = await signedInAccount(kit);
    const made = await kit.client(ada.token).query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Hidden", defaultModelId: model } },
    });
    const variables = {
      personaId: made.data?.createPersona.id ?? "",
      nickname: "Hi",
    };
    const refused = await kit
      .client(bea.token)
      .query(SET_PERSONA_NICKNAME_MUTATION, { variables });
    expect(codeOf(refused)).toBe("personas.errors.not-found");
    const anonymous = await kit
      .client()
      .query(SET_PERSONA_NICKNAME_MUTATION, { variables });
    expect(codeOf(anonymous)).toBe("auth.errors.unauthenticated");
  });
});

// Mature personas are allowed by default: the admin's switch is set off.
const FORBID_MATURE_MUTATION = graphql(`
  mutation ForbidMaturePersonas {
    updateAdminSettings(input: { allowMaturePersonas: false }) {
      allowMaturePersonas
    }
  }
`);

async function forbidMature(kit: ReturnType<typeof authApp>) {
  const admin = await signedInAccount(kit, { role: "admin" });
  const done = await kit.client(admin.token).query(FORBID_MATURE_MUTATION);
  expect(done.errors).toBeUndefined();
}

describe("a sealed mature persona", () => {
  afterEach(async () => {
    await appMongo.db.adminSettings.raw.deleteMany({});
  });

  test("shows its name only to a member who may not open it", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const made = await kit.client(ada.token).query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Secret", defaultModelId: model } },
    });
    const id = made.data?.createPersona.id ?? "";
    await kit.client(ada.token).query(UPDATE_PERSONA_MUTATION, {
      variables: {
        id,
        input: {
          version: made.data?.createPersona.version ?? 0,
          visibility: "TEAM",
          greeting: "Hi {{user}}",
          tagline: "A tagline",
          description: "A story",
          scenario: "A place",
        },
      },
    });
    await appMongo.db.personas.raw.updateOne(
      { _id: new ObjectId(id) },
      { $set: { mature: true, age: 30, avatarKey: crypto.randomUUID() } },
    );
    const owner = await kit
      .client(ada.token)
      .query(SEALED_QUERY, { variables: { id } });
    expect(owner.data?.persona).toMatchObject({
      description: "A story",
      scenario: "A place",
      tagline: "A tagline",
      greeting: "Hi {{user}}",
    });
    expect(owner.data?.persona.avatarKey).not.toBeNull();
    expect(owner.data?.persona.age).toBe(30);
    // The team forbids mature personas (allowed by default, so it is set
    // off here): the admin's page is refused, and the
    // persona the featuring answers shows its name only.
    await forbidMature(kit);
    const admin = await signedInAccount(kit, { role: "admin" });
    const refused = await kit
      .client(admin.token)
      .query(SEALED_QUERY, { variables: { id } });
    expect(codeOf(refused)).toBe("personas.errors.mature-not-allowed");
    const featured = await kit
      .client(admin.token)
      .query(SEALED_FEATURED_MUTATION, { variables: { id } });
    expect(featured.data?.setPersonaFeatured).toMatchObject({
      name: "Secret",
      age: null,
      avatarKey: null,
      tagline: "",
      description: "",
      scenario: "",
      greeting: null,
      greetingShown: null,
    });
  });
  test("closes the avatar snapshot of a conversation started before it was sealed", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const made = await kit.client(ada.token).query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Muse", defaultModelId: model } },
    });
    const id = made.data?.createPersona.id ?? "";
    await kit.client(ada.token).query(UPDATE_PERSONA_MUTATION, {
      variables: {
        id,
        input: {
          version: made.data?.createPersona.version ?? 0,
          visibility: "TEAM",
        },
      },
    });
    const avatarKey = crypto.randomUUID();
    await appMongo.db.personas.raw.updateOne(
      { _id: new ObjectId(id) },
      { $set: { avatarKey } },
    );
    const bea = await signedInAccount(kit, { name: "Bea" });
    const started = await kit.client(bea.token).query(SEALED_START_MUTATION, {
      variables: { input: { personaId: id } },
    });
    const conversationId = started.data?.startConversation.id ?? "";
    const own = await kit.client(ada.token).query(SEALED_START_MUTATION, {
      variables: { input: { personaId: id } },
    });
    const ownId = own.data?.startConversation.id ?? "";
    const open = await kit
      .client(bea.token)
      .query(SEALED_CONVERSATION_QUERY, { variables: { id: conversationId } });
    expect(open.data?.conversation.personaSnapshot).toEqual({
      name: "Muse",
      avatarKey,
    });
    // The persona becomes mature afterwards: the team forbids it for bea.
    await forbidMature(kit);
    await appMongo.db.personas.raw.updateOne(
      { _id: new ObjectId(id) },
      { $set: { mature: true, age: 30 } },
    );
    const sealed = await kit
      .client(bea.token)
      .query(SEALED_CONVERSATION_QUERY, { variables: { id: conversationId } });
    expect(sealed.data?.conversation.personaSnapshot).toEqual({
      name: "Muse",
      avatarKey: null,
    });
    expect(sealed.data?.conversation.persona).toMatchObject({
      name: "Muse",
      age: null,
      avatarKey: null,
    });
    // Its owner still sees the avatar.
    const mine = await kit.client(ada.token).query(SEALED_CONVERSATION_QUERY, {
      variables: { id: ownId },
    });
    expect(mine.data?.conversation.personaSnapshot.avatarKey).toBe(avatarKey);
  });
});
