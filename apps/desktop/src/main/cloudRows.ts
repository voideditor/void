import type { TaskStatus } from "../shared/kanban";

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
