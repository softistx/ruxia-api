import type { Context } from "../../../http/context";
import type { PersonaDocument } from "../models";
import type { MacroNames } from "../personas.prompt";

// What the macros of a persona's texts read for the viewer: the persona's
// name and the viewer's nickname for it (else their display name), one read
// for a list of personas.
export async function namesOf(
  persona: PersonaDocument,
  ctx: Context,
): Promise<MacroNames> {
  return {
    char: persona.name,
    user: await ctx.services.nicknames.userNameFor(String(persona._id)),
  };
}
