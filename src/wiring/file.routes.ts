import type { MediaBucket } from "@softistx/alxia-media";
import type { SuperAdmins } from "../auth/access";
import { appMongo } from "../config/db";
import type { Base } from "../http/context";
import type { Throttle } from "../limits/throttle";
import { AttachmentFiles } from "../modules/attachments";
import { ExportFiles } from "../modules/conversations";
import { appMedia } from "../modules/media";
import { AvatarsService } from "../modules/personas";
import { DocumentFiles, type IndexQueue } from "../modules/projects";
import { avatarMaturity } from "../modules/services";
import { accountPictureRoute } from "../modules/social";
import { clipsOf, speechRoute } from "../modules/voice";
import type { AppPorts } from "./ports";
import type { ServicesOf } from "./services";

// The routes beside /graphql that serve bytes: the members' pictures, the
// speech and the files.
export function fileRoutes(app: Base, ports: AppPorts, servicesOf: ServicesOf) {
  const { accountPictures, throttle, media, indexQueue, now, superAdmins } =
    ports;
  return (
    app
      // The members' Clavix pictures, beside /media: its own path, read live.
      .plugin(accountPictureRoute(accountPictures))
      // The audio of a message read aloud, beside /graphql too.
      .plugin(
        speechRoute(
          (viewer, request, ip) => servicesOf(viewer, request, ip).speech,
        ),
      )
      // The files, beside /graphql (the persona avatars and the exports of
      // conversations): the viewer is resolved above, the kinds' callbacks
      // read it. Mounted before the body limit, which is /graphql's.
      .plugin(filesOf(throttle, media, indexQueue, now, superAdmins))
  );
}

// The files beside /graphql: the persona avatars, the conversation exports, the
// attachments and the project documents.
function filesOf(
  throttle: Throttle,
  media: MediaBucket,
  indexQueue: IndexQueue,
  now: () => Date,
  superAdmins: SuperAdmins,
) {
  return appMedia(
    {
      avatars: new AvatarsService(
        appMongo,
        avatarMaturity(appMongo, superAdmins),
      ),
      exports: new ExportFiles(appMongo),
      attachments: new AttachmentFiles(appMongo),
      documents: new DocumentFiles(appMongo, indexQueue, (message) =>
        console.warn(message),
      ),
      clips: clipsOf(media, (message) => console.warn(message), now),
      warn: (message) => console.warn(message),
      throttle,
    },
    media,
  );
}
