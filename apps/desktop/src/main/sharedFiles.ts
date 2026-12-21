import path from "node:path";
import type { Thread } from "../shared/types";
import { afterProjectCutoff, gitHubProjects, sharedTasks, type Session } from "./cloudSync";
import { store } from "./data";
import { asFileName, syncFolder, unique } from "./folderSync";
import { oneAtATime } from "./layout";
import { localMemories } from "./localMemories";
import { localSkills } from "./localSkills";
import { sharedParts } from "./sharedTranscript";

const disk = oneAtATime();

const readme = (team: string) =>
  `What gets shared with ${team} · Made by Void from this computer's own files: the sessions, memories and skills Share sends ${team}. Made again each time it's opened, so edits here are overwritten.\n`;

/** A session's chats as Share sends them (cloudSync's messageRows): who said what, and what of it goes. */
function transcriptOf(title: string, chats: Thread[]): string {
  const blocks = chats.map((chat) => {
    const said = chat.messages.flatMap((m) => {
      const text = sharedParts(m, chat.mode ?? "chat").map((part) => part.text).join("").trim();
      return text ? [`${m.role === "user" ? (m.sender?.name ?? "You") : "Agent"}: ${text}`] : [];
    });
    return [`## ${chat.title}`, ...said].join("\n\n");
  });
  return `# ${title}\n\n${blocks.join("\n\n")}\n`;
}

/**
 * What Share sends a team from this computer, gathered in one folder of the team's (the share dialog's What gets shared?; the
 * user's call, Dec 20: "clicking that opens where on your computer it all is"): its sessions (cloudSync's sharedTasks, each
 * chat as messageRows sends it), the memories made in them (memories' moveUp) and its projects' skills (skills'
 * moveSkillsUp). Void keeps them in files of every team's (threads/, local/), so this is made afresh from those each time,
 * a folder deep at most (folderSync): Sessions, Memories and Skills, a memory's or skill's file named for its project too.
 */
export async function sharedFiles(s: Session, team: string): Promise<string> {
  if (![s.me.id, team].every((key) => /^[a-zA-Z0-9-]+$/.test(key))) throw new Error("Invalid team folder.");
  const name = s.teams.find((t) => t.id === team)?.name ?? "the team";
  const tasks = (await sharedTasks(await store.threads())).filter((task) => (task.root.teamId ?? s.current) === team && afterProjectCutoff(task, s.current));
  const files = new Map([["README.md", readme(name)]]);
  const names = new Map<string, Set<string>>();
  const add = (folder: string, title: string, fallback: string, text: string) => {
    const taken = names.get(folder) ?? new Set<string>();
    names.set(folder, taken);
    files.set(`${folder}/${unique(asFileName(title, fallback), taken)}.md`, text);
  };
  for (const { root, agents } of tasks) {
    // Each chat's messages read only now, from its file (store.whole): the list holds none.
    const chats = (await Promise.all([root, ...agents].map((chat) => store.whole(chat.id, { keep: false })))).filter((chat) => chat !== null);
    add("Sessions", root.title, "Session", transcriptOf(root.title, chats));
  }
  const sources = new Set(tasks.map(({ root }) => root.id));
  for (const { project } of await gitHubProjects()) {
    for (const memory of await localMemories(project.id)) {
      if (memory.sourceTaskId !== null && sources.has(memory.sourceTaskId)) add("Memories", `${project.name} · ${memory.name}`, "Memory", `# ${memory.name}\n\n${memory.content}\n`);
    }
    // On the team's list once it's shared with (teamProjects' placeProjects), so its skills go up (moveSkillsUp).
    if (!(project.teams ?? (s.current ? [s.current] : [])).includes(team)) continue;
    for (const skill of await localSkills(project.id)) {
      add("Skills", `${project.name} · ${skill.name}`, "Skill", `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.content}\n`);
    }
  }
  const folder = path.join(store.dir, "shared", s.me.id, team);
  await disk(() => syncFolder(folder, files));
  return folder;
}
