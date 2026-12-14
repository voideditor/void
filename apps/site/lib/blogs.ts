import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { cache } from "react";

export const siteUrl = "https://void-dispatch.com";

export type BlogPost = {
  slug: string;
  title: string;
  description: string;
  author: string;
  publishedAt: string;
  content: string;
};

export const getBlogPosts = cache((): BlogPost[] => {
  const directory = path.join(process.cwd(), "content", "blogs");
  return fs.readdirSync(directory)
    .filter((file) => file.endsWith(".mdx") && !file.startsWith("_"))
    .map((file) => {
      const { data, content } = matter(fs.readFileSync(path.join(directory, file), "utf8"));
      for (const key of ["title", "description", "author", "publishedAt"]) {
        if (typeof data[key] !== "string") throw new Error(`${file}: missing ${key}`);
      }
      if (Number.isNaN(Date.parse(data.publishedAt))) throw new Error(`${file}: invalid publishedAt`);
      return {
        slug: file.slice(0, -4),
        title: data.title,
        description: data.description,
        author: data.author,
        publishedAt: data.publishedAt,
        content,
      };
    })
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
});

export function getBlogPost(slug: string) {
  return getBlogPosts().find((post) => post.slug === slug);
}

export function formatBlogDate(date: string) {
  return new Date(date).toLocaleDateString("en-US", {
    month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}
