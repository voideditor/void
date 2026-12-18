import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatBlogDate, getBlogPost, getBlogPosts, siteUrl } from "../../../lib/blogs";
import BlogContent from "../mdx";
import styles from "../blog.module.css";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return getBlogPosts().map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) notFound();
  const url = `${siteUrl}/blogs/${post.slug}`;
  return {
    title: `${post.title} | Void`,
    description: post.description,
    alternates: { canonical: url },
    openGraph: {
      type: "article", title: post.title, description: post.description,
      url, publishedTime: post.publishedAt, authors: [post.author],
    },
    twitter: { card: "summary", title: post.title, description: post.description },
  };
}

export default async function BlogPost({ params }: Props) {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) notFound();
  return (
    <article>
      <header>
        <h1 className={styles.title}>{post.title}</h1>
        <div className={styles.date}>
          {post.author} · <time dateTime={post.publishedAt}>{formatBlogDate(post.publishedAt)}</time>
        </div>
      </header>
      <div className={styles.content}>
        <BlogContent source={post.content} />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        "@context": "https://schema.org", "@type": "BlogPosting",
        headline: post.title, description: post.description, datePublished: post.publishedAt,
        url: `${siteUrl}/blogs/${post.slug}`,
        author: { "@type": "Person", name: post.author },
      }).replace(/</g, "\\u003c") }} />
    </article>
  );
}
