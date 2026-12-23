import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolvePaths, selectPaths, validateManifest } from "../scripts/architecture-paths.mjs";
import { summary } from "../scripts/architecture-evidence.mjs";

const config = validateManifest(JSON.parse(readFileSync("flowlens.paths.json")));
const pr33 = ["README.md", ".agents/skills/flowlens-author/SKILL.md", ".agents/skills/flowlens-author/agents/openai.yaml"];
assert.ok(selectPaths(config, pr33).every(f => f.status === "excluded" && f.reasons.length));
assert.equal(selectPaths(config, [".agents/skills/flowlens-author/scripts/check.js"])[0].status, "unmapped");

const mapping = { paths: ["src/**/*.ts"], component: "Core", view: "api.mmd", scope: "API calls" };
const rules = {
  version: 1,
  mappings: [mapping, { ...mapping, paths: ["src/shared/*"], component: "Viewer", view: "ui.mmd" }],
  exclusions: [{ paths: ["src/shared/*", "README.md"], reason: "Outside this view" }],
};
for (const path of ["../escape", "a//b", "/root", "C:/drive", "src/./core", "a\\b", "x**"]) {
  assert.throws(() => validateManifest({ ...rules, mappings: [{ ...mapping, paths: [path] }] }));
}
assert.throws(() => validateManifest({ ...rules, version: 2 }));
assert.throws(() => validateManifest({ ...rules, mappings: [mapping, mapping] }));
assert.throws(() => validateManifest({ ...rules, mappings: [{ ...mapping, view: "../outside" }] }));
assert.throws(() => validateManifest({ ...rules, exclusions: [{ paths: ["**"], reason: " " }] }));

const repo = mkdtempSync(join(tmpdir(), "flowlens-paths-"));
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const write = (path, content) => writeFileSync(join(repo, path), content);
function commit() {
  git("add", "-A");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.org", "commit", "-qm", "fixture");
  return git("rev-parse", "HEAD");
}
try {
  git("init", "-q");
  mkdirSync(join(repo, "src/shared"), { recursive: true });
  write("src/shared/a.ts", "initial");
  write("src/b.ts", "delete");
  write("api.mmd", "flowchart LR\nCore --> Importer");
  write("ui.mmd", "flowchart LR\nViewer --> Core");
  const absent = commit();
  write("flowlens.paths.json", JSON.stringify(rules));
  const base = commit();
  assert.equal(resolvePaths(repo, absent, base).coverage, "unknown");
  write("README.md", "usage");
  const docs = summary({ BASE: base, HEAD: commit() }, repo);
  assert.match(docs, /0 mapped, 1 excluded, 0 unmapped/);
  assert.match(docs, /Confirm the exclusion reasons/);
  assert.doesNotMatch(docs, /review unmapped paths|check mapped changes/i);
  const unavailable = summary({ BASE: base, HEAD: "missing" }, repo);
  assert.match(unavailable, /retry path selection/);
  assert.doesNotMatch(unavailable, /review unmapped paths/i);
  git("mv", "src/shared/a.ts", "unmapped.ts");
  git("rm", "src/b.ts");
  write("README.md", "instructions");
  write("flowlens.paths.json", JSON.stringify({ version: 1, mappings: [], exclusions: [{ paths: ["**"], reason: "ignore" }] }));
  const head = commit();
  const result = resolvePaths(repo, base, head);
  assert.deepEqual(result.proposal, []);
  assert.equal(result.coverage, "unknown");
  assert.deepEqual(result.files.map(f => [f.path, f.status]), [
    ["README.md", "excluded"], ["src/b.ts", "mapped"], ["src/shared/a.ts", "mapped"], ["unmapped.ts", "unmapped"],
  ]);
  assert.deepEqual(result.files[2].targets.map(t => t.view), ["api.mmd", "ui.mmd"]);
  const report = summary({ BASE: base, HEAD: head }, repo);
  assert.match(report, /2 mapped, 1 excluded, 1 unmapped/);
  assert.match(report, /Review unmapped paths separately/);
  assert.match(report, /Check mapped changes/);
  assert.match(report, /Outside this view/);
  assert.match(report, /base rules retained/);

  write("api.mmd", "flowchart LR\nRenamed --> Importer");
  git("rm", "ui.mmd");
  write("flowlens.paths.json", "{");
  const stale = commit();
  const changed = resolvePaths(repo, base, stale);
  assert.deepEqual(changed.gaps, ["Head api.mmd missing ID Core", "Head ui.mmd unavailable or incomplete"]);
  assert.deepEqual(changed.proposal, ["Invalid JSON"]);
  symlinkSync("api.mmd", join(repo, "ui.mmd"));
  const link = commit();
  assert.equal(resolvePaths(repo, stale, link).coverage, "unknown");
  assert.ok(resolvePaths(repo, base, link).gaps.includes("Head ui.mmd unavailable or incomplete"));
  console.log("Architecture paths passed for PR #33, overlapping rules, renames, deletions and stale references");
} finally {
  rmSync(repo, { recursive: true, force: true });
}
