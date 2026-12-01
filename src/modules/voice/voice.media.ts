import {
  defineMediaKind,
  type MediaKey,
  MediaRefusal,
  type MediaUploaded,
  mediaObjectKey,
} from "@softistx/alxia-media";
import type { Viewer } from "../../auth/viewer";
import type { Throttle } from "../../limits/throttle";
import { uploadThrottle } from "../../limits/uploads";
import type { VoiceClips } from "./voice.clips.service";
import { CLIP_MAX_BYTES, clipTypes, MAX_CLIPS } from "./voice.rules";

// The name of the kind: the URL segment (`/media/voice-clips/<key>`) and the
// bucket's folder.
export const voiceClipsKindName = "voice-clips";

// Where a clip lives in the bucket.
export const clipPlace = (key: MediaKey | string) => ({
  key: mediaObjectKey(voiceClipsKindName, key as MediaKey),
});

// What the kind's callbacks read: the base's viewer (src/http/context.ts).
export type MediaViewer = { viewer: Viewer | null };

export type ClipPorts = {
  clips: Pick<VoiceClips, "mayRead" | "count" | "sweep">;
  throttle: Pick<Throttle, "uploads">;
};

// The recordings a member sends to be transcribed (spec 4.13): a browser's or
// a phone's audio, up to 10 MiB, kept as sent (`sniff: 'known'`: WebM, Ogg, MP3
// and WAV are checked against their first bytes, the others are taken as
// declared). Read by the uploader alone; `transcribe` removes the clip.
export function voiceClipKind(ports: ClipPorts) {
  return defineMediaKind<MediaViewer>({
    name: voiceClipsKindName,
    accept: [...clipTypes],
    sniff: "known",
    maxBytes: CLIP_MAX_BYTES,
    authorizeWrite: ({ viewer }) =>
      viewer === null ? { code: "unauthenticated" } : viewer.role !== null,
    authorizeRead: ({ viewer }, key: MediaKey) =>
      viewer !== null &&
      viewer.role !== null &&
      ports.clips.mayRead(viewer.id, key),
    throttle: uploadThrottle(ports.throttle),
    quota: async ({ viewer }) => {
      if (viewer === null) return true;
      // The quota runs before the upload: the stale clips go first, or a
      // member who holds a full set of them could never record again.
      await ports.clips.sweep(viewer.id);
      if ((await ports.clips.count(viewer.id)) < MAX_CLIPS) return true;
      return { code: "quota_exceeded", status: 402 };
    },
    cacheControl: "private, no-cache",
  });
}

// What a clip upload does once stored: sweeps the member's stale clips, then
// remembers the file as theirs, so `transcribe` can read it and nobody else
// can. The answer is the key `transcribe` takes, never a URL.
export async function clipUploaded(
  ports: { clips: Pick<VoiceClips, "record" | "sweep" | "count" | "forget"> },
  upload: MediaUploaded,
  { viewer }: MediaViewer,
) {
  if (viewer === null) throw new Error("an upload needs a viewer");
  await ports.clips.sweep(viewer.id);
  await ports.clips.record(viewer.id, {
    key: upload.key,
    mime: upload.contentType,
    bytes: upload.size,
  });
  // Two uploads can pass the quota's check together: counted again after the
  // record, and the one over is refused (the routes remove its file).
  if ((await ports.clips.count(viewer.id)) > MAX_CLIPS) {
    await ports.clips.forget(viewer.id, upload.key);
    throw new MediaRefusal("quota_exceeded", { status: 402 });
  }
  return {
    key: upload.key,
    contentType: upload.contentType,
    size: upload.size,
  };
}
