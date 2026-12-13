import { Markdown } from "@tiptap/markdown";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useCallback, useEffect, useRef } from "react";

/** How long after its last change it's saved (as it's left, at once). */
const SAVE_AFTER = 400;

/**
 * A document read and written in place (docs/design.md, Document): markdown, shown as a message's is (`.markdown`) and
 * written as it shows (# a heading, - a list, **bold**, `code`, > a quote; a line break kept), saved as markdown a moment
 * after its last change, as it's left, and as it closes.
 */
export function MarkdownDoc({ text, label, onSave }: { text: string; label: string; onSave: (markdown: string) => void }) {
  const save = useRef(onSave);
  const pending = useRef<{ markdown: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => {
    save.current = onSave;
  });
  const flush = useCallback(() => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    save.current(pending.current.markdown);
    pending.current = null;
  }, []);
  useEffect(() => flush, [flush]);
  const editor = useEditor({
    extensions: [StarterKit, Markdown.configure({ markedOptions: { breaks: true } })],
    content: text,
    contentType: "markdown",
    editorProps: { attributes: { class: "markdown doc", "aria-label": label } },
    onUpdate: ({ editor: changed }) => {
      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = { markdown: changed.getMarkdown(), timer: setTimeout(flush, SAVE_AFTER) };
    },
    onBlur: flush,
  });
  return <EditorContent editor={editor} />;
}
