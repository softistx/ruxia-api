import { appMongo } from "../../config/db";
import { directSealer } from "../../config/direct";
import { transcriptSealer } from "../../config/transcripts";
import { CallAssistantCaptionsService } from "../calls/calls.assistant.captions.service";
import { CallAssistantChatService } from "../calls/calls.assistant.chat.service";
import { dismissRoomAssistant } from "../calls/calls.rooms.utils";
import { SpendRecorder } from "../conversations";
import { isEphemeral } from "../social/ephemeral.rules";
import {
  type AfterDirectSend,
  type AfterGroupSend,
  AiAssistService,
  AiRunner,
  AiSettingsService,
  type DirectService,
  type GroupMessagesService,
  GroupPersonasService,
  type GroupsService,
} from "../social/services";
import { type ServiceDeps, statusWarning } from "./deps";
import type { SocialShared, socialFoundation } from "./social-ports.side";

// What answers a message and helps a writer: the group personas, the call
// assistant and the AI helpers. Fills the two send hooks.
export function socialAnswering(
  deps: ServiceDeps,
  shared: SocialShared,
  made: ReturnType<typeof socialFoundation> & {
    direct: DirectService;
    groups: GroupsService;
    groupMessages: GroupMessagesService;
    after: { run: AfterGroupSend };
    afterDirect: { run: AfterDirectSend };
  },
) {
  const { ports, graph, groupPorts, direct, groups, groupMessages } = made;
  const { after, afterDirect } = made;
  const warn = (message: string) => statusWarning("groups", message);
  const recorder = new SpendRecorder(appMongo, warn, deps.now);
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
  return { groupPersonas, aiSettings, aiRunner, aiAssist, assistantCaptions };
}
