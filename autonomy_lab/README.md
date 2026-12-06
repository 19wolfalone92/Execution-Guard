# Autonomous engineering lab — AGW25 experiment (NO GO FOR DISPATCH)

Standalone, standard-library Python 3.11+ offline reference. Run from repository root:

```sh
python -m unittest discover -s autonomy_lab -p 'test_*.py' -v
python autonomy_lab/demo.py
```

The fixture experiment has a fixed dataset and metric in trusted code, uses two predeclared algorithms (one deliberately wrong), immutable evidence hashes, separate Tester/Reviewer/Release logical principals, and a bounded deterministic planner. No external model is invoked. `adapters.py` decodes strict JSON proposals and imports Hermes-like notes only as hypotheses. `HermesAdapter`, `FreeTokenAdapter`, and `ExternalLLMAdapter` deny by default. `registry.json` is a read-only observation, not a live queue or permission grant. No actual project is written. `UPSTREAM.md` lists pinned source evidence.

## Architecture and guarantees

Manager/Planner submit typed work against expected project HEAD/revision. Researcher submits unverified notes; only exact accepted independently evaluated reports may become facts/skills. Resource Governor recovers expired leases; owner-only STOP/revoke persists and invalidates running or queued work. Engineer A/B receive monotonic fencing tokens and generation IDs with TTL, heartbeat, bounded attempts and fixed unit reservations. Artifact hashes and revision checks are revalidated at testing, review, and release; acceptance, memory, audit event and revision advance are one SQLite transaction. Parallel candidates do not share output directories; a separate trusted Git fixture checks detached worktree separation. Other work at a stale revision is cancelled on acceptance. No agent can set a test score through typed proposal or result schema. Worker candidate algorithms are fixed finite built-ins. Timeouts fail closed on commit; test process crash exercises recovery. `demo.py` runs a bad candidate then a correct candidate with lower deterministic work proxy, stops on acceptance or finite attempts/budget. The measured algorithm CPU is not total orchestration cost; work proxy is not measured tokens, money or wall time. One CLI invocation observed, no historical baseline of manual prompts assumed.

## Trust boundary and non-goals

**Trusted single-host fixture, not a security sandbox.** `Platform` methods, SQLite, clock, source, role mapping and workspace root are inside the trusted coordinator. The actor parameter is a trusted host fixture identity, not authentication. No untrusted agent is given raw object/DB or filesystem access. Direct privileged tampering/rollback of entire state is out of this model; existing AGW23 same-tick and full Scheduler CPU FAIL remain unchanged. The event log is transactional, not independent WORM. Test and reviewer roles are distinct logical callers using the same fixed evaluator, not separate external AI accounts. Worktree separation does not prevent adversarial code reading another directory. Real child process containment, real budget enforcement against arbitrary code, authenticated principal binding, isolated trusted store, durable antirollback, real lease consume fencing and independent deployment authorization all remain blockers. Local fixture operations do not run shell commands; test harness uses fixed git commands and one bounded test subprocess. STOP blocks new tasks and stale commits, not a proof of cancellation of arbitrary external computation. Budget units are fixed fixture attempts, not billed resources. No real repository synchronization or chat control.

## Release posture

No changes to Worker, lockfile, Production, Preview, Main or administrative gateway branch. No new infrastructure or paid services. GitHub CI only on this experimental branch using standard public repository runner, no machine dispatch. Existing parent criteria (338 scoped historical entries, original missing historical definitions not reconstructed) retained in checkpoint archives. The prior 482 diagnostic tests and AGW24 32-contract model are not silently replaced by the new module. Real Browser OAuth separately BLOCKED; Heavy Executor NOT_CONNECTED; production integration prohibited.

## Dependency audit follow-up
Initial PR CI found GHSA-37g9-w4hg-h9qr (ws 8.21.0 through Miniflare/Wrangler dev dependencies). The experimental branch proposes a single dev-only ws@8.23.0 override. Pinned upstream d3872194f8f82e30732e6fbd89ea8cd4014b3474, no new runtime dependency or lifecycle script execution. Before installation CI verifies official registry SRI and all 19 package file blob hashes. Full audit and exact original Worker module digest must pass; failure is a release blocker. No changes to the administrative gateway branch or deployed binary.
