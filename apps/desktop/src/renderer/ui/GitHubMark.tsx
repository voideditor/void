import { siGithub } from "simple-icons";

/** GitHub's mark (Simple Icons, CC0), in the color of what it's in: before Connect GitHub's words, and on what asks for it. */
export function GitHubMark({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d={siGithub.path} />
    </svg>
  );
}
