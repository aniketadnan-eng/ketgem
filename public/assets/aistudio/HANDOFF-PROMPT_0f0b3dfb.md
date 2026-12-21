# Ket Code — implementation handoff prompt

You are taking over work on **Ket Code**, a local Windows Electron 33 desktop app (CommonJS main process, React 18 renderer bundled with esbuild, Vitest). Ket Code is one coding agent plus three side modes (Study, Talk, Routine). Work in the project folder you were given. Read this whole prompt first, then work through the tasks in order. Do not ask the user questions; take the most reasonable reading, state it at the top of your final report, and continue. Do not make zips. Report results in plain text.

## 1. Goal
Make Ket Code a dependable harness agent that works on **both** a local model and a cloud model, alone or together.

User's real setup (design for it):
- **Local:** Qwen "35B-A3B" (mixture of experts, 3B active). About 70 tok/s decode, about 1,000 tok/s prefill. The laptop gets loud at higher load, so prefill cost matters. Prompt size and prompt-cache hits matter more than decode speed.
- **Cloud:** OmniRoute (local gateway at `http://localhost:20128/v1`, OpenAI-compatible). It routes to many free providers and some fail or rate-limit. The user has 2M+ tokens of `qwen3.8-27b` there.
- The user will use hybrid, cloud only or local only. Hybrid is the main target.

## 2. How to work
- Baseline first: run `npx vitest run` (takes about 7 minutes; run ONE instance only) and `MINIFY=0 node scripts/build-renderer.cjs`. At handoff the baseline was **151 test files, 1,321 tests, all passing**, and the build was clean. Do not hand back anything that lowers that.
- Run `node --check` on every `.cjs` file you change. Run eslint on changed files if configured.
- Add tests with every behaviour change. Prefer unit tests on pure functions plus a `runTurn` integration test using `makeCaller` mocks (pattern: `test/engine/hybrid-routing.test.mjs`, `test/engine/night-compat.test.mjs`).
- Never claim something works that you did not run. If you could not run it (real Electron, Windows paths, real models), say so plainly in the report under "Not verified".
- Do not change `pipeline.maxSteps` defaults. Settings default is 50 and the engine fallback `MAX_STEPS` is 10 on purpose; tests depend on the 10.
- Keep the navy palette. Do not reintroduce the cat live block (user rejected it).
- Update docs as you go. `docs/ARCHITECTURE.md` and `CHANGES-V5.15.0.md` are stale: they still mention the cat live block and do not mention the hybrid strategy, `glob`, the stale-file guard or the new Activity timeline.

## 3. Current state (already done — do not redo, extend it)
**Engine** (`electron/engine/`)
- `shell.cjs` (`runShell`: timeout 1–600 s, abort, process-tree kill, 4M char cap), `fs-tools.cjs` (`glob`, `lineDelta`).
- `tool-gateway.cjs`: `glob` tool, `grep` `include`, stale-file guard (`readStamps`; edit/write refuse if the file changed after the last read), edit/write results carry `added`/`removed`, `run_command` takes `timeout_ms` and the abort signal.
- `router.cjs`: `classifyIntent` now takes the last assistant text. Short replies to a question, confirmations and vague one-word follow-ups in an existing chat go to `task`; this fixed the "What specific file, feature, or error…" bug.
- `main.cjs`: history `keepRecent` raised from 24 to 60.
- **Hybrid strategy** (new): `strategy.cjs` exports `normalizeStrategy`, `pickWorker`, `LOCAL_TOOL_NAMES` (10 tools), `LOCAL_SKILLS_CATALOG_CHARS` (1200). Setting `pipeline.strategy` = `auto` (default) | `cloud-first` | `local-first`; the engine falls back to `local-first` (old behaviour) when the setting is missing, so old tests keep working. `index.cjs` uses `pickWorker`; local runs get `toolAllowlist` (core-loop) and no MCP tools and a capped skills catalog. Two-model "cloud plans / local codes" only runs in `local-first`. In other strategies big tasks are planned by `plannerCall || coderCall`. UI selector is in `src/models.jsx`. Docs: `docs/HYBRID.md`. Tests: `test/engine/strategy.test.mjs`, `test/engine/hybrid-routing.test.mjs`.
- Every local model call already goes through `runLocalSerial` (one local call at a time). Keep it that way.

**UI** (`src/`)
- Activity timeline replaces the old thinking UI: `components/Activity.jsx`/`.css`, `progress-steps.mjs` (`buildSegments`, `groupSummary`, `compactProgressLog`, `stepsFromTools`). Live: "Working for Ns" header, narration, step rows. Done: one folded summary "Read a file, ran 6 commands ›" that expands. `persistable(thread)` in `app.jsx` stores a compact `progress` log instead of `tools`.
- Build detail: `scripts/build-renderer.cjs` renames esbuild's emitted CSS to `dist/components.css` so it is not overwritten by `app.css`.

## 4. Target model design (keep this as the spec)
Roles (Settings → Models → Role models): `chat`, `planner`, `coder`, `local`, `verifier`.

| Strategy | Chat turns | Tool / coding turns | Fallback |
|---|---|---|---|
| auto (default) | Local | Cloud coder | cloud fails → Local with lean tool set |
| cloud-first | Cloud | Cloud | cloud fails → Local |
| local-first | Local | Local | Local returns nothing → Cloud |

Recommended config for the user: coder and chat = OmniRoute `qwen3.8-27b`; local = Qwen 35B-A3B; planner and verifier empty. `/coder` and `/local` in a message force one side for that turn.

Local worker profile: 10 tools, no sub-agents/MCP, skills catalog capped, small-model verification prompt on. **Cloud profile**: full tools, curated skills.

## 5. Tasks (do in this order; each has acceptance criteria)

### Task A — Fix chat/task misrouting under Auto  (highest priority)
Problem: short vague first messages ("make it faster", "same for the other page") can be classified as chat and go to Local, which is the weaker model.
Do:
1. In `pickWorker`/the call site, make Auto treat an **uncertain** classification as a task turn when Cloud is ready. Add an explicit `uncertain` flag from `classifyIntent` (regex missed, local classifier was used or returned clarify) instead of guessing.
2. Also treat as task: any message with an attached file/path/code fence, any message after a previous turn in this session that used tools, and any message when the previous assistant turn ended with a tool call.
3. Show the routing decision in the UI tier label (already emitted as `tier`/`role`); make sure the fallback message is visible.
Tests: table-driven router tests for at least 25 phrases (clear chat, clear task, vague, follow-ups, confirmations); a `runTurn` test proving a vague message in Auto goes to the cloud mock and a plain greeting goes to the local mock.
Done when: tests pass and the table of phrases is in the test file with the expected worker for each.

### Task B — Don't lose tool history on stopped or failed turns
Problem: `persistable()` strips `tools` on save. Next-turn history is rebuilt from `toolHistory`/`toolReceipt` returned by the engine, so a turn that was **stopped by the user or errored** without `toolHistory` loses its tool record, and the next turn forgets what was already done.
Do: make the engine always return `toolHistory` (even partial) on abort/error, or fall back to rebuilding a receipt from the saved compact `progress` log. Check `buildHistoryFromSessionWithSummary` in `main.cjs`.
Tests: stop a turn mid-way after two tool calls, then run the next turn and assert the history contains a receipt for those two calls.

### Task C — OmniRoute reliability layer
Do:
1. Classify errors from the cloud caller: 429 and 5xx and network errors are retryable (exponential backoff 1 s, 2 s, max 2 retries, honour `Retry-After`), 401/403/400 are not. After retries, hand over to Local (existing fallback).
2. Surface which provider/model actually answered (`responseModel` already exists in tier events) in the Activity header or a small tooltip.
3. Add a tiny health state in the main process: last N cloud call results; if 3 in a row failed, skip Cloud for 60 s and go straight to Local with a visible note ("Cloud unavailable, using Local"), then probe again.
4. Validate tool calls from the cloud model: malformed JSON args get one repair retry before counting as a failure.
Tests: mock caller returning 429 then success; 500 x3 then fallback; 400 not retried; circuit breaker opens and closes.
Do not add a new provider SDK; use the existing adapter.

### Task D — Post-edit check (so edits are verified, not assumed)
Do: after `edit_file`/`write_file` on a source file, run a cheap per-language check when one exists and is fast: `node --check` for `.js/.cjs/.mjs`, `python -m py_compile` for `.py`, `tsc --noEmit` only if a tsconfig exists and a setting `agent.postEditCheck` is on. Append the result to the tool result as `check: {ok, output}`. Never block the edit; just report. Default on for syntax checks, off for tsc.
Tests: gateway-level tests with a deliberately broken JS file.

### Task E — Prompt-cache friendliness for local
Local prefill is about 1,000 tok/s, so a changing prefix costs seconds per turn.
Do: make the system prompt prefix byte-stable between turns: static instructions and the tool list first; anything that changes (date/time, repo map, memory/profile, project notes, lessons) goes **after** the static block. Do not put timestamps with seconds in the prefix. Log (debug only) the hash of the first N chars of the prompt per turn so a change in the prefix is visible. Verify the `cache_prompt` option is sent for llama.cpp-style servers and LM Studio where supported (check `adapters.cjs`; do not break other servers).
Tests: build the prompt twice with different dynamic values and assert the static prefix is identical.

### Task F — Evaluation harness (the biggest gap: nothing measures real task success)
Build `eval/` with:
- 20 small tasks, each a fixture folder + a prompt + a pass/fail check script. Cover: fix a failing unit test, rename a function across files, add a CLI flag, write a small function with tests, find where X is defined (read-only), fix a syntax error, update a config value, add logging, delete dead code, multi-file refactor, create a file from a spec, resolve a merge-conflict-looking file, fix an off-by-one, add input validation, write a README section, run a command and report output, handle a missing-file error, stale-file edit (file changed after read), long-output command, follow-up task after a vague prior message.
- A runner `eval/run.mjs` that takes `--mode local|cloud|hybrid`, `--model`/entries from a config file (never hard-code keys), runs each task through `runTurn` in a temp copy of the fixture, then runs the check script. Output a table: pass/fail, steps used, tokens, wall time, which tier answered, fallbacks. Save JSON results to `eval/results/<timestamp>.json`.
- A `--mock` mode that uses scripted mock callers so the harness itself is unit tested in CI without any model.
Done when: `node eval/run.mjs --mock` runs all 20 tasks green, and the README in `eval/` explains how to run against the user's real models. Do **not** invent results for real models.

### Task G — Local tool subset tuning (needs Task F data; do last or mark as follow-up)
Use eval results to decide whether `LOCAL_TOOL_NAMES` should change (e.g. drop `web_search`, add `list_dir` alternatives). Make the list a setting (`agent.localTools`, default = current list) instead of a constant. Keep the default unless data says otherwise.

### Task H — ECC (Everything Claude Code) as an optional, curated plugin
Facts verified: the official repo is `affaan-m/ECC` (MIT, v2.2.3 when checked). Ket Code's loader (`electron/plugins.cjs`) loads it with 0 errors: 329 skills, 99 commands, 72 agents, 30 hooks, 1 MCP server. Listing all skills costs about 27k tokens, which is more than a local prompt budget. Use only the official repo (mirrors can contain malware).
Do:
1. Add a per-plugin allowlist setting (`plugins.allow.<pluginId>.skills`, `.commands`, `.agents`, `.hooks`); default for new plugins = skills allowed by a configurable cap (e.g. 30), hooks **off**.
2. Ship `docs/ECC.md` with install steps (clone into the plugins dir, do not also run ECC's own installer) and a starter allowlist of about 25 skills (TDD, code review, security review, debugging, planning, refactoring).
3. Hooks: show each hook's command text in the UI before enabling; run only after explicit per-hook enable. Check that hook commands that rely on `CLAUDE_PLUGIN_ROOT` get that variable set to the plugin dir.
4. Local profile gets at most 5 skills in its catalog; Cloud gets the allowed set.
Tests: allowlist filtering, cap, hooks default off, local cap. Do not vendor ECC into the repo.

### Task I — UI leftovers
- Remove or restyle the old task-list card to match the Activity timeline.
- Add the "show work" hover/toggle option (expand all tool groups for a message).
- Review the other screens against the navy palette and the user's reference screenshots (Claude web style: clean, collapsed "Read a file, ran 6 commands ›").
- Check light theme and narrow window widths.
Tests: SSR render tests like `test/ui-progress-pipeline.test.mjs`. Take headless-Chrome screenshots with the harness in `/tmp/prev` if you rebuild it (`entry.jsx` + `index.html` + `dist/components.css`).

### Task J — Real-app verification (cannot be done in a sandbox)
Write `docs/VERIFY-LIVE.md`, a checklist the user can run on Windows with the real models:
1. Strategy Auto: say "hi" → label shows Local.
2. Ask for a real edit ("add a comment to README and run the tests") → label shows Cloud (OmniRoute).
3. Stop OmniRoute and repeat → message says Cloud failed and Local took over; the turn still finishes using the lean tool set.
4. First local turn is slower (prefill); the second should be faster if the server caches the prompt prefix.
5. Windows: run a command that spawns a child process, stop the turn, confirm the process tree is killed (`taskkill /T /F`).
6. Vague first message ("make it faster") → goes to Cloud after Task A.
Mark every item "not run" in your report; only the user can tick them.

## 6. Constraints and guardrails
- No new heavy dependencies; no network calls at test time; no secrets or keys in the repo.
- Keep `runLocalSerial` for every local call. Never let two local calls overlap.
- Keep cloud models from receiving personal profile/memory blocks (existing `includePersonal:false` behaviour).
- Tool gateway order must stay: parse/coerce args, schema check, path confinement, pre-hook, policy, checkpoint, execute, spill large output, post-hook.
- Do not weaken path confinement, the approval flow or the stale-file guard.
- Hooks execute code on the user's PC: default off, always visible.

## 7. Final report format
1. One line: what you did.
2. Table: task A–J → done / partly / not done, with the files changed.
3. Test results: file and test counts before and after; build result.
4. "Not verified": everything you could not run (real Electron, Windows, real models).
5. Open risks, max 5 bullets.
6. Updated docs list.
