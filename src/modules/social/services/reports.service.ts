import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import {
  decisionFits,
  decisionStatus,
  REPORTS_PAGE,
  type ReportDecision,
  type ReportReason,
  type ReportStatus,
} from "../cercles.rules";
import {
  EXCERPT_MAX,
  type ReportPageView,
  type ReportView,
} from "../cercles.utils";
import { concealed, hasOpened, isLive } from "../ephemeral.rules";
import type { GroupPorts } from "../groups.integrity";
import type { DirectMessageDocument, ReportDocument } from "../models";
import {
  alreadyReported,
  invalidDecision,
  limitedSocial,
  messageNotFound,
  notFound,
  self,
} from "../social.errors";
import type { CerclesService } from "./cercles.service";
import type { GroupsService } from "./groups.service";

const objectId = (id: string) =>
  ObjectId.isValid(id) && id.length === 24 ? new ObjectId(id) : null;

type Reason = { reason: ReportReason; note?: string | null | undefined };

// Reports of a message, a member or a Cercle, for one request. A member
// reports what they can see (the resolver ran the member guard); an
// administrator reads the queue and decides (the resolver ran the admin
// guard). A reported message keeps a snapshot of its text, sealed under the
// report's id: the one place an administrator reads a message, and only what
// was reported.
export class ReportsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly groups: GroupsService,
    private readonly cercles: CerclesService,
    private readonly ports: Pick<
      GroupPorts,
      "seal" | "unseal" | "events" | "notices" | "now" | "limit" | "names"
    >,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  private async open(input: {
    kind: ReportDocument["kind"];
    targetId: string;
    subjectId: string | null;
    cercleId: string | null;
    snapshot?: (reportId: string) => ReportDocument["snapshot"];
    reason: Reason;
  }) {
    const me = this.actor;
    await limitedSocial(this.ports.limit(me));
    const dup = await this.mongo.db.reports.count({
      reporterId: me,
      kind: input.kind,
      targetId: input.targetId,
      status: "OPEN",
    });
    if (dup > 0) throw alreadyReported();
    const _id = new ObjectId();
    await this.mongo.as(me).db.reports.create({
      _id,
      kind: input.kind,
      reporterId: me,
      targetId: input.targetId,
      subjectId: input.subjectId,
      cercleId: input.cercleId,
      reason: input.reason.reason,
      note: (input.reason.note ?? "").trim(),
      snapshot: input.snapshot?.(String(_id)) ?? null,
    });
    return true;
  }

  // Reports a message of a conversation, a group or a channel the viewer is
  // in (never their own).
  async reportMessage(messageId: string, reason: Reason) {
    const me = this.actor;
    const oid = objectId(messageId);
    const message = oid
      ? await this.mongo.db.directMessages.findById(oid)
      : undefined;
    if (!message || message.deletedAt !== null) throw messageNotFound();
    const cercleId = await this.accessOf(message);
    if (message.senderId === me) throw self();
    // An expired or unopened view-once message is never snapshotted.
    if (!isLive(message, this.ports.now())) throw messageNotFound();
    if (concealed(message, me) && !hasOpened(message, me))
      throw messageNotFound();
    const text =
      this.ports.unseal(String(message._id), message.body) ||
      (message.transcript
        ? this.ports.unseal(`${String(message._id)}:t`, message.transcript)
        : null) ||
      "";
    return this.open({
      kind: "MESSAGE",
      targetId: String(message._id),
      subjectId: message.senderId,
      cercleId,
      reason,
      snapshot: (reportId) => ({
        conversationId: message.conversationId,
        sentAt: message.createdAt,
        sealedText: this.ports.seal(reportId, text),
        voice: message.kind === "VOICE",
      }),
    });
  }

  // The Cercle id of the conversation the message is in (null for a direct
  // conversation or a group), after proving the viewer is in it.
  private async accessOf(message: DirectMessageDocument) {
    const direct = await this.mongo.db.directConversations.findById(
      message.conversationId,
    );
    if (direct) {
      if (!direct.memberIds.includes(this.actor)) throw messageNotFound();
      return null;
    }
    try {
      const group = await this.groups.require(message.conversationId);
      return group.cercleId;
    } catch {
      throw messageNotFound();
    }
  }

  // Reports a member, for what they did in a Cercle the two are in (or in
  // general, with no Cercle named).
  async reportMember(
    memberId: string,
    cercleId: string | null | undefined,
    reason: Reason,
  ) {
    const me = this.actor;
    if (memberId === me) throw self();
    const [found] = await this.ports.names([memberId]);
    if (!found?.name) throw notFound();
    if (cercleId) {
      const cercle = await this.cercles.require(cercleId);
      if (!cercle.members.some((m) => m.memberId === memberId)) {
        throw notFound();
      }
    }
    return this.open({
      kind: "MEMBER",
      targetId: memberId,
      subjectId: memberId,
      cercleId: cercleId ?? null,
      reason,
    });
  }

  // Reports a Cercle the viewer is in, or one the Explorer shows.
  async reportCercle(cercleId: string, reason: Reason) {
    const me = this.actor;
    const cercle = await this.mongo.db.cercles.findById(cercleId);
    if (!cercle || cercle.closedAt !== null) throw notFound();
    const member = cercle.members.some((m) => m.memberId === me);
    if (!member && cercle.visibility !== "PUBLIC") throw notFound();
    if (cercle.adultsOnly && !(await this.adult(me))) throw notFound();
    return this.open({
      kind: "CERCLE",
      targetId: cercleId,
      subjectId: null,
      cercleId,
      reason,
    });
  }

  private async adult(id: string) {
    const found = await this.mongo.db.members.findById(id);
    return found?.adultConfirmedAt != null;
  }

  // ---- the administrators' queue

  // A page of reports, the newest first.
  async list(
    status: ReportStatus | null | undefined,
    first: number | null | undefined,
    after: string | null | undefined,
  ): Promise<ReportPageView> {
    const size = Math.min(Math.max(first ?? REPORTS_PAGE, 1), REPORTS_PAGE);
    const cursor = after ? objectId(after) : null;
    const found = await this.mongo.db.reports.findMany({
      filter: {
        ...(status ? { status } : {}),
        ...(cursor ? { _id: { $lt: cursor } } : {}),
      } as never,
      sort: { _id: -1 },
      limit: size + 1,
    });
    const page = found.slice(0, size);
    return {
      nodes: await this.views(page),
      nextCursor: found.length > size ? String(page.at(-1)?._id ?? "") : null,
    };
  }

  private async views(
    reports: readonly ReportDocument[],
  ): Promise<ReportView[]> {
    const ids = [
      ...new Set(
        reports.flatMap((r) => [
          r.reporterId,
          ...(r.subjectId ? [r.subjectId] : []),
        ]),
      ),
    ];
    const names = new Map(
      (await this.ports.names(ids)).map((n) => [n.id, n.name]),
    );
    const cercleIds = [
      ...new Set(reports.flatMap((r) => (r.cercleId ? [r.cercleId] : []))),
    ];
    const cercles = new Map(
      (
        await this.mongo.db.cercles.findMany({
          filter: { _id: { $in: cercleIds } },
          limit: 100,
        })
      ).map((c) => [c._id, c.name]),
    );
    return reports.map((r) => {
      const text =
        r.snapshot === null
          ? null
          : this.ports.unseal(String(r._id), r.snapshot.sealedText);
      return {
        id: String(r._id),
        kind: r.kind,
        reason: r.reason,
        note: r.note,
        status: r.status,
        createdAt: r.createdAt,
        reporter: { id: r.reporterId, name: names.get(r.reporterId) ?? "" },
        subject: r.subjectId
          ? { id: r.subjectId, name: names.get(r.subjectId) ?? "" }
          : null,
        cercle: r.cercleId
          ? { id: r.cercleId, name: cercles.get(r.cercleId) ?? "" }
          : null,
        excerpt:
          r.status === "OPEN" && text !== null
            ? text.slice(0, EXCERPT_MAX)
            : null,
        decidedAt: r.decidedAt,
        decisionNote: r.decisionNote,
      };
    });
  }

  // Decides an open report. What the decision does: nothing (dismiss), blanks
  // the message, closes the Cercle, or suspends the reported member from it.
  // The reporter is told; the open reports of the same target follow.
  async decide(id: string, decision: ReportDecision, note?: string | null) {
    const oid = objectId(id);
    const report = oid ? await this.mongo.db.reports.findById(oid) : undefined;
    if (!report) throw notFound();
    if (report.status !== "OPEN" || !decisionFits(decision, report)) {
      throw invalidDecision();
    }
    if (decision === "REMOVE_CONTENT")
      await this.removeMessage(report.targetId);
    if (decision === "CLOSE_CERCLE" && report.cercleId) {
      await this.cercles.close(report.cercleId);
    }
    if (decision === "SUSPEND" && report.cercleId && report.subjectId) {
      if (!(await this.cercles.suspend(report.cercleId, report.subjectId))) {
        throw invalidDecision();
      }
    }
    const status = decisionStatus[decision];
    const now = this.ports.now();
    await this.mongo.db.reports.raw.updateMany(
      { kind: report.kind, targetId: report.targetId, status: "OPEN" },
      {
        $set: {
          status,
          decidedBy: this.actor,
          decidedAt: now,
          updatedAt: now,
          decisionNote: (note ?? "").trim(),
        },
      } as never,
    );
    await this.ports.notices.publish({
      type: "report-decided",
      to: report.reporterId,
      from: this.actor,
      reportId: String(report._id),
    });
    const [done] = await this.mongo.db.reports.findMany({
      filter: { _id: report._id },
      limit: 1,
    });
    const [view] = await this.views(done ? [done] : []);
    if (!view) throw notFound();
    return view;
  }

  // Blanks a reported message as its sender or a moderator would, and tells
  // the people of its conversation.
  private async removeMessage(messageId: string) {
    const oid = objectId(messageId);
    const message = oid
      ? await this.mongo.db.directMessages.findById(oid)
      : undefined;
    if (!message) throw invalidDecision();
    await this.mongo.db.directMessages.raw.updateOne({ _id: message._id }, {
      $set: {
        body: "",
        transcript: null,
        voiceKey: null,
        pinned: false,
        reactions: [],
        mentions: [],
        deletedAt: this.ports.now(),
      },
    } as never);
    const group = await this.groups.load(message.conversationId);
    const direct = group
      ? null
      : await this.mongo.db.directConversations.findById(
          message.conversationId,
        );
    const to = group?.members.map((m) => m.memberId) ?? direct?.memberIds ?? [];
    for (const memberId of to) {
      await this.ports.events.publish(memberId, {
        type: "message",
        conversationId: message.conversationId,
        messageId: String(message._id),
        change: "deleted",
        memberId: this.actor,
      });
    }
  }
}
