import type { StudioKind } from "./studio.model";
import { fieldNames } from "./studio.rules";

type Locale = "en" | "fr";

// The prompts of the studio drafts, in the member's language: pure builders,
// nothing sent from here.

const SUBJECT: Record<StudioKind, Record<Locale, string>> = {
  assistant: {
    en: "an AI assistant (a persona): a name, a one-line tagline, a description of who it is and how it speaks, an optional setting and the greeting it opens a conversation with",
    fr: "un assistant d'IA (un persona) : un nom, une ligne d'accroche, une description de qui il est et de sa façon de parler, un cadre facultatif et l'accueil qui ouvre la conversation",
  },
  skill: {
    en: "a skill: a named way of working an assistant applies when a message matches its description. `description` says when to use it (one or two sentences); `instructions` is what the assistant then follows, step by step",
    fr: "une compétence : une façon de travailler qu'un assistant applique quand un message correspond à sa description. `description` dit quand l'utiliser (une ou deux phrases) ; `instructions` est ce que l'assistant suit alors, pas à pas",
  },
  template: {
    en: "a message template: a named text the member fills in before sending. Mark each blank as `{variable}` (a name of letters, digits, underscores or hyphens, starting with a letter or underscore)",
    fr: "un modèle de message : un texte nommé que le membre complète avant l'envoi. Marque chaque trou par `{variable}` (un nom de lettres, chiffres, tirets bas ou tirets, commençant par une lettre ou un tiret bas)",
  },
};

// The system prompt: the job, the rules and the language. The answer's shape
// is the forced tool's schema, not described here.
export function studioSystemPrompt(kind: StudioKind, locale: Locale): string {
  const names = fieldNames(kind).join(", ");
  if (locale === "fr") {
    return [
      `Tu rédiges le brouillon de ${SUBJECT[kind].fr}.`,
      `Les champs : ${names}.`,
      "Respecte tout ce que le membre a écrit (noms, traits, ton, contraintes) sans le contredire ; invente le reste avec des détails concrets, sans clichés.",
      "Rédige tout dans la langue de la demande du membre, à défaut en français.",
      "Respecte la longueur de chaque champ : un champ trop long est coupé. Le contenu reste tout public ; tout contenu sexuel impliquant un mineur est interdit.",
    ].join("\n");
  }
  return [
    `You write the draft of ${SUBJECT[kind].en}.`,
    `The fields: ${names}.`,
    "Respect everything the member wrote (names, traits, tone, constraints) without contradicting it; invent the rest with concrete detail, no clichés.",
    "Write everything in the language of the member's request, English when unclear.",
    "Keep each field within its length: an over-long field is cut. Content stays all-ages; any sexual content involving a minor is forbidden.",
  ].join("\n");
}

// The user message: the brief, and, when a draft exists, its fields and what
// to change (a whole redo, or one field).
export function studioUserMessage(input: {
  locale: Locale;
  brief: string;
  base?: Record<string, string> | undefined;
  instruction?: string | undefined;
  field?: string | undefined;
}): string {
  const fr = input.locale === "fr";
  const parts = [`${fr ? "Demande" : "Brief"}:\n${input.brief}`];
  if (input.base !== undefined && Object.keys(input.base).length > 0) {
    parts.push(
      `${fr ? "Brouillon actuel (JSON)" : "Current draft (JSON)"}:\n${JSON.stringify(input.base)}`,
    );
  }
  if (input.field !== undefined) {
    parts.push(
      fr
        ? `Réécris le champ « ${input.field} » ; garde les autres tels quels.`
        : `Rewrite the "${input.field}" field; keep the others as they are.`,
    );
  } else if (input.base !== undefined) {
    parts.push(
      fr
        ? "Propose une nouvelle version complète."
        : "Write a new full version.",
    );
  }
  const instruction = input.instruction?.trim();
  if (instruction) {
    parts.push(`${fr ? "Consigne" : "Instruction"}:\n${instruction}`);
  }
  return parts.join("\n\n");
}
