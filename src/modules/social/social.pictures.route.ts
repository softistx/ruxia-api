import { CLAVIX_PICTURE_PATH } from "@softistx/alxia-clavix/picture";
import type { AccountPictures } from "../../config/clavix-picture";
import type { Base } from "../../http/context";

// `GET /media/accounts/:accountId/picture?v=<pictureVersion>`: a member's
// Clavix picture from the API's own origin, through the shared Clavix handler
// (`clavixPictureHandler`), beside /graphql and /media. The viewer is the base's;
// `authorize` (`PictureAccess`) answers who may see whom, a refusal and a
// request without a viewer are 404 like a missing picture. The handler answers
// 200, 304, 404, 405 or 503; it keeps no copy.
export function accountPictureRoute(pictures: AccountPictures) {
  return (app: Base) =>
    app.get(
      CLAVIX_PICTURE_PATH,
      ({ request, params, viewer }) => {
        if (viewer) pictures.viewers.set(request, viewer);
        return pictures.handler(request, params.accountId);
      },
      ({ reply }) => reply(404, { error: "not_found" }),
    );
}
