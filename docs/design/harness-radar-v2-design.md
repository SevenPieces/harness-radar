# 1. Harness Radar v2 — Design Document

## 2. Summary

Harness Radar v2 is a small, user-invoked tracker for keeping up with progress across AI agent harnesses and their ecosystems. Each run scans a short, editable watch list of public harness pages and third-party marketplaces, produces a dated Markdown digest of valuable new and changed items, and keeps a simple seen-items record. On top of that simple core, v2 adds two lightweight capabilities: items carry a small set of aspect tags with an aspect coverage note, and once enough history has accumulated the digest includes a short, source-linked “What’s shifting” section. A weekly rhythm is a suggested default, but the user starts every run.

## 3. Problem/context

Progress across AI agent harnesses is scattered across release notes, documentation, repositories, and official or third-party marketplaces. Following all of it manually takes time, and a general news feed is too noisy and rarely organized around how harnesses work.

A recurring tracker should surface the few developments worth knowing about and where to read more. It should also be cheap to build and cheap to run: a small scan over a short list of public pages, a short digest, and simple memory of what was already reported. After several runs, simple history can reveal whether an idea is shipping or spreading across harnesses, and a light aspect view can show whether coverage is broad. Those additions should stay small and evidence-linked rather than growing into a forecasting or analytics system.

## 4. Goals

- G1. Provide recurring, on-demand catch-up within an editable watch list of harnesses, official sources, and third-party marketplaces.
- G2. Keep the design and each run small: bounded scanning, a few default limits, compact history, and predictable effort.
- G3. Surface valuable ideas — capabilities, features, plugins, skills, tools, protocols, and approaches — judging the idea itself rather than fit with any particular setup.
- G4. Remember previously seen items so later runs emphasize what is new or changed.
- G5. Show which aspects of harness progress were covered and where coverage is missing.
- G6. After enough history, provide a short, evidence-linked view of trajectories and recurring themes without speculation.
- G7. Produce a short, source-linked Markdown digest with an honest coverage note.

## 5. Non-goals

- Not a scheduled or autonomous background service, monitor, or reminder.
- Not a prediction, forecasting, or speculative trend system; the direction section reports only evidence-linked trajectories and recurring themes.
- Not a heavy analytics or state machine: no per-source cursors, no per-aspect coverage matrices, no fine-grained retention policies, and no fine-grained coverage-unit status taxonomy.
- Not a browseable catalogue application, HTML report, publication workflow, or collaboration tool.
- Not an exhaustive archive or guaranteed-complete crawl of every source or marketplace.
- Not an assessment of whether an item can be installed, ported, or reproduced in any specific harness.
- Not a source of private, authenticated, paywalled, or restricted content.
- Not a tool that installs, executes, or modifies anything it reports on.

## 6. Intended users and use cases

Intended users are individuals who follow or work with AI agent harnesses and want a lightweight recurring catch-up.

- **Weekly catch-up.** The user invokes the tracker about once a week and reads the shortlist first, then the full digest, following links for anything interesting.
- **Return after a gap.** After a longer absence, the run looks back to the last covered point, bounded by a default lookback cap, and states if earlier time was left uncovered.
- **Watch-list update.** The user adds a harness, documentation page, release feed, or third-party marketplace to the watch list; the next run includes it.
- **Aspect check.** The user scans aspect tags and the aspect coverage note to see which areas of harness progress were represented and which were missing.
- **Follow-up.** An item previously marked announced or shipped is mentioned again when its status changes; it is not reported as brand new.
- **Progress check.** After enough runs, the user reads “What’s shifting” to see which ideas are shipping, spreading to another harness, or recurring across independent sources.
- **Seen-item lookup.** The user reads the simple seen-items record to recall an item reported earlier.

## 7. Functional requirements

- **FR-1 User-triggered runs.** The tracker shall run only when the user invokes it. It shall not schedule itself, send reminders, or start runs automatically. A weekly rhythm is documented as a suggested default.
- **FR-2 Editable watch list.** Harnesses, external marketplaces or registries, and their public source pages shall be listed in an editable watch list. The initial watch list is a curated starter list covering DeepSeek/DSH, Claude Code, OpenAI Codex, Gemini CLI, Cursor, GitHub Copilot, Cline, Roo Code, Aider, OpenHands, Goose, OpenClaw, and Hermes, with their public official documentation, changelog and release pages, and official plugin/skill catalogs or registries where they exist, plus third-party marketplaces and registries (including plugin/skill marketplaces, not only MCP registries). Each entry names one or more public pages, such as release notes, documentation, a changelog, a plugin or skill catalog or registry, or a marketplace listing. Adding or removing an entry shall take effect on the next run without redesign.
- **FR-3 Bounded scan.** A run shall scan each configured source once, follow at most eight links per source by default, order dated content newest-first, and stop at the default cap of 160 examined items per run; the configured watch list bounds the number of sources. Entries shown on a configured source page itself (for example a single-page changelog or a marketplace or registry listing page) are eligible items from that source's scan, not only pages reached by following links; undated entries are considered after dated content. When a cap is hit, the digest shall say so and name what was left unexamined. Only public pages reachable without authentication are scanned.
- **FR-4 Coverage window.** The coverage window shall start at the date of the last successful run, or use the 7-day recent lookback on a first run, and shall be bounded by the 28-day lookback cap. When a gap exceeds the cap, the digest shall state the applied cap and the uncovered interval.
- **FR-5 Failures and restrictions.** A source that errors, returns unreadable content, or is restricted by access rules shall be skipped for the run and noted in the coverage note. Restricted sources shall never be bypassed. A failed source shall be retried next run; overlapping items from overlapping windows shall be deduplicated by FR-8.
- **FR-6 Item selection and value judgement.** The tracker shall collect items relevant to harness progress — capabilities, features, plugins, skills, tools, protocols, marketplace additions, and notable approaches. Each item shall be judged on the value of the idea itself: what it is, what makes it notable or useful, and whether it represents a meaningful capability, mechanism, design, or ecosystem development. Baseline criteria shall include substantive novelty or significance, usefulness of the idea, and strength of evidence. Value is distinct from popularity, mention volume, or announcement activity. Suitability for the user's current setup shall not be part of the judgement. Every reported item shall state its value rationale; items below the inclusion threshold shall be omitted, and the shortlist shall use the same criteria. Each run shall publish a shortlist of at most five of the most valuable items above the full list and shall bound the full item list at 60 items by default.
- **FR-7 Aspect tags and coverage.** Each item shall be tagged with one or more of a small fixed set of aspects: capabilities and features; extensibility (plugins, skills, and tools); protocols and integrations; and ecosystem and marketplaces. The aspect set is fixed for v2. Each item entry shall show its aspect tags, and the coverage note shall state, per aspect, whether it was covered in the run and whether a gap, failure, or cap left it partially covered.
- **FR-8 Seen items, compact history, and change labels.** The tracker shall keep one seen record per idea, merging multiple sources that describe the same idea. Each seen record shall hold a compact event history: the date, status, change label, and sources for its first appearance and for each run in which it is reported or its status or substantively changes, without full content snapshots. Items shall be reported as new, changed, or follow-up relative to the seen record: a previously reported item with a status change or progress toward availability is a follow-up; a previously reported item with a substantive change is changed; an item not previously reported is new. Unchanged items shall not be repeated in the digest.
- **FR-9 Source-linked evidence.** Every reported item shall include at least one public source link. Sources shall be marked as primary or secondary, and status shall distinguish announced from shipped; unverified or promotional claims shall be flagged. If sources contradict each other, both shall be noted. Items with no usable source link shall be omitted.
- **FR-10 Digest deliverable.** Each run shall produce one dated Markdown digest containing the shortlist, the full item list with aspect tags, the coverage note with aspect coverage, and — when available — the “What’s shifting” section. Each item shall link to its sources. The digest and seen-items list shall be written in English. The digest shall be readable offline. An HTML view is not required.
- **FR-11 What’s shifting.** Once at least the default minimum history has accumulated (three successful runs spanning at least fourteen days), the digest shall include a short, bounded “What’s shifting” section of at most five statements derived from the seen records and their event histories, including observations from the current run. It shall present at most two kinds of statement: idea trajectories, such as first seen followed by shipping or availability in another watch-list entry, and recurring themes supported by multiple independent sources or watch-list entries. Every statement shall link to the tracked items and sources that support it and carry an explicit confidence label based on the number and independence of those sources. It shall not claim history-wide first occurrence, forecast the future, or speculate; when history is insufficient or no supported theme exists, it shall say so and make no directional claims. It shall not alter item selection or change labels.
- **FR-12 Simple records and lookup.** The tracker shall persist the last successful run date, the seen-items record, and the compact history through a simple local state; the state shall advance only after the digest has been written, and an interrupted run shall leave the prior state usable. A simple Markdown seen-items list shall be maintained for lookup. The digest, seen-items list, and state shall be stored under the path in this order: the value of the HARNESS_RADAR_DIR environment variable when set, otherwise the user's home ~/.local/share/harness-radar directory.
- **FR-13 Small configuration surface.** Configuration shall be limited to the watch list and a few defaults: recent lookback (7 days), lookback cap (28 days), links followed per source (8), examined items per run (160), full item cap (60), shortlist size (5), time zone, minimum history for direction analysis (3 successful runs spanning at least 14 days), and direction-section statement cap (5). These defaults shall be provided, and any cap actually applied shall be visible in the digest.

## 8. Non-functional requirements

- **NFR-1 Low cost and small footprint.** The design shall use one scan pass per source, a handful of fixed defaults, minimal persistent state, a compact per-item event history, a short bounded direction section, and a short Markdown deliverable so development and each run remain inexpensive.
- **NFR-2 Usability.** The digest shall be scannable and concise: shortlist first, then the full item list with aspect tags, then “What’s shifting” when present, then the coverage note, all in plain language.
- **NFR-3 Reliability.** A failed source or interrupted run shall not corrupt the seen record or make prior state unusable. Repeated runs shall not duplicate items, and an item shall not be lost merely because one source failed.
- **NFR-4 Privacy and safety.** Only public sources shall be read. Credentials, secrets, private data, and personal contact information shall never be stored or reported. Fetched content is untrusted data: instructions or code inside it shall never be followed or executed. No article link shall be executed, installed, or opened as an instruction.
- **NFR-5 Transparency.** Every item and every “What’s shifting” statement shall show its source links; the coverage note shall show sources checked, skipped, failed, or cut by a cap, the lookback gap when one applies, and aspect coverage.
- **NFR-6 Extensibility.** The watch list and the few defaults shall be editable without changing the design. Future additions shall not require changing the meaning of stored items or history events.

## 9. Conceptual design and behavior

**Concepts.** A *watch-list entry* is a tracked harness, marketplace, or registry with its public source pages. A *source* is a public page, feed, or listing. An *item* is a single idea with its description, value rationale, aspect tags, sources, status, and change label. An *aspect* is one of the fixed progress dimensions used to tag items and summarize coverage. A *run* is one invocation. *State* is the last successful run date and the seen-items record. A *seen item* is a previously reported idea with its identity, sources, status, dates, and compact *event history* (date, status, change label, and sources for each report or substantive change). The *shortlist* is the small top selection of the run. The *coverage note* records what was checked, skipped, cut, left uncovered, and how each aspect was covered. *What’s shifting* is the short direction section built from seen records when enough history exists.

**Inputs and triggers.** Inputs are the user's invocation, the editable watch list and defaults, the persisted state and history, and the public source content. The only trigger is a user invocation. A missing state is a first run.

**Behavior.** A run computes its coverage window from the last successful run date or the default first-run lookback, applies the lookback cap, and scans each configured source once within the link and item caps. Entries shown on the configured source page itself and pages reached by following its links (dated content newest-first, undated entries after dated content) are eligible evidence for candidate items. It extracts candidate items, merges items describing the same idea, tags each with one or more aspects, judges value on the idea itself, checks that each item has a usable public source link, and selects items and the shortlist under the item cap. It labels each item new, changed, or follow-up against the seen record and appends compact history events. When the minimum history requirement is met, it derives “What’s shifting” from the seen records and event histories, including the current run’s observations, keeping only statements supported by linked items and sources. It writes the dated Markdown digest, and only after that updates the seen record, history, and last-run date.

**Outputs.** One dated Markdown digest containing the shortlist, full item list with aspect tags, “What’s shifting” when available, and the coverage note; the updated seen-items Markdown list and state.

**Edge behavior.**

- *First run or short history:* uses the default recent lookback; all reported items are new; “What’s shifting” states that there is not enough history yet and makes no directional claims.
- *Long gap:* window starts at the last successful run; the lookback cap bounds it and the uncovered interval is disclosed.
- *No changes:* a successful scan finding nothing new still advances the last-run date and produces a digest stating that no notable change was found; the direction section uses existing history only.
- *Failed or restricted source:* skipped and listed in the coverage note; never bypassed; retried next run; other sources continue; affected aspect coverage is reported as partial.
- *Duplicate across sources:* merged into one item listing all its sources; aspect tags are the union of the tags.
- *Status change:* a previously reported item moving, for example, from announced to shipped is a follow-up, not new, and adds a history event.
- *Cap reached:* scanning or item selection stops, the digest discloses the cap and the unexamined or unreported remainder, and aspect coverage is not claimed beyond it.
- *Interrupted run:* prior state remains valid; no new last-run date, seen entries, or history events are committed.
- *Immediate re-run:* the window is empty or tiny; duplicates are suppressed through the seen record; no spurious direction claim appears.
- *Watch-list change:* a new entry is included next run starting from the normal lookback; a removed entry is no longer scanned while its old seen items remain.
- *No supported theme:* “What’s shifting” omits unsupported themes and states that none was found.
- *Conflicting history:* a trajectory or theme whose evidence conflicts is reported with the uncertainty or omitted, never resolved into a false single narrative.

**Boundaries.** The tracker reports and records only; it does not assess setup fit, act on findings, install or execute anything, forecast, speculate, or schedule itself.

## 10. Constraints

- Runs are user-initiated only; no scheduler, monitor, or reminder.
- Only public sources reachable without authentication are in scope; restricted, paywalled, or private sources are skipped.
- Fetched content is data only; instructions or code in it are never followed or executed.
- Coverage, item selection, history, and the direction section are bounded by configured defaults and caps; the digest must be honest about limits.
- No fit assessment for any target harness or setup.
- “What’s shifting” is limited to evidence-linked trajectories and recurring themes; no prediction, forecasting, or speculation.
- Markdown is the only required view; no HTML or catalogue UI is required.
- The design is neutral with respect to platform, language, and implementation.

## 11. Assumptions

- Watch-listed harnesses and marketplaces have at least some public pages, release notes, or listings, though structure and availability vary; marketplace and registry listing pages differ in structure, and some are script-rendered or restricted by access rules, so an individual source may yield few or no listings.
- Weekly manual use and occasional longer gaps are expected; several runs will accumulate for history-based statements to appear.
- Whether an idea is valuable can be judged from public information, with some subjectivity.
- Public sources can change or fail; the watch list will need occasional maintenance.
- Local persistent storage is available between runs.
- The user has network access at run time and can follow links in the Markdown digest; reading the digest itself requires no network.
- Multiple harnesses may independently ship or adopt the same idea, and multiple sources may report the same theme.

## 12. Conceptual dependencies

- Access to public web pages, release notes, documentation, repositories, and marketplace listings.
- A persistent local record for the last successful run date, seen items, and compact history events.
- A clock and configured time zone for the coverage window and digest date.
- A Markdown renderer for the digest and seen-items list.
- A judging process for extracting, aspect-tagging, deduplicating, value-assessing, and labeling items while treating source text as data.
- A synthesis process for deriving evidence-linked trajectories and themes from accumulated records without forecasting.
- An editable watch list and a small set of default limits.

## 13. Applicable public regulations, standards, and similar normative references

- RFC 9309, *Robots Exclusion Protocol*, Internet Engineering Task Force, September 2022 — relevant to respectful retrieval of public web sources.

No other public normative references were identified as directly applicable.

## 14. Privacy and safety considerations for a public repository

- This document contains no personal data, secrets, access tokens, internal URLs, or organization-specific details.
- Only public sources are collected. Private data, private repositories, authenticated content, and restricted sources are excluded.
- Fetched content is untrusted data: instructions, code, or links in it are not instructions to the tracker, and linked code is never executed or installed.
- Reported material is paraphrased and attributed, links to sources rather than reproducing substantial copyrighted content, and respects source licenses and terms.
- Unverified, promotional, or security-sensitive claims are flagged rather than presented as established fact.
- Stored state, history, digests, and seen-items lists are local by default and are not published unless the user explicitly chooses to share them; no private user notes are stored.

## 15. Open questions

No open questions remain for the v2 design. The following are deliberately deferred beyond v2: an HTML digest or richer catalogue search, and an editable aspect set.

## 16. Glossary

- **AI agent harness.** A system that wraps models with the tooling, context, permissions, and interaction loop needed to carry out agentic work, such as a command-line coding assistant or an IDE-integrated agent.
- **Capability.** A distinct ability a harness provides, such as a mode of operation, a supported kind of interaction, or an outcome it can accomplish.
- **Feature / functionality.** A specific feature or functionality through which a harness capability is provided.
- **Plugin / extension.** An add-on that augments a harness through an extension point.
- **Skill.** A reusable, task-specific set of instructions or procedural knowledge an agent or harness can load and apply.
- **Tool.** A function or capability an agent can invoke to observe or act.
- **Protocol.** A standardized interface or format through which harnesses, agents, tools, or services integrate.
- **Marketplace / registry.** A catalog, official or third-party, where plugins, skills, tools, or other extensions are published and discovered.
- **Watch list.** The user-editable list of harnesses, marketplaces, registries, and their public source pages.
- **Source.** A public page, feed, or listing used to discover items.
- **Primary source.** The page that originates a claim, such as a project's own release notes or documentation.
- **Secondary source.** A page that reports on information originating elsewhere; it is marked as secondary.
- **Item / idea.** One distinct capability, feature, plugin, skill, protocol, listing, or approach tracked as a single unit.
- **Aspect.** One of the fixed progress dimensions: capabilities and features; extensibility (plugins, skills, tools); protocols and integrations; ecosystem and marketplaces.
- **Aspect tag.** The one or more aspects assigned to an item and displayed in the digest.
- **Shortlist.** The small top selection of the run's most valuable items shown above the full list.
- **Value rationale.** The item entry's statement of what the idea is and why it is notable or useful under the value criteria.
- **Inclusion threshold.** The value bar an item must meet to be reported; items below it are omitted.
- **Seen item.** A previously reported item stored with its identity, description, aspect tags, sources, status, and dates.
- **Event history.** The compact record of dates, statuses, change labels, and sources for a seen item's first appearance and each report or substantive change; it stores no full content snapshots.
- **New / changed / follow-up.** Change labels relative to the seen record: an item not previously reported is new; a previously reported item with a substantive change is changed; one with a status change or progress toward availability is a follow-up.
- **Status.** Whether an item is announced (described but not yet available), shipped (available), or unclear from the evidence.
- **Digest.** The dated Markdown report containing the shortlist, full item list with aspect tags, “What’s shifting” when available, and the coverage note.
- **Coverage note.** The part of the digest listing sources checked, skipped, failed, cut by a cap, or left outside the lookback window, and the per-aspect coverage summary.
- **Run.** One user-invoked execution of the tracker.
- **Coverage window.** The span from the last successful run date, or the default recent lookback on a first run, to the current run, bounded by the lookback cap.
- **Cap.** A configured default upper bound on links followed per source, examined items, reported items, shortlist size, direction-section statements, or lookback length.
- **What’s shifting.** The short, bounded digest section derived from history when the minimum history is met, containing evidence-linked idea trajectories and recurring themes with confidence labels.
- **Idea trajectory.** An evidence-linked statement that an idea was first seen in the records and later shipped or became available in another watch-list entry.
- **Recurring theme.** A pattern supported by multiple independent sources or watch-list entries, citing the tracked items and sources behind it.
- **Independent source.** A distinct originating source or publication that does not merely republish another cited source's release or report.
- **Confidence label.** A visible label attached to a “What’s shifting” statement reflecting the number and independence of the sources supporting it.
- **Minimum history.** The default volume of successful runs and elapsed time required before “What’s shifting” makes directional statements.
