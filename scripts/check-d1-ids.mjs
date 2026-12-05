#!/usr/bin/env node
// Checks that the D1 ids CI migrates (web-deploy.yml's NYLON_DB_ID and
// NYLON_PREVIEW_DB_ID) are the ids the Workers bind (src/api and src/web
// cloudflare.config.ts). If they drift, CI migrates one database while the
// Worker reads another. Run by `bun run lint`.
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const UUID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
const errors = [];

function pick(text, pattern, where) {
  const match = text.match(new RegExp(pattern));
  if (!match) errors.push(`${where}: no match for /${pattern}/`);
  return match?.[1];
}

const api = read("src/api/cloudflare.config.ts");
const ids = {
  production: pick(api, `const PRODUCTION_DB_ID = "${UUID}"`, "src/api/cloudflare.config.ts"),
  preview: pick(api, `const PREVIEW_DB_ID = "${UUID}"`, "src/api/cloudflare.config.ts"),
};

const workflow = read(".github/workflows/web-deploy.yml");
const web = read("src/web/cloudflare.config.ts");
const found = {
  production: {
    ".github/workflows/web-deploy.yml": pick(workflow, `\\n  NYLON_DB_ID: ${UUID}`, "web-deploy.yml"),
    "src/web/cloudflare.config.ts": pick(web, `name: "nylon-db",\\s*id: "${UUID}"`, "src/web/cloudflare.config.ts"),
  },
  preview: {
    ".github/workflows/web-deploy.yml": pick(workflow, `\\n  NYLON_PREVIEW_DB_ID: ${UUID}`, "web-deploy.yml"),
    "src/web/cloudflare.config.ts": pick(web, `name: "nylon-preview-db",\\s*id: "${UUID}"`, "src/web/cloudflare.config.ts"),
  },
};

for (const [role, files] of Object.entries(found)) {
  for (const [file, id] of Object.entries(files)) {
    if (id && ids[role] && id !== ids[role]) {
      errors.push(`${file}: ${role} D1 id is ${id}, but src/api/cloudflare.config.ts binds ${ids[role]}`);
    }
  }
}

if (errors.length) {
  console.error(`D1 ids out of step:\n  ${errors.join("\n  ")}`);
  process.exit(1);
}
console.log("D1 ids match across web-deploy.yml and both cloudflare.config.ts files.");
