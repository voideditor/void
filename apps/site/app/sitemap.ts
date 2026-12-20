import type { MetadataRoute } from "next";
import { getBlogPosts, siteUrl } from "../lib/blogs";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: siteUrl },
    { url: `${siteUrl}/privacy` },
    { url: `${siteUrl}/terms` },
    { url: `${siteUrl}/pricing` },
    { url: `${siteUrl}/enterprise` },
    { url: `${siteUrl}/blogs` },
    ...getBlogPosts().map((post) => ({ url: `${siteUrl}/blogs/${post.slug}` })),
  ];
}
