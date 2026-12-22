import { skipToken, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Project } from "../shared/types";
import { api } from "./api";
import { queryClient } from "./queries";

/**
 * Read refs only when a branch picker opens, or is about to (pointed at or focused: `onWarm`, the local names alone, so it
 * opens on them rather than growing under the pointer as they come). Show cached names while the two lists refresh
 * independently.
 */
export function useBranchPicker(project: Project | undefined) {
  const [open, setOpen] = useState(false);
  const key = [project?.id, project?.path];
  const local = { queryKey: ["into-branches", ...key], queryFn: project ? () => api.intoBranches(project.id) : skipToken, staleTime: 0, networkMode: "always" } as const;
  const { data } = useQuery({ ...local, enabled: open && !!project });
  const { data: origin = [] } = useQuery({
    queryKey: ["origin-branches", ...key],
    queryFn: project ? () => api.originBranches(project.id) : skipToken,
    enabled: open && !!project,
    staleTime: 0,
    networkMode: "always",
  });
  // Don't render a repository's worth of hidden options as the user types.
  const branches = open && project ? branchNames(data?.branches ?? [], origin) : [];
  const onWarm = project ? () => void queryClient.prefetchQuery(local) : undefined;
  return { branches, onOpenChange: project ? setOpen : undefined, onWarm };
}

/** Add new names after the local ones, so the entries under the pointer stay in place when origin answers. */
function branchNames(local: string[], origin: string[]) {
  const known = new Set(local);
  const more = origin.filter((b) => !known.has(b)).sort((a, b) => a.localeCompare(b));
  return [...local, ...more];
}
