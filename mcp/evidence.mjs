import { z } from "zod";
import { documentRef, occurrenceRef, QueryError } from "./references.mjs";

export const evidenceInput = {
  path: z.string().min(1).max(1024).optional().describe("Diagram or .flowlens.json relative to the configured root"),
  source: z.string().min(1).optional().describe("Inline Mermaid, DOT or IGM JSON"),
  ref: z.string().regex(/^[a-f0-9]{32}(?:\.d(?:0|[1-9]\d{0,4})(?:\.n(?:0|[1-9]\d{0,4}))?)?$/).optional()
    .describe("Returned reference, documentId or occurrenceId"),
  offset: z.number().int().min(0).max(20_000).optional(),
  maxItems: z.number().int().min(1).max(100).optional(),
  maxBytes: z.number().int().min(512).max(65536).optional(),
};

export function failure(code) {
  return { isError: true, content: [{ type: "text", text: code }], structuredContent: { error: code } };
}

function metadata({ document, result }, documentId) {
  const info = { documentId, name: document.name, workspaceDocumentId: document.id };
  return result.ok
    ? { ...info, diagramKind: result.doc.meta.diagramKind, format: result.format, warnings: result.warnings.length }
    : { ...info, error: "IMPORT_FAILED" };
}

function select({ id, documents, entry, index, node }) {
  if (!entry) {
    const incomplete = documents.some(({ result }) => !result.ok || result.warnings.length);
    return {
      info: { type: "documents", ref: id, coverage: incomplete ? "incomplete" : "complete" },
      rows: documents, project: (row, i) => metadata(row, documentRef(id, i)),
    };
  }
  const { result } = entry;
  if (!result.ok) throw new QueryError("IMPORT_FAILED");
  const { nodes, edges } = result.doc;
  const documentId = documentRef(id, index);
  const occurrence = i => occurrenceRef(documentId, i);
  const info = { ...metadata(entry, documentId), coverage: result.warnings.length ? "incomplete" : "complete" };
  if (!node) {
    return {
      info: { ...info, type: "nodes", ref: documentId }, rows: nodes,
      project: ({ id, label, kind, sourceRef }, i) => ({ occurrenceId: occurrence(i), id, label, kind, sourceRef }),
    };
  }
  const ids = new Map(nodes.map((n, i) => [n.id, occurrence(i)]));
  return {
    info: { ...info, type: "edges", ref: ids.get(node.id) },
    rows: edges.filter(e => e.source === node.id || e.target === node.id),
    project: ({ id, kind, label, directed, source, target, sourceRef }) => ({
      id, kind, label, directed, source, target, sourceId: ids.get(source), targetId: ids.get(target), sourceRef,
    }),
  };
}

// Include MCP content in the byte budget without sending the graph payload twice.
export function evidence(resolve, args, selectPage = select, pinned = !!args.ref) {
  try {
    const { offset = 0, maxItems = 20, maxBytes = 8192 } = args;
    if (offset && !pinned) throw new QueryError("REFERENCE_REQUIRED");
    const { info, rows, project, continuation, references = { ref: info.ref } } = selectPage(resolve(args), args);
    if (offset > rows.length) throw new QueryError("INVALID_OFFSET");
    const items = [];
    function page() {
      const end = offset + items.length;
      const omitted = rows.length - end;
      const data = { ...info, items: items.slice(), omitted, truncated: omitted > 0 };
      if (omitted) data.next = { ...references, ...continuation, offset: end, maxItems, maxBytes };
      return { content: [{ type: "text", text: `${items.length} ${info.type}, ${omitted} remaining (${info.coverage})` }], structuredContent: data };
    }
    let result;
    const end = Math.min(rows.length, offset + maxItems);
    if (offset === end) {
      const empty = page();
      return Buffer.byteLength(JSON.stringify(empty)) <= maxBytes ? empty : failure("BUDGET_TOO_SMALL");
    }
    for (let i = offset; i < end; i++) {
      items.push(project(rows[i], i));
      const candidate = page();
      if (Buffer.byteLength(JSON.stringify(candidate)) > maxBytes) break;
      result = candidate;
    }
    return result ?? failure("BUDGET_TOO_SMALL");
  } catch (err) {
    return failure(err instanceof QueryError ? err.message : "QUERY_FAILED");
  }
}
