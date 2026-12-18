import { FaDiscord, FaGithub } from "react-icons/fa6";
import { REPO } from "../lib/github";
import { clicked } from "./downloads";

const community = {
  GitHub: { href: REPO, icon: FaGithub },
  Discord: { href: "https://discord.gg/RSNjgaugJs", icon: FaDiscord },
};

/** The same destinations appear as icons in the header and names in the footer. */
export default function CommunityLink({ name, iconOnly = false }: { name: keyof typeof community; iconOnly?: boolean }) {
  const { href, icon: Icon } = community[name];
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={iconOnly ? name : undefined}
      title={iconOnly ? name : undefined}
      onClick={name === "GitHub" ? () => clicked("github_clicked") : undefined}
    >
      {iconOnly ? <Icon aria-hidden="true" /> : name}
    </a>
  );
}
