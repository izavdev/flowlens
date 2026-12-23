---
name: flowlens-author
description: Create or incrementally update architecture diagrams for a feature, design decision, or code diff. Use when deciding which FlowLens views to edit, add, split, retire or leave alone, including code-only changes. Use flowlens-init for repository onboarding.
---

# Maintain architecture diagrams

Work in the target repository and follow its documentation language and conventions. For a review or plan, describe proposed edits without writing. For an implementation request, make the smallest supported change. Keep unrelated work intact.

## Select the affected views

1. Identify the requested behavior and comparison boundary. For a PR use its specified base and head. For local changes inspect staged, unstaged and relevant untracked files, including both sides of moves. Distinguish existing local edits from the requested patch. Save a before copy of each view you will edit outside the repository.
2. Start with the architecture index and changed paths. For flowlens.paths.json v1, use the base mapping for both sides of moves and keep all matching views. Where available, run `node scripts/architecture-paths.mjs <full-base-sha> <full-head-sha>` from a trusted checkout with Core built. Check local edits separately. Distinguish exclusions with reasons from unmapped paths and stale IDs. Treat proposed policy changes separately. Search for component IDs, aliases, endpoints and old names across views, Markdown blocks, indexes and route rules. Open only relevant matches. Prefer generator inputs for generated diagrams.
3. State the question each candidate answers and what an arrow means. Verify direction, endpoints and ordering against the actual diff, callers, configuration and tests. Separate proposed behavior from observed behavior. If a runtime binding or identity is uncertain, record the gap and the specific check needed. Do not turn a guess into an edge.

## Choose one action per question

| Decision | When and how |
| --- | --- |
| Update | A modeled contract, route, label or transition changed. Edit the affected lines in place. Preserve IDs and existing formatting. |
| Add | A distinct unanswered question matters. Link the smallest useful new view from the existing index with scope, status, evidence and gaps. |
| Split | One view conflates separate questions. Retain the overview, move only the necessary detail and repair inbound links. |
| Retire | Evidence confirms a scenario has ended. Check references, route policies and history before removing anything. Keep historical views labeled. Never weaken a policy to clear a finding. |
| Skip | The reviewed contract is unchanged, or the available evidence cannot resolve it. Distinguish these outcomes explicitly in the handoff. |

Use L0 for system boundaries, L1 for component routes, L2 for a sequence or lifecycle, and L3 only when an implementation question cannot be answered with a source link. Stop expanding when evidence answers the question. A changed file alone does not require a diagram. A changed publisher destination can require review even with an empty diagram diff.

Reuse the same explicit ID for a verified entity across views. For a display rename, keep the ID in both `Orders[Orders API]` and `participant Orders as Orders API`. Check namesakes before editing. A label change can invalidate a confirmed workspace link. Flag it for review. Preserve exported snapshots unless refreshing them is in scope. Keep message replies distinct from dependency cycles and check intermediate hops when an endpoint remains reachable.

## Verify the result

Use the project's existing FlowLens CLI, for example `flowlens` or `node dist/cli/flowlens.mjs`. No MCP server is required.

- Analyze each new or edited source with `flowlens analyze <view>`. Extract only the selected Mermaid block for embedded diagrams, retaining its original line offset for citations.
- For compatible flowcharts, compare the same view before and after with `flowlens diff <before> <after>`. Where relevant add `--from <id> --to <id>` or `--rules <base-rules.json>`. For a PR use the base version of the rules. Keep an existing local baseline separate from the PR comparison.
- For sequence, class and state views, analyze both versions and inspect the source diff for changes in message order, relationship kinds or transitions. FlowLens v0.7 limits structural comparison to compatible flowcharts. Disclose that limitation.
- Inspect stderr and skipped statements even on exit 0. Exit 1 indicates a blocking policy violation and 2 an input or usage error. Never report a missing input as a lost route. Without a CLI, check references manually and disclose the missing validation.
- Review the final diff, relative links and new files. Avoid duplicate index rows or views on repeat runs.

## Hand off evidence

Give the decision, question, reviewed paths and affected contract. Cite the supporting code or tests and describe the graph delta and CLI findings separately. Include unresolved areas and a next check when needed. For a skip, explain why the view stays valid or why the outcome remains unknown. An identical diagram cannot establish source parity.
