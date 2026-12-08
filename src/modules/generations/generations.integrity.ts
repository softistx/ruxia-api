import type { PersonaDocument } from "../personas/models";
import type { ApplyField } from "./generations.rules";

// What the generation studio needs of the personas, as a port the registry
// passes (never defaulted): `PersonasService` implements it through the side.
export interface GenerationPersonas {
  // A persona the viewer may read and open: the context of a generation. A
  // persona that is not theirs to read is `personas.errors.not-found`, a
  // mature one they may not open is refused as everywhere.
  read(id: string): Promise<PersonaDocument>;
  // The same read, null instead of a refusal: a regeneration goes on without a
  // persona that was deleted or unshared since.
  readOrNull(id: string): Promise<PersonaDocument | null>;
  // Sets one field of a persona the viewer owns (the same rights, limits and
  // legal floor as `updatePersona`).
  apply(id: string, field: ApplyField, text: string): Promise<PersonaDocument>;
}

// The gates of a mature or sexual-minor text: `PersonasService` implements it.
export interface GenerationChecks {
  // A mature text needs the team's switch and the member's confirmation.
  requireOpenable(persona: { mature: boolean }): Promise<void>;
  // The legal floor: no sexual content with a minor.
  requireNoMinorContent(texts: readonly (string | null | undefined)[]): void;
}
