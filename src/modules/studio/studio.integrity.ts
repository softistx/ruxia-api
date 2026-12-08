import type { StudioKind } from "./studio.model";

// What the studio needs of the modules that own the real items: the registry
// passes it (never defaulted). Each creates the item for the viewer from the
// draft's fields and answers its id.
export interface StudioTargets {
  create(kind: StudioKind, fields: Record<string, string>): Promise<string>;
}
