import { resolvePaths } from "./architecture-paths.mjs";
import { appendFileSync, readFileSync } from "node:fs";

const rules = JSON.parse(readFileSync(new URL("../docs/architecture/routes.json", import.meta.url)));
const view = "docs/architecture/overview.mmd";

function safe(value) {
  const clean = value.replace(/[^a-zA-Z0-9_./ -]/g, "?");
  return clean.slice(0, 160) + (clean.length > 160 ? "…" : "");
}

function describe(file) {
  const path = "`" + safe(file.path) + "`";
  if (file.status === "excluded") return `Excluded · ${path} · ${safe(file.reasons.join(", "))}`;
  if (file.status === "unmapped") return `Unmapped · ${path}`;
  const targets = file.targets.map(t => t.component + " in " + t.view + " - " + t.scope);
  return `Mapped · ${path} · ${safe(targets.join(", "))}`;
}

export function summary({ BASE, HEAD, REPORT, CHECK_STATUS }, cwd) {
  const lines = [
    "## Architecture evidence · advisory",
    "",
    `Base \`${BASE}\` → head \`${HEAD}\``,
    "",
    "### Changed paths · selection hints",
  ];
  const guidance = [];
  try {
    const { files, gaps, proposal, coverage } = resolvePaths(cwd, BASE, HEAD);
    const count = status => files.filter(f => f.status === status).length;
    if (count("mapped")) guidance.push("Check mapped changes against the selected views.");
    if (count("excluded")) guidance.push("Confirm the exclusion reasons still apply.");
    if (count("unmapped")) guidance.push("Review unmapped paths separately.");
    if (gaps.length) guidance.push("Resolve the mapping gaps above.");
    if (proposal) guidance.push("Review the proposed mapping separately.");
    lines.push("", `Path coverage · ${coverage}. ${count("mapped")} mapped, ${count("excluded")} excluded, ${count("unmapped")} unmapped.`, "");
    if (proposal) {
      lines.push("- Mapping change · base rules retained. " +
        (proposal.length ? safe(proposal.join(", ")) : "Proposed references validated separately."));
    }
    for (const gap of gaps.slice(0, 5)) lines.push("- Gap · " + safe(gap));
    if (gaps.length > 5) lines.push(`- ${gaps.length - 5} more gaps omitted`);
    for (const file of files.slice(0, 20)) lines.push("- " + describe(file));
    if (files.length > 20) lines.push(`- ${files.length - 20} more paths omitted`);
  } catch {
    lines.push("", "Path coverage unknown. Could not compare revisions.");
    guidance.push("Verify both revisions and retry path selection.");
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
    "Source parity is unknown even when the diagram is identical. No agent assessment ran.",
    ...guidance, "");
  return lines.join("\n");
}

if (import.meta.main) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(process.env, "source"));
}
