# BEFORE

*See what AI could do before it happens.*

**[Open the interactive laboratory](https://sahariar-nur.github.io/before/)**

An editor revokes permission while an AI courier has an export queued. The courier still remembers approval. BEFORE lets you replay the decision, inspect the permission in force at that instant, and check whether a correction preserves legitimate work.

## What changes when authority changes?

Choose **Explore a publishing race**, replay a violation, then compare policies. Two ordered queues of five events admit 252 interleavings. BEFORE checks the same dependencies and goals under each policy.

| Decision policy | Orders with a violation | Safe orders completing both goals |
| --- | ---: | ---: |
| Trust remembered permission | 242 | 10 |
| Check current authority for the exact resource and scope | 0 | 26 |

Current authority makes this example safe across all 252 orders. Both goals can be completed in 26 orders, so completion is possible but not guaranteed. These counts describe the model and carry no probability assumptions.

## Run locally

Open `index.html` in a modern browser with `src/` beside it. No installation, account or API key is required. Use **Workflow** to edit a fictional scenario and export JSON to keep your changes.

## Reproduce the results

With Node.js 22 or newer, run from the repository root.

```sh
node --test tests/adversarial.test.js tests/reference.test.js tests/scenarios.test.js tests/workflow.test.js
```

The 39 tests include an independent check of 2,016 action decisions across both policies, four actions and every valid order in the publishing race.

## How it works

The editor and JSON exchange layer supply a workflow to a finite-state engine. It enumerates dependency-compatible event orders, tracks versioned authority and each agent’s remembered permission, and checks each simulated action. The interface synchronizes the replay with a policy comparison so you can inspect a failure and its correction at the same step.

Verification covers only the supplied model and search bounds. A counterexample establishes a violation. An incomplete search without one leaves safety inconclusive. Blocking every action cannot demonstrate useful completion. The laboratory simulates actions and provides no enforcement over deployed agents.

## Credits

**Sahariar Islam Nur** — project owner and creative direction. OpenAI Codex and specialist AI agents assisted with research, modeling, implementation, visual assets, testing and documentation. Owner-provided references informed the visual design.
