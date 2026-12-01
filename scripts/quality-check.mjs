import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const js = readFileSync("app.js", "utf8");

const ids = [...html.matchAll(/\\bid\\s*=\\s*["']([^"']+)["']/g)].map((m) => m[1]);
const idSet = new Set(ids);
const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);

if (duplicates.length) {
  console.error("Duplicate HTML IDs:", [...new Set(duplicates)].join(", "));
  process.exitCode = 1;
}

const references = [];
for (const match of js.matchAll(/getElementById\\(\\s*["']([^"']+)["']\\s*\\)/g)) {
  references.push({ id: match[1], kind: "getElementById" });
}
for (const match of js.matchAll(/querySelector(?:All)?\\(\\s*["']#([\\w-]+)["']\\s*\\)/g)) {
  references.push({ id: match[1], kind: "querySelector" });
}

const missing = references.filter(({ id }) => !idSet.has(id));
if (missing.length) {
  console.error(
    "JavaScript references missing HTML IDs:",
    missing.map(({ id, kind }) => `${kind}: #${id}`).join(", ")
  );
  process.exitCode = 1;
}

if (process.exitCode) {
  process.exit(process.exitCode);
}

console.log(`Quality checks passed: ${ids.length} HTML IDs; ${references.length} JavaScript ID references; no duplicates or missing IDs.`);
