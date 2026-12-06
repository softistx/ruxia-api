import { appMongo, databaseOf } from "../../config/db";
import { NoticePublisher, NotificationsService } from "../notifications";
import type { ServiceDeps } from "./deps";

// The notices: the member's own centre and preferences, and the publisher the
// social module raises its events through (it never throws).
export function notificationsSide(deps: ServiceDeps) {
  const ports = {
    iss: deps.noticeIss,
    now: deps.now,
    log: (message: string) => console.warn(message),
  };
  const notices = new NoticePublisher(
    {
      notify: deps.notify,
      mongo: appMongo,
      db: databaseOf(appMongo),
    },
    ports,
  );
  return {
    notices,
    notifications: new NotificationsService(deps.notify, ports, deps.viewer),
  };
}
