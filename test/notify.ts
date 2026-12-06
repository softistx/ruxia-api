import { createNotify } from "@softistx/notify";
import {
  createFakePushSender,
  createInlineDispatcher,
} from "@softistx/notify/testing";
import { createNoticeStore } from "@softistx/notify-mongo";
import { appMongo, databaseOf } from "../src/config/db";
import type { NoticeEvent, NoticePort } from "../src/modules/notifications";
import {
  catalogue,
  createRender,
  type NoticeType,
} from "../src/modules/notifications";

const memberNamesOf = async (ids: readonly string[]) => {
  const found = await appMongo.db.members.findMany({
    filter: { _id: { $in: [...ids] } },
  });
  return found.map((m) => ({ id: m._id, name: m.name }));
};

export const SPEC_ISS = "http://localhost:3100";

// The notices as a spec runs them: the real store (in-memory MongoDB), the
// delivery run inline, and a fake Web Push sender that records what it sent.
// `keys: null` leaves push unavailable, as a deploy without a VAPID file.
export function testNotify(options: { keys?: boolean } = {}) {
  const dispatcher = createInlineDispatcher();
  const push = createFakePushSender({
    keys:
      options.keys === false
        ? null
        : { kid: "spec-key", publicKey: "BSpecPublicKey" },
  });
  const notify = createNotify<NoticeType>({
    catalogue,
    store: createNoticeStore(databaseOf(appMongo)),
    dispatcher,
    render: createRender(memberNamesOf),
    recipients: {
      contact: async ({ sub }) => {
        const member = await appMongo.db.members.findById(sub);
        return member
          ? { locale: member.locale, email: member.email, canReceive: true }
          : null;
      },
    },
    push,
    checkEndpoint: (endpoint) => ({ ok: true, url: new URL(endpoint) }),
  });
  dispatcher.handler = notify.deliver;
  return { notify, push, dispatcher };
}

// A port that keeps the events it was given, for the specs of the modules that
// raise them.
export function recordedNotices(): NoticePort & { events: NoticeEvent[] } {
  const events: NoticeEvent[] = [];
  return {
    events,
    publish: async (event) => {
      events.push(event);
    },
  };
}
