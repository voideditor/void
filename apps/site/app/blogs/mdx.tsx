import type { ImgHTMLAttributes, ReactNode } from "react";
import { MDXRemote } from "next-mdx-remote/rsc";
import remarkGfm from "remark-gfm";
import styles from "./blog.module.css";

type BlogImageProps = ImgHTMLAttributes<HTMLImageElement> & { children?: ReactNode };

function BlogImage({ className, children: _children, alt, ...props }: BlogImageProps) {
  return <img {...props} alt={alt} className={[styles.image, className].filter(Boolean).join(" ")} loading="lazy" />;
}

function LabeledImage({ children, ...props }: BlogImageProps) {
  return (
    <figure className={styles.figure}>
      <BlogImage {...props} />
      <figcaption>{children}</figcaption>
    </figure>
  );
}

export default function BlogContent({ source }: { source: string }) {
  return (
    <MDXRemote
      source={source}
      options={{ mdxOptions: { remarkPlugins: [remarkGfm] } }}
      components={{ Image: BlogImage, LabeledImage }}
    />
  );
}
