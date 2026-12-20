# AIUL Accessibility Index v2.0

**Spec version:** `AIUL Accessibility Index v2.0`  
**Status:** published scoring specification for AI Usability Lab accessibility reports  
**Date:** 20 December 2026  
**Supersedes:** `AIUL Accessibility Index v1.0`

This document is the scoring approach required when a numeric accessibility score is given. WCAG-EM treats scores as optional and asks that any score be documented so it can be repeated.

## What changed from v1.0

v1.0 started at 100 and subtracted 25/15/8/4/1 once per **distinct** finding. That number fell when a deeper test found more distinct issue types, even if the extra pages had the same failure rate as the first page.

v2.0 scores **prevalence** and **recognised impact**:

- prevalence = mean of (share of applicable pages that failed) and (share of tested elements that failed)
- impact weights = axe / Lighthouse weights: critical 10, serious 7, moderate 3, minor 1
- criterion coverage is reported separately and does **not** enter the formula

Testing more pages of the same site, at the same failure rate, does not by itself lower the index. Adding checks that pass can hold or raise it.

## Formula

For each applicable check (an axe rule or a scripted / AI check that ran on at least one page):

```
pageShare     = pagesFailed / pagesApplicable
elementShare  = elementsFailed / elementsTested     (or pageShare if no element count)
prevalence    = (pageShare + elementShare) / 2
checkScore    = 100 × (1 − prevalence)
weight        = 10 critical, 7 serious, 3 moderate, 1 minor
```

```
index = round( Σ (weight × checkScore) / Σ weight )
```

Checks that never applied are omitted. Incomplete / needs-review axe results are omitted from the index and stay visible in the raw counts. Coverage stays on its own line: “x of 55 WCAG 2.2 A/AA criteria evaluated”.

## What a score of 100 does and does not mean

**A score of 100 means** that every applicable automated, scripted, and (when run) AI check in this pipeline passed on the tested sample.

**A score of 100 does not mean:**

- that the site conforms to WCAG 2.2 AA
- that every WCAG 2.2 A/AA criterion was evaluated
- that assistive-technology users can complete every task
- that pages outside the WCAG-EM sample were tested

A later, deeper sample of the **same** failure rates should keep a similar index. A deeper sample that finds a higher failure rate, or a new failing check, can lower it. That is intended.

## Grade bands

These bands are AIUL’s interpretation. They are not WCAG ratings. They are unchanged from v1.0.

| Index | Grade | Band |
| ---: | --- | --- |
| 90–100 | A | Strong observed accessibility |
| 75–89 | B | Good, with issues to address |
| 50–74 | C | Significant improvements needed |
| 0–49 | F | Serious barriers observed |

## Recognised scores shown beside the index

Reports still show the recognised companion measures from v1.0, computed from the same axe data:

1. **Lighthouse-style weighted score (0–100).**
2. **axe-Monitor-style page score (0–100%).**
3. **Raw axe counts.**
4. **Coverage line.**

These numbers will not match the AIUL index. They are shown so a reader has an anchor.

## Worked examples

### Example A — clean sample

Two checks apply: `document-title` (serious, weight 7) and `html-has-lang` (serious, weight 7). Both pass on every page. Each checkScore = 100. Index = 100 (A). Coverage might still be “28 of 55 WCAG 2.2 A/AA criteria evaluated”.

### Example B — one serious check, full prevalence

`color-contrast` (serious, weight 7) fails on 1 of 1 pages and 10 of 10 elements. prevalence = 1. checkScore = 0. `document-title` (weight 7) passes. Index = round((7×0 + 7×100) / 14) = 50 (C).

### Example C — same failure rate, deeper sample

The same `color-contrast` check fails on 1 of 1 pages at 50% of elements, then on 10 of 10 pages at 50% of elements. prevalence stays 0.50. The index does not fall just because more pages were tested.

### Example D — deeper sample finds cleaner pages

`image-alt` (critical, weight 10) fails on 1 of 1 pages. prevalence = 1, checkScore = 0. After nine more pages pass the same check, pageShare = 0.10. If elementShare is also 0.10, prevalence = 0.10 and checkScore = 90. The index rises.

### Example E — coverage is separate

A site can score 100 on the checks that ran while 27 criteria remain Not evaluated. The coverage line, not the index, carries that limit.

### Example F — v1.0 comparison

v1.0 Example C (distinct findings at severity 5, 4, 3, 2, 1) scored 47. v2.0 does not use those additive penalties. Recompute historical v1.0 numbers with the v1.0 spec if you need the old figure.

## Changelog

| Version | Date | Change |
| --- | --- | --- |
| v1.0 | 20 December 2026 | First published spec. Additive 25/15/8/4/1 penalties, A/B/C/F bands, coverage line, and the recognised scores shown beside the index. |
| v2.0 | 20 December 2026 | Prevalence- and impact-weighted index. Deeper samples with the same failure rate do not artificially lower the score. Coverage remains separate. Companion scores unchanged. |
