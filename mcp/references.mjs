import { createHash } from "node:crypto";
import { constants, lstatSync, openSync, closeSync, readSync, fstatSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { importGraph, Workspace } from "../dist/core/flowlens.mjs";

export const inputBytes = 1_048_576;
export class QueryError extends Error {}

export function configuredRoot(path) {
  if (!path) return undefined;
  if (!isAbsolute(path)) throw new QueryError("INVALID_ROOT");
  const root = realpathSync(path);
  if (!lstatSync(root).isDirectory()) throw new QueryError("INVALID_ROOT");
  return root;
}

function readFile(root, path) {
  if (!root) throw new QueryError("ROOT_REQUIRED");
  const parts = path.split("/");
  if (parts.length > 32 || /[\\:\x00-\x1f]/.test(path) ||
      parts.some(p => !p || p === "." || p === "..") ||
      !/\.(mmd|mermaid|dot|igm\.json|flowlens\.json)$/i.test(path)) {
    throw new QueryError("INVALID_PATH");
  }
  let file = root;
  for (const part of parts) {
    file = join(file, part);
    if (lstatSync(file).isSymbolicLink()) throw new QueryError("UNSAFE_PATH");
  }
  const expected = lstatSync(file, { bigint: true });
  if (!expected.isFile() || realpathSync(file) !== file) throw new QueryError("UNSAFE_PATH");
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile() || expected.dev !== stat.dev || expected.ino !== stat.ino) throw new QueryError("UNSAFE_PATH");
    if (stat.size > inputBytes) throw new QueryError("INPUT_LIMIT");
    const bytes = Buffer.alloc(Number(stat.size) + 1);
    let used = 0;
    while (used < bytes.length) {
      const n = readSync(fd, bytes, used, bytes.length - used, null);
      if (!n) break;
      used += n;
    }
    if (used !== Number(stat.size) || fstatSync(fd, { bigint: true }).mtimeNs !== stat.mtimeNs) throw new QueryError("FILE_CHANGED");
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, used));
  } finally {
    closeSync(fd);
  }
}

function parse(source, path) {
  if (!/\.flowlens\.json$/i.test(path ?? "")) {
    const result = importGraph(source, { fileName: path ?? "inline" });
    if (!result.ok) throw new QueryError("IMPORT_FAILED");
    return { documents: [{ document: { name: path ?? "inline", source }, result }] };
  }
  const value = JSON.parse(source);
  if (value?.documents?.length > 64) throw new QueryError("INPUT_LIMIT");
  const workspace = Workspace.restore(value);
  return { documents: workspace.documents, workspace };
}

// Only keep input descriptors. Every file-backed lookup revalidates the path and content.
export function createResolver(root) {
  const recent = new Map();
  return ({ path, source, ref }) => {
    if ([path, source, ref].filter(v => v !== undefined).length !== 1) throw new QueryError("INVALID_INPUT");
    const [revision, docKey, nodeKey] = ref?.split(".") ?? [];
    if (ref) {
      const descriptor = recent.get(revision);
      if (!descriptor) throw new QueryError("STALE_REFERENCE");
      ({ path, source } = descriptor);
    }
    if (path !== undefined) {
      try {
        source = readFile(root, path);
      } catch (err) {
        if (ref) throw new QueryError("STALE_REFERENCE");
        throw err instanceof QueryError ? err : new QueryError("FILE_UNAVAILABLE");
      }
    }
    if (Buffer.byteLength(source) > inputBytes) throw new QueryError("INPUT_LIMIT");
    const id = createHash("sha256").update(path ?? "").update("\0")
      .update(source, "utf16le").digest("hex").slice(0, 32);
    if (ref && id !== revision) throw new QueryError("STALE_REFERENCE");
    let parsed;
    try {
      parsed = parse(source, path);
    } catch (err) {
      throw err instanceof QueryError ? err : new QueryError("IMPORT_FAILED");
    }
    const { documents, workspace } = parsed;
    const size = documents.reduce((sum, { result: r }) => sum + (r.ok ? r.doc.nodes.length + r.doc.edges.length : 0), 0);
    if (size > 20_000) throw new QueryError("GRAPH_LIMIT");
    const index = docKey ? Number(docKey.slice(1)) : (workspace ? undefined : 0);
    const entry = index === undefined ? undefined : documents[index];
    if (index !== undefined && !entry) throw new QueryError("INVALID_REFERENCE");
    const node = nodeKey && entry?.result.ok ? entry.result.doc.nodes[Number(nodeKey.slice(1))] : undefined;
    if (nodeKey && !node) throw new QueryError("INVALID_REFERENCE");
    recent.delete(id);
    recent.set(id, path ? { path } : { source });
    if (recent.size > 8) recent.delete(recent.keys().next().value);
    return { id, documents, workspace, entry, index, node };
  };
}

export const documentRef = (revision, index) => revision + ".d" + index;
export const occurrenceRef = (documentId, index) => documentId + ".n" + index;
