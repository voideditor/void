import { AppWindow, ChevronRight, Play } from "lucide-react";
import { createContext, isValidElement, memo, useContext, useMemo, type ComponentProps, type ReactElement, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { linkedChat, linkedPreview } from "../shared/chatLinks";
import { api, platform } from "./api";
import { decoded, FileLink, parseFileRef, useFileLinks } from "./fileLinks";
import { Tip } from "./Tip";
import { useAppState } from "./queries";
import { tabNameOf } from "./shell";
import { showError } from "./ui/ErrorPopups";
import "./Markdown.css";

const remarkPlugins = [remarkGfm];
// Links to the app's own chats and previews kept as they are (see Anchor), the rest as react-markdown keeps them.
const urlTransform = (url: string) => (linkedChat(url) || linkedPreview(url) ? url : defaultUrlTransform(url));
// The languages a command in the user's terminal is in: on Windows, it's PowerShell.
const SHELLS = new Set(platform === "win32" ? ["powershell", "pwsh", "ps1", "ps", "console"] : ["bash", "sh", "shell", "zsh", "console"]);

type Run = (command: string) => void;
/** What a reply's code blocks, code spans and links do: run in the terminal, and open the files it mentions. */
const Reply = createContext<{ links: ReturnType<typeof useFileLinks>; onRun?: Run | undefined }>({ links: null });

/** `children`, a link to the file `path` names where the chat's worktree has it; else `plain`. */
function FileOf({ path, plain, children }: { path: string; plain: ReactNode; children: ReactNode }) {
  const { links } = useContext(Reply);
  const ref = parseFileRef(path);
  const file = ref && links?.found[ref.path];
  return links && ref && file ? <FileLink file={file} line={ref.line} target={links.target}>{children}</FileLink> : plain;
}

/** The command in a one-line bash (or sh, zsh…) code block, if `children` is one. */
function runnable(children: ReactNode): string | null {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) return null;
  const language = /language-(\S+)/.exec(children.props.className ?? "")?.[1];
  const code = typeof children.props.children === "string" ? children.props.children.replace(/\n$/, "") : "";
  return language && SHELLS.has(language) && code.trim() && !code.includes("\n") ? code.trim() : null;
}

function Pre({ children, node: _node, ...props }: ComponentProps<"pre"> & ExtraProps) {
  const { onRun } = useContext(Reply);
  const command = runnable(children);
  return (
    <div className="code-block">
      <pre {...props}>{children}</pre>
      {onRun && command && <Tip label="Run in terminal"><button type="button" className="run-button" aria-label="Run in terminal" onClick={() => onRun(command)}><Play size={12} /></button></Tip>}
    </div>
  );
}

function Code({ children, node: _node, ...props }: ComponentProps<"code"> & ExtraProps) {
  const code = <code {...props}>{children}</code>;
  // Code spans only: a block's text ends in a newline.
  return typeof children === "string" && !children.includes("\n") ? <FileOf path={children} plain={code}>{code}</FileOf> : code;
}

/**
 * To a chat of the app's (a task's agent's, say), opened as its row would be; to a preview an agent made, its page opened
 * beside the chat; to a file the worktree has; or to the web.
 */
function Anchor({ children, href, node: _node, ...props }: ComponentProps<"a"> & ExtraProps) {
  const chat = href ? linkedChat(href) : null;
  const preview = href ? linkedPreview(href) : null;
  if (preview) return <PreviewLink chat={preview.chat} id={preview.id}>{children}</PreviewLink>;
  const link = <a href={href} {...props} className="link">{children}</a>;
  if (!chat) return href ? <FileOf path={decoded(href)} plain={link}>{children}</FileOf> : link;
  return <ChatLink chat={chat}>{children}</ChatLink>;
}

/** An agent's name as its tab on its task's page has it (Agent 1, Reviewer 2…), if it's one of a task's agents here. */
function useTabName(chat: string): string | null {
  const state = useAppState();
  return state ? tabNameOf(state, chat) : null;
}

/** A link to a chat (docs/design.md, Link): an agent's named as its tab is (Agent 1…), any other's by its words; clicked, it opens. */
function ChatLink({ chat, children }: { chat: string; children: ReactNode }) {
  const tab = useTabName(chat);
  return (
    <button type="button" className="chat-link link" onClick={() => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: chat }))}>
      {tab ?? children}
    </button>
  );
}

/** The chat a reply's in (ThreadView): a preview's link there that's its own shows only the preview. */
export const ChatOf = createContext<string | null>(null);

/**
 * A preview's link (docs/design.md, Link): the agent that made it, named as its tab is (Agent 1…), › the preview (only the
 * preview, in that agent's own chat); clicked, the preview's page in the column of the chat it's in, where the user stays,
 * loading there while its server starts again if it stopped.
 */
function PreviewLink({ chat, id, children }: { chat: string; id: string; children: ReactNode }) {
  const here = useContext(ChatOf);
  const tab = useTabName(chat);
  const title = useAppState()?.threads.find((t) => t.id === chat)?.title;
  // Its agent, unless it's the chat it's in (or one this computer doesn't have): by its tab's name, else its chat's.
  const agent = chat === here ? undefined : (tab ?? title);
  const open = () => void api.previewOpen(id, here).catch((err: unknown) => showError("Couldn’t open the preview", err));
  return (
    <button type="button" className="chat-link link preview-link" onClick={open}>
      {agent !== undefined && (
        <>
          {agent}
          <ChevronRight size={12} className="preview-link-sep" />
        </>
      )}
      <AppWindow size={12} />
      {children}
    </button>
  );
}

/** The same for every reply, so its text is parsed once (see `parsed`): what they do comes from `Reply`. */
const components: Components = { pre: Pre, code: Code, a: Anchor };

/** Texts as parsed, latest last, a few long chats' worth: a chat shown again, or a reply drawn again as its links come, isn't parsed again. */
const parsed = new Map<string, ReactElement>();
function markdown(text: string): ReactElement {
  const element = parsed.get(text) ?? ReactMarkdown({ children: text, remarkPlugins, components, urlTransform });
  parsed.delete(text);
  parsed.set(text, element);
  for (const old of parsed.keys()) {
    if (parsed.size <= 4000) break;
    parsed.delete(old);
  }
  return element;
}

/** A reply, with links to the files it mentions where the chat's worktree has them. Earlier replies aren't drawn again as a new one streams. */
export const Markdown = memo(function Markdown({ text, onRun }: { text: string; onRun?: Run | undefined }) {
  const links = useFileLinks(text);
  const reply = useMemo(() => ({ links, onRun }), [links, onRun]);
  return <div className="markdown"><Reply.Provider value={reply}>{markdown(text)}</Reply.Provider></div>;
});
