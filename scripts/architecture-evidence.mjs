import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rules = JSON.parse(readFileSync(new URL("../docs/architecture/routes.json", import.meta.url)));
const view = "docs/architecture/overview.mmd";

// Selection hints only. Never infer a code dependency from a filename.
function component(path) {
  if (path === view) return "Diagram";
  if (path === "action.yml" || path === "scripts/action.mjs") return "GitHubAction";
  if (path.startsWith("cli/") || path === "scripts/build-cli.mjs") return "CLI";
  if (path.startsWith("mcp/")) return "MCP";
  if (path === "src/main.ts") return "Viewer";
  if (path.startsWith("src/") || path === "scripts/build-core.mjs") return "Core candidate";
  return "Unmapped";
}

export function summary({ BASE, HEAD, REPORT, CHECK_STATUS }, cwd) {
  const lines = [
    "## Architecture evidence · advisory",
    "",
    `Base \`${BASE}\` → head \`${HEAD}\``,
    "",
    "### Changed paths · selection hints",
  ];
  try {
    const paths = execFileSync("git", ["diff", "--no-renames", "--name-only", "-z", BASE, HEAD, "--"], {
      cwd, encoding: "utf8", timeout: 15000, maxBuffer: 4 * 1024 * 1024,
    }).split("\0").filter(Boolean);
    lines.push("", `${paths.length} changed paths, ${paths.filter(p => component(p) === "Unmapped").length} unmapped.`, "");
    for (const path of paths.slice(0, 20)) {
      const safe = path.replace(/[^a-zA-Z0-9_./ -]/g, "?");
      lines.push(`- ${component(path)} · \`${safe.slice(0, 160)}${safe.length > 160 ? "…" : ""}\``);
    }
    if (paths.length > 20) lines.push(`- ${paths.length - 20} more paths omitted`);
  } catch {
    lines.push("", "Path coverage unknown. Could not compare revisions.");
  }
  lines.push("", "### CLI evidence", "", `View · \`${view}\` · ${CHECK_STATUS || "unavailable"}`, "");
  if (REPORT) {
    const report = JSON.parse(readFileSync(REPORT));
    const warnings = report.inputs.reduce((sum, input) => sum + input.warnings.length, 0);
    lines.push(`${report.changes.length} graph changes, ${warnings} import warnings, ${report.ambiguities.length} ambiguities. Coverage · ${report.coverage}.`, "");
    for (const { from, to } of rules.requiredRoutes) {
      const finding = report.policy?.findings.find(f => f.rule === "requiredRoutes" && f.nodes[0] === from && f.nodes[1] === to);
      const result = finding?.reason ?? (report.policy && report.coverage === "complete" ? "reachable" : "unknown");
      lines.push(`- ${from} → ${to} · ${result}`);
    }
  } else {
    lines.push("Diagram delta and routes unknown. Check the baseline, head view and CLI diagnostics.");
  }
  lines.push("", "### Review needed", "",
    "Source parity is unknown even when the diagram is identical. No agent assessment ran. Check changed callers against the view and review unmapped paths separately.", "");
  return lines.join("\n");
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(process.env, "source"));
}
