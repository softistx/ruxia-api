import {
  defineMediaKind,
  type MediaKey,
  type MediaUploaded,
  mediaObjectKey,
} from "@softistx/alxia-media";
import { withImageRendition } from "@softistx/alxia-media/image";
import type { Viewer } from "../../auth/viewer";
import type { Throttle } from "../../limits/throttle";
import { uploadThrottle } from "../../limits/uploads";
import { isPlayMode } from "../../shared/play";
import type { AvatarsService } from "./services/avatars.service";

// The name of the kind: the URL segment (`/media/persona-avatars/<key>/256`) the UI
// builds from a persona's `avatarKey`, and the bucket's folder.
export const personaAvatarName = "persona-avatars";

// The sizes one upload is stored as (the kind's renditions): the bucket holds
// no other object for a key, so removing a file removes these.
export const avatarSizes = ["256", "64", "full"] as const;

// Where each stored object of an avatar file lives in the bucket: the one place
// that spells it, for the sweep.
export const avatarPlaces = (key: MediaKey | string) =>
  avatarSizes.map((size) => ({
    key: mediaObjectKey(personaAvatarName, key as MediaKey, size),
  }));

// What the kind's callbacks read: the base's viewer (src/http/context.ts).
export type MediaViewer = { viewer: Viewer | null };

// The right to read a key (`AvatarsService.mayRead`) and the upload count the
// kind throttles on: ports the app passes, never defaulted.
export type PersonaAvatarPorts = {
  avatars: Pick<AvatarsService, "mayRead" | "count">;
  throttle: Pick<Throttle, "uploads">;
};

// How many avatar files a member may have uploaded, kept ones included: files
// are never deleted by a request (the sweep removes the unlinked ones, see
// `PersonaAvatarsPurge`), so the quota bounds the storage.
export const avatarQuota = 200;

// The one kind of file this module serves: a persona's avatar, a picture
// the member uploads, then links with `createPersona` / `updatePersona` or
// adds to a gallery (`addPersonaGalleryItems`).
// Authorization is per kind: any member uploads (counted per account), and a
// read is decided per key from the records that carry it. PRIVATE files are
// never public, and there is no DELETE route: the daily sweep removes a file nothing carries
// (see CONTEXT.md).
export function avatarKind(ports: PersonaAvatarPorts) {
  return defineMediaKind<MediaViewer>({
    name: personaAvatarName,
    accept: ["image/png", "image/jpeg", "image/webp"],
    maxBytes: 10 * 1024 * 1024,
    authorizeWrite: ({ viewer }) =>
      viewer === null ? { code: "unauthenticated" } : viewer.role !== null,
    authorizeRead: ({ viewer, request }, key: MediaKey) =>
      viewer !== null && viewer.role !== null
        ? ports.avatars.mayRead(viewer.id, key, isPlayMode(request))
        : false,
    throttle: uploadThrottle(ports.throttle),
    // A picture is re-encoded into WebP squares of 256 and 64 pixels and the
    // whole picture (`full`, at most 1600 px on its longer side, for the
    // gallery) and the upload itself is never stored, so its EXIF and GPS data
    // never reach the bucket (`GET /media/persona-avatars/<key>` is a 404, the
    // sizes are served). One key can be an avatar, a cover, a background or a
    // gallery picture, with no copy.
    keepOriginal: false,
    ...withImageRendition({
      sizes: [256, 64],
      full: { fit: "inside", maxSide: 1600 },
      format: "webp",
      quality: 85,
      minSide: 64,
      enlarge: false,
    }),
    quota: async ({ viewer }) => {
      if (viewer === null) return true;
      if ((await ports.avatars.count(viewer.id)) < avatarQuota) return true;
      return { code: "quota_exceeded", status: 402 };
    },
    // The kind is read per key: the browser revalidates, so a lost right is
    // not served from a year-long cache.
    cacheControl: "private, no-cache",
  });
}

// What an avatar upload does once stored: remembers it as its uploader's
// (`AvatarsService`), so a persona write can link the key and nobody else can
// before it does. A throw makes the routes remove what they just stored, so
// no file is left that nobody can claim. For the one `/media` mount
// (src/modules/media.ts), which calls it for this kind's uploads only.
export function avatarUploaded(
  ports: Pick<AvatarsService, "record">,
  upload: MediaUploaded,
  { viewer }: MediaViewer,
) {
  if (viewer === null) throw new Error("an upload needs a viewer");
  return ports.record(viewer.id, upload.key).then(
    () => ({
      key: upload.key,
      contentType: upload.contentType,
      size: upload.size,
    }),
    (error: unknown) => {
      console.warn("persona avatar not recorded, its file is removed");
      throw error;
    },
  );
}
