import { z } from "zod";
import { queryGraph } from "../dist/core/flowlens.mjs";
import { evidenceInput } from "./evidence.mjs";
import { documentRef, occurrenceRef, QueryError } from "./references.mjs";

export const graphInput = {
  ...evidenceInput,
  mode: z.enum(["path", "upstream", "downstream", "cycle"]),
  start: z.string().min(1).max(1024).optional().describe("Node ID, omit when ref is an occurrenceId"),
  target: z.string().min(1).max(1024).optional().describe("Destination node ID for path"),
  targetRef: evidenceInput.ref.describe("Destination occurrenceId in the same document, instead of target"),
  maxDepth: z.number().int().min(1).max(128).optional().describe("Maximum hops, default 8"),
};

export function graphPage({ id, entry, index, node }, args) {
  if (!entry) throw new QueryError("DOCUMENT_REQUIRED");
  if (!entry.result.ok) throw new QueryError("IMPORT_FAILED");
  const { doc, warnings } = entry.result;
  const documentId = documentRef(id, index);
  const { mode, start, targetRef, maxDepth = 8 } = args;
  if (node ? start !== undefined : start === undefined) throw new QueryError("INVALID_START");
  const targets = Number(args.target !== undefined) + Number(targetRef !== undefined);
  if (targets !== (mode === "path" ? 1 : 0)) throw new QueryError("INVALID_TARGET");

  const origin = node?.id ?? start;
  let target = args.target;
  if (targetRef) {
    if (!targetRef.startsWith(documentId + ".n")) throw new QueryError("TARGET_DOCUMENT_MISMATCH");
    target = doc.nodes[Number(targetRef.slice(documentId.length + 2))]?.id;
    if (target === undefined) throw new QueryError("INVALID_REFERENCE");
  }
  const result = queryGraph(doc, mode, origin, maxDepth, target);
  if (!result) throw new QueryError("UNKNOWN_NODE");
  const { steps, status } = result;
  const ids = new Map(doc.nodes.map((n, i) => [n.id, occurrenceRef(documentId, i)]));
  const edges = new Map(doc.edges.map(e => [e.id, e]));
  const incomplete = warnings.length > 0 && status !== "found" && status !== "depth-limit";
  const info = {
    type: "steps", mode, ref: ids.get(origin), documentId, name: entry.document.name,
    diagramKind: doc.meta.diagramKind, start: origin, target, maxDepth,
    status: incomplete ? "incomplete" : status,
    coverage: warnings.length ? "incomplete" : "complete", warnings: warnings.length,
    hops: status === "found" ? steps.length : undefined,
  };
  return {
    info, rows: steps, continuation: { mode, maxDepth, targetRef: ids.get(target) },
    project({ from, to, depth, edgeId }) {
      const { kind, directed, label, sourceRef } = edges.get(edgeId);
      return { from, to, depth, edgeId, kind, directed, label, sourceRef, fromId: ids.get(from), toId: ids.get(to) };
    },
  };
}
