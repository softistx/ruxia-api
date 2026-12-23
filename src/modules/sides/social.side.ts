import { appMongo } from "../../config/db";
import { directSealer } from "../../config/direct";
import { transcriptSealer } from "../../config/transcripts";
import type { Throttle } from "../../limits/throttle";
import type { BudgetsService } from "../budgets";
import { CallAssistantCaptionsService } from "../calls/calls.assistant.captions.service";
import { CallAssistantChatService } from "../calls/calls.assistant.chat.service";
import { dismissRoomAssistant } from "../calls/calls.rooms.utils";
import { SpendRecorder } from "../conversations";
import type { MembersService } from "../members";
import type { ModelsService } from "../models";
import type { NoticePort } from "../notifications";
import { isEphemeral } from "../social/ephemeral.rules";
import { MessageIndex } from "../social/search.index";
import {
  type AfterDirectSend,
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
  PollsService,
  PresenceService,
  ProfilesService,
  ReportsService,
  ScheduledService,
  SearchService,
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
  const directPorts = {
    search: new MessageIndex(appMongo),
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
  // The call assistant is made after the services it answers through, and
  // fills this hook and the groups' one.
  const afterDirect: { run: AfterDirectSend } = { run: () => undefined };
  const direct = new DirectService(
    appMongo,
    graph,
    presence,
    directPorts,
    afterDirect,
    deps.viewer,
  );
  const groupPorts = {
    ...directPorts,
    names: ports.names,
    limit: ports.limit,
    // Who may enter an 18+ space: a super admin who confirmed being an adult.
    adults: async (ids: readonly string[]) =>
      new Set(
        (
          await appMongo.db.members.findMany({
            filter: {
              _id: { $in: ids.filter(deps.superAdmins) },
              adultConfirmedAt: { $ne: null },
            },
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
  const answering = {
    models: {
      requireAvailable: (id: string) =>
        shared.modelCatalogue.requireAvailable(id),
      firstFiltered: () => shared.modelCatalogue.firstFiltered(),
    },
    adapters: deps.adapters,
    spend: recorder.record.bind(recorder),
    withinBudget: (memberId: string, provider: string) =>
      shared.budgets.withinBudget(memberId, provider),
    warn,
  };
  const groupPersonas = new GroupPersonasService(
    appMongo,
    groups,
    groupMessages,
    groupPorts,
    {
      ...answering,
      dismissCallAssistant: (groupId, personaId) =>
        dismissRoomAssistant(
          {
            mongo: appMongo,
            events: deps.directEvents,
            now: deps.now,
            transcriber: deps.wavix.transcriber,
          },
          groupId,
          personaId,
        ),
    },
    deps.viewer,
  );
  const aiSettings = new AiSettingsService(appMongo, deps.viewer);
  const assistantChat = new CallAssistantChatService({
    mongo: appMongo,
    answering: { ...groupPorts, ...answering },
    seal: directSealer.seal,
    background: deps.auth.background,
    optedOut: (ids) => aiSettings.optedOut(ids),
    groups,
    groupMessages,
    direct,
  });
  const assistantCaptions = new CallAssistantCaptionsService({
    mongo: appMongo,
    chat: assistantChat,
    names: ports.names,
    unsealLine: transcriptSealer.unseal,
    groups,
    groupMessages,
    direct,
  });
  // A persona the message called as the call's assistant answers once.
  after.run = (group, message) =>
    deps.auth.background.run("group reactions", async () => {
      const called = await assistantChat
        .inGroup(group, message)
        .catch(() => null);
      groupPersonas.react(group, message, called);
    });
  afterDirect.run = (conversation, message) =>
    deps.auth.background.run("direct reactions", () =>
      assistantChat.inDirect(conversation, message),
    );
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
      // Ephemeral messages (a timer or view-once) stay out of every AI helper.
      excluded: (message) => isEphemeral(message),
    },
    deps.viewer,
  );
  const polls = new PollsService(
    appMongo,
    graph,
    groups,
    direct,
    groupMessages,
    { events: deps.directEvents, now: deps.now },
    deps.viewer,
  );
  const scheduled = new ScheduledService(
    appMongo,
    groups,
    direct,
    groupMessages,
    { seal: directSealer.seal, unseal: directSealer.unseal, now: deps.now },
    deps.viewer,
  );
  const search = new SearchService(
    appMongo,
    graph,
    cercles,
    {
      unseal: directSealer.unseal,
      names: ports.names,
      adults: groupPorts.adults,
      now: deps.now,
    },
    deps.viewer,
  );
  return {
    direct,
    polls,
    scheduled,
    search,
    clips,
    groups,
    cercles,
    reports,
    groupMessages,
    groupPersonas,
    aiSettings,
    aiAssist,
    aiRunner,
    presence,
    assistantCaptions,
    directEvents: deps.directEvents,
    graph,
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
