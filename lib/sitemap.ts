/**
 * Sitemap generation utilities for OntoKit.
 *
 * Generates a static sitemap.xml file that can be served directly by Nginx
 * or the Next.js static file server. The backend triggers regeneration
 * via HTTP POST when public projects change.
 */

import { readdirSync } from "fs";
import { readFile, writeFile } from "fs/promises";
import { join } from "path";

const SITE_URL = process.env.SITE_URL || "http://localhost:3000";
const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const SITEMAP_PATH =
  process.env.SITEMAP_OUTPUT_PATH || `${process.cwd()}/public/sitemap.xml`;

/** Route prefixes excluded from the sitemap (auth-required or disallowed by robots.txt). */
const DISALLOWED_PREFIXES = ["/api", "/auth", "/settings", "/projects/new"];
const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/**
 * Scan the app/ directory for all page.tsx files and return the public static routes.
 * Excludes dynamic routes (containing `[`) and routes matching DISALLOWED_PREFIXES.
 */
function discoverStaticPages(): string[] {
  const appDir = join(process.cwd(), "app");
  const entries = readdirSync(appDir, { recursive: true }) as string[];

  return entries
    .filter((entry) => entry.endsWith("page.tsx"))
    .map((entry) => {
      // app/docs/changelog/page.tsx → /docs/changelog
      const route = "/" + entry.replace(/\/page\.tsx$/, "").replace(/^page\.tsx$/, "");
      return route === "/" ? "/" : route.replace(/\/$/, "");
    })
    .filter((route) => !route.includes("["))
    .filter((route) =>
      !DISALLOWED_PREFIXES.some(
        (prefix) => route === prefix || route.startsWith(prefix + "/"),
      ),
    )
    .sort();
}

interface ProjectListItem {
  id: string;
  updated_at: string;
}

interface ProjectListResponse {
  items: ProjectListItem[];
  total: number;
  unfiltered_total: number;
}

function buildUrlEntry(loc: string, lastmod?: string): string {
  const lines = [`  <url>`, `    ${buildLocationTag(loc)}`];
  if (lastmod) {
    lines.push(`    <lastmod>${escapeXmlText(lastmod)}</lastmod>`);
  }
  lines.push(`  </url>`);
  return lines.join("\n");
}

function buildLocationTag(url: string): string {
  return `<loc>${escapeXmlText(SITE_URL + url)}</loc>`;
}

function escapeXmlText(value: string): string {
  return value.replace(/[&<>"']/g, (character) => XML_ESCAPES[character]);
}

function buildSitemapXml(entries: string[]): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    ...entries,
    `</urlset>`,
    ``,
  ].join("\n");
}

/**
 * Fetch all public projects from the backend and generate a complete sitemap.xml.
 */
export async function generateSitemap(): Promise<void> {
  const entries: string[] = [];

  // Static pages (auto-discovered from app/ directory)
  for (const page of discoverStaticPages()) {
    entries.push(buildUrlEntry(page));
  }

  // Fetch all public projects (paginated, API max is 100 per page)
  try {
    let skip = 0;
    const limit = 100;
    let hasMore = true;
    while (hasMore) {
      const res = await fetch(
        `${API_BASE}/api/v1/projects?filter=public&limit=${limit}&skip=${skip}`
      );
      if (!res.ok) break;
      const data: ProjectListResponse = await res.json();
      for (const project of data.items) {
        entries.push(
          buildUrlEntry(`/projects/${project.id}`, project.updated_at)
        );
      }
      skip += limit;
      hasMore = data.items.length === limit;
    }
  } catch {
    // If the backend is unreachable, generate sitemap with static pages only
  }

  await writeFile(SITEMAP_PATH, buildSitemapXml(entries), "utf-8");
}

/**
 * Add a single URL entry to the existing sitemap.xml.
 * If the file doesn't exist, generates a full sitemap instead.
 */
export async function addSitemapEntry(
  url: string,
  lastmod?: string
): Promise<void> {
  let xml: string;
  try {
    xml = await readFile(SITEMAP_PATH, "utf-8");
  } catch {
    // File doesn't exist — generate from scratch
    await generateSitemap();
    return;
  }

  const entry = buildUrlEntry(url, lastmod);
  // A function replacement preserves literal dollar signs in the entry.
  const updatedXml = removeUrlEntry(xml, url).replace(
    "</urlset>",
    () => `${entry}\n</urlset>`,
  );

  await writeFile(SITEMAP_PATH, updatedXml, "utf-8");
}

/**
 * Remove a URL entry from the existing sitemap.xml.
 */
export async function removeSitemapEntry(url: string): Promise<void> {
  let xml: string;
  try {
    xml = await readFile(SITEMAP_PATH, "utf-8");
  } catch {
    // File doesn't exist — nothing to remove
    return;
  }

  await writeFile(SITEMAP_PATH, removeUrlEntry(xml, url), "utf-8");
}

function removeUrlEntry(xml: string, url: string): string {
  const locationTag = escapeRegExp(buildLocationTag(url));
  const entryPattern = new RegExp( // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp  Reason: escapeRegExp() protects the interpolated location tag.
    `\\s*<url>\\s*${locationTag}[\\s\\S]*?</url>`,
    "g"
  );
  return xml.replace(entryPattern, "");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
