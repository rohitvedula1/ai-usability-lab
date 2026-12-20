# AIUL Accessibility Index v1.0

**Spec version:** `AIUL Accessibility Index v1.0`  
**Status:** historical. Superseded by `AIUL Accessibility Index v2.0` (`docs/AIUL_ACCESSIBILITY_INDEX_v2.0.md`)  
**Date:** 20 December 2026

This document is the scoring approach required when a numeric accessibility score is given. WCAG-EM treats scores as optional and asks that any score be documented so it can be repeated.

## What this index is

The AIUL Accessibility Index is a 0–100 number, higher is better. It starts at 100 and subtracts a fixed penalty once for each **distinct** finding. A distinct finding is one axe rule (or one scripted check) mapped to the same WCAG criteria, even if that rule fails on several pages or several elements.

This v1.0 formula is the additive penalty model already used in the December 2026 pilot reports. It is published here so a reader can recompute the number. A later version may replace it with a coverage- and prevalence-aware score; that change is out of scope for v1.0.

## Formula

```
index = max(0, 100 − Σ penalty(severity of each distinct finding))
```

| AIUL severity | Label | Penalty |
| ---: | --- | ---: |
| 5 | Blocker | 25 |
| 4 | Critical | 15 |
| 3 | Moderate | 8 |
| 2 | Minor | 4 |
| 1 | Cosmetic | 1 |

If the same distinct finding is recorded more than once, the highest severity is kept and the penalty is applied once.

## Severity to axe impact

| AIUL | Label | axe impact |
| ---: | --- | --- |
| 1 | Cosmetic | minor |
| 2 | Minor | minor |
| 3 | Moderate | moderate |
| 4 | Critical | serious |
| 5 | Blocker | critical |

axe findings are mapped the other way: minor → 2, moderate → 3, serious → 4, critical → 5. Cosmetic (1) is reserved for issues a person rates below axe minor.

## Grade bands

These bands are AIUL’s interpretation. They are not WCAG ratings.

| Index | Grade | Band |
| ---: | --- | --- |
| 90–100 | A | Strong observed accessibility |
| 75–89 | B | Good, with issues to address |
| 50–74 | C | Significant improvements needed |
| 0–49 | F | Serious barriers observed |

## What a score of 100 does and does not mean

**A score of 100 means** that the automated and scripted checks in this pipeline found no distinct accessibility findings on the pages that were tested.

**A score of 100 does not mean:**

- that the site conforms to WCAG 2.2 AA
- that every WCAG 2.2 A/AA criterion was evaluated
- that assistive-technology users can complete every task
- that a later, deeper test of the same site will keep the same score

Because the penalty is applied once per distinct finding, a deeper test can lower the index. Coverage is reported separately as “x of 55 WCAG 2.2 A/AA criteria evaluated”. Criteria the pipeline cannot test are **Not evaluated**, never silently counted as passes.

## Recognised scores shown beside the index

Reports also show three recognised measures, computed from the same axe data:

1. **Lighthouse-style weighted score (0–100).** Weighted average of pass/fail axe audits. Weights follow axe impact: critical 10, serious 7, moderate 3, minor 1. No partial credit. Incomplete and inapplicable audits are excluded. The site value is the mean of the page scores.
2. **axe-Monitor-style page score (0–100%).** Each page takes the worst WCAG-tagged violation: critical 0%, serious 40%, moderate 80%, minor or none 100%. Site score = `(0.4 × serious pages + 0.8 × moderate pages + good pages) / total pages`. Needs-review items are excluded.
3. **Raw axe counts.** Violations, incomplete/needs review, and passes, plus distinct failing rules and affected elements.

These numbers will not match the AIUL index. They are shown so a reader has an anchor.

## Worked examples

### Example A — clean sample

No distinct findings. Index = 100 (A). Coverage might still be “23 of 55 WCAG 2.2 A/AA criteria evaluated”. 100 does not mean the other 32 criteria passed.

### Example B — one serious finding

One distinct finding at AIUL severity 4 (axe serious). Penalty 15. Index = 85 (B).

### Example C — mixed findings

Distinct findings: severity 5, 4, 3, 2, 1. Penalties 25+15+8+4+1 = 53. Index = 47 (F).

### Example D — Lighthouse-style page

Applicable audits: `image-alt` (critical, weight 10) fails; `document-title` (serious, weight 7) passes. Score = round(100 × 7 / 17) = 41.

### Example E — axe-Monitor-style site

Three page views: critical, serious, good. Score = (0.4 × 1 + 0.8 × 0 + 1) / 3 = 46.7%.

## Changelog

| Version | Date | Change |
| --- | --- | --- |
| v1.0 | 20 December 2026 | First published spec. Additive 25/15/8/4/1 penalties, A/B/C/F bands, coverage line, and the recognised scores shown beside the index. |
