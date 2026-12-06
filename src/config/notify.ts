import { clavixEnv } from "@softistx/alxia-clavix/env";
import { createNotify, type Notify } from "@softistx/notify";
import {
  createRedisDispatcher,
  type NotifyQueues,
} from "@softistx/notify/redis";
import { createNoticeStore } from "@softistx/notify-mongo";
import {
  checkEndpoint,
  createWebPushSender,
  loadVapidKeyFile,
} from "@softistx/push";
import { displayName } from "../modules/members/members.utils";
import {
  catalogue,
  type NoticeType,
} from "../modules/notifications/notifications.catalogue";
import { createRender } from "../modules/notifications/notifications.render";
import { serverClavixProfiles } from "./clavix-profiles";
import { serverClavixUsers } from "./clavix-users";
import { appMongo, databaseOf } from "./db";
import { env } from "./env";
import { serverQueues } from "./redis";

// The identity issuer the notices are keyed under: Clavix, as the viewers' `sub`.
export const issuer = clavixEnv({ resource: true }).issuer;

// The push services a subscription may name: Chrome and Edge's FCM, Firefox,
// Safari and Windows. Anything else is refused (`invalid-subscription`), so a
// member cannot make the server call an address of their choosing.
export const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "*.push.services.mozilla.com",
  "web.push.apple.com",
  "*.notify.windows.com",
] as const;

// The delivery queues, as @softistx/notify wants them (`config/queues.ts`
// names them `notifyDeliver`, `notifyPush` and `notifyMail`).
export const notifyQueues: NotifyQueues = {
  deliver: serverQueues.notifyDeliver,
  push: serverQueues.notifyPush,
  mail: serverQueues.notifyMail,
};

// The VAPID key ring: `VAPID_KEYS_FILE` (a mounted secret, `push-keys generate`),
// or none, and push is then unavailable while everything else works.
const keyRing =
  env.VAPID_KEYS_FILE === undefined
    ? null
    : await loadVapidKeyFile(env.VAPID_KEYS_FILE);

if (keyRing === null) console.warn("web push off: no VAPID key file");

// One notify service for the process: the notices stored in the app's database
// (the in-app centre), delivered by Redis queues (or this process without
// `REDIS_URL`) to Web Push as the member chose. The mail is the app's own
// 24-hour digest (`notifications.digest.ts`), not one mail per notice, so no
// `mail` is given here.
// Members' names for the notice texts: the same live read as the API's, over
// the shared cache.
const profilesOf = serverClavixProfiles(serverClavixUsers());

export const serverNotify: Notify<NoticeType> = createNotify<NoticeType>({
  catalogue,
  store: createNoticeStore(databaseOf(appMongo)),
  dispatcher: createRedisDispatcher(notifyQueues),
  render: createRender(async (ids) => {
    const found = await appMongo.db.members.findMany({
      filter: { _id: { $in: [...ids] } },
    });
    // Names are Clavix's, read live (cached five minutes), never stored.
    const profiles = await profilesOf.of(found.map((m) => m._id));
    return found.map((m) => ({
      id: m._id,
      name: displayName(profiles.get(m._id), m.email),
    }));
  }),
  recipients: {
    contact: async ({ iss, sub }) => {
      if (iss !== issuer) return null;
      const member = await appMongo.db.members.findById(sub);
      if (!member || member.disabledAt !== null || member.movedTo) return null;
      return {
        locale: member.locale,
        email: member.email,
        canReceive: true,
      };
    },
  },
  ...(keyRing === null
    ? {}
    : {
        push: { sender: await createWebPushSender({ keyRing }), keys: keyRing },
      }),
  checkEndpoint: (endpoint) =>
    checkEndpoint(endpoint, { allowedHosts: PUSH_HOSTS }),
});
