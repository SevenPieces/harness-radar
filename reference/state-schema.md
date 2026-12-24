# Harness Radar state schema

This contract defines the local state file `harness-radar-state.json`, the seen-item identity and merge rules, the compact event history, and the ordered atomic advance that keeps prior state usable. The digest and seen-items output grammar is in `reference/output-contract.md`.

## Files and location

The output directory is the value of `HARNESS_RADAR_DIR` when set and non-empty, otherwise `$HOME/.local/share/harness-radar`. A successful run writes exactly these local files there:

- `harness-radar-YYYY-MM-DD.md` — the dated Markdown digest;
- `harness-radar-state.json` — the state described below;
- `seen-items.md` — the simple Markdown seen-items list rebuilt from the state.

All three are local by default with no publish, upload, remote, or private-notes field or path.

## State shape (version 1)

```json
{
  "version": 1,
  "updatedAt": "2026-12-23T00:00:00.000Z",
  "lastSuccessfulRun": "2026-12-23",
  "runs": [
    {
      "date": "2026-12-23",
      "window": {
        "firstRun": false,
        "startDate": "2026-12-16",
        "endDate": "2026-12-23",
        "capDays": 28,
        "capped": false,
        "uncoveredInterval": null
      },
      "counts": { "checked": 2, "skipped": 0, "failed": 0, "cutByCap": 0, "reported": 1 }
    }
  ],
  "items": {
    "a1b2c3d4e5f6": {
      "id": "a1b2c3d4e5f6",
      "title": "Idea title",
      "description": "Paraphrased description.",
      "valueRationale": "What the idea is and why it is notable or useful.",
      "aspects": ["capabilities"],
      "status": "shipped",
      "change": "new",
      "sources": [
        { "url": "https://example.com/releases/v2", "role": "primary", "flags": [] }
      ],
      "firstSeen": "2026-12-23",
      "lastSeen": "2026-12-23",
      "eventHistory": [
        {
          "date": "2026-12-23",
          "status": "shipped",
          "change": "new",
          "sources": [{ "url": "https://example.com/releases/v2", "role": "primary" }]
        }
      ]
    }
  }
}
```

Field meanings are stable and versioned (`version` is `1`):

- `version` — schema version, integer `1`. Unsupported or missing versions are rejected.
- `updatedAt` — ISO timestamp of the last state write.
- `lastSuccessfulRun` — date (`YYYY-MM-DD`) of the last successful run, or `null` before the first successful run. A missing state file is a first run.
- `runs` — array of successful run records, each `{ date, window, counts }`. `window` holds `{ firstRun, startDate, endDate, capDays, capped, uncoveredInterval }`; `uncoveredInterval` is `{ from, to }` (with `to === startDate`) when the lookback cap was applied, otherwise `null`. `counts` holds `{ checked, skipped, failed, cutByCap, reported }`. History is used for the minimum-history rule for "What's shifting" and includes the current run.
- `items` — map keyed by item id (the idea key), one record per idea.

### Item record

Each item record holds exactly these stable fields: `id`, `title`, `description`, `valueRationale`, `aspects`, `status`, `change`, `sources`, `firstSeen`, `lastSeen`, and `eventHistory`.

- `id` — the idea key (see below).
- `title`, `description`, `valueRationale` — the current paraphrased item text.
- `aspects` — the union of aspect keys (`capabilities`, `extensibility`, `protocols`, `ecosystem`), at least one.
- `status` — `announced`, `shipped`, or `unclear`.
- `change` — the label from the most recent report (`new`, `changed`, `follow-up`, or the prior label when unchanged).
- `sources` — all merged public source links for the idea with `role` (`primary` or `secondary`) and optional flags; no linkless item is stored.
- `firstSeen` — date the idea was first reported.
- `lastSeen` — date the idea was most recently reported or changed.
- `eventHistory` — compact event array. Each event has exactly the keys `date`, `status`, `change`, and `sources` (minimal `{ url, role }` source references). No description, rationale, or other full content snapshot is stored in an event.

### Event history and change labels

An event `{ date, status, change, sources }` is appended on first appearance and on each run in which the item is reported or its status or substance changes. Unchanged items add no event, are not repeated in the digest, and keep their record. Labels are:

- `new` — the idea is not previously in the seen record;
- `changed` — a previously reported idea has a substantive change (description or value rationale changes with no status change);
- `follow-up` — a previously reported idea has a status change (for example `announced` to `shipped`) or progress toward availability; a status change takes precedence over other changes;
- `unchanged` — no status or substantive change; not reported.

### Identity and merge rule

A candidate item may carry an explicit `ideaKey`; that key is used verbatim. Otherwise the key is the first 12 lowercase hex characters of `sha256(normalizeIdea(title) + "|" + primarySourceHost)`, where `normalizeIdea` lowercases the title, strips punctuation, and collapses whitespace, the separator is the vertical bar U+007C, and `primarySourceHost` is the host of the primary source URL (falling back to the first source). Same normalized title on different hosts are distinct ideas.

Candidates sharing a key are one idea: one seen record, all sources listed, aspect tags the union, description and value rationale taken from a primary source when present, and status from a primary source when present. A removed watch-list entry keeps its old seen items in the record. Repeated or immediate re-runs do not duplicate items; overlapping windows deduplicate through the seen record, and an item is not lost because another source failed.

## Ordered atomic advance

`finalize` advances the state in this exact order:

1. Write the dated Markdown digest (`harness-radar-YYYY-MM-DD.md`). If this write fails, no state change occurs.
2. Only after the digest exists, write the updated state to a temporary file beside `harness-radar-state.json` and rename it over `harness-radar-state.json` (recording `lastSuccessfulRun`). An interruption or failure before the rename leaves the prior state file byte-for-byte intact and the prior last-run date intact; no seen entries or history events are committed, and the next run resumes from the prior state.
3. After the rename, rebuild `seen-items.md` from the updated state.

A corrupt state file fails loudly without overwriting the prior file. A missing state file is a first run, not an error. A no-change successful run still advances `lastSuccessfulRun` and writes the digest, state, and seen-items list.
