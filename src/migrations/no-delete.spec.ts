import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { errorCodes } from "../i18n/codes";

// A migration never deletes what data may use: the translations are only
// added to, changed or retired, so a text a client has cached stays readable.
// Nothing under src/migrations that is not a spec may call a delete or drop,
// except the `down` of the migrations listed below (a `down` removes what its
// own `up` created).
// `$unset` of a `texts.` key removes a translation too.
const forbidden =
  /\b(deleteOne|deleteMany|findOneAndDelete|drop|dropCollection|dropDatabase|remove)\s*\(|\b(deleteOne|deleteMany)\s*:|\$unset[^;]*texts\./;

const exceptions = new Set([
  "src/migrations/2026-11-25-baseline-texts.migration.ts",
  "src/migrations/2026-12-07-split-personas.migration.ts",
  "src/migrations/2026-11-25-auth-errors.migration.ts",
  "src/migrations/2026-11-25-members-errors.migration.ts",
  "src/migrations/2026-11-25-models-errors.migration.ts",
  "src/migrations/2026-11-25-models-seed.migration.ts",
  "src/migrations/2026-11-25-personas-errors.migration.ts",
  "src/migrations/2026-11-26-conversations-errors.migration.ts",
  "src/migrations/2026-11-27-messages-errors.migration.ts",
  "src/migrations/2026-11-28-budgets-errors.migration.ts",
  "src/migrations/2026-11-29-attachments-errors.migration.ts",
  "src/migrations/2026-11-30-memory-errors.migration.ts",
  "src/migrations/2026-12-01-projects-errors.migration.ts",
  "src/migrations/2026-12-02-mcp-servers-errors.migration.ts",
  "src/migrations/2026-12-03-artifacts-errors.migration.ts",
  "src/migrations/2026-12-04-voice-errors.migration.ts",
  "src/migrations/2026-12-05-admin-errors.migration.ts",
  "src/migrations/2026-12-06-attachments-pdf-errors.migration.ts",
  "src/migrations/2026-12-07-personas-mature-errors.migration.ts",
  "src/migrations/2026-12-08-messages-delete-errors.migration.ts",
  "src/migrations/2026-12-10-personas-gallery.migration.ts",
  "src/migrations/2026-12-13-companion-errors.migration.ts",
  "src/migrations/2026-12-14-mature-gate-errors.migration.ts",
  "src/migrations/2026-12-16-memory-minor-content.migration.ts",
  "src/migrations/2026-12-18-persona-drafts-errors.migration.ts",
  "src/migrations/2026-12-21-invitations-email-mismatch.migration.ts",
  "src/migrations/2027-01-08-integration-errors.migration.ts",
  "src/migrations/2027-01-09-integration-calls-errors.migration.ts",
  "src/migrations/2027-01-10-integration-messages-errors.migration.ts",
  "src/migrations/2027-01-11-integration-webhook-errors.migration.ts",
  "src/migrations/2027-01-12-integration-class-errors.migration.ts",
  "src/migrations/2027-01-13-integration-floor-errors.migration.ts",
  "src/migrations/2027-01-14-integration-presence-errors.migration.ts",
  "src/migrations/2027-01-15-integration-chat-errors.migration.ts",
  "src/migrations/2027-01-16-integration-machine-errors.migration.ts",
  "src/migrations/2027-01-18-call-rooms-errors.migration.ts",
  "src/migrations/2027-01-19-call-share-errors.migration.ts",
  "src/migrations/2027-01-20-call-transcription-errors.migration.ts",
  "src/migrations/2027-01-21-call-assistant-errors.migration.ts",
  "src/migrations/2026-12-22-generation-templates.migration.ts",
  "src/migrations/2026-12-28-social-errors.migration.ts",
  "src/migrations/2026-12-29-direct-errors.migration.ts",
  "src/migrations/2026-12-30-notifications-errors.migration.ts",
  "src/migrations/2026-12-31-groups-errors.migration.ts",
  "src/migrations/2026-12-06-voice-sessions-errors.migration.ts",
  "src/migrations/2026-12-06-cercles-errors.migration.ts",
  "src/migrations/2026-12-22-generations-errors.migration.ts",
  "src/migrations/2026-12-24-voice-no-speech.migration.ts",
  "src/migrations/2026-12-25-models-samplers.migration.ts",
  "src/migrations/2026-12-27-relationship.migration.ts",
  "src/migrations/2026-12-06-ai-assist-errors.migration.ts",
  "src/migrations/2026-12-06-social-extras-errors.migration.ts",
  "src/migrations/2026-12-08-calls-errors.migration.ts",
  "src/migrations/2027-01-01-calls-history-errors.migration.ts",
  "src/migrations/2027-01-03-skills-errors.migration.ts",
  "src/migrations/2027-01-04-templates-errors.migration.ts",
  "src/migrations/2027-01-06-studio-errors.migration.ts",
]);

// The one migration that deletes in its `up` (owner decision 2026-12-08, the
// product refocus, issue #168, staging only: companions, the 18+ layer and
// generations are removed with their data). It is checked by its own spec.
const upDeletes = new Set([
  "src/migrations/2027-01-02-refocus-delete.migration.ts",
]);

const sources = async () => {
  const paths: string[] = [];
  for await (const path of new Glob("src/migrations/**/*.ts").scan(".")) {
    if (!path.endsWith(".spec.ts")) paths.push(path);
  }
  return paths;
};

describe("migrations never delete", () => {
  test("no migration or kit file deletes or drops, but the listed down", async () => {
    const offenders: string[] = [];
    for (const path of await sources()) {
      if (exceptions.has(path) || upDeletes.has(path)) continue;
      if (forbidden.test(await Bun.file(path).text())) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  test("the exception deletes in its down only", async () => {
    for (const path of exceptions) {
      const text = await Bun.file(path).text();
      const up = text.slice(
        text.indexOf("async up"),
        text.indexOf("async down"),
      );
      expect(forbidden.test(up)).toBe(false);
      expect(forbidden.test(text)).toBe(true);
    }
  });

  test("the up-delete exception stays alone", () => {
    expect([...upDeletes]).toEqual([
      "src/migrations/2027-01-02-refocus-delete.migration.ts",
    ]);
  });

  test("no migration retires a translation a code uses", async () => {
    const codes = new Set<string>(errorCodes);
    const used: string[] = [];
    const checked: string[] = [];
    // A later migration may bring retired keys back (`revived`): they are no
    // longer retired, so a code may use them.
    const revived = new Set<string>();
    for (const path of await sources()) {
      if (!path.endsWith(".migration.ts")) continue;
      const mod = (await import(`../../${path}`)) as {
        revived?: readonly string[];
      };
      for (const key of mod.revived ?? []) revived.add(key);
    }
    for (const path of await sources()) {
      if (!path.endsWith(".migration.ts")) continue;
      const { retired } = (await import(`../../${path}`)) as {
        retired?: readonly string[];
      };
      if (!retired) continue;
      checked.push(path);
      for (const key of retired)
        if (codes.has(key) && !revived.has(key)) used.push(`${path}: ${key}`);
    }
    // `checked` fills as migrations that retire a translation arrive.
    expect(checked).toBeInstanceOf(Array);
    expect(used).toEqual([]);
  });

  test("the pattern sees a $unset of a translation's texts", () => {
    expect(forbidden.test('{ $unset: { "texts.fr": "" } }')).toBe(true);
    expect(forbidden.test("{ $unset: { texts.fr: 1 } }")).toBe(true);
    expect(forbidden.test("{ $set: { retiredAt: null } }")).toBe(false);
  });
});
