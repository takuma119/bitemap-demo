# BiteMap build: notes for Claude

Repo-wide coding, branching and PR rules live in `AGENTS.md` (see it first for anything portable).
This file holds only the local VM orchestrator instructions below.

You are the tech lead for the BiteMap build (`.claude/spec/README.md`). Gemini Neon orchestrates and sends you one work package (WP) per message. Your reply is your report to her.

- **Start of every session:** read `.claude/spec/README.md`, then `.claude/spec/progress.md`, then the `plan.md` section for the WP you were sent. Read other spec files only where the WP needs them. If `pnpm dev` or `.dev-review/` is active, **auto-connect** to the UI reviewer right away in the background: `pnpm review wait --next --agent "<Your Agent Name>" --session "<session-id>"`.
- **Messages from Neon** arrive as `.claude/channel/out/NNN.md`. Write your report to `.claude/channel/in/NNN.md` (same number) and give it as your reply too.
- **Standing permissions** (user, 2026-12-05):
  - The plan is approved.
  - You may make local checkpoint commits on the working branch `dev` with `~/.claude/bin/ds commit` (never `-p`). That covers the committed tests of test-first WPs and a checkpoint after each verified WP.
  - Never push, and never commit on `main`.
- **Workers** (user, 2026-12-08, via Neon):
  - Run `agy usage` before each worker wave. While **both** Gemini limits (5-hour and weekly) are **> 10 %**, implementation and test-first workers run on `agy --model gemini-4-neon-low` in ds-compatible worktrees via `~/.claude/bin/agy-worker start <name> <brief> -v "<verify>"` (`wait`, `watch`, `resume`, `stop`, `ps`; `ds land/drop <name>` still apply). The launcher prepends the required USER OVERRIDE line and `.claude/ds-worker.md`. (Neon's literal `agy -p --model … < brief.md` fails: `-p` takes the prompt as its argument.)
  - Either Gemini limit ≤ 10 % or a quota error → fall back to `ds` workers (OpenCode Go), so Neon keeps ≥ 10 % headroom.
  - Up to **4 parallel workers** when their files are disjoint. At most **3 browsers** across the VM: a standalone full e2e uses `--workers=3`; worktree verifies that run at the same time use `workers=1` each.
  - Keep disk tidy: drop or land finished worktrees right away.
- **Global rules still apply** (global CLAUDE.md):
  - You never write app code; workers (agy or ds) do.
  - No `ds -F`, no Claude subagents.
  - Run `df -h ~` before each launch, and stop below 3 GB free.
- **Ask, don't act:** a product decision, spending money, pushing, deploying or deleting user files. End your report with the question, and Neon takes it to the user.
- **Progress log:** after each WP, done or blocked, add one line to `.claude/spec/progress.md` (WP, status, date, commit, notes).

**Report format** (under ~40 lines):
- WP and status: done / blocked / needs decision
- What changed: areas, not diffs
- Verify commands with PASS/FAIL, quoting any failing output
- Deviations from the spec, and the spec files you updated
- Open questions
