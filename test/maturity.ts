import type { PersonaMaturity } from "../src/modules/personas";

// The team's and the viewer's answers a mature persona asks for, fixed for a
// spec: both yes by default.
export const maturityOf = (
  answers: { allowed?: boolean; confirmed?: boolean } = {},
): PersonaMaturity => ({
  allowed: async () => answers.allowed ?? true,
  confirmed: async () => answers.confirmed ?? true,
});
