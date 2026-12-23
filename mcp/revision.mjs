import { z } from "zod";
import { compareGraphs, indexGraph, walk } from "../dist/core/flowlens.mjs";
import { evidence, evidenceInput } from "./evidence.mjs";
import { documentRef, QueryError } from "./references.mjs";

const { path, source, ref, maxItems, maxBytes } = evidenceInput;
const revision = z.object({ path, source, ref }).strict().describe("One path, source or document ref");
const endpoint = z.string().min(1).max(1024);
export const revisionInput = {
  before: revision, after: revision, start: endpoint, target: endpoint.optional(),
  offset: z.number().int().nonnegative().optional(), maxItems, maxBytes,
};

function read(resolve, input, side) {
  try {
    const { id, index, entry, node } = resolve(input);
    if (!entry || node) throw new QueryError("DOCUMENT_REQUIRED");
    if (!entry.result.ok || !entry.result.doc.nodes.length) throw new QueryError("IMPORT_FAILED");
    const { doc, warnings } = entry.result;
    return { side, ref: documentRef(id, index), source: entry.document.source, doc, warnings };
  } catch (error) {
    if (error instanceof QueryError) throw new QueryError(side.toUpperCase() + "_" + error.message);
    throw error;
  }
}

// Emit shared prefixes once per revision, even for a long chain of lost destinations.
function traversal(input, start, rows) {
  const graph = indexGraph(input.doc);
  const tree = walk(graph, start, "down");
  const edges = new Map(input.doc.edges.map(e => [e.id, e]));
  const emitted = new Set();
  function state(id) {
    if (!tree || !graph.has(id)) return "missing-endpoint";
    if (tree.distances.has(id)) return "found";
    return input.warnings.length ? "incomplete" : "unreachable";
  }
  function witness(id) {
    const steps = [];
    while (tree?.parents.has(id) && !emitted.has(id)) {
      emitted.add(id);
      const edge = edges.get(tree.via.get(id));
      const from = tree.parents.get(id);
      steps.push({ type: "step", revision: input.side, from, to: id, depth: tree.distances.get(id),
        edgeId: edge.id, kind: edge.kind, directed: edge.directed, label: edge.label, sourceRef: edge.sourceRef });
      id = from;
    }
    rows.push(...steps.reverse());
  }
  return { tree, state, witness };
}

function outcome(before, after) {
  if ([before, after].includes("missing-endpoint")) return "missing-endpoint";
  if ([before, after].includes("incomplete")) return "incomplete";
  if (before === after) return before === "found" ? "preserved" : "disconnected";
  return before === "found" ? "lost" : "gained";
}

function element(item) {
  if (!item) return;
  const { id, label, kind, source, target, directed, parent, sourceRef } = item;
  return { id, label, kind, source, target, directed, parent, sourceRef };
}

function compare([before, after], { start, target }) {
  const result = compareGraphs(before.doc, after.doc);
  if (!result.ok) throw new QueryError("INCOMPATIBLE_" + result.reason.toUpperCase().replaceAll("-", "_"));
  const rows = [];
  for (const input of [before, after]) {
    for (const { line } of input.warnings) rows.push({ type: "warning", revision: input.side, line });
  }
  const left = traversal(before, start, rows);
  const right = traversal(after, start, rows);
  if (!left.tree && !right.tree) throw new QueryError("UNKNOWN_NODE");
  const destinations = target !== undefined ? [target] :
    new Set([...(left.tree?.parents.keys() ?? []), ...(right.tree?.parents.keys() ?? [])]);
  let missing = !left.tree || !right.tree;
  if (missing && target === undefined) {
    rows.push({ type: "route", target: start, status: "missing-endpoint",
      before: left.state(start), after: right.state(start) });
  }
  for (const id of destinations) {
    const a = left.state(id), b = right.state(id);
    if (target === undefined && a === b) continue;
    const status = outcome(a, b);
    if (status === "missing-endpoint") missing = true;
    rows.push({ type: "route", target: id, status, before: a, after: b });
    left.witness(id);
    right.witness(id);
  }
  for (const { source, target, directed, leftIds, rightIds } of result.ambiguities) {
    rows.push({ type: "ambiguity", source, target, directed, beforeCount: leftIds.length, afterCount: rightIds.length });
  }
  let changes = 0;
  for (const type of ["nodes", "edges"]) {
    for (const change of result.diff[type]) {
      if (change.status === "unchanged") continue;
      changes++;
      rows.push({ type: type === "nodes" ? "node" : "edge", status: change.status,
        fields: change.changedFields, before: element(change.left), after: element(change.right) });
    }
  }
  const warnings = { before: before.warnings.length, after: after.warnings.length };
  const info = { type: "revision", ref: before.ref, afterRef: after.ref, start, target,
    sameSource: before.source === after.source, changes, warnings, ambiguities: result.ambiguities.length,
    coverage: missing || warnings.before || warnings.after || result.ambiguities.length ? "incomplete" : "complete" };
  const references = { before: { ref: before.ref }, after: { ref: after.ref } };
  return { info, rows, references, continuation: { start, target }, project: row => row };
}

export function revisionEvidence(resolve, args) {
  const pinned = args.before.ref && args.after.ref;
  return evidence(() => [read(resolve, args.before, "before"), read(resolve, args.after, "after")],
    args, compare, !!pinned);
}
