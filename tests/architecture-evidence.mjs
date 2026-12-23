import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summary } from "../scripts/architecture-evidence.mjs";

const repo = mkdtempSync(join(tmpdir(), "architecture-"));
const view = "docs/architecture/overview.mmd";
const rules = "docs/architecture/routes.json";
// Keep CI independent of the live diagram during the advisory pilot.
const source = `flowchart LR
  GitHubAction --> CLI
  CLI --> Core
  Viewer --> Core
  MCP --> Core
`;
const write = (path, content) => writeFileSync(join(repo, path), content);
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
function commit(...paths) {
  git("add", "--", ...paths);
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "fixture");
  return git("rev-parse", "HEAD");
}

function review(BASE, HEAD, status) {
  write("output", "");
  write("summary", "");
  const result = spawnSync(process.execPath, ["scripts/action.mjs"], {
    env: {
      PATH: process.env.PATH, RUNNER_TEMP: repo, GITHUB_WORKSPACE: repo,
      GITHUB_OUTPUT: join(repo, "output"), GITHUB_STEP_SUMMARY: join(repo, "summary"),
      FLOWLENS_BASE: BASE, FLOWLENS_HEAD: HEAD, FLOWLENS_DIAGRAM: view, FLOWLENS_RULES: rules,
    }, encoding: "utf8",
  });
  const output = Object.fromEntries(readFileSync(join(repo, "output"), "utf8").trim().split("\n").map(s => s.split("=")));
  assert.equal(output.status, status, result.stdout + result.stderr);
  assert.equal(result.status, status === "input-error" ? 2 : 0);
  const text = summary({ BASE, HEAD, REPORT: output.report, CHECK_STATUS: output.status }, repo);
  assert.ok(text.includes(BASE) && text.includes(HEAD));
  assert.match(text, /Source parity is unknown/);
  const combined = readFileSync(join(repo, "summary"), "utf8") + "\n" + text;
  if (process.env.FLOWLENS_MEASURE) console.log(JSON.stringify(combined));
  else console.log(status, Buffer.byteLength(combined), "combined summary bytes");
  return text;
}

try {
  git("init", "-q");
  mkdirSync(join(repo, "docs/architecture"), { recursive: true });
  write(rules, readFileSync(rules));
  write("flowlens.paths.json", JSON.stringify({
    version: 1, mappings: [{ paths: ["mcp/**"], component: "MCP", view, scope: "Import" }],
  }));
  const missing = commit(rules, "flowlens.paths.json");
  write(view, source);
  const base = commit(view);
  assert.match(review(missing, base, "input-error"), /routes unknown/);

  mkdirSync(join(repo, "mcp"));
  write("mcp/server.mjs", "// changed caller");
  const code = review(base, commit("mcp/server.mjs"), "passed");
  assert.match(code, /Mapped · `mcp\/server.mjs` · MCP in/);
  assert.match(code, /0 graph changes/);
  assert.match(code, /Check mapped changes/);
  assert.doesNotMatch(code, /review unmapped paths/i);
  assert.equal(code.match(/ · reachable/g)?.length, 4);

  write(view, source + "  CLI --> Extra\n");
  assert.match(review(base, commit(view), "passed"), /GitHubAction → CLI · reachable/);

  write(view, source.replace("GitHubAction --> CLI", "GitHubAction --> Core"));
  const broken = review(base, commit(view), "warning");
  assert.match(broken, /GitHubAction → CLI · unreachable/);
  assert.match(broken, /CLI → Core · reachable/);

  write(view, source + "???\n");
  assert.match(review(base, commit(view), "warning"), /incomplete-input/);
} finally {
  rmSync(repo, { recursive: true, force: true });
}
