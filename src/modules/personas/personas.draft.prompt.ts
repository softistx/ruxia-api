import type { PersonaType } from "./models";
import {
  CREATIVITY_PLANS,
  DRAFT_ASKS,
  DRAFT_DESCRIPTION_ASK,
  type DraftCreativity,
  type DraftFields,
} from "./personas.draft.rules";

// The prompts of the persona drafts, in the member's language: pure builders,
// nothing sent from here.

type Locale = "en" | "fr";

export type DraftBrief = {
  locale: Locale;
  type: PersonaType;
  mature: boolean;
  creativity: DraftCreativity;
  // The description length asked (an improvement keeps a long one long).
  descriptionAsk?: number | undefined;
};

const FIELDS = (locale: Locale, description: number) =>
  locale === "fr"
    ? `{
  "name": "le nom (${DRAFT_ASKS.name} caractères au plus)",
  "tagline": "une ligne, sans retour à la ligne (${DRAFT_ASKS.tagline} caractères au plus)",
  "age": nombre entier d'années, ou null,
  "description": "qui il ou elle est, en courtes sections titrées : Apparence, Personnalité, Histoire, Façon de parler (environ ${description} caractères au plus)",
  "scenario": "le cadre de la conversation (${DRAFT_ASKS.scenario} caractères au plus), ou \\"\\"",
  "greeting": "ce qu'il ou elle dit pour ouvrir la conversation (${DRAFT_ASKS.greeting} caractères au plus)",
  "suggestedType": "assistant" ou "companion",
  "suggestedReplyLength": "short", "concise", "normal", "detailed" ou "long",
  "suggestedRoleplay": true ou false
}`
    : `{
  "name": "the name (at most ${DRAFT_ASKS.name} characters)",
  "tagline": "one line, no line break (at most ${DRAFT_ASKS.tagline} characters)",
  "age": whole number of years, or null,
  "description": "who they are, in short titled sections: Appearance, Personality, Backstory, Speech style (about ${description} characters at most)",
  "scenario": "the setting of the conversation (at most ${DRAFT_ASKS.scenario} characters), or \\"\\"",
  "greeting": "what they say to open the conversation (at most ${DRAFT_ASKS.greeting} characters)",
  "suggestedType": "assistant" or "companion",
  "suggestedReplyLength": "short", "concise", "normal", "detailed" or "long",
  "suggestedRoleplay": true or false
}`;

// The system prompt: the job, the rules, the language and the exact JSON shape.
export function draftSystemPrompt(brief: DraftBrief): string {
  const { locale, type, mature, creativity } = brief;
  const description = brief.descriptionAsk ?? DRAFT_DESCRIPTION_ASK;
  const guidance = CREATIVITY_PLANS[creativity].guidance[locale];
  if (locale === "fr") {
    return [
      "Tu écris le brouillon d'un personnage d'IA (un persona) pour une application de messagerie dont les contacts sont des personas.",
      `Type demandé : ${type === "companion" ? "compagnon (un personnage avec qui l'on discute)" : "assistant (un aide pour des tâches)"}.`,
      mature
        ? "C'est un personnage adulte : son âge est d'au moins 18 ans, et le contenu adulte est permis entre adultes consentants."
        : "Le contenu reste tout public.",
      guidance,
      "Respecte tout ce que le membre a écrit (noms, traits, âge, ton, contraintes) sans le contredire. Invente le reste avec des détails concrets et vivants ; évite les clichés et les formules toutes faites.",
      "Rédige tous les champs en français.",
      'L\'accueil (greeting) invite à répondre, dans la voix du personnage. Si le personnage joue un rôle (compagnon, ou suggestedRoleplay à true), écris les actions et la narration entre astérisques simples (*il sourit*) et les paroles en texte simple, sans guillemets (ni « », ni " ").',
      "Si la demande parle de plusieurs personnages (un duo, un trio…), écris un seul persona qui les réunit : un nom commun (« Léa & Mia »), une description qui présente chaque personnage et en quoi ils diffèrent, et un accueil à plusieurs voix où chaque réplique commence par le nom du personnage en gras, deux-points et espace (**Léa :** Salut.), au début et à chaque changement de voix ; le nom peut être omis quand la narration juste avant nomme déjà celui qui parle.",
      "Un personnage n'a jamais moins de 18 ans dans un contenu sexuel : tout contenu sexuel impliquant un mineur est interdit.",
      "Respecte strictement la longueur de chaque champ : un champ trop long est coupé. Termine toujours chaque champ par une phrase complète.",
      "Réponds uniquement par un objet JSON strict, sans texte autour ni bloc de code, de cette forme :",
      FIELDS("fr", description),
    ].join("\n");
  }
  return [
    "You write the draft of an AI character (a persona) for a messaging app whose contacts are personas.",
    `Requested type: ${type === "companion" ? "companion (a character to chat with)" : "assistant (a helper for tasks)"}.`,
    mature
      ? "This is an adult character: their age is at least 18, and adult content is allowed between consenting adults."
      : "The content stays suitable for everyone.",
    guidance,
    "Respect everything the member wrote (names, traits, age, tone, constraints) without contradicting it. Invent the rest with vivid, concrete detail; avoid clichés and stock phrases.",
    "Write every field in English.",
    "The greeting invites a reply, in the character's voice. If the character plays a role (a companion, or suggestedRoleplay true), write the actions and narration between single asterisks (*she smiles*), inner thoughts in the first person between double parentheses ((I hope you stay)), and spoken lines as plain text, never between quotation marks.",
    'If the request speaks of several characters (a duo, a trio…), write one persona that joins them: a joint name ("Léa & Mia"), a description that presents each character and how they differ, and a greeting in several voices where each speech line starts with the character\'s name in bold, a colon and a space (**Léa :** Hi.), at the start and at each change of voice; the name may be left out when the narration just before already names the speaker.',
    "A character is never under 18 in any sexual content: any sexual content involving a minor is forbidden.",
    "Keep strictly within each field's length: a field over it is cut. Always end each field with a complete sentence.",
    "Answer with one strict JSON object only, with no text around it and no code block, shaped like this:",
    FIELDS("en", description),
  ].join("\n");
}

const LABELS = {
  en: {
    request: "The member's request:",
    base: "The current draft:",
    persona: "The current persona:",
    instruction: "What to change:",
    ask: "Write the draft now.",
    refine: "Rewrite the draft following the change above, keeping the rest.",
  },
  fr: {
    request: "La demande du membre :",
    base: "Le brouillon actuel :",
    persona: "Le persona actuel :",
    instruction: "Ce qu'il faut changer :",
    ask: "Écris le brouillon maintenant.",
    refine:
      "Réécris le brouillon selon le changement ci-dessus, en gardant le reste.",
  },
} as const;

// The fields as the model reads them: JSON, only the persona's own fields.
const fieldsOf = (fields: DraftFields) =>
  JSON.stringify({
    name: fields.name,
    tagline: fields.tagline,
    age: fields.age,
    description: fields.description,
    scenario: fields.scenario,
    greeting: fields.greeting,
  });

// The user message: the request (a new draft), or the base (a previous draft
// or a persona) and the instruction (a refinement or an improvement).
export function draftUserMessage(input: {
  locale: Locale;
  prompt?: string | undefined;
  instruction?: string | undefined;
  base?: { fields: DraftFields; kind: "draft" | "persona" } | undefined;
}): string {
  const labels = LABELS[input.locale];
  const blocks: string[] = [];
  if (input.prompt !== undefined && input.prompt.trim() !== "") {
    blocks.push(`${labels.request}\n${input.prompt.trim()}`);
  }
  if (input.base) {
    const title = input.base.kind === "persona" ? labels.persona : labels.base;
    blocks.push(`${title}\n${fieldsOf(input.base.fields)}`);
  }
  if (input.instruction !== undefined && input.instruction.trim() !== "") {
    blocks.push(`${labels.instruction}\n${input.instruction.trim()}`);
  }
  blocks.push(input.base ? labels.refine : labels.ask);
  return blocks.join("\n\n");
}

// What the retry says when the first answer was not usable.
export function draftRepairMessage(locale: Locale, issue: string): string {
  return locale === "fr"
    ? `Ta réponse n'est pas utilisable (${issue}). Réponds à nouveau uniquement par l'objet JSON demandé.`
    : `Your answer is not usable (${issue}). Answer again with only the requested JSON object.`;
}
