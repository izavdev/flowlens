# FlowLens architecture

## How do the viewer, CLI, MCP server and GitHub Action reach Core?

Load the [component diagram](overview.mmd) in FlowLens. This L1 view records calls observed in the repository. Arrows point from a caller to the component it uses. Labels identify a representative operation. The stable IDs below can be used in route checks.

| Route | Evidence |
| --- | --- |
| `Viewer → Core` | The [viewer](../../src/main.ts) builds an index with `indexGraph` and calls `traceFlow` for the selected node. |
| `CLI → Core` | The [CLI](../../cli/flowlens.mjs) calls `analyzeSource` for analysis and `reviewChanges` for diffs through the [Core entry point](../../src/core.ts). |
| `MCP → Core` | The [stdio server](../../mcp/server.mjs) uses a [reference resolver](../../mcp/references.mjs) that calls `importGraph` for diagrams and `Workspace.restore` for snapshots. [Entity lookup](../../mcp/search.mjs) calls `workspaceSearch` and resolves confirmed groups in the same workspace. [Graph queries](../../mcp/graph-query.mjs) pass one selected document to [queryGraph](../../src/reachability.ts) for bounded traversal. [Removal checks](../../mcp/removal.mjs) resolve confirmed members and call `removalImpact` independently for each affected document. [Revision comparisons](../../mcp/revision.mjs) use `compareGraphs` and `walk` to cite both versions of a route. The [Core build](../../scripts/build-core.mjs) produces it from the same entry point. |
| `GitHubAction → CLI → Core` | The [composite Action](../../action.yml) builds the CLI and starts the [review script](../../scripts/action.mjs), which runs `diff` on the two committed diagrams. |

### Review a change

From a FlowLens checkout with dependencies installed, run:

```sh
npm run build:cli
node dist/cli/flowlens.mjs analyze docs/architecture/overview.mmd
```

Expect five nodes, four edges and no cyclic groups. Check the paths as well as the counts. For example, replacing the Action’s CLI call with a direct Core call would preserve reachability to Core while changing the integration. Check the intermediate hop against the review script.

When changing an entry point, verify its call site and update this view if the route or operation changes. Use the [authoring guide](../diagram-authoring.md) for PR evidence. The diagram covers selected calls only. It cannot establish that all code uses Core, rule out other dependencies or verify execution in a deployed environment.

## Advisory PR evidence

Open **Actions → Architecture evidence → Summary** on a pull request. The [workflow](../../.github/workflows/architecture-evidence.yml) runs alongside CI. It uses read-only permissions, writes no PR comments and leaves the Orders demonstration independent. Keep this pilot out of required checks.

The base revision supplies the Action, CLI, [route rules](routes.json) and [scope reporter](../../scripts/architecture-evidence.mjs). On the PR that introduces the pilot, the base can only report the diagram comparison. The full report starts once the reporter and rules are on the base branch.

- Read the CLI delta and warnings first. A route warning is advisory. Missing input or an incomplete import leaves coverage uncertain.
- Review the changed paths against the call sites above. The reporter shows up to 20 paths and uses the [repository mapping](../../flowlens.paths.json) from the base commit. Check the full JSON locally for omitted paths.
- Verify source changes separately. A passing CLI result with zero diagram changes says nothing about whether a caller was updated. Record any agent judgment separately in the PR.

The pilot checks reachability from the Action to the CLI and from the CLI to Core. A direct Action → Core bypass that loses the CLI route produces a warning. These checks cannot require a direct edge or prove which path executes.

### Select views from a code diff

Use the [local resolver](../../scripts/architecture-paths.mjs) with Node.js 24.21 or later. From the root of a trusted FlowLens checkout with dependencies installed, compare two fetched commits. Substitute the exact PR base and head for the example revisions.

```sh
npm run build:core
node scripts/architecture-paths.mjs "$(git rev-parse main)" "$(git rev-parse HEAD)"
```

For another repository, run the built checkout's script by absolute path from the target repository root. The resolver reads committed regular files only, up to 4 MiB each. It ignores uncommitted edits. Exit 2 means it could not run. Inspect the JSON coverage even on exit 0.

A brownfield repository can begin with one verified caller. Save this optional manifest as `flowlens.paths.json` in its root.

```json
{
  "version": 1,
  "mappings": [
    {
      "paths": ["mcp/**"],
      "component": "MCP",
      "view": "docs/architecture/overview.mmd",
      "scope": "Local server calls into Core"
    }
  ],
  "exclusions": [
    { "paths": ["README.md"], "reason": "Installation instructions outside the call diagram" }
  ]
}
```

Use case-sensitive repository-relative paths with forward slashes. Use `*` within one segment and `**` for whole directory levels. Spell out dot directories such as `.agents`. Absolute paths, traversal, empty segments, duplicate pattern/target pairs and empty reasons are invalid. Use the exact node ID, including case.

| Result | What to review |
| --- | --- |
| mapped | Check every matching component and view in declaration order. Editing a view selects its own entries. A mapping wins over exclusions. |
| excluded | Read the reasons for leaving this path outside the modeled scope. In PR #33 this covers README and two agent instruction files. Executable skill scripts remain unclassified unless separately mapped. |
| unmapped | Inspect manually. A gap can conceal a changed dependency. |

Both sides of renames and deleted paths participate. A missing or invalid base manifest, unmatched files, missing IDs and unavailable or partially parsed views leave path coverage **unknown**. The resolver checks references at both revisions. **Classified** means every evaluated path has a disposition. It does not establish source parity. Only the overview runs through the pilot CLI comparison. Additional selected views require separate review.

The manifest itself is reported separately. Proposed rules can neither clear gaps nor hide changes in their own PR. The JSON field `proposal` is absent for an unchanged manifest, empty for validated proposals and otherwise lists issues. After adding the manifest, compare against a later commit to exercise its selection policy.

### Pilot measurements for [#25](https://github.com/izavdev/flowlens/issues/25)

Run `npm run test:action` from the checkout. The fixtures use local Git commits and the actual Action runner. One local run measured the combined Markdown from the Action and scope reporter with tiktoken's `o200k_base` encoding.

| Fixture | CLI status | UTF-8 bytes | Tokens |
| --- | --- | ---: | ---: |
| Missing base view | input-error | 832 | 213 |
| Code change only | passed | 984 | 269 |
| Added edge, routes preserved | passed | 1,238 | 351 |
| Action bypasses CLI | warning | 1,325 | 371 |
| Partial import | warning | 1,631 | 404 |

After building the CLI and Core, use `FLOWLENS_MEASURE=1 node tests/architecture-evidence.mjs` to emit one JSON string per case in table order. Decode each string before counting. Commit IDs vary across runs. This measures the cost of reading a report once. It excludes agent prompts, tool calls and retries. Review actual PRs for missed changes and noisy hints before considering enforcement.
