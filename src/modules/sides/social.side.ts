import { appMongo } from "../../config/db";
import { directSealer } from "../../config/direct";
import type { Throttle } from "../../limits/throttle";
import type { BudgetsService } from "../budgets";
import { SpendRecorder } from "../conversations";
import type { MembersService } from "../members";
import type { ModelsService } from "../models";
import type { NoticePort } from "../notifications";
import {
  type AfterGroupSend,
  AiAssistService,
  AiRunner,
  AiSettingsService,
  BlocksService,
  CerclesService,
  DirectService,
  FriendLinksService,
  FriendsService,
  GroupMessagesService,
  GroupPersonasService,
  GroupsService,
  PresenceService,
  ProfilesService,
  ReportsService,
  SocialGraph,
} from "../social/services";
import { clipsOf, speechToText } from "../voice";
import { type ServiceDeps, statusWarning } from "./deps";

// The profiles, friends, blocks and friend links.
export function socialSide(
  deps: ServiceDeps,
  shared: {
    members: MembersService;
    throttle: Throttle;
    notices: NoticePort;
    modelCatalogue: ModelsService;
    budgets: BudgetsService;
    cercleQuota: () => Promise<number>;
  },
) {
  const ports = {
    names: (ids: readonly string[]) => shared.members.namesOf(ids),
    pictures: (ids: readonly string[]) => shared.members.picturesOf(ids),
    limit: (viewerId: string) => shared.throttle.social(viewerId),
    notices: shared.notices,
    now: deps.now,
  };
  const graph = new SocialGraph(appMongo, ports);
  const friends = new FriendsService(appMongo, graph, ports, deps.viewer);
  const presence = new PresenceService(
    appMongo,
    { now: deps.now, events: deps.directEvents },
    deps.viewer,
  );
  const clips = clipsOf(
    deps.media,
    (message) => statusWarning("voice", message),
    deps.now,
  );
  const speech = speechToText({
    clips,
    voice: deps.voice,
    throttle: shared.throttle,
    viewer: deps.viewer,
    signal: deps.request.signal,
  });
  const direct = new DirectService(
    appMongo,
    graph,
    presence,
    {
      seal: directSealer.seal,
      unseal: directSealer.unseal,
      events: deps.directEvents,
      voice: {
        read: (ownerId, key) => clips.read(ownerId, key),
        adopt: (ownerId, key, conversationId) =>
          clips.adopt(ownerId, key, conversationId),
        release: (ownerId, key) => clips.release(ownerId, key),
        // No speech server, or no words heard: the clip is sent without text.
        transcribe: async (audio) =>
          speech.transcribeAudio(audio).then(
            (heard) => heard.text,
            () => null,
          ),
      },
      notices: shared.notices,
      now: deps.now,
    },
    deps.viewer,
  );
  const directPorts = {
    seal: directSealer.seal,
    unseal: directSealer.unseal,
    events: deps.directEvents,
    voice: {
      read: (ownerId: string, key: string) => clips.read(ownerId, key),
      adopt: (ownerId: string, key: string, conversationId: string) =>
        clips.adopt(ownerId, key, conversationId),
      release: (ownerId: string, key: string) => clips.release(ownerId, key),
      transcribe: async (audio: { bytes: Uint8Array; type: string }) =>
        speech.transcribeAudio(audio).then(
          (heard) => heard.text,
          () => null,
        ),
    },
    notices: shared.notices,
    now: deps.now,
  };
  const groupPorts = {
    ...directPorts,
    names: ports.names,
    limit: ports.limit,
    adults: async (ids: readonly string[]) =>
      new Set(
        (
          await appMongo.db.members.findMany({
            filter: { _id: { $in: [...ids] }, adultConfirmedAt: { $ne: null } },
          })
        ).map((m) => m._id),
      ),
    background: deps.auth.background,
  };
  const warn = (message: string) => statusWarning("groups", message);
  const recorder = new SpendRecorder(appMongo, warn, deps.now);
  const groups = new GroupsService(appMongo, graph, groupPorts, deps.viewer);
  const cercles = new CerclesService(
    appMongo,
    graph,
    { ...groupPorts, quota: shared.cercleQuota },
    deps.viewer,
  );
  const reports = new ReportsService(
    appMongo,
    groups,
    cercles,
    groupPorts,
    deps.viewer,
  );
  // The persona service is made after the messages service it reacts to, and
  // fills this hook.
  const after: { run: AfterGroupSend } = { run: () => undefined };
  const groupMessages = new GroupMessagesService(
    appMongo,
    groups,
    groupPorts,
    after,
    deps.viewer,
  );
  const groupPersonas = new GroupPersonasService(
    appMongo,
    groups,
    groupMessages,
    groupPorts,
    {
      models: {
        requireAvailable: (id) => shared.modelCatalogue.requireAvailable(id),
        firstFiltered: () => shared.modelCatalogue.firstFiltered(),
      },
      adapters: deps.adapters,
      spend: (ownerId, model, usage) => recorder.record(ownerId, model, usage),
      withinBudget: (memberId, provider) =>
        shared.budgets.withinBudget(memberId, provider),
      warn,
    },
    deps.viewer,
  );
  after.run = (group, message) => groupPersonas.react(group, message);
  const aiSettings = new AiSettingsService(appMongo, deps.viewer);
  const aiRunner = new AiRunner({
    models: {
      candidates: () => shared.modelCatalogue.assistCandidates(),
      requireAvailable: (id) => shared.modelCatalogue.requireAvailable(id),
    },
    adapters: deps.adapters,
    spend: (ownerId, model, usage) => recorder.record(ownerId, model, usage),
    withinBudget: (memberId, provider) =>
      shared.budgets.withinBudget(memberId, provider),
    warn: (message) => statusWarning("ai-assist", message),
  });
  const aiAssist = new AiAssistService(
    appMongo,
    groups,
    graph,
    aiSettings,
    aiRunner,
    {
      seal: directSealer.seal,
      unseal: directSealer.unseal,
      names: ports.names,
      now: deps.now,
      // Temporary: ephemeral messages are kept out of the AI helpers here once
      // they exist.
      excluded: () => false,
    },
    deps.viewer,
  );
  return {
    direct,
    groups,
    cercles,
    reports,
    groupMessages,
    groupPersonas,
    aiSettings,
    aiAssist,
    presence,
    directEvents: deps.directEvents,
    profiles: new ProfilesService(appMongo, graph, ports, deps.viewer),
    friends,
    blocks: new BlocksService(appMongo, graph, ports, deps.viewer),
    friendLinks: new FriendLinksService(
      appMongo,
      graph,
      ports,
      (otherId, memberId) => friends.befriend(otherId, memberId),
      deps.viewer,
    ),
    socialPorts: ports,
  };
}
