import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const failures = [];

function fail(message) {
  failures.push(message);
}

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else files.push(path);
  }
  return files;
}

const html = readFileSync("dist/index.html", "utf8");
const files = walk("dist");
const text = files
  .filter((file) => /\.(html|css|js|svg|txt)$/.test(file))
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

const required = [
  "O que você salvou pode virar trabalho.",
  "Entrar na lista",
  "Junte referências",
  "Gere protótipos",
  "Refine",
  "Copiar a legenda",
  "O texto visual faz parte da imagem. A legenda do post é separada.",
  "Exemplo ilustrativo",
  "application/ld+json",
  "SoftwareApplication",
  "Organization",
  "og:image",
  'id="waitlist-form"',
];

for (const snippet of required) {
  const haystack = snippet.startsWith("aspect-ratio") || snippet.includes("_")
    ? text
    : html;
  if (!haystack.includes(snippet)) fail(`Missing: ${snippet}`);
}

const forbidden = [
  /\bdesigner\b/i,
  /\bcanva\b/i,
  /crie com ia/i,
  /em segundos/i,
  /em minutos/i,
  /sem depender/i,
  /depoimento/i,
  /linear-gradient/i,
  /radial-gradient/i,
  /gradient\s*\(/i,
  /\bpurple\b/i,
  /#7c3aed/i,
  /#8b5cf6/i,
  /phc_[a-z0-9]+/i,
  /posthog/i,
  /ola@/i,
];

for (const pattern of forbidden) {
  if (pattern.test(text)) fail(`Forbidden pattern ${pattern} matched the build`);
}

if (html.includes("<style")) fail("Inline style tag found; CSP expects external CSS");
if (!html.includes('rel="stylesheet"')) fail("Stylesheet link missing");

const css = files.filter((file) => file.endsWith(".css")).map((file) => readFileSync(file, "utf8")).join("\n");
for (const color of ["#f4f0e5", "#f6d550", "#123eab", "#2c2d2f"]) {
  if (!css.toLowerCase().includes(color)) fail(`Brand color ${color} missing from CSS`);
}
if (!/aspect-ratio:\s*1080\s*\/\s*1350/.test(css)) {
  fail("Example post is missing the 1080/1350 aspect ratio");
}

if (!files.some((file) => file.endsWith("404.html"))) fail("404.html missing");
if (!files.some((file) => file.endsWith("og.png"))) fail("og.png missing");
if (!files.some((file) => file.endsWith("sitemap-index.xml"))) fail("sitemap-index.xml missing");
if (!files.some((file) => file.endsWith("connector/index.html"))) fail("Connector page missing");
else if (!readFileSync("dist/connector/index.html", "utf8").includes("Em preparo")) fail("Connector status missing");
if ((html.match(/data-waitlist-cta/g) ?? []).length !== 3) fail("Expected three waitlist CTA placements");

const robots = readFileSync("dist/robots.txt", "utf8");
if (!robots.includes("https://compor.mathai.com.br/sitemap-index.xml")) {
  fail("robots.txt is missing the sitemap URL");
}

const headers = readFileSync("dist/_headers", "utf8");
const jsonLd = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
if (!jsonLd) fail("JSON-LD script missing");
else {
  const hash = createHash("sha256").update(jsonLd[1], "utf8").digest("base64");
  if (!headers.includes(`'sha256-${hash}'`)) fail("CSP hash does not match JSON-LD");
}

const token = (process.env.CF_WEB_ANALYTICS_TOKEN ?? "").trim();
const beacon = "https://static.cloudflareinsights.com/beacon.min.js";
if (token) {
  if (!html.includes(beacon)) fail("CF_WEB_ANALYTICS_TOKEN is set but the beacon is missing");
  if (!html.includes(token)) fail("Beacon markup is missing the build-time token");
  if (!headers.includes(beacon)) fail("CSP is missing the Web Analytics script");
  if (!headers.includes("cloudflareinsights.com")) fail("CSP is missing the Web Analytics connect host");
} else if (html.includes("cloudflareinsights.com") || headers.includes("cloudflareinsights.com")) {
  fail("Web Analytics beacon rendered without CF_WEB_ANALYTICS_TOKEN");
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("dist checks passed");
