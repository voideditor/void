import { useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronRight, Folder, FolderOpen } from "lucide-react";
import { Tabs } from "radix-ui";
import { createContext, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Tree, type NodeApi, type NodeRendererProps } from "react-arborist";
import { lazyWithPreload } from "react-lazy-with-preload";
import { Group, Panel, Separator } from "react-resizable-panels";
import type { FileUIPart } from "ai";
import type { FileContents } from "../shared/types";
import { api, errorMessage, platform } from "./api";
import { useErrorPopup } from "./ui/ErrorPopups";
import { FileIcon } from "./FileIcon";
import { imageMenu } from "./imageMenu";
import { fileQuery, filesQuery, refreshWorktree } from "./queries";
import { attachmentOf, attachmentText, isAttachment, previewImage } from "./attachmentFiles";
import { useConfirm } from "./ConfirmDialog";
import { closeFileTab, draftOf, setDraft, useDrafts } from "./fileDrafts";
import { useFileMenu } from "./fileMenu";
import { Kept, useDrawn, useShown } from "./kept";
import { RightClickMenu } from "./RightClickMenu";
import { Tip } from "./Tip";
import { TabClose } from "./ui/TabClose";
import type { FilesTab } from "./sideTabs";
import "./FilesView.css";
import "./tokens.css";
import { EmptyState } from "./ui/EmptyState";
import { PageLoading } from "./ui/PageLoading";

// CodeMirror loads once the window's idle after the column's loaded (and as the Files tab first shows), so the first file opened,
// from anywhere (Changes' Edit file), draws at once; its languages, as files need them.
const CodeEditor = lazyWithPreload(() => import("./CodeEditor").then((m) => ({ default: m.CodeEditor })));
requestIdleCallback(() => void CodeEditor.preload());

const Editor = (props: ComponentProps<typeof CodeEditor>) => <div className="file-editor"><Suspense fallback={null}><CodeEditor {...props} /></Suspense></div>;

/** A folder (with children) or a file in the explorer; `id` is its path in the worktree, `path` its absolute one. */
interface Entry {
  id: string;
  path: string;
  name: string;
  children?: Entry[];
}

/** The worktree's files as folders of them: folders first, then files, each by name. */
function fileTree(paths: string[], cwd: string): Entry[] {
  const root: Entry[] = [];
  const folders = new Map([["", root]]);
  function add(id: string, children?: Entry[]): void {
    const at = id.lastIndexOf("/");
    folder(id.slice(0, Math.max(at, 0))).push({ id, path: `${cwd}/${id}`, name: id.slice(at + 1), ...(children && { children }) });
  }
  function folder(id: string): Entry[] {
    let children = folders.get(id);
    if (!children) {
      folders.set(id, (children = []));
      add(id, children);
    }
    return children;
  }
  for (const path of paths) add(path);
  for (const entries of folders.values()) entries.sort((a, b) => Number(!a.children) - Number(!b.children) || a.name.localeCompare(b.name));
  return root;
}

interface FilesViewProps {
  /** The worktree, whose files the explorer lists; null without one: attachments only. */
  cwd: string | null;
  tab: FilesTab;
  /** Opens a file (absolute) in front. */
  onOpen: (file: string) => void;
  onShow: (file: string) => void;
  onClose: (file: string) => void;
}

/** A save that failed: the file, and why. */
type Failed = { file: string; message: string };

/** An open file: an attachment, read-only; or one of the worktree's, to edit, at its line if it was opened at one in front. */
function fileView(file: string, tab: FilesTab, failed: Failed | null): ReactNode {
  if (isAttachment(file)) return <AttachmentView file={attachmentOf(file)} />;
  const front = file === tab.active;
  return <OpenFile file={file} line={front ? tab.line : null} at={front ? tab.at : 0} error={failed?.file === file ? failed.message : null} />;
}

/**
 * The file in front (none: says so), and those shown before it that are still open, each kept as it was left while another's
 * in front (Kept): where it's scrolled, what's picked in it, its edits' undo.
 */
function OpenFiles({ tab, failed }: { tab: FilesTab; failed: Failed | null }) {
  const drawn = useDrawn(tab.active, tab.open);
  if (!tab.active) return <EmptyState>No file open</EmptyState>;
  return <Kept ids={drawn} shown={tab.active} view={(file) => fileView(file, tab, failed)} />;
}

/** The Files tab: the worktree's files, beside those open (and attachments opened there), each a tab over its editor. */
export function FilesView({ cwd, tab, onOpen, onShow, onClose }: FilesViewProps) {
  useEffect(() => void CodeEditor.preload(), []);
  // Polled, but not while it fails (docs/design.md, Error popup), nor while it's kept out of sight.
  const shown = useShown();
  const files = useQuery({ ...filesQuery(cwd ?? ""), enabled: cwd !== null && shown, refetchInterval: (query) => (query.state.status === "error" ? false : 10_000), refetchOnWindowFocus: true });
  useErrorPopup(files.error, "Couldn’t list the files", () => void files.refetch());
  const tree = useMemo(() => (cwd ? fileTree(files.data ?? [], cwd) : []), [files.data, cwd]);
  const { save, failed } = useSave(cwd);
  // ⌘S saves the file in front, wherever in the tab the focus is: its editor, the tree or the tabs.
  const onKeyDown = (event: KeyboardEvent) => {
    const mod = platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!mod || event.shiftKey || event.altKey || event.key.toLowerCase() !== "s") return;
    event.preventDefault();
    if (tab.active) save(tab.active);
  };
  const inWorktree = (file: string) => (cwd && file.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file);
  const open = (
    <>
      <FileTabs tab={tab} name={inWorktree} onShow={onShow} onClose={onClose} />
      <OpenFiles tab={tab} failed={failed} />
    </>
  );
  if (cwd === null) return <div className="files file-editor-pane" onKeyDown={onKeyDown}>{open}</div>;
  return (
    <div className="files" onKeyDown={onKeyDown}>
      <Group orientation="horizontal" className="files-split">
        <Panel id="file-tree" defaultSize="36%" minSize="120px" className="file-tree-pane">
          {files.isLoading ? <PageLoading label="Listing the files" /> : <Explorer entries={tree} selected={tab.active ? inWorktree(tab.active) : null} onOpen={(path) => onOpen(`${cwd}/${path}`)} />}
        </Panel>
        <Separator className="split-handle" />
        <Panel id="file-editor" minSize="160px" className="file-editor-pane">{open}</Panel>
      </Group>
    </div>
  );
}

/** Saving a file's unsaved edits; the last that failed, by file, to say why. Saved, the worktree's changes show at once. */
function useSave(cwd: string | null) {
  const client = useQueryClient();
  const [failed, setFailed] = useState<Failed | null>(null);
  const save = (file: string) => {
    const text = draftOf(file);
    if (text === null || isAttachment(file)) return;
    api.saveFile(file, text).then(
      () => {
        const saved: FileContents = { kind: "text", text };
        client.setQueryData(["file", file], saved);
        // Unless more was typed while it saved.
        if (draftOf(file) === text) setDraft(file, null);
        setFailed((last) => (last?.file === file ? null : last));
        if (cwd) refreshWorktree(client, cwd);
      },
      (err: unknown) => setFailed({ file, message: errorMessage(err) }),
    );
  };
  return { save, failed };
}

/** An attachment, read-only: an image as itself, text in the editor, anything else said to be binary. */
function AttachmentView({ file }: { file: FileUIPart | null }) {
  const image = file && previewImage(file.mediaType);
  const text = useMemo(() => (file && !image ? attachmentText(file) : null), [file, image]);
  if (!file) return null;
  if (image) return (
    <div className="file-image">
      <RightClickMenu entries={imageMenu(file)}>
        <img src={file.url} alt={file.filename ?? ""} draggable={false} />
      </RightClickMenu>
    </div>
  );
  return text === null ? <EmptyState>Binary file</EmptyState> : <Editor file={file.filename ?? "attachment.txt"} text={text} line={null} at={0} readOnly onChange={() => {}} />;
}

/**
 * The file open in front, by its path in the worktree: its row's the one picked in the tree, as the file shows (once it's read),
 * not as it's clicked (the tree's own pick, a frame or more before the file shows).
 */
const OpenInTree = createContext<string | null>(null);

/** The worktree's files as a tree, drawn only as far as it's in view; clicking a file opens it. */
function Explorer({ entries, selected, onOpen }: { entries: Entry[]; selected: string | null; onOpen: (path: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Measured before it's first drawn, and drawn again in the frame its size changes: no frame shows it empty, or at the size it was.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // Out of the page (its tab kept out of sight) it measures nothing: its tree stays as it was, its folders open, till it's back.
    const resize = ({ width, height }: { width: number; height: number }) => setSize((now) => ((now.width === width && now.height === height) || (width === 0 && height === 0) ? now : { width, height }));
    resize({ width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver((entries) => flushSync(() => entries.forEach((entry) => resize(entry.contentRect))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="file-tree" ref={box}>
      <OpenInTree.Provider value={selected}>
        {size.height > 0 && (
          <Tree<Entry>
            className="file-tree-list"
            data={entries}
            width={size.width}
            height={size.height}
            rowHeight={24}
            // A folder's files and folders with their chevrons under its icon.
            indent={18}
            padding={4}
            openByDefault={false}
            disableDrag
            disableDrop
            disableEdit
            disableMultiSelection
            {...(selected !== null && { selection: selected })}
            onActivate={(node: NodeApi<Entry>) => (node.isInternal ? node.toggle() : onOpen(node.id))}
          >
            {FileNode}
          </Tree>
        )}
      </OpenInTree.Provider>
    </div>
  );
}

/** A file or folder in the tree; right-clicking a file opens its menu. */
function FileNode({ node, style }: NodeRendererProps<Entry>) {
  const drafts = useDrafts();
  const fileMenu = useFileMenu();
  const unsaved = node.isLeaf ? drafts.has(node.data.path) : [...drafts.keys()].some((file) => file.startsWith(`${node.data.path}/`));
  const FolderIcon = node.isOpen ? FolderOpen : Folder;
  const open = useContext(OpenInTree);
  return (
    <RightClickMenu entries={node.isLeaf ? fileMenu(node.data.path, node.id) : []} disabled={!node.isLeaf}>
      {/* Only an open file is picked: a folder opened or shut isn't. */}
      <div style={style} className={clsx("file-node", node.isLeaf && node.id === open && "selected")} data-path={node.id}>
        <ChevronRight size={12} className={clsx("file-node-chevron", node.isOpen && "open", node.isLeaf && "leaf")} />
        {node.isLeaf ? <FileIcon name={node.data.name} size={14} /> : <FolderIcon size={14} />}
        <span className="file-node-name">{node.data.name}</span>
        {unsaved && <span className="file-node-unsaved" role="img" aria-label="Unsaved" />}
      </div>
    </RightClickMenu>
  );
}

/** The open files: their tabs, the one in front marked, a dot on those with unsaved edits. */
function FileTabs({ tab, name, onShow, onClose }: { tab: FilesTab; name: (file: string) => string; onShow: (file: string) => void; onClose: (file: string) => void }) {
  const drafts = useDrafts();
  const confirm = useConfirm();
  const fileMenu = useFileMenu();
  const close = (file: string) => void closeFileTab(file, confirm, onClose);
  if (tab.open.length === 0) return null;
  return (
    <Tabs.Root value={tab.active ?? ""} activationMode="manual" onValueChange={onShow}>
      <Tabs.List className="file-tabs" aria-label="Open files">
        {tab.open.map((file) => {
          const attachment = isAttachment(file);
          const label = attachment ? (attachmentOf(file)?.filename ?? "Attachment") : (file.split("/").pop() ?? file);
          return (
            <RightClickMenu key={file} entries={attachment ? [] : fileMenu(file, name(file))} disabled={attachment}>
              <div
                className={clsx("file-tab", file === tab.active && "selected")}
                onAuxClick={(e) => e.button === 1 && close(file)}
              >
                <Tabs.Trigger value={file} className="file-tab-main">
                  {/* Its whole path in a tooltip, not a native title (its dot says it's unsaved). */}
                  <Tip label={attachment ? label : name(file)}>
                    <span className="label">{label}</span>
                  </Tip>
                  {drafts.has(file) && <span className="file-tab-unsaved" role="img" aria-label="Unsaved" />}
                </Tabs.Trigger>
                <TabClose kind="file" label={label} onClose={() => close(file)} />
              </div>
            </RightClickMenu>
          );
        })}
      </Tabs.List>
    </Tabs.Root>
  );
}

/** The file in front: as it is on disk (read again every few seconds), or with the user's edits, which ⌘S in the tab saves. */
function OpenFile({ file, line, at, error: saveError }: { file: string; line: number | null; at: number; error: string | null }) {
  // Read again while it's in front, not while it's kept behind another (or its tab out of sight).
  const { data, error, refetch } = useQuery({ ...fileQuery(file), refetchInterval: (query) => (query.state.status === "error" ? false : 4000), refetchOnWindowFocus: true, enabled: useShown() });
  const draft = useDrafts().get(file) ?? null;
  useErrorPopup(error, "Couldn’t open the file", () => void refetch());
  useErrorPopup(saveError, "Couldn’t save the file");
  if (!data) return error ? null : <PageLoading label="Opening the file" />;
  if (data.kind === "binary") return <EmptyState>Binary file</EmptyState>;
  if (data.kind === "too-big") return <EmptyState>Too big to show ({Math.round(data.size / 1024 / 1024)} MB)</EmptyState>;
  return <Editor file={file} text={draft ?? data.text} line={line} at={at} onChange={(text) => setDraft(file, text === data.text ? null : text)} />;
}
