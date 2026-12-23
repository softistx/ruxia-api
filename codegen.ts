import type { CodegenConfig } from "@graphql-codegen/cli";
import {
  clientCodegenScalars,
  codegenScalars,
} from "@softistx/graphql-scalars";

// `bun run generate` writes, from every src/**/*.graphqls and the SDL of
// @softistx/graphql-scalars and @constraint (generated/graphql/):
// - src/generated/graphql/resolvers.ts: the schema's types and `Resolvers`,
//   whose context is the app's own (`Context`, src/http/context.ts). A module maps
//   a type to the document its model stores with `mappers`.
// - src/generated/graphql/zod.ts: the Zod schemas of the inputs.
// - test/generated/graphql/: `graphql()`, which types each operation written
//   in a test/**/*.spec.ts, its variables and its result.
const schema = ["src/**/*.graphqls", "generated/graphql/**/*.graphqls"];

// `ignoreNoDocuments`: the image's build context has no spec file
// (.dockerignore), so the client has no operation to type there.
const config: CodegenConfig = {
  schema,
  ignoreNoDocuments: true,
  generates: {
    "src/generated/graphql/resolvers.ts": {
      plugins: ["typescript", "typescript-resolvers"],
      config: {
        contextType: "@/http/context#Context",
        scalars: codegenScalars,
        useTypeImports: true,
        useIndexSignature: true,
        // Enums as unions of their values: what the models store.
        enumsAsTypes: true,
        // A module maps a GraphQL type to the document it is read from:
        // `Subject: "@/modules/catalog#SubjectDocument"`.
        // The role enum resolves to the stored role names (src/auth/access.ts).
        enumValues: { Role: { ADMIN: "admin", MEMBER: "member" } },
        mappers: {
          AuditEntry: "@/modules/admin#AuditEntryView",
          Viewer: "@/auth/viewer#ViewerModel",
          Member: "@/modules/members#MemberDocument",
          Persona: "@/modules/personas/models#PersonaDocument",
          Project: "@/modules/projects/models#ProjectRecord",
          ProjectDocument: "@/modules/projects/models#FileRecord",
          Conversation: "@/modules/conversations/models#ConversationDocument",
          Message: "@/modules/conversations/models#MessageDocument",
          Artifact: "@/modules/artifacts/artifacts.model#ArtifactDocument",
          MemoryItem: "@/modules/memory/memory.model#MemoryItemDocument",
          Skill: "@/modules/skills/skills.model#SkillDocument",
          StudioDraft: "@/modules/studio/studio.model#StudioDraftDocument",
          MessageTemplate:
            "@/modules/templates/templates.model#MessageTemplateDocument",
          McpServer:
            "@/modules/mcp-servers/mcp-servers.model#McpServerDocument",
          ProposedAction:
            "@/modules/conversations/models#ProposedActionDocument",
          Attachment: "@/modules/attachments#AttachmentDocument",
          Call: "@/modules/calls/calls.model#CallDocument",
          CallRoom: "@/modules/calls/calls.rooms.model#CallRoomDocument",
          CallSummary: "@/modules/social#CallSummaryView",
          IntegrationCall:
            "@/modules/integration/integration.calls.model#IntegrationCallDocument",
          IntegrationCallParticipant:
            "@/modules/integration/integration.calls.model#IntegrationCallParticipantDocument",
          IntegrationCallMessage:
            "@/modules/integration/integration.calls.chat.model#IntegrationCallMessageDocument",
          IntegrationConversation:
            "@/modules/integration/integration.messages.model#IntegrationConversationDocument",
          IntegrationMessage:
            "@/modules/integration/integration.messages.model#IntegrationMessageDocument",
          IntegrationApp:
            "@/modules/integration/integration.model#IntegrationAppDocument",
          IntegrationKey:
            "@/modules/integration/integration.model#IntegrationKeyDocument",
          IntegrationWebhookDelivery:
            "@/modules/integration/integration.webhook.model#IntegrationWebhookDeliveryDocument",
          CallJoin: "@/modules/calls/calls.service#CallJoinView",
          CallRoomJoin: "@/modules/calls/calls.rooms.service#CallRoomJoinView",
          Profile: "@/modules/social/social.utils#ProfileView",
          Group: "@/modules/social/groups.utils#GroupView",
          Cercle: "@/modules/social/cercles.utils#CercleView",
          CercleChannel: "@/modules/social/cercles.utils#CercleChannelView",
          CercleCard: "@/modules/social/cercles.utils#CercleCardView",
          CercleCardPage: "@/modules/social/cercles.utils#CercleCardPageView",
          CercleMember: "@/modules/social/cercles.utils#CercleMemberView",
          CercleInvite: "@/modules/social/cercles.utils#CercleInviteView",
          CercleInvitePreview:
            "@/modules/social/cercles.utils#CercleInvitePreviewView",
          ModerationReport: "@/modules/social/cercles.utils#ReportView",
          ModerationReportPage: "@/modules/social/cercles.utils#ReportPageView",
          FriendRequest: "@/modules/social/social.utils#FriendRequestView",
          Invitation: "@/modules/invitations#InvitationView",
          ErrorCatalogue: "@/modules/translations#CatalogueView",
          ErrorMessage: "@/modules/translations#ErrorMessageView",
        },
      },
    },
    "src/generated/graphql/zod.ts": {
      plugins: ["@softistx/graphql-codegen-zod"],
      config: { scalarSchemas: "@softistx/graphql-scalars" },
    },
    "test/generated/graphql/": {
      documents: [
        "test/**/*.spec.ts",
        "src/**/*.spec.ts",
        "src/**/*.documents.ts",
      ],
      preset: "client",
      presetConfig: { fragmentMasking: false },
      config: {
        scalars: clientCodegenScalars,
        useTypeImports: true,
        enumsAsTypes: true,
      },
    },
  },
};

export default config;
