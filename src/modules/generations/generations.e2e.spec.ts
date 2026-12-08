import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel } from "~/ai";
import { authApp, signedInAccount } from "~/auth";
import { sonnet } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { unthrottled } from "../../limits/throttle";

const GENERATE_MUTATION = graphql(`
  mutation GenerateText($input: GenerateTextInput!) {
    generateText(input: $input) {
      id title request kind modelId creativity mature
      versions { index text instruction usage { inputTokens outputTokens } }
    }
  }
`);

const REGENERATE_MUTATION = graphql(`
  mutation RegenerateText($id: ID!, $creativity: DraftCreativity) {
    regenerateText(id: $id, creativity: $creativity) {
      id versions { index text instruction }
    }
  }
`);

const REFINE_MUTATION = graphql(`
  mutation RefineText($id: ID!, $instruction: String!) {
    refineText(id: $id, instruction: $instruction) {
      id versions { index text instruction }
    }
  }
`);

const RENAME_MUTATION = graphql(`
  mutation RenameGeneration($id: ID!, $title: String!) {
    renameGeneration(id: $id, title: $title) { id title }
  }
`);

const DELETE_MUTATION = graphql(`
  mutation DeleteGeneration($id: ID!) {
    deleteGeneration(id: $id)
  }
`);

const GENERATIONS_QUERY = graphql(`
  query Generations($search: String) {
    generations(search: $search) {
      totalCount
      edges { node { id title } }
    }
  }
`);

const GENERATION_QUERY = graphql(`
  query Generation($id: ID!) {
    generation(id: $id) { id title versions { index text } }
  }
`);

const TEMPLATES_QUERY = graphql(`
  query GenerationTemplates {
    generationTemplates { id kind label prompt provided }
  }
`);

const CREATE_TEMPLATE_MUTATION = graphql(`
  mutation CreateGenerationTemplate($input: CreateGenerationTemplateInput!) {
    createGenerationTemplate(input: $input) { id label prompt provided kind }
  }
`);

const DELETE_TEMPLATE_MUTATION = graphql(`
  mutation DeleteGenerationTemplate($id: ID!) {
    deleteGenerationTemplate(id: $id)
  }
`);

const CREATE_PERSONA_MUTATION = graphql(`
  mutation GenerationSpecPersona($input: CreatePersonaInput!) {
    createPersona(input: $input) { id }
  }
`);

const APPLY_MUTATION = graphql(`
  mutation ApplyGeneration(
    $generationId: ID!
    $versionIndex: Int!
    $field: GenerationApplyField!
    $personaId: ID
  ) {
    applyGenerationToPersona(
      generationId: $generationId
      versionIndex: $versionIndex
      field: $field
      personaId: $personaId
    ) { id description }
  }
`);

function kitWith(texts: string[]) {
  return authApp(unthrottled, {
    adapters: adaptersByModel({
      [sonnet]: fakeModel(texts.map((text) => ({ text }))),
    }),
  });
}

describe("generations over /graphql", () => {
  test("generate, list, regenerate, refine, rename and delete", async () => {
    const kit = kitWith(["First text", "Second text", "Refined text"]);
    const ada = await signedInAccount(kit);
    const client = kit.client(ada.token);

    const made = await client.query(GENERATE_MUTATION, {
      variables: {
        input: { request: "A short bio for a baker", modelId: sonnet },
      },
    });
    const generation = made.data?.generateText;
    expect(made.errors).toBeUndefined();
    expect(generation?.versions.map((v) => v.text)).toEqual(["First text"]);
    expect(generation?.versions[0]?.index).toBe(0);
    const id = generation?.id ?? "";

    const regenerated = await client.query(REGENERATE_MUTATION, {
      variables: { id },
    });
    expect(
      regenerated.data?.regenerateText.versions.map((v) => v.text),
    ).toEqual(["First text", "Second text"]);

    const refined = await client.query(REFINE_MUTATION, {
      variables: { id, instruction: "Shorter" },
    });
    const versions = refined.data?.refineText.versions ?? [];
    expect(versions).toHaveLength(3);
    expect(versions[2]?.instruction).toBe("Shorter");

    const renamed = await client.query(RENAME_MUTATION, {
      variables: { id, title: "Baker bio" },
    });
    expect(renamed.data?.renameGeneration.title).toBe("Baker bio");

    const listed = await client.query(GENERATIONS_QUERY, {
      variables: { search: "Baker" },
    });
    expect(listed.data?.generations.totalCount).toBe(1);
    const none = await client.query(GENERATIONS_QUERY, {
      variables: { search: "zzzqqq" },
    });
    expect(none.data?.generations.totalCount).toBe(0);

    const deleted = await client.query(DELETE_MUTATION, { variables: { id } });
    expect(deleted.data?.deleteGeneration).toBe(id);
    const gone = await client.query(GENERATION_QUERY, { variables: { id } });
    expect(codeOf(gone)).toBe("generations.errors.not-found");
  });

  test("one member cannot read another's generation", async () => {
    const kit = kitWith(["Private"]);
    const ada = await signedInAccount(kit);
    const bea = await signedInAccount(kit);
    const made = await kit.client(ada.token).query(GENERATE_MUTATION, {
      variables: { input: { request: "Secret", modelId: sonnet } },
    });
    const read = await kit.client(bea.token).query(GENERATION_QUERY, {
      variables: { id: made.data?.generateText.id ?? "" },
    });
    expect(codeOf(read)).toBe("generations.errors.not-found");
  });

  test("an anonymous caller is refused", async () => {
    const kit = authApp();
    const read = await kit.client().query(TEMPLATES_QUERY);
    expect(read.errors).toBeDefined();
  });

  test("templates: provided ones are listed, a member's own can be made and removed", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    const client = kit.client(ada.token);
    const before = await client.query(TEMPLATES_QUERY);
    expect(before.data?.generationTemplates.some((t) => t.provided)).toBe(true);

    const created = await client.query(CREATE_TEMPLATE_MUTATION, {
      variables: { input: { label: "Mine", prompt: "Write {{topic}}" } },
    });
    const mine = created.data?.createGenerationTemplate;
    expect(mine?.provided).toBe(false);

    const removed = await client.query(DELETE_TEMPLATE_MUTATION, {
      variables: { id: mine?.id ?? "" },
    });
    expect(removed.data?.deleteGenerationTemplate).toBe(mine?.id);
  });

  test("a version is applied to a persona's field", async () => {
    const kit = kitWith(["A baker who loves bread."]);
    const ada = await signedInAccount(kit);
    const client = kit.client(ada.token);
    const persona = await client.query(CREATE_PERSONA_MUTATION, {
      variables: { input: { name: "Baker", defaultModelId: sonnet } },
    });
    const personaId = persona.data?.createPersona.id ?? "";
    const made = await client.query(GENERATE_MUTATION, {
      variables: {
        input: { request: "Describe her", personaId, modelId: sonnet },
      },
    });
    const applied = await client.query(APPLY_MUTATION, {
      variables: {
        generationId: made.data?.generateText.id ?? "",
        versionIndex: 0,
        field: "DESCRIPTION",
        personaId,
      },
    });
    expect(applied.errors).toBeUndefined();
    expect(applied.data?.applyGenerationToPersona.description).toBe(
      "A baker who loves bread.",
    );
  });
});
