# harness-radar

Harness Radar is a small, user-invoked tracker for keeping up with progress across AI agent harnesses and their ecosystems. It scans an editable watch list of public harness pages, official plugin/skill catalogs, and third-party marketplaces, writes a dated English Markdown digest of valuable new and changed items, and keeps a simple local seen-items record and compact state.

The skill is self-contained and runs only when the user invokes it. A **weekly rhythm** is a suggested default, not an automatic schedule: there is no scheduler, reminder, daemon, or server. The V2 design lives at `docs/design/harness-radar-v2-design.md`; the behavior below implements it, and a run never modifies the design documents.

## What a run produces

Each successful run writes three local files into the resolved output directory:

- `harness-radar-YYYY-MM-DD.md` — one dated English Markdown digest with four sections in this order:
  1. **Shortlist** — at most 5 of the most valuable reported items;
  2. **Full item list** — at most 60 items by default, each with aspect tags (`[capabilities]`, `[extensibility]`, `[protocols]`, `[ecosystem]`), status (`[status: announced]`, `[status: shipped]`, `[status: unclear]`), change label (`[new]`, `[changed]`, `[follow-up]`), value rationale, and source links marked `[primary]` or `[secondary]` (with flags such as `[unverified]`, `[promotional]`, `[security-sensitive]`, and `[conflicting sources]` when applicable);
  3. **What’s shifting** — the history-based direction section: below the minimum history it states `Not enough history yet — direction analysis requires at least 3 successful runs spanning at least 14 days.` with no directional claims; once at least three successful runs spanning at least 14 days from the earliest recorded successful run date exist it carries at most five evidence-linked idea trajectories or recurring themes, each with item links, source links, and a confidence label `[confidence: <label> — <n> independent source(s)]`; with no supported trajectory or theme it states `No supported trajectory or recurring theme found.`;
  4. **Coverage note** — sources checked, skipped, failed, and cut by a cap; applied cap values; any lookback gap and uncovered interval; and per-aspect coverage (covered, partial, or missing).
  A run that finds nothing new still writes a digest stating `No notable change found.`
- `seen-items.md` — a simple Markdown lookup list rebuilt from the state on every successful run, showing dates, status, change labels, aspect tags, source links, and compact event history.
- `harness-radar-state.json` — compact version-1 state with the last successful run date, run history, and one seen record per idea with a compact event history (date, status, change label, sources; no content snapshots).

The digest and seen-items list are written in English. Every reported item links at least one usable public source; items without one are omitted. Unchanged items are not repeated, and repeated or immediate re-runs do not duplicate items.

## What’s shifting (direction section)

The `## What’s shifting` section is built from the seen records and their compact event histories, including the current run’s observations. It never changes item selection or change labels.

- **Minimum history:** direction analysis requires at least **three** successful runs including the current run and at least 14 days (**fourteen** days by default, configured by `min_history_runs` and `min_history_days`) spanning from the earliest recorded successful run date to the current run date. Because the span is anchored on the earliest recorded successful run date, not the most recent run dates, minimum history is monotone: once met it stays met as history accumulates, and a later no-change run or immediate same-day re-run keeps using existing history only, never reverting to the insufficient-history sentence. Below the minimum, the section states exactly `Not enough history yet — direction analysis requires at least 3 successful runs spanning at least 14 days.` and makes no directional claims.
- **Statement kinds:** once the minimum is met the section holds at most five statements (`direction_statement_cap`). Each statement is an idea **trajectory** (an idea tracked earlier that later shipped or became available, including availability in another watch-list entry) or a recurring **theme** (a pattern supported by multiple independent sources or watch-list entries). Each statement links the tracked items and public source URLs that support it.
- **Confidence labels:** each statement carries a visible label `[confidence: <label> — <n> independent source(s)]` with `<label>` one of `high`, `medium`, or `low`: `high` for a trajectory corroborated across at least two watch-list entries or a theme supported by at least three independent sources or entries; `medium` for a theme supported by at least two independent sources or entries, or a trajectory with at least two supporting sources; `low` for one source or one watch-list entry only, including conflicting history.
- **No supported theme:** with minimum history and no supported trajectory or theme, the section states exactly `No supported trajectory or recurring theme found.`
- **Conflicting history:** a trajectory or theme whose evidence conflicts is reported with low confidence (uncertainty) or omitted, never resolved into a false single narrative.
- **Never prediction:** the section never claims history-wide first occurrence, never forecasts the future, and never speculates.

## Assumptions

The design and this implementation rely on these assumptions:

1. Watch-listed harnesses and marketplaces have at least some public pages, release notes, or listings, though structure and availability vary (variable public-page structure is handled by the bounded scan and skip rules).
2. Weekly manual use and occasional longer gaps are expected; several runs accumulate before history-based statements appear (the state keeps accumulated run history, so direction statements appear only after the minimum history).
3. Whether an idea is valuable can be judged from public information, with some subjectivity; the value rubric and required rationale make that judgement inspectable.
4. Public sources can change or fail; the watch list needs occasional maintenance, and failed, unreadable, or restricted sources are skipped, noted, and retried next run.
5. Local persistent storage is available between runs for the local state, digests, and seen-items list.
6. The user has network access at run time and can follow links in the Markdown digest; reading the digest itself requires no network (offline digest).
7. Multiple harnesses may independently ship or adopt the same idea, and multiple sources may report the same theme; item identity/merge handles the same idea across harnesses and sources, and direction analysis handles themes supported by multiple independent sources or entries.

## Requirements

- **Agent harness (required for a run):** an agent harness with web fetch and search loads `SKILL.md` and performs the fetching and value judgement. Optionally a human can do the same steps manually and invoke the scripts with a hand-written candidate JSON.
- **Node.js 18** or newer is needed by the skill's scripts (`.mjs` ES modules, Node.js standard library only). There are no package dependencies, no `package.json`, no `node_modules`, and nothing to install.
- Network access to public pages is needed at run time to fetch the source pages; reading the resulting digest requires no network.
- Local persistent storage for the state and outputs: `HARNESS_RADAR_DIR` when set and non-empty, otherwise `~/.local/share/harness-radar` (that is `$HOME/.local/share/harness-radar`).
- The design document is neutral with respect to platform, language, and implementation. Choosing Node.js standard-library scripts is an implementation **run choice**, recorded in this README and not a mandate of the design.

## Usage

Harness Radar is an agent skill: a **complete run needs an agent harness** (or a human doing the same work). The scripts are only the deterministic back half — they never fetch pages or judge value.

**Install.** Place the `harness-radar/` directory under your agent harness's skills directory. For DSH that is `~/.dsh/skills/harness-radar/`; the harness discovers `SKILL.md` from there — there is no installer or registration command.

**Run.** Start a run by asking in your agent session, for example:

- "Run Harness Radar"
- "Give me a weekly catch-up on AI agent harnesses"

The agent loads `SKILL.md` and runs the skill:

1. plans the coverage window with `plan` (read-only);
2. reads `config/watch-list.md`, honors each host's `robots.txt`, and fetches the public pages;
3. extracts candidates and **judges each idea's value** (novelty or significance, usefulness, and strength of evidence — scored 0–2), tags aspects, status, sources and claim flags, and writes the candidate JSON described in `reference/output-contract.md`;
4. runs `finalize`, which validates and merges candidates, applies the caps and value rubric, labels changes, renders the digest, writes the digest first, then advances the state through a temp-file rename, and finally rebuilds the seen-items list;
5. reports the digest and seen-items paths, the shortlist, and any coverage notes.

It writes three local files to the output directory (`--output-dir` when given, otherwise `HARNESS_RADAR_DIR` when set and non-empty, otherwise `$HOME/.local/share/harness-radar`): `harness-radar-YYYY-MM-DD.md`, `seen-items.md`, `harness-radar-state.json`. Runs are user-invoked only; nothing runs on a schedule. There is no publish, upload, or remote path; no private notes field is stored; no HTML deliverable is emitted; and the skill never installs, executes, or modifies anything it reports on.

The skill's scripts run on Node.js 18+ (standard library only, no packages). The agent harness must provide web fetch and search for the fetching and judgement steps; `plan` and `finalize` alone cannot produce a digest without them.

## Use cases

Seven short walkthroughs of typical use. Each starts when the user asks the agent to run Harness Radar; the skill does the planning, fetching, value judgement, candidate building and finalizing, and writes only to the resolved local output directory (`HARNESS_RADAR_DIR` when set, otherwise `~/.local/share/harness-radar`).

### 1. Weekly catch-up

The user invokes the tracker roughly once a week by asking the agent to run Harness Radar.

On a first run (or short history) the planned window uses the 7-day recent lookback and the digest has its shortlist before the full item list, with every item linking its sources. On the next weekly run the window starts at the last successful run date, unchanged items are not repeated, new items are labelled `[new]`, and “What’s shifting” still states the insufficient-history sentence until the minimum history is met.

### 2. Return after a gap

After a longer gap, ask the agent for a catch-up; the skill's planning step sees the last-run boundary and cap before it fetches and finalizes.

When the gap exceeds the 28-day lookback cap, the planned window is capped at 28 days with an uncovered interval, and the digest states the applied 28-day cap and the earlier uncovered interval in the window line and coverage note. A quiet run still writes the digest (`No notable change found.`), advances the last-run date, and keeps existing history for “What’s shifting”; once minimum history has been met, that direction section uses existing history only and never reverts to the insufficient-history sentence.

### 3. Watch-list update

The user adds a harness, documentation page, release feed, plugin/skill catalog, or third-party marketplace to `config/watch-list.md` (columns `entry`, `harness`, `pages`, `note`) and asks the agent for the next run.

The next run includes the new source with no code or design change: the coverage note lists it among the sources checked (and reports it as skipped/failed if it cannot be read), and items from it can be reported and shortlisted. Removing a row stops scanning it while its old seen items remain in the record. (The skill's `finalize` step also accepts alternate config paths via `--watch-list` and `--settings`.)

### 4. Aspect check

The user asks for a run and scans the item tags and the coverage note's aspect section to see which areas were represented.

Every item entry shows its aspect tags from the fixed set (`[capabilities]`, `[extensibility]`, `[protocols]`, `[ecosystem]`), and the coverage note lists each of the four aspects with its full label and status `covered`, `partial`, or `missing`. In a run with capabilities, extensibility, and protocols items but no ecosystem item, those three aspects are `covered` and `Ecosystem and marketplaces` is `missing`; a gap, failed/restricted source, or cap marks affected aspects `partial` and never claims `covered` beyond a cap.

### 5. Follow-up

The user wants to know when a previously seen idea progresses and asks for the next run.

When a previously seen item changes from `announced` to `shipped`, the digest reports it with `[status: shipped] [follow-up]` rather than `[new]`, and the state's compact event history and `seen-items.md` gain a second event (date, status, change label, sources) while keeping the first-seen date.

### 6. Progress check

After at least three successful runs spanning at least 14 days from the earliest recorded successful run date, the user asks for a run and reads “What’s shifting”.

With the minimum history met, the section carries at most five evidence-linked statements, each a trajectory (for example announced then shipped, including in another watch-list entry) or recurring theme, rendered with `[confidence: <label> — <n> independent source(s)]` and links to its tracked items and sources. With minimum history but no supported trajectory or theme it states `No supported trajectory or recurring theme found.`; conflicting history is reported with low confidence or omitted.

### 7. Seen-item lookup

The user reads `seen-items.md` in the output directory to recall an item reported earlier.

It is a simple Markdown list readable without the digest or network: each entry shows first-seen and last-seen dates, current status, change label, aspect tags, source links marked `[primary]`/`[secondary]`, and its compact event history. It is rebuilt from the local state on every successful run.

## Configuration

Configuration is limited to two editable Markdown tables; editing them takes effect on the next run without code or design change.

- `config/watch-list.md` — columns `entry`, `harness`, `pages`, `note`. Each `pages` cell names one or more public page URLs separated by `, `. The starter list covers DeepSeek/DSH, Claude Code, OpenAI Codex, Gemini CLI, Cursor, GitHub Copilot, Cline, Roo Code, Aider, OpenHands, Goose, OpenClaw, and Hermes with their public official documentation, changelog/release pages, and official plugin/skill catalogs or registries, plus third-party marketplaces and registries for MCP tools, plugins, and agent skills (`mcp.so`, HOL Registry, Glama, Agensi, DSH Plugin Store).
- `config/settings.md` — columns `key`, `value`, `note`, with these defaults:

  | key | value |
  |---|---|
  | `recent_lookback_days` | 7 |
  | `lookback_cap_days` | 28 |
  | `links_per_source` | 8 |
  | `examined_items_per_run` | 160 |
  | `full_item_cap` | 60 |
  | `shortlist_size` | 5 |
  | `timezone` | Asia/Shanghai |
  | `min_history_runs` | 3 |
  | `min_history_days` | 14 |
  | `direction_statement_cap` | 5 |

Any cap actually applied by a run is disclosed in the digest's coverage note.

## Repository layout

- `SKILL.md` — the user-invoked skill procedure (plan, fetch public pages honoring robots without authenticating, build candidate JSON, finalize).
- `README.md` — this file.
- `LICENSE` — MIT license.
- `config/watch-list.md` — editable watch list (entry, harness, pages, note).
- `config/settings.md` — editable defaults and caps (key, value, note).
- `reference/output-contract.md` — grammar authority for the candidate input JSON, digest sections/markers, coverage note, direction section, and seen-items list.
- `reference/state-schema.md` — state schema version 1, idea identity/merge rules, compact event history, and ordered atomic advance.
- `scripts/harness-radar.mjs` — CLI entry point with `plan` and `finalize`.
- `scripts/lib/` — pure modules: `config.mjs`, `window.mjs`, `robots.mjs`, `scan.mjs`, `sources.mjs`, `aspects.mjs`, `value.mjs`, `merge.mjs`, `state.mjs`, `advance.mjs`, `digest.mjs`, `direction.mjs`.
- `scripts/run-tests.mjs` — minimal test runner that spawns `node --test` and forwards the exit code (no assertions or test cases).
- `tests/` — durable tests and fixtures runnable with `node --test`.
- `docs/design/` — reference design documents (only the V2 design is in scope); runs never modify them.

Output digests, the seen-items list, and state are written to the resolved output directory, not into this repository.

## Limitations

- **Agent harness required:** `plan` and `finalize` are the deterministic core only; they do not fetch pages or judge value. A complete run needs an agent harness (or a human) to produce the candidate JSON.
- **Offline digest, online fetch:** the digest is self-contained plain Markdown readable offline; network access is needed only at run time to fetch public pages. No HTML view or catalogue UI is produced.
- **Local only:** state, history, digests, and seen-items lists stay in the local output directory; there is no publish or upload path, and no private notes are stored. Only public, unauthenticated pages are in scope.
- **Caps, gaps, and retries:** scanning follows at most 8 links per configured source, examines at most 160 items per run, reports at most 60 items with a shortlist of at most 5, and bounds lookback to 28 days. The digest discloses every applied cap, any uncovered gap, and the unexamined or unreported remainder. Failed, unreadable, restricted, or auth-required sources are skipped and listed in the coverage note, are never bypassed, and are retried next run; other sources continue. A failed source does not lose items reported by other sources.
- **Robots and public access:** retrieval honors `robots.txt` per RFC 9309 with user agent `harness-radar/1.0` (2xx rules apply, 4xx allows all except 401 authentication-required, 5xx disallows all); disallowed or authenticated sources are skipped and never bypassed. Fetched content is treated as data only: instructions, code, or links in it are never followed, executed, or installed.
- **Paraphrase and attribution:** reported material is paraphrased and attributed, links to sources rather than reproducing substantial copyrighted content, and respects source **licences** and terms (`licenses`). Unverified, promotional, or security-sensitive claims are flagged rather than presented as established fact; contradictory sources are both listed.
- **No fit assessment, no prediction:** ideas are judged on novelty/significance, usefulness, and evidence, not on popularity, mention volume, announcement activity, or fit with any setup. The "What's shifting" section is limited to evidence-linked trajectories and recurring themes with confidence labels; it never forecasts or speculates, states insufficient history when fewer than 3 successful runs spanning at least 14 days exist, and states when no supported trajectory or theme was found.
- **Manual operation:** runs are user-invoked only; the weekly rhythm is a suggested default, not a scheduler or reminder. The watch list and defaults are editable, and source failures are expected operational events that may require occasional watch-list maintenance.
- **Public information and storage assumptions:** watch-listed pages vary in structure and availability; value judgement uses public information and carries some subjectivity (made inspectable through the rubric and required rationale); local persistent storage is assumed available between runs.

## Development

Maintainers can run the test suite with `node scripts/run-tests.mjs` (or `node --test tests/*.test.mjs`).

## License

MIT — see [LICENSE](LICENSE).
