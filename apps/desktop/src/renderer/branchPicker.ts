import { skipToken, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Project } from "../shared/types";
import { api } from "./api";

/** The board and Merge into share the lists. Only ask origin on open; only Settings reads local refs ahead of time. */
export function useBranchPicker(project: Project | undefined, prefetch = false) {
  const [open, setOpen] = useState(false);
  const key = [project?.id, project?.path];
  const { data, refetch } = useQuery({
    queryKey: ["into-branches", ...key],
    queryFn: project ? () => api.intoBranches(project.id) : skipToken,
    enabled: !!project && prefetch,
    staleTime: 0,
    networkMode: "always",
  });
  const { data: origin = [], refetch: readOrigin } = useQuery({
    queryKey: ["origin-branches", ...key],
    queryFn: project ? () => api.originBranches(project.id) : skipToken,
    enabled: false,
    networkMode: "always",
  });
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next || !project) return;
    void refetch({ cancelRefetch: false });
    void readOrigin({ cancelRefetch: false });
  };
  // Don't render a repository's worth of hidden options as the user types.
  const branches = open ? branchNames(data?.branches ?? [], origin) : [];
  return { branches, repoDefault: data?.repoDefault ?? null, onOpenChange };
}

/** Add new names after the local ones, so the entries under the pointer stay in place when origin answers. */
function branchNames(local: string[], origin: string[]) {
  const known = new Set(local);
  const more = origin.filter((b) => !known.has(b)).sort((a, b) => a.localeCompare(b));
  return [...local, ...more];
}
