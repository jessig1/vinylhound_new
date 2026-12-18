# Current-to-target evolution plan

**Type: proposal. Scope: future options after the implemented Phase 4 system.**
The [roadmap](../ROADMAP.md) owns task sequence and status. This page records
possible adoption triggers; it does not introduce another numbered delivery plan.

## Evolution map

```mermaid
flowchart LR
  Current[Current: web/worker + scan/core + cloud discovery]
  Capture[Capture reliability and private baseline]
  Suggestions[Collection-aware discovery]
  Decision[Measured reuse / embeddings decision]
  Current --> Capture --> Suggestions --> Decision
```

Identity, tiered AWS runtimes, SQS, quotas, account export/deletion, and service
extraction already exist. Outstanding operational rehearsals and evidence gates
remain tracked separately; implementation alone does not close them.

## Phase plan

| Roadmap work             | Evidence required before adoption/rollout                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| P5.1/P5.2 capture        | Verified private raw corpus, detector comparison, physical-device measurements, bounded memory/latency, manual recovery |
| P5.3 AI baseline         | Consented images, verified labels, held-out results, artist/title versus edition metrics                                |
| P5.4 suggestions         | Collection-aware recommendation quality and reviewable provider provenance                                              |
| P5.5 embeddings decision | Measured benefit versus existing retrieval, license/size/latency/cost/privacy assessment; explicit keep/defer decision  |

ADR-0034 selects manual-first capture and the paired D07/D08a comparison;
D04 is dropped. An automatic full-frame path needs D09 and an ADR-0033 revision.
Follow the [detection subplan](../roadmap/p5.1-album-detection-iterations.md).

## Proposed post-release identification path

A future reuse path could compare derived fingerprints before paid analysis,
with AI fallback and mandatory user review. Non-album rejection is another
option, not an implemented gate. Ambiguous inputs need a manual override;
wrong rejection must be measured on held-out physical inputs.

Existing perceptual hashes support outcome signals (ADR-0035), not a trusted
shared recognition catalog. Reusing another user's confirmed metadata requires
provenance, correction/poisoning controls, retention rules, and a privacy review.
Never expose another user's images or library through a match.

## Adoption scorecard

Measure artist/title rank-1/top-3 accuracy, edition false positives, rejection
errors, correction rate, time to a reviewable result, cost per confirmed scan,
queue age, confirmation latency, deletion completion, and idle/active platform
cost. Set thresholds before evaluating the candidate; preserve the baseline.

## Required decision records

Add or amend an ADR before selecting a classifier, recognition reuse mechanism,
embedding provider, shared coordination substrate, queue replacement, or new
persistence/service boundary. Preserve accepted decisions and historical
measurements; link their evidence rather than treating old proposals as current
instructions.
