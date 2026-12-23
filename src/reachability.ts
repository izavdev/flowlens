import type { GraphDocument } from "./graph-model";
import { indexGraph, type GraphIndex, type Direction, type GraphInput } from "./graph-index";
export type { Direction } from "./graph-index";
export type PathTree = Map<string, string>;

export interface WalkOptions {
  maxDepth?: number;
  kinds?: ReadonlySet<string>;
}

/** Distances count edges. An unknown start returns null, an isolated start has depth zero. */
export function walk(input: GraphInput, start: string, direction: Direction, options: WalkOptions = {}) {
  const graph = indexGraph(input);
  if (!graph.has(start)) return null;
  const { maxDepth, kinds } = options;
  if (maxDepth !== undefined && (!Number.isSafeInteger(maxDepth) || maxDepth < 0)) {
    throw new RangeError("maxDepth must be a non-negative integer");
  }
  const parents: PathTree = new Map();
  const via = new Map<string, string>();
  const distances = new Map([[start, 0]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    const depth = distances.get(current)!;
    if (depth === maxDepth) continue;
    for (const edge of graph.neighbors(current, direction)) {
      if (distances.has(edge.to) || (kinds && !kinds.has(edge.kind))) continue;
      distances.set(edge.to, depth + 1);
      parents.set(edge.to, current);
      via.set(edge.to, edge.id);
      queue.push(edge.to);
    }
  }
  return { parents, via, distances };
}

export function traverse(input: GraphInput, start: string, direction: Direction): PathTree | null {
  return walk(input, start, direction)?.parents ?? null;
}

export function shortestPath(input: GraphInput, from: string, to: string, options?: WalkOptions) {
  const graph = indexGraph(input);
  if (!graph.has(from) || !graph.has(to)) return { status: "unknown-node" } as const;
  const tree = walk(graph, from, "down", options)!;
  if (!tree.distances.has(to)) return { status: "unreachable" } as const;
  const nodeIds = from === to ? [from] : witness(tree.parents, to, "down");
  const edgeIds = nodeIds.slice(1).map(id => tree.via.get(id)!);
  return { status: "found", nodeIds, edgeIds, hops: edgeIds.length } as const;
}

export function traceFlow(input: GraphInput, start: string, mode: Direction | "both", options: WalkOptions = {}) {
  const graph = indexGraph(input);
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  // Keep each induced subgraph separate so cross-edges between closures stay dim.
  const directions: Direction[] = mode === "both" ? ["up", "down"] : [mode];
  for (const direction of directions) {
    const tree = walk(graph, start, direction, options);
    if (!tree) return null;
    for (const id of tree.distances.keys()) {
      nodeIds.add(id);
      for (const edge of graph.neighbors(id, direction)) {
        if (options.kinds && !options.kinds.has(edge.kind)) continue;
        if (tree.distances.has(edge.to)) edgeIds.add(edge.id);
      }
    }
  }
  return { nodeIds, edgeIds };
}

// Always display paths in arrow order, including upstream queries.
export function witness(tree: PathTree, destination: string, direction: Direction): string[] {
  if (!tree.has(destination)) return [];
  const path = [destination];
  while (tree.has(destination)) {
    destination = tree.get(destination)!;
    path.push(destination);
  }
  return direction === "up" ? path : path.reverse();
}

export function pathChanges(before: GraphInput, after: GraphInput, start: string, direction: Direction) {
  const left = traverse(before, start, direction);
  const right = traverse(after, start, direction);
  const changes: { status: "new" | "lost" | "before" | "after"; destination: string; tree: PathTree }[] = [];
  for (const destination of right?.keys() ?? []) {
    if (!left?.has(destination)) changes.push({ status: left ? "new" : "after", destination, tree: right! });
  }
  for (const destination of left?.keys() ?? []) {
    if (!right?.has(destination)) changes.push({ status: right ? "lost" : "before", destination, tree: left! });
  }
  return { left, right, changes };
}

export type Route = Extract<ReturnType<typeof shortestPath>, { status: "found" }>;

// Breadth-first prefixes preserve shortest-first ordering. Charge for copied
// prefix lengths as well as visited arcs to bound memory on deep graphs.
export function alternatives(graph: GraphIndex, first: Route, budget = 50000) {
  const routes: Route[] = [];
  const goal = first.nodeIds[first.hops];
  const queue = [{ nodeIds: [first.nodeIds[0]], edgeIds: [] as string[] }];
  if (!first.hops) return { routes, truncated: false };
  for (let i = 0; i < queue.length; i++) {
    const { nodeIds, edgeIds } = queue[i];
    for (const edge of graph.neighbors(nodeIds[nodeIds.length - 1], "down")) {
      budget -= nodeIds.length + 1;
      if (budget < 0) return { routes, truncated: true };
      if (nodeIds.includes(edge.to)) continue;
      const next = { nodeIds: [...nodeIds, edge.to], edgeIds: [...edgeIds, edge.id] };
      if (edge.to !== goal) queue.push(next);
      else if (next.edgeIds.length !== first.hops || next.edgeIds.some((id, j) => id !== first.edgeIds[j])) {
        if (routes.length === 3) return { routes, truncated: true };
        routes.push({ ...next, status: "found", hops: next.edgeIds.length });
      }
    }
  }
  return { routes, truncated: false };
}

export type QueryMode = "path" | "upstream" | "downstream" | "cycle";
export interface QueryStep {
  edgeId: string;
  from: string;
  to: string;
  depth: number;
}

/** A bounded BFS witness or a discovery tree. Only directed arcs can close cycles. */
export function queryGraph(doc: GraphDocument, mode: QueryMode, start: string,
  maxDepth: number, target?: string) {
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1) throw new RangeError("Expected a positive depth");
  const graph = indexGraph(mode === "cycle" ? { ...doc, edges: doc.edges.filter(e => e.directed) } : doc);
  if (!graph.has(start) || (mode === "path" && (target === undefined || !graph.has(target)))) return null;
  const direction = mode === "upstream" ? "up" : "down";
  const { distances, via, parents } = walk(graph, start, direction, { maxDepth })!;
  const steps: QueryStep[] = [];
  let limited = false;
  for (const [id, depth] of distances) {
    if (depth === maxDepth && graph.neighbors(id, direction).some(edge => !distances.has(edge.to))) {
      limited = true;
      break;
    }
  }
  if (mode === "upstream" || mode === "downstream") {
    for (const [id, parent] of parents) {
      const [from, to] = direction === "up" ? [id, parent] : [parent, id];
      steps.push({ from, to, depth: distances.get(id)!, edgeId: via.get(id)! });
    }
    return { status: limited ? "depth-limit" : "complete", steps };
  }

  let destination = target;
  let closing: QueryStep | undefined;
  if (mode === "cycle") {
    destination = undefined;
    // Each incoming arc gives a potential last hop back to the requested start.
    for (const arc of graph.neighbors(start, "up")) {
      const depth = distances.get(arc.to);
      if (depth === undefined) continue;
      if (depth + 1 > maxDepth) limited = true;
      else if (!closing || depth + 1 < closing.depth) {
        destination = arc.to;
        closing = { from: arc.to, to: start, edgeId: arc.id, depth: depth + 1 };
      }
    }
  }
  if (destination === undefined || !distances.has(destination)) {
    return { status: limited ? "depth-limit" : mode === "cycle" ? "no-cycle" : "no-path", steps };
  }
  const route = witness(parents, destination, "down");
  for (let i = 1; i < route.length; i++) {
    steps.push({ from: route[i - 1], to: route[i], depth: i, edgeId: via.get(route[i])! });
  }
  if (closing) steps.push(closing);
  return { status: "found", steps };
}

/** Exclusion only removes routes, so a disconnected baseline needs no second walk. */
export function removalImpact(doc: GraphDocument, removed: ReadonlySet<string>,
  start: string, target: string, maxDepth: number) {
  const before = queryGraph(doc, "path", start, maxDepth, target);
  if (!before) return { status: "missing-endpoint" } as const;
  if (removed.has(start) || removed.has(target)) return { status: "endpoint-removed" } as const;
  if (before.status !== "found") {
    return { status: before.status === "depth-limit" ? "depth-limit" : "already-disconnected" } as const;
  }
  const remaining = {
    ...doc,
    nodes: doc.nodes.filter(n => !removed.has(n.id)),
    edges: doc.edges.filter(e => !removed.has(e.source) && !removed.has(e.target)),
  };
  const after = queryGraph(remaining, "path", start, maxDepth, target)!;
  const status = after.status === "found" ? "preserved" : after.status === "no-path" ? "lost" : "depth-limit";
  return { status, before: before.steps, after: after.steps } as const;
}
