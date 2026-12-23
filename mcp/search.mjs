import { z } from "zod";
import { workspaceSearch } from "../dist/core/flowlens.mjs";
import { evidenceInput } from "./evidence.mjs";
import { documentRef, occurrenceRef, QueryError } from "./references.mjs";

export const searchInput = {
  query: z.string().trim().min(1).max(256).describe("Entity name, ID or alias"),
  path: evidenceInput.path,
  ref: evidenceInput.ref.describe("Snapshot ref or occurrenceId to use as the comparison anchor"),
  offset: evidenceInput.offset,
  maxItems: evidenceInput.maxItems,
  maxBytes: evidenceInput.maxBytes,
};

export function searchWorkspace({ id, documents, workspace, entry, node }, { query, ref }) {
  if (!workspace) throw new QueryError("WORKSPACE_REQUIRED");
  if (entry && !node) throw new QueryError("OCCURRENCE_REQUIRED");
  const { entities, matching } = workspace;
  const lookup = (documentId, elementId) => entities.get({ workspaceId: workspace.id, documentId, elementId });
  const hits = new Map();
  for (const hit of workspaceSearch(workspace).search(query)) {
    if (hit.type === "document") continue;
    const item = lookup(hit.documentId, hit.elementId);
    if (!hits.has(item)) hits.set(item, hit);
  }

  // Use actual node positions, including containers omitted from the entity index.
  const locations = new Map();
  const skipped = [];
  let warnings = 0;
  for (const [index, { document, result }] of documents.entries()) {
    if (!result.ok) {
      skipped.push(document.id);
      continue;
    }
    warnings += result.warnings.length;
    const documentId = documentRef(id, index);
    result.doc.nodes.forEach((n, i) => {
      const item = lookup(document.id, n.id);
      if (item) locations.set(item, { documentId, occurrenceId: occurrenceRef(documentId, i) });
    });
  }

  const anchor = node ? lookup(entry.document.id, node.id) : hits.keys().next().value;
  if (node && !anchor) throw new QueryError("OCCURRENCE_REQUIRED");
  const group = matching.groupKeys();
  const anchorGroup = anchor && group(anchor);
  const rejected = new Set();
  let staleDecisions = 0;
  for (const record of matching.decisions) {
    if (matching.unresolved(record)) {
      staleDecisions++;
    } else if (anchor && record.type === "reject") {
      const left = group(matching.resolve(record.left));
      const right = group(matching.resolve(record.right));
      if (left === anchorGroup) rejected.add(right);
      if (right === anchorGroup) rejected.add(left);
    }
  }

  // Keep ranked hits first, then include their confirmed equivalents even when
  // the other document uses a completely different spelling.
  const rows = [...hits.keys()];
  const selected = new Set(rows.map(group));
  const groups = new Map();
  for (const [item, location] of locations) {
    const key = group(item);
    if (!selected.has(key)) continue;
    // Use snapshot order so the group ID survives a different query or anchor.
    if (!groups.has(key)) groups.set(key, location.occurrenceId);
    if (!hits.has(item)) rows.push(item);
  }
  const info = {
    type: "occurrences", ref: id, anchorId: locations.get(anchor)?.occurrenceId,
    coverage: skipped.length || warnings || staleDecisions ? "incomplete" : "complete",
    skipped: skipped.length, skippedIds: skipped.slice(0, 3), warnings, staleDecisions,
  };
  function project(item) {
    const key = group(item);
    const hit = hits.get(item);
    const relation = item === anchor ? "anchor" : key === anchorGroup ? "confirmed"
      : rejected.has(key) ? "rejected" : "unconfirmed";
    return {
      ...locations.get(item), workspaceDocumentId: item.documentId, name: item.documentName,
      diagramKind: item.diagramKind, id: item.elementId, label: item.label, kind: item.kind,
      sourceRef: item.sourceRef, relation, groupId: groups.get(key),
      match: hit?.type ?? "confirmed-link", alias: hit?.type === "alias" ? hit.title : undefined,
    };
  }
  return { info, rows, project, continuation: { query, ref: ref ?? id } };
}
