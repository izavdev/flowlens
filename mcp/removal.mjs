import { z } from "zod";
import { removalImpact } from "../dist/core/flowlens.mjs";
import { graphInput } from "./graph-query.mjs";
import { documentRef, occurrenceRef, QueryError } from "./references.mjs";

export const removalInput = {
  ref: graphInput.ref.unwrap().describe("Occurrence ID to exclude with confirmed equivalents"),
  start: graphInput.start.unwrap().describe("Surviving source node ID in each diagram"),
  target: graphInput.target.unwrap().describe("Surviving destination node ID in each diagram"),
  maxDepth: graphInput.maxDepth,
  // Confirmation and witness rows can outnumber graph elements.
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  maxItems: graphInput.maxItems,
  maxBytes: graphInput.maxBytes,
};

export function removalPage({ id, documents, workspace, entry, node }, { ref, start, target, maxDepth = 8 }) {
  if (!node || node.kind === "container") throw new QueryError("OCCURRENCE_REQUIRED");
  const selected = { documentId: entry.document.id, elementId: node.id };
  const rows = [];
  const exclusions = new Map();
  let staleDecisions = 0;
  if (workspace) {
    const { matching, entities } = workspace;
    const anchor = entities.get({ workspaceId: workspace.id, ...selected });
    if (!anchor) throw new QueryError("OCCURRENCE_REQUIRED");
    const group = new Set(matching.members(anchor));
    for (const { documentId, elementId } of group) {
      if (!exclusions.has(documentId)) exclusions.set(documentId, new Set());
      exclusions.get(documentId).add(elementId);
    }
    matching.decisions.forEach((record, decisionIndex) => {
      if (matching.unresolved(record)) {
        staleDecisions++;
      } else if (record.type === "confirm" && group.has(matching.resolve(record.left))) {
        rows.push({ type: "confirmation", decisionIndex, left: record.left, right: record.right });
      }
    });
  } else {
    exclusions.set(selected.documentId, new Set([node.id]));
  }

  let incomplete = staleDecisions > 0;
  for (const [index, { document, result }] of documents.entries()) {
    const documentId = documentRef(id, index);
    const summary = { type: "document", documentId, workspaceDocumentId: document.id, name: document.name };
    if (!result.ok) {
      incomplete = true;
      rows.push({ ...summary, status: "import-failed" });
      continue;
    }
    const removed = exclusions.get(document.id);
    if (!removed) continue;
    const { doc, warnings } = result;
    const impact = removalImpact(doc, removed, start, target, maxDepth);
    const negative = ["lost", "already-disconnected"].includes(impact.status);
    const status = warnings.length && negative ? "incomplete" : impact.status;
    if (warnings.length || !["preserved", "lost", "already-disconnected"].includes(status)) incomplete = true;
    rows.push({ ...summary, status, warnings: warnings.length, diagramKind: doc.meta.diagramKind });
    doc.nodes.forEach((n, i) => {
      if (removed.has(n.id)) rows.push({ type: "excluded", documentId, id: n.id,
        occurrenceId: occurrenceRef(documentId, i), sourceRef: n.sourceRef });
    });
    const edges = new Map(doc.edges.map(e => [e.id, e]));
    for (const phase of ["before", "after"]) {
      for (const step of impact[phase] ?? []) {
        const { kind, directed, label, sourceRef } = edges.get(step.edgeId);
        rows.push({ type: "step", documentId, phase, ...step, kind, directed, label, sourceRef });
      }
    }
  }
  const continuation = { start, target, maxDepth };
  const info = { type: "impact", ref, ...continuation, affectedDocuments: exclusions.size,
    staleDecisions, coverage: incomplete ? "incomplete" : "complete" };
  return { info, rows, continuation, project: row => row };
}
