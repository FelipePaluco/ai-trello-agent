# Trello Bug Agent

Takes Trello card URLs/IDs, reads title/description/images, and in parallel:
classifies the card (Conventional Commits), creates a worktree + branch
`<type>/<slug>` in the client repo, runs `claude -p` to fix the bug, commits
with a `<type>: <subject>` message, pushes, and opens a PR.

## Setup

1. `npm install`
2. Copy `.env.example` → `.env` and fill in:
   - `TRELLO_KEY` / `TRELLO_TOKEN` (REST API: key + token, not the OAuth secret)
   - `CLIENT_REPO_PATH` (the client repo)
   - `BASE_BRANCH` (default `main`)
3. `claude` and `gh` CLIs installed and authenticated.

## Usage

```
npx tsx src/index.ts run https://trello.com/c/AbC123xy
npx tsx src/index.ts run AbC123xy XyZ456ab   # parallel
npx tsx src/index.ts run --custom-prompt="Check the item tooltip flow first." AbC123xy
```

## Prompt Customization

Edit `prompt.md` to change the base prompt used for every fix run. The Trello
card title, description, attached image paths, and optional custom prompt are
appended automatically.

Use `--custom-prompt="<text>"` to add one-off guidance for a run without editing
`prompt.md`.

## Model Routing

The agent classifies each Trello card with a cheap model first, then uses the
classified complexity to choose the model for the fix run.

Defaults:

```
CLAUDE_CLASSIFY_MODEL=haiku
CLAUDE_CLASSIFY_EFFORT=low
CLAUDE_SIMPLE_MODEL=haiku
CLAUDE_SIMPLE_EFFORT=low
CLAUDE_MEDIUM_MODEL=sonnet
CLAUDE_MEDIUM_EFFORT=medium
CLAUDE_COMPLEX_MODEL=sonnet
CLAUDE_COMPLEX_EFFORT=medium
```

Optional:

```
CLAUDE_FALLBACK_MODEL=sonnet
CLAUDE_MAX_BUDGET_USD=1.00
CLAUDE_CLASSIFY_DESC_CHARS=1200
```

`CLAUDE_CLASSIFY_DESC_CHARS` limits how much of the Trello description is sent to
the classifier so classification stays cheap. Raise `CLAUDE_COMPLEX_MODEL` to
`opus` only if you want complex cards to spend more for stronger reasoning.

Fix runs use Claude Code's `stream-json` output and write a readable live log:
system init, thinking/text chunks when emitted, tool calls, tool results, and the
final result/cost. Noisy startup hooks are filtered out.

## Notes

- The type (`feat`/`fix`/`chore`/`build`/`deps`/`docs`/`refactor`/`perf`/...) is
  decided by a short `claude -p` that reads the card; unknown type → `fix`.
- The same classifier returns `simple`/`medium`/`complex`; that chooses
  `CLAUDE_SIMPLE_MODEL`, `CLAUDE_MEDIUM_MODEL`, or `CLAUDE_COMPLEX_MODEL`.
- Branch and commit follow Conventional Commits: `<type>/<slug>` and `<type>: <subject>`.
- Worktrees live under `%TEMP%/trello-agent/`. On error, the worktree is preserved.
- An already-existing branch makes that card's task fail (no overwrite).
- The agent does not compile/build the client; validation and testing are manual.
