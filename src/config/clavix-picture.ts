import { clavixEnv } from "@softistx/alxia-clavix/env";
import type { ClavixMachine } from "@softistx/alxia-clavix/machine";
import {
  type ClavixPictureHandler,
  clavixPictureHandler,
} from "@softistx/alxia-clavix/picture";
import type { Viewer } from "../auth/viewer";
import type { ClavixProfiles } from "./clavix-profiles";

// Who asks, for `authorize`, which only receives the request: the route
// (src/modules/social/social.pictures.route.ts) notes the viewer here before
// it calls the handler.
export type PictureViewers = WeakMap<Request, Viewer>;

export type AccountPictures = {
  viewers: PictureViewers;
  handler: ClavixPictureHandler;
};

// The picture's URL is read from the live profiles (their cache, which the
// Clavix webhooks clear), so the machine client's `user` answers only it.
export function profilesMachine(
  profiles: Pick<ClavixProfiles, "of">,
): Pick<ClavixMachine, "user"> {
  return {
    async user(by) {
      if (!("id" in by)) return null;
      const profile = (await profiles.of([by.id])).get(by.id);
      // Only `picture` is read by the handler.
      return profile
        ? ({ picture: profile.picture } as Awaited<
            ReturnType<ClavixMachine["user"]>
          >)
        : null;
    },
  };
}

// The shared account-picture handler (`@softistx/alxia-clavix/picture`): the
// image comes from the tenant's issuer origin only; `mayView` is the app's
// visibility rule, a refusal answers 404. The issuer is read at the first
// request, so a spec without Clavix boots.
export function serverAccountPictures(
  profiles: Pick<ClavixProfiles, "of">,
  mayView: (viewer: Viewer, accountId: string) => Promise<boolean>,
  issuer: () => string | undefined = () => clavixEnv({ resource: true }).issuer,
): AccountPictures {
  const viewers: PictureViewers = new WeakMap();
  let handler: ClavixPictureHandler | undefined;
  return {
    viewers,
    handler: (request, accountId) => {
      const origin = issuer();
      if (origin === undefined) {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      handler ??= clavixPictureHandler({
        machine: profilesMachine(profiles),
        issuer: origin,
        authorize: (asked, id) => {
          const viewer = viewers.get(asked);
          return viewer ? mayView(viewer, id) : false;
        },
      });
      return handler(request, accountId);
    },
  };
}
