import { useQuery } from "@tanstack/react-query";
import type { HarnessId, HarnessStatus } from "../shared/harnesses";
import { api } from "./api";
import { queryClient } from "./queries";

export const harnessStatusesKey = ["harness-statuses"] as const;

export const useHarnessStatuses = () =>
  useQuery({ queryKey: harnessStatusesKey, queryFn: () => api.harnessStatuses() }).data;

export async function refreshHarnessStatuses(): Promise<HarnessStatus[]> {
  const next = await api.harnessStatuses();
  queryClient.setQueryData(harnessStatusesKey, next);
  return next;
}

export async function installHarnessFromApp(id: HarnessId): Promise<HarnessStatus[]> {
  const next = await api.installHarness(id);
  queryClient.setQueryData(harnessStatusesKey, next);
  return next;
}

export async function uninstallHarnessFromApp(id: HarnessId): Promise<HarnessStatus[]> {
  const next = await api.uninstallHarness(id);
  queryClient.setQueryData(harnessStatusesKey, next);
  return next;
}
