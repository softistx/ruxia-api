import type {
  CreatePersonaInput,
  UpdatePersonaInput,
} from "@/generated/graphql/resolvers";
import type { PersonasService } from "@/modules/personas/services/personas.service";

type Extras = Omit<UpdatePersonaInput, keyof CreatePersonaInput | "version">;

const CREATE_KEYS = new Set([
  "name",
  "avatarKey",
  "type",
  "mature",
  "age",
  "description",
  "defaultModelId",
]);

// A persona as the specs need it: created with the minimal input the API
// takes, then set (tools, projects, visibility, …) through the update, as a
// member does.
export async function makePersona(
  service: Pick<PersonasService, "create" | "update">,
  input: CreatePersonaInput & Extras,
) {
  const extras: Record<string, unknown> = {};
  const minimal: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    (CREATE_KEYS.has(key) ? minimal : extras)[key] = value;
  }
  const made = await service.create(minimal as CreatePersonaInput);
  if (Object.keys(extras).length === 0) return made;
  return service.update(String(made._id), {
    ...extras,
    version: made.version,
  } as UpdatePersonaInput);
}
