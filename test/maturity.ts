import type { AvatarMaturity, PersonaMaturity } from "../src/modules/personas";

// The team's and the viewer's answers a mature persona asks for, fixed for a
// spec: both yes by default.
export const maturityOf = (
  answers: { allowed?: boolean; confirmed?: boolean; play?: boolean } = {},
): PersonaMaturity => ({
  allowed: async () => answers.allowed ?? true,
  confirmed: async () => answers.confirmed ?? true,
  play: answers.play ?? false,
});

// The same for an avatar read: every member confirmed, unless told otherwise.
export const avatarMaturityOf = (
  answers: {
    allowed?: boolean;
    confirmed?: boolean;
    companionsOpen?: boolean;
  } = {},
): AvatarMaturity => ({
  allowed: async () => answers.allowed ?? true,
  confirmedBy: async () => answers.confirmed ?? true,
  companionsOpen: () => answers.companionsOpen ?? true,
});
