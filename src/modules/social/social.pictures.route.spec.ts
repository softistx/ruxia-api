import { describe, expect, test } from "bun:test";
import { createApp } from "../../app";
import { viewerOf } from "../../auth/viewer";
import { serverAccountPictures } from "../../config/clavix-picture";

const ada = viewerOf(
  { id: "ada", email: "ada@x.test", name: "Ada", hasSecondFactor: false },
  undefined,
  "member",
);

// A Clavix whose pictures are served by `fetch`: the account's picture lives
// at the issuer's origin.
const issuer = "https://id.example.test";
const profiles = {
  of: async (subs: readonly string[]) =>
    new Map(
      subs.map((sub) => [
        sub,
        sub === "bare"
          ? null
          : {
              name: sub,
              givenName: null,
              familyName: null,
              picture: `${issuer}/p/${sub}.png`,
            },
      ]),
    ),
};

function appFor(viewer: typeof ada | null, seen: string[]) {
  const pictures = serverAccountPictures(
    profiles,
    async (who, id) => {
      seen.push(`${who.id}->${id}`);
      return id !== "hidden";
    },
    () => issuer,
  );
  return createApp({
    resolveViewer: async () => viewer,
    accountPictures: pictures,
  });
}

const get = (app: ReturnType<typeof appFor>, id: string) =>
  app.fetch(
    new Request(`https://api.ruxia.test/media/accounts/${id}/picture?v=1`),
  );

describe("GET /media/accounts/:accountId/picture", () => {
  test("a refusal and an unknown account answer 404, like a missing picture", async () => {
    const seen: string[] = [];
    const app = appFor(ada, seen);
    expect((await get(app, "hidden")).status).toBe(404);
    expect((await get(app, "bare")).status).toBe(404);
    expect(seen).toEqual(["ada->hidden", "ada->bare"]);
  });

  test("a request without a viewer is 404 and asks nobody", async () => {
    const seen: string[] = [];
    expect((await get(appFor(null, seen), "bob")).status).toBe(404);
    expect(seen).toEqual([]);
  });
});
