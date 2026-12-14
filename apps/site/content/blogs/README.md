# Void blog

Add posts here as `.mdx` files. Each filename becomes `/blogs/<filename>`; `/blogs` lists posts by publication date.
Start each post with quoted `title`, `author`, `description`, and `publishedAt` frontmatter; the author is shown beside the date. Files starting with `_` are drafts.

The migrated `coding-agent-paradigms-in-2027.mdx` is the current editable source. Its wording, metadata and image paths
were copied unchanged from the updated portfolio document. Images, editable Excalidraw drawings and their font license
are in `apps/site/public/full-duplex`. `Image` and `LabeledImage` are available in MDX, with the latter preserving captions.

Run `pnpm --filter @void/site build` from the repository root to check all published posts.
