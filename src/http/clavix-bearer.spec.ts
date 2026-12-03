import { expect, test } from "bun:test";
import { graphqlPost } from "~/app";
import { authApp } from "~/auth";
import { createApp } from "../app";

// The API's real viewer step (no spec resolver): a bearer that is not a Clavix
// access token, such as a janus session token, is a 401 and never reaches
// /graphql.
test("a bearer that is no Clavix access token is 401 on /graphql", async () => {
  const kit = authApp();
  const app = createApp({ auth: kit.auth });
  for (const authorization of [
    "Bearer not-a-jwt",
    "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.",
    "DPoP not-a-jwt",
  ]) {
    const response = await graphqlPost(
      app,
      JSON.stringify({ query: "{ ping }" }),
      { authorization },
    );
    expect(response.status).toBe(401);
  }
});
