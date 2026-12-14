import type { Metadata } from "next";
import Link from "next/link";
import { formatBlogDate, getBlogPosts, siteUrl } from "../../lib/blogs";
import styles from "./blog.module.css";

export const metadata: Metadata = {
  title: "Blog | Void",
  alternates: { canonical: `${siteUrl}/blogs` },
};

export default function BlogIndex() {
  return (
    <>
      <h1 className={styles.title}>Blog</h1>
      <ul className={styles.posts}>
        {getBlogPosts().map((post) => (
          <li key={post.slug}>
            <Link className={styles.postLink} href={`/blogs/${post.slug}`}>
              <h2>{post.title}</h2>
              <time className={styles.date} dateTime={post.publishedAt}>{formatBlogDate(post.publishedAt)}</time>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
