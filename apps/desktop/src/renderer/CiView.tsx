import { queryOptions, useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api } from "./api";
import { useShown } from "./kept";
import { useErrorPopup } from "./ui/ErrorPopups";
import { EmptyState } from "./ui/EmptyState";
import { PageLoading } from "./ui/PageLoading";

export const ciQuery = (cwd: string) => queryOptions({ queryKey: ["ci", cwd], queryFn: () => api.ciConfigs(cwd) });

/** The worktree's CI files, a list at the top of the tab: each pipeline links to its runs where the repository's remote tells where they are. */
export function CiView({ cwd }: { cwd: string }) {
  // Read again as the window's focused, while it's shown (kept out of sight, once it's shown again).
  const { data, error, refetch } = useQuery({ ...ciQuery(cwd), refetchOnWindowFocus: true, enabled: useShown() });
  useErrorPopup(error, "Couldn’t read the CI files", () => void refetch());
  if (!data) return error ? null : <PageLoading label="Reading the CI files" />;
  if (data.length === 0) return <EmptyState>No CI files in this worktree</EmptyState>;
  return (
    <div className="ci">
      <ul className="ci-list" aria-label="CI pipelines">
        {data.map((config) => (
          <li key={config.path}>
            <a className="ci-item" href={config.url} target="_blank" rel="noreferrer">
              <span className="ci-text">
                <span className="ci-name">{config.name}</span>
                <span className="ci-detail">{config.provider} · <code>{config.path}</code></span>
              </span>
              {config.url && <ExternalLink size={13} className="ci-link" />}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
