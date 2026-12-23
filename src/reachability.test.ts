import { strict as assert } from "node:assert";
import { parseSource } from "./parse-source";
import { removalImpact, queryGraph, pathChanges, traverse, witness } from "./reachability";

function flow(body: string) {
  const { doc, warnings } = parseSource("flowchart LR\n" + body);
  assert.deepEqual(warnings, []);
  return doc;
}
const checkout = flow("Checkout --> Orders --> Queue");
const billing = flow("Checkout --> Orders --> Queue --> Billing");
const added = pathChanges(checkout, billing, "Checkout", "down");
assert.deepEqual(added.changes.map(c => c.status), ["new"]);
assert.deepEqual(witness(added.right!, "Billing", "down"), ["Checkout", "Orders", "Queue", "Billing"]);
assert.equal(pathChanges(billing, checkout, "Checkout", "down").changes[0].status, "lost");
const upstream = pathChanges(checkout, billing, "Billing", "up");
assert.equal(upstream.left, null);
assert.deepEqual(upstream.changes.map(c => c.status), ["after", "after", "after"]);
assert.deepEqual(witness(upstream.right!, "Checkout", "up"), ["Checkout", "Orders", "Queue", "Billing"]);
assert.equal(pathChanges(billing, checkout, "Billing", "up").changes[0].status, "before");

const diamond = flow("A --> C --> D\nA --> B --> D");
const alternative = flow("A --> C --> D\nA --> B");
assert.deepEqual(pathChanges(diamond, alternative, "A", "down").changes, []);
assert.deepEqual(witness(traverse(diamond, "A", "down")!, "D", "down"), ["A", "B", "D"]);
assert.deepEqual(witness(traverse(flow("A --> B --> D\nA --> D"), "A", "down")!, "D", "down"), ["A", "D"]);
const split = pathChanges(flow("A --> B"), flow("A\nB --> C"), "A", "down");
assert.deepEqual(split.changes.map(c => c.destination), ["B"]);
assert.deepEqual([...traverse(flow("A --> A\nA --> B --> A"), "A", "down")!.keys()], ["B"]);
assert.deepEqual([...traverse(flow("A --- B"), "B", "down")!.keys()], ["A"]);
assert.equal(traverse(flow("subgraph S\nA --> B\nend"), "S", "up"), null);
assert.deepEqual(pathChanges(flow("A -->|x| B\nA -->|y| B"), flow("A -->|y| B\nA -->|x| B"), "A", "down").changes, []);
console.log("  ok - independent traversal, cycles, alternative routes and shortest witnesses");

const loop = flow("A --> B --> A\nA --> C --> D --> A");
assert.deepEqual(queryGraph(loop, "cycle", "A", 3)?.steps.map(step => step.to), ["B", "A"]);
assert.equal(queryGraph(loop, "cycle", "A", 1)?.status, "depth-limit");
assert.equal(queryGraph(flow("A --> A"), "cycle", "A", 1)?.steps.length, 1);
assert.equal(queryGraph(flow("A --- B"), "cycle", "A", 2)?.status, "no-cycle");
assert.equal(queryGraph(flow("A --- B"), "path", "B", 1, "A")?.status, "found");
assert.equal(queryGraph(diamond, "path", "A", 1, "D")?.status, "depth-limit");
assert.deepEqual(queryGraph(diamond, "path", "A", 2, "D")?.steps.map(e => e.to), ["B", "D"]);
assert.equal(queryGraph(diamond, "upstream", "D", 2)?.status, "complete");
assert.equal(queryGraph(diamond, "downstream", "D", 1)?.steps.length, 0);
assert.throws(() => queryGraph(diamond, "cycle", "A", 0), RangeError);
assert.equal(queryGraph(diamond, "path", "Missing", 4, "A"), null);
console.log("  ok - bounded query witnesses, depth limits and directed cycles");

const detour = flow("A --> B --> D\nA --> X --> Y --> D");
const exclude = (ids: string[], depth = 8) => removalImpact(detour, new Set(ids), "A", "D", depth);
assert.equal(exclude(["B"], 1).status, "depth-limit");
assert.equal(exclude(["B"], 2).status, "depth-limit");
assert.equal(exclude(["B", "Y"]).status, "lost");
assert.equal(exclude(["A"]).status, "endpoint-removed");
assert.equal(removalImpact(detour, new Set(["B"]), "A", "Z", 8).status, "missing-endpoint");
assert.equal(exclude(["B"]).status, "preserved");
assert.equal(queryGraph(detour, "path", "A", 8, "D")?.steps[0].to, "B");
