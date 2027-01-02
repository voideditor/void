import clsx from "clsx";
import { AppWindow, ArrowUpRight, Check, Copy, Play } from "lucide-react";
import { cloneElement, createContext, Fragment, isValidElement, memo, useContext, useEffect, useMemo, useReducer, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps, type Options, type UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { linkedChat, linkedPreview } from "../shared/chatLinks";
import { api, platform } from "./api";
import type * as CodeHighlight from "./codeHighlight";
import { decoded, FileLink, linkedPath, parseFileRef, useFileLinks } from "./fileLinks";
import { Tip } from "./Tip";
import { previewFailed } from "./previewFailed";
import { useAppState } from "./queries";
import { crumbsOf, taskOf } from "./chatCrumbs";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { showError } from "./ui/ErrorPopups";
import { lineBreaks, markdownTables } from "./markdownTables";
import "./Markdown.css";

const remarkPlugins = [remarkGfm];
/** An image that's in the reply itself, which shows: nothing's read for it. */
const DATA_IMAGE = /^data:image\//i;
// Links to the app's own chats and previews kept as they are (see Anchor), and an image's own data (Img), the rest as
// react-markdown keeps them.
const urlTransform: UrlTransform = (url, key) => (linkedChat(url) || linkedPreview(url) || (key === "src" && DATA_IMAGE.test(url)) ? url : defaultUrlTransform(url));
// The languages a command in the user's terminal is in: on Windows, it's PowerShell.
const SHELLS = new Set(platform === "win32" ? ["powershell", "pwsh", "ps1", "ps", "console"] : ["bash", "sh", "shell", "zsh", "console"]);

type Run = (command: string) => void;
/** What a reply's code blocks, code spans and links do: run in the terminal, and open the files it mentions. */
const Reply = createContext<{ links: ReturnType<typeof useFileLinks>; onRun?: Run | undefined; text?: string }>({ links: null });

/**
 * A file a reply names, as its link shows it: its name alone, with the line it's at as written (`github.ts:226`), as other
 * apps show one; its whole path in its tooltip, its menu and what it opens (the user's call, Dec 23: "why is it showing the
 * links with a long path, jst say the filename").
 */
function fileName(written: string): string {
  const ref = parseFileRef(written);
  if (!ref) return written;
  const text = written.trim();
  const name = ref.path.split("/").filter(Boolean).at(-1) ?? ref.path;
  return name + text.slice(text.indexOf(ref.path) + ref.path.length);
}

/** `children`, a link to the file `path` names where the chat's worktree has it; else `plain`. */
function FileOf({ path, plain, children }: { path: string; plain: ReactNode; children: ReactNode }) {
  const { links } = useContext(Reply);
  const ref = parseFileRef(path);
  const file = ref && links?.found[ref.path];
  return links && ref && file ? <FileLink file={file} line={ref.line} target={links.target}>{children}</FileLink> : plain;
}

/** A fenced block's language (its fence's word, if it has one) and its words, with no newline at their end. */
type Block = { language: string | null; text: string };

/** The block `children` (a pre's) is, one with no words yet too (only its opening fence come); null if it's no fenced block. */
function blockOf(children: ReactNode): Block | null {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) return null;
  const words = children.props.children;
  if (words !== undefined && typeof words !== "string") return null;
  return { language: /language-(\S+)/.exec(children.props.className ?? "")?.[1] ?? null, text: (words ?? "").replace(/\n$/, "") };
}

/** A bash (or sh, zsh…) block's: what its fence says it is. */
const isShell = (block: Block | null): boolean => !!block?.language && SHELLS.has(block.language);

/** The command in a one-line shell block. */
const runnable = (block: Block | null): string | null => (isShell(block) && block?.text.trim() && !block.text.includes("\n") ? block.text.trim() : null);

/**
 * Whether the fenced block `node` (a pre's, in its reply's `text`) is whole, its closing fence come: one still streaming in has
 * none yet, its last line maybe a command half written ("npm "). Where it can't be told, whole.
 */
function whole(text: string | undefined, node: ExtraProps["node"]): boolean {
  const { start, end } = node?.position ?? {};
  if (text === undefined || start?.offset === undefined || end?.offset === undefined) return true;
  // Its last line a fence alone, in a quote ("> ```") or a list's room too.
  return /\n[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(text.slice(start.offset, end.offset));
}

/** The highlighter (codeHighlight.ts), loaded apart from the chat as the app starts, with the common languages; null till then. */
let highlighter: typeof CodeHighlight | null = null;
const highlighting = import("./codeHighlight").then((loaded) => (highlighter = loaded), () => null);

/** A block's words colored by its language: at once once that's loaded, else as they are (null) till it has. */
function useColored(block: Block | null): ReactNode[] | null {
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  const language = block?.language ?? null;
  const colored = language && block ? (highlighter?.colored(language, block.text) ?? null) : null;
  const waiting = language !== null && colored === null;
  useEffect(() => {
    if (!waiting || !language) return;
    let shown = true;
    void highlighting.then((h) => h?.load(language)).then((known) => known && shown && loaded());
    return () => {
      shown = false;
    };
  }, [waiting, language]);
  return colored;
}

/**
 * A reply's code block (docs/design.md, Code block): colored by its language; Copy at its top right, Run in terminal before it on a
 * one-line shell command once it's whole, never while it streams in. A shell block has Run's room from its first frame, Run or not
 * (a second line may come), so Copy never moves.
 */
function Pre({ children, node, ...props }: ComponentProps<"pre"> & ExtraProps) {
  const { onRun, text } = useContext(Reply);
  const block = blockOf(children);
  const colored = useColored(block);
  const command = onRun && whole(text, node) ? runnable(block) : null;
  return (
    <div className={clsx("code-block", onRun && isShell(block) && "runnable")}>
      <pre {...props}>{colored && isValidElement(children) ? cloneElement(children, undefined, colored, "\n") : children}</pre>
      {block && (
        <div className="code-block-actions">
          {onRun && command && <Tip label="Run in terminal"><button type="button" className="icon-button small run-button" aria-label="Run in terminal" onClick={() => onRun(command)}><Play size={14} fill="currentColor" /></button></Tip>}
          <CopyButton text={block.text} />
        </div>
      )}
    </div>
  );
}

/**
 * Copies its words: a check in --muted (its icon's color) for 1.5s once it has, "Copied" its tooltip, as CopyField's. A code block's; and, with
 * no tooltip (as its pencil has none), a user's message's (UserBubble), `what` naming it if it can't.
 */
export function CopyButton({ text, className, what = "the code", tip = true }: { text: string; className?: string; what?: string; tip?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const done = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(done);
  }, [copied]);
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true), (err: unknown) => showError(`Couldn’t copy ${what}`, err));
  const button = (
    <button type="button" className={clsx("icon-button small", className, copied && "done")} aria-label={copied ? "Copied" : "Copy"} onClick={() => void copy()}>
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
  return tip ? <Tip label={copied ? "Copied" : "Copy"}>{button}</Tip> : button;
}

function Code({ children, node: _node, ...props }: ComponentProps<"code"> & ExtraProps) {
  // A file's own words stay as it has them (MarkdownFile); a reply's path is its file's name.
  const asWritten = useContext(Reply).links?.target.folder !== undefined;
  const code = <code {...props}>{children}</code>;
  // Code spans only: a block's text ends in a newline.
  return typeof children === "string" && !children.includes("\n") ? <FileOf path={children} plain={code}><code {...props}>{asWritten ? children : fileName(children)}</code></FileOf> : code;
}

/** Inside a reply's link: an image there is its words alone, in that link (a link in a link, or in a button, is none). */
const InLink = createContext(false);

/** A reply's link (LinkTo), with what's in it. */
function Anchor(props: ComponentProps<"a"> & ExtraProps) {
  return <InLink.Provider value><LinkTo {...props} /></InLink.Provider>;
}

/**
 * To a chat of the app's (a task's agent's, say), opened as its row would be; to a preview an agent made, its page opened
 * beside the chat; to a file the worktree has; or to the web.
 */
function LinkTo({ children, href, node: _node, ...props }: ComponentProps<"a"> & ExtraProps) {
  const folder = useContext(Reply).links?.target.folder;
  const chat = href ? linkedChat(href) : null;
  const preview = href ? linkedPreview(href) : null;
  if (preview) return <PreviewLink chat={preview.chat} id={preview.id}>{children}</PreviewLink>;
  const link = <a href={href} {...props} className="link">{children}</a>;
  // Its words the path itself: shown as a file's name, as a code span's are.
  const named = typeof children === "string" && href && parseFileRef(children)?.path === parseFileRef(decoded(href))?.path ? fileName(children) : children;
  if (!chat) return href ? <FileOf path={linkedPath(href, folder)} plain={link}>{named}</FileOf> : link;
  return <ChatLink chat={chat}>{children}</ChatLink>;
}

/**
 * A reply's image (docs/design.md, Link): shown if it's in the reply itself (data:); any other is never loaded, but a link to
 * it, by its words (else its address). The app's page is a file, so `//host/x.png` would be read from another computer,
 * which Windows sends the user's login to; and its policy (index.html, img-src) shows no web image.
 */
function Img({ src, alt, node: _node }: ComponentProps<"img"> & ExtraProps) {
  const inLink = useContext(InLink);
  if (src && DATA_IMAGE.test(src)) return <img src={src} alt={alt} />;
  return src && !inLink ? <LinkTo href={src}>{alt || src}</LinkTo> : alt;
}

/**
 * Where a chat is, whole (crumbsOf), if it's away: in another task than the chat the link's in (ChatOf), or the link's in
 * none; null if it's in the same one, or this computer doesn't have it.
 */
export function useAway(chat: string | undefined): string[] | null {
  const here = useContext(ChatOf);
  const state = useAppState();
  return useMemo(() => {
    const there = state && chat ? taskOf(state, chat) : null;
    return state && chat && there && (!here || taskOf(state, here) !== there) ? crumbsOf(state, chat) : null;
  }, [state, here, chat]);
}

/** A link to a chat (docs/design.md, Link): by its words; clicked, it opens. */
function ChatLink({ chat, children }: { chat: string; children: ReactNode }) {
  return <ChatButton chat={chat} away={useAway(chat)}>{children}</ChatButton>;
}

/**
 * A link in a reply or a message between sessions: an arrow after its words (ArrowUpRight), as every link to a chat has (the
 * user's call, Dec 22). `away`, where its chat is, whole, if it's in another task: that on hover, crumb › crumb.
 */
export function ChatButton({ chat, children, cut = false, away = null }: { chat: WindowEventMap["void:open-chat"]["detail"]; children: ReactNode; cut?: boolean; away?: readonly string[] | null | undefined }) {
  const button = (
    <button type="button" className={clsx("chat-link link", cut && "cut")} onClick={() => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: chat }))}>
      {cut ? <span className="label">{children}</span> : children}
      <ArrowUpRight size={12} className="away" aria-hidden />
    </button>
  );
  if (away) return <Tip label={away.map((crumb, i) => <Fragment key={i}>{i > 0 && <CrumbSeparator />}<bdi>{crumb}</bdi></Fragment>)}>{button}</Tip>;
  return cut ? <Tip label={children} cut>{button}</Tip> : button;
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
  const title = useAppState()?.threads.find((t) => t.id === chat)?.title;
  // Its agent, unless it's the chat it's in (or one this computer doesn't have): by its chat's name.
  const agent = chat === here ? undefined : title;
  const open = () => void api.previewOpen(id, here).catch(previewFailed);
  return (
    <button type="button" className="chat-link link preview-link" onClick={open}>
      {agent !== undefined && (
        <>
          {agent}
          <CrumbSeparator />
        </>
      )}
      <AppWindow size={12} />
      {children}
    </button>
  );
}

/** A reply's table (docs/design.md, Table), scrolled sideways where it's wider than the reply. */
function Table({ node: _node, ...props }: ComponentProps<"table"> & ExtraProps) {
  return <div className="table-scroll"><table {...props} /></div>;
}

/** The same for every reply, so its text is parsed once (see `parsed`): what they do comes from `Reply`. */
const components: Components = { pre: Pre, code: Code, a: Anchor, img: Img, table: Table };
const rehypePlugins: Options["rehypePlugins"] = [lineBreaks, [markdownTables, { shown: fileName }]];

/** Texts as parsed, latest last, a few long chats' worth: a chat shown again, or a reply drawn again as its links come, isn't parsed again. */
const parsed = new Map<string, ReactElement>();
function markdown(text: string): ReactElement {
  const element = parsed.get(text) ?? ReactMarkdown({ children: text, remarkPlugins, rehypePlugins, components, urlTransform });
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
  const reply = useMemo(() => ({ links, onRun, text }), [links, onRun, text]);
  return <div className="markdown"><Reply.Provider value={reply}>{markdown(text)}</Reply.Provider></div>;
});
