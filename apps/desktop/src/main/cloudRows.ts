import type { TaskStatus } from "../shared/kanban";
import type { BotColor, OutgoingMessage, Review, Team, TeammateMessages, TeammateRequest } from "../shared/types";

export type InboxRow = Pick<OutgoingMessage, "id" | "text"> & {
  status: OutgoingMessage["status"] | "revoked";
  /** The sender's own ID for it, known before the server's answer (send_chat_message). */
  request_id: string;
  org_id: string;
  task_id: string;
  chat_id: string;
  conversation_id: string;
  device_id: string;
  owner_id: string;
  sender_id: string;
  via_chat?: boolean;
  source_chat_id?: string | null;
  auto_send: boolean;
  created_at: string;
  /** Changed as it waited (supabase/migrations' edited_chat_requests): when, and the request it was at first. None, never; absent on a database from before. */
  edited_at?: string | null;
  original_id?: string | null;
};

/** What an edit is to both who read it: when it was made, and the request whose place it has. */
export function editOf({ edited_at, original_id }: Pick<InboxRow, "edited_at" | "original_id">): Pick<TeammateRequest, "edited"> & Pick<OutgoingMessage, "edited"> {
  return edited_at && original_id ? { edited: { at: Date.parse(edited_at), original: original_id } } : {};
}

/** Source IDs come only from the server. Legacy and private sends carry just the agent flag. */
export function agentSource(row: Pick<InboxRow, "via_chat" | "source_chat_id">): Pick<OutgoingMessage, "viaChat"> {
  if (!row.via_chat) return {};
  return { viaChat: row.source_chat_id ? { sharedId: row.source_chat_id } : true };
}

export type MemoryRow = {
  id: string;
  org_id: string;
  project_id: string;
  created_by: string;
  name: string;
  content: string;
  version: number;
  origin: "manual" | "automatic";
  source_task_id: string | null;
  created_at: string;
  updated_at: string;
};

/** One of a team project's skills (supabase/migrations' project_skills): every member's to read and change. */
export type SkillRow = {
  id: string;
  org_id: string;
  project_id: string;
  name: string;
  description: string;
  content: string;
  created_by: string | null;
  updated_by: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export type ProjectRow = {
  id: string;
  org_id: string;
  repo: string;
  name: string;
  /** Servers and cached lists from before removal and deletion markers omit these. */
  removed_at?: string | null;
  deleted_before?: string | null;
};

export type TaskRow = {
  id: string;
  project_id: string;
  org_id: string;
  creator_id: string;
  device_id: string | null;
  title: string;
  status: TaskStatus;
  branch: string | null;
  pr_number: number | null;
  pr_url: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  /** Where it is on its board, as the team dragged it (Thread's rank); null, not dragged yet. Set only by set_task_ranks. */
  rank: string | null;
};

export type PrBotRow = {
  id: string;
  project_id: string;
  org_id: string;
  name: string;
  color: BotColor;
  system_prompt: string;
  enabled: boolean;
  /** Its PrRule, as JSON. */
  trigger: unknown;
  model: string | null;
  effort: string | null;
  fast: boolean | null;
  created_at: string;
};

export type PrReviewRow = {
  id: string;
  bot_id: string;
  project_id: string;
  org_id: string;
  reviewer: string;
  pr_number: number;
  pr_title: string;
  pr_url: string;
  head_sha: string;
  /** A warning's is a pass, with `warned` (so older apps, and the site's comment, have a pass): see supabase/migrations' pr_bot_warned. */
  status: Exclude<Review["state"], "warned">;
  /** It passed with a warning (the user's call, Dec 31); none on a database from before warnings. */
  warned?: boolean;
  summary: string | null;
  comment: string | null;
  comment_id: number | null;
  comment_url: string | null;
  created_at: string;
  finished_at: string | null;
};

type Columns<Row> = { Row: Row; Insert: Partial<Row>; Update: Partial<Row>; Relationships: [] };
/** A table whose rows point at another's: its foreign key `Key`, from `From` to `Table`'s `To` (so a select can embed it). */
type Pointing<Row, Key extends string, From extends string[], Table extends string, To extends string[]> = Omit<Columns<Row>, "Relationships"> & { Relationships: [{ foreignKeyName: Key; columns: From; isOneToOne: false; referencedRelation: Table; referencedColumns: To }] };
type Rpc<Args, Returns> = { Args: Args; Returns: Returns };
type Nothing = Record<string, never>;
type Member = { user_id: string; display_name: string | null; github_login: string | null; role: Team["role"] };
export type Device = { install: string; platform: string; arch: string; os_version: string; app_version: string };
type KeyProject = { p_org: string; p_project: string };
type KeyRevision = KeyProject & { p_name: string; p_version: string };
type ChatSend = { chat: string; body: string; request_id: string };
type ChatRoute = { expected_owner: string; expected_conversation: string; expected_device: string; source_chat?: string; source_conversation?: string };
/** The tables and functions the app uses (supabase/migrations), as far as it uses them. */
export type Database = {
  public: {
    Tables: {
      profiles: Columns<{ id: string; display_name: string | null; analytics_enabled: boolean; teammate_messages: TeammateMessages; outgoing_agent_messages: TeammateMessages; created_at: string }>;
      // Each team (orgs, to the database): who made it and when, which tells the one made with an account at sign-up (sharing.ts);
      // whether its invite link is locked (none before supabase/migrations' lock_invite_links); whether it shares, its owners'
      // call (none before supabase/migrations' team_sharing, when each computer's own yes says: sharing.ts).
      orgs: Columns<{ id: string; name: string; created_by: string | null; created_at: string; invite_locked?: boolean; sharing?: boolean }>;
      chat_inbox: Columns<InboxRow>;
      memories: Columns<MemoryRow>;
      skills: Columns<SkillRow>;
      devices: Columns<{ id: string; install_id: string }>;
      projects: Columns<ProjectRow>;
      tasks: Pointing<TaskRow, "tasks_project", ["project_id", "org_id"], "projects", ["id", "org_id"]>;
      task_chats: Pointing<{ id: string; task_id: string; conversation_id: string | null; kind: "manager" | "agent"; ordinal: number; title: string; branch: string | null }, "task_chats_task_id_fkey", ["task_id"], "tasks", ["id"]>;
      messages: Pointing<{ id: string; chat_id: string; seq: number; role: string; parts: unknown; done: boolean; created_at: string; sender_id: string | null; inbox_id: string | null; is_app: boolean; via_chat?: boolean; source_chat_id?: string | null }, "messages_chat_id_fkey", ["chat_id"], "task_chats", ["id"]>;
      // A project's PR bots, each review of theirs a member's computer made, and what each has learned (supabase/migrations'
      // local_pr_bots). A bot with no trigger is one the old cloud ran: not the app's.
      pr_bots: Columns<PrBotRow>;
      pr_bot_reviews: Columns<PrReviewRow>;
      pr_bot_learnings: Columns<{ id: string; bot_id: string; project_id: string; org_id: string; content: string; updated_at: string }>;
    };
    Views: Nothing;
    Functions: {
      delete_team_project: Rpc<KeyProject, undefined>;
      list_project_keys: Rpc<{ p_org: string }, { project_id: string; name: string; version: string }[]>;
      read_project_keys: Rpc<KeyProject, { name: string; value: string; version: string }[]>;
      save_project_key: Rpc<KeyProject & { p_name: string; p_value: string; p_version: string | null }, undefined>;
      remove_project_key: Rpc<KeyRevision, undefined>;
      send_chat_message: Rpc<ChatSend, string> | Rpc<ChatSend & ChatRoute, string>;
      replace_chat_message: Rpc<ChatSend & ChatRoute & { replaced: string }, string>;
      revoke_chat_message: Rpc<{ request_id: string }, undefined>;
      respond_chat_message: Rpc<{ request_id: string; device: string; decision: "accept" | "auto" | "decline" | "deliver" }, undefined>;
      my_orgs: Rpc<Nothing, Team[]>;
      org_members_of: Rpc<{ org: string }, Member[]>;
      create_team: Rpc<{ name: string }, string>;
      set_team_sharing: Rpc<{ org: string; sharing: boolean }, boolean>;
      team_sync_limit: Rpc<{ org: string }, number>;
      replace_shared_turn: Rpc<{ target_chat: string; replacement: object; displaced: string[] }, undefined>;
      reserve_team_messages: Rpc<{ org: string; message_ids: string[] }, { accepted: number; seats: number }[]>;
      invite_link: Rpc<{ org: string }, string>;
      reset_invite: Rpc<{ org: string }, string>;
      lock_invite: Rpc<{ org: string; locked: boolean }, boolean>;
      remove_member: Rpc<{ org: string; person: string }, undefined>;
      leave_org: Rpc<{ org: string }, undefined>;
      delete_org: Rpc<{ org: string }, undefined>;
      rename_org: Rpc<{ org: string; name: string }, undefined>;
      link_github: Rpc<Nothing, string | null>;
      device_seen: Rpc<Device, undefined>;
      set_task_ranks: Rpc<{ ranks: { id: string; rank: string }[] }, undefined>;
    };
    Enums: Nothing;
    CompositeTypes: Nothing;
  };
};
