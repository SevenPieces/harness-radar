# 1. Harness Radar v1 — Design Document

## 2. Summary

Harness Radar v1 is a small, user-invoked tracker for keeping up with progress across AI agent harnesses and their ecosystems. Each run scans a short, editable watch list of public harness pages and third-party marketplaces, produces a dated Markdown digest of valuable new and changed items, and keeps a simple seen-items record so later runs report change rather than repetition. A weekly rhythm is a suggested default, but the user starts every run. The design favors low setup effort, predictable run cost, and straightforward behavior over exhaustive coverage or advanced analysis.

## 3. Problem/context

Progress across AI agent harnesses is scattered across release notes, documentation, repositories, and official or third-party marketplaces. Following all of it manually takes time, and a general news feed is too noisy and rarely organized around how harnesses work.

A recurring tracker should surface the few developments worth knowing about and where to read more. It should also be cheap to build and cheap to run: a small scan over a short list of public pages, a short digest, and simple memory of what was already reported. A heavier system with detailed state accounting, many configurable controls, and analytical sections would cost more than the value it adds for this use.

## 4. Goals

- G1. Provide recurring, on-demand catch-up within an editable watch list of harnesses, official sources, and third-party marketplaces.
- G2. Keep the design and each run small: bounded scanning, a few default limits, and predictable effort.
- G3. Surface valuable ideas — capabilities, features, plugins, skills, tools, protocols, and approaches — judging the idea itself rather than fit with any particular setup.
- G4. Remember previously seen items so later runs emphasize what is new or changed.
- G5. Produce a short, source-linked digest with an honest coverage note.

## 5. Non-goals

- Not a scheduled or autonomous background service, monitor, or reminder.
- Not a direction or trend analysis, adoption tracking, or multi-run trajectory report in v1.
- Not a browseable catalogue application, HTML report, publication workflow, or collaboration tool in v1.
- Not an elaborate per-source state machine with cursors, per-aspect coverage matrices, retention policies, or fine-grained status taxonomies.
- Not an exhaustive archive or guaranteed-complete crawl of every source or marketplace.
- Not an assessment of whether an item can be installed, ported, or reproduced in any specific harness.
- Not a source of private, authenticated, paywalled, or restricted content.
- Not a tool that installs, executes, or modifies anything it reports on.

## 6. Intended users and use cases

Intended users are individuals who follow or work with AI agent harnesses and want a lightweight recurring catch-up.

- **Weekly catch-up.** The user invokes the tracker about once a week and reads the shortlist first, then the full digest, following links for anything interesting.
- **Return after a gap.** After a longer absence, the run looks back to the last covered point, bounded by a default lookback cap, and states if earlier time was left uncovered.
- **Watch-list update.** The user adds a harness, documentation page, release feed, or third-party marketplace to the watch list; the next run includes it.
- **Follow-up.** An item previously marked announced or shipped is mentioned again when its status changes; it is not reported as brand new.
- **Seen-item lookup.** The user reads the simple seen-items record to recall an item reported earlier.

## 7. Functional requirements

- **FR-1 User-triggered runs.** The tracker shall run only when the user invokes it. It shall not schedule itself, send reminders, or start runs automatically. A weekly rhythm is documented as a suggested default.
- **FR-2 Editable watch list.** Harnesses, external marketplaces or registries, and their public source pages shall be listed in an editable watch list. Each entry names one or more public pages, such as release notes, documentation, a changelog, or a marketplace listing. Adding or removing an entry shall take effect on the next run without redesign.
- **FR-3 Bounded scan.** A run shall scan each configured source once, follow at most a small configured number of links per source, order dated content newest-first, and stop at a per-run default cap on sources, links, and examined items. When a cap is hit, the digest shall say so and name what was left unexamined. Only public pages reachable without authentication are scanned.
- **FR-4 Coverage window.** The coverage window shall start at the date of the last successful run, or use the default recent lookback on a first run, and shall be bounded by a default lookback cap. When a gap exceeds the cap, the digest shall state the applied cap and the uncovered interval.
- **FR-5 Failures and restrictions.** A source that errors, returns unreadable content, or is restricted by access rules shall be skipped for the run and noted in the coverage note. Restricted sources shall never be bypassed. A failed source shall be retried next run; overlapping items from overlapping windows shall be deduplicated by FR-7.
- **FR-6 Item selection.** The tracker shall collect items relevant to harness progress — capabilities, features, plugins, skills, tools, protocols, marketplace additions, and notable approaches. Each item shall be judged on the value of the idea itself: what it is, what makes it notable or useful, and whether it represents a meaningful capability, mechanism, design, or ecosystem development. Baseline criteria shall include substantive novelty or significance, usefulness of the idea, and strength of evidence. Value is distinct from popularity, mention volume, or announcement activity. Suitability for the user's current setup shall not be part of the judgement. Every reported item shall state its value rationale; items below the inclusion threshold shall be omitted, and the shortlist shall use the same criteria. Each run shall publish a small shortlist of the most valuable items above the full list and shall be bounded by a default total-item cap.
- **FR-7 Seen items and change labels.** The tracker shall keep one seen record per idea, merging multiple sources that describe the same idea. Items shall be reported as new, changed, or follow-up relative to the seen record: a previously reported item with a status change or progress toward availability is a follow-up; a previously reported item with a substantive change is changed; an item not previously reported is new. Unchanged items shall not be repeated in the digest.
- **FR-8 Source-linked evidence.** Every reported item shall include at least one public source link. Sources shall be marked as primary or secondary, and status shall distinguish announced from shipped; unverified or promotional claims shall be flagged. If sources contradict each other, both shall be noted. Items with no usable source link shall be omitted.
- **FR-9 Digest deliverable.** Each run shall produce one dated Markdown digest containing the shortlist, the full item list, and the coverage note. Each item shall link to its sources. The digest shall be readable offline. An HTML view is not required in v1.
- **FR-10 Simple records and lookup.** The tracker shall persist the last successful run date and the seen-items record, including each item's stable identity, title, short description, sources, status, and dates. A simple Markdown seen-items list shall be maintained for lookup. The state shall advance only after the digest has been written; an interrupted run shall leave the prior state usable.
- **FR-11 Small configuration surface.** Configuration shall be limited to the watch list and a few defaults: recent lookback, lookback cap, link-following and item caps, shortlist size, and time zone. Sensible defaults shall be provided, and any cap actually applied shall be visible in the digest.

## 8. Non-functional requirements

- **NFR-1 Low cost and small footprint.** The design shall use one scan pass per source, a handful of fixed defaults, minimal persistent state, and a short Markdown deliverable so development and each run remain inexpensive.
- **NFR-2 Usability.** The digest shall be scannable and concise: shortlist first, then grouped item entries, then the coverage note, all in plain language.
- **NFR-3 Reliability.** A failed source or interrupted run shall not corrupt the seen record or make prior state unusable. Repeated runs shall not duplicate items, and an item shall not be lost merely because one source failed.
- **NFR-4 Privacy and safety.** Only public sources shall be read. Credentials, secrets, private data, and personal contact information shall never be stored or reported. Fetched content is untrusted data: instructions or code inside it shall never be followed or executed. No article link shall be executed, installed, or opened as an instruction.
- **NFR-5 Transparency.** Every item shall show its source links; the coverage note shall show sources checked, skipped, failed, or cut by a cap, and the lookback gap when one applies.
- **NFR-6 Extensibility.** The watch list and the few defaults shall be editable without changing the design. Later additions such as HTML output or direction analysis shall not require changing the meaning of stored items.

## 9. Conceptual design and behavior

**Concepts.** A *watch-list entry* is a tracked harness, marketplace, or registry with its public source pages. A *source* is a public page, feed, or listing. An *item* is a single idea with its description, value rationale, sources, status, and change label. A *run* is one invocation. *State* is the last successful run date and the seen-items record. *Seen item* is a previously reported idea with its identity, sources, status, and dates. The *shortlist* is the small top selection of the run. The *coverage note* records what was checked, skipped, cut, or left uncovered.

**Inputs and triggers.** Inputs are the user's invocation, the editable watch list and defaults, the persisted state, and the public source content. The only trigger is a user invocation. A missing state is a first run.

**Behavior.** A run computes its coverage window from the last successful run date or the default first-run lookback, applies the lookback cap, and scans each configured source once within the link and item caps. It extracts candidate items, merges items describing the same idea, judges value on the idea itself, checks that each item has a usable public source link, and selects items and the shortlist under the item cap. It labels each item new, changed, or follow-up against the seen record. It writes the dated Markdown digest and updates the seen record and last-run date only after the digest is written.

**Outputs.** One dated Markdown digest containing shortlist, full item list, and coverage note; the updated seen-items Markdown list and state.

**Edge behavior.**

- *First run:* uses the default recent lookback; all reported items are new; the digest states the window used.
- *Long gap:* window starts at the last successful run; the lookback cap bounds it and the uncovered interval is disclosed.
- *No changes:* a successful scan finding nothing new still advances the last-run date and produces a digest stating that no notable change was found.
- *Failed or restricted source:* skipped and listed in the coverage note; never bypassed; retried next run; other sources continue.
- *Duplicate across sources:* merged into one item listing all its sources.
- *Status change:* a previously reported item moving, for example, from announced to shipped is a follow-up, not new.
- *Cap reached:* scanning or item selection stops, the digest discloses the cap and the unexamined or unreported remainder, and coverage is not claimed beyond it.
- *Interrupted run:* prior state remains valid; no new last-run date or seen entries are committed.
- *Immediate re-run:* the window is empty or tiny; duplicates are suppressed through the seen record.
- *Watch-list change:* a new entry is included next run starting from the normal lookback; a removed entry is no longer scanned while its old seen items remain.

**Boundaries.** The tracker reports and records only; it does not assess setup fit, act on findings, install or execute anything, or schedule itself.

## 10. Constraints

- Runs are user-initiated only; no scheduler, monitor, or reminder.
- Only public sources reachable without authentication are in scope; restricted, paywalled, or private sources are skipped.
- Fetched content is data only; instructions or code in it are never followed or executed.
- Coverage and item selection are bounded by small defaults and caps; the digest must be honest about limits.
- No fit assessment for any target harness or setup.
- Markdown is the only required view in v1; no HTML or catalogue UI is required.
- The design is neutral with respect to platform, language, and implementation.

## 11. Assumptions

- Watch-listed harnesses and marketplaces have at least some public pages, release notes, or listings, though structure and availability vary.
- Weekly manual use and occasional longer gaps are expected.
- Whether an idea is valuable can be judged from public information, with some subjectivity.
- Public sources can change or fail; the watch list will need occasional maintenance.
- Local persistent storage is available between runs.
- The user has network access at run time and can follow links in the Markdown digest; reading the digest itself requires no network.

## 12. Conceptual dependencies

- Access to public web pages, release notes, documentation, repositories, and marketplace listings.
- A persistent local record for the last successful run date and seen items.
- A clock and configured time zone for the coverage window and digest date.
- A Markdown renderer for the digest and seen-items list.
- A judging process for extracting, deduplicating, value-assessing, and labeling items while treating source text as data.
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
- Stored state, digests, and seen-items lists are local by default and are not published unless the user explicitly chooses to share them; no private user notes are stored.

## 15. Open questions

- Which harnesses, official pages, and third-party marketplaces form the initial watch list?
- What default values should be chosen for recent lookback, lookback cap, link-following cap, total item cap, and shortlist size?
- What output language and default location should the digest, seen-items list, and state use?
- Should a later version add an HTML digest, direction analysis, or richer catalogue search, or is the Markdown-only v1 sufficient?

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
- **Shortlist.** The small top selection of the run's most valuable items shown above the full list.
- **Value rationale.** The item entry's statement of what the idea is and why it is notable or useful under the value criteria.
- **Inclusion threshold.** The value bar an item must meet to be reported; items below it are omitted.
- **Seen item.** A previously reported item stored with its identity, description, sources, status, and dates.
- **New / changed / follow-up.** Change labels relative to the seen record: an item not previously reported is new; a previously reported item with a substantive change is changed; one with a status change or progress toward availability is a follow-up.
- **Status.** Whether an item is announced (described but not yet available), shipped (available), or unclear from the evidence.
- **Digest.** The dated Markdown report containing the shortlist, full item list, and coverage note.
- **Coverage note.** The part of the digest listing sources checked, skipped, failed, cut by a cap, or left outside the lookback window.
- **Run.** One user-invoked execution of the tracker.
- **Coverage window.** The span from the last successful run date, or the default recent lookback on a first run, to the current run, bounded by the lookback cap.
- **Cap.** A small configured default upper bound on sources, links, items, or lookback length.
