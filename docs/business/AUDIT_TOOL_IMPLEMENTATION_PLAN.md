# Local Audit Tool — Implementation Plan (for approval)

Status: **Approved 2026-12-04 (with matplotlib) and built.** See `audit_tool/README.md`.

## Goal
An offline Python command-line tool that turns one merchant's anonymised shipment CSV into a validation report, analysis tables, charts and a PDF audit report. No network, no database, no RTOIQ app, no Firebase.

## Dependencies (all ₹0, open-source)
| Package | Status in work container | Use |
|---|---|---|
| Python 3.13, pandas 3.0, NumPy 2.5 | Installed | Core |
| ReportLab 5.0 | Installed | PDF |
| PyYAML 6.0 | Installed | mapping.yaml / assumptions.yaml |
| pytest 9.1 | Installed | Tests |
| matplotlib 3.11 | **Not installed**; available from PyPI (free) | Charts. Fallback if not approved: ReportLab's built-in chart library, no new dependency. |
| SciPy, Streamlit | Not installed; **not needed** | Wilson interval is a closed formula; CLI instead of UI |

The person's own laptop still needs to be checked (`python3 -c "import pandas, reportlab"`) before the first real audit.

## Layout (new top-level folder, existing code untouched)
```
audit_tool/
  README.md                 how to run an audit end to end
  requirements.txt          pinned versions
  input/   .gitkeep         merchant files (git-ignored)
  output/  .gitkeep         results (git-ignored)
  schemas/canonical.yaml    field list, types, status/payment vocab
  schemas/mapping.example.yaml, assumptions.example.yaml
  reports/sample/           synthetic demo PDF only
  src/rtoiq_audit/
    cli.py        `python -m rtoiq_audit run --merchant M001`
    ingest.py     read CSV (encoding/sep detection), apply mapping, PII header guard
    validate.py   row issue codes, validation report (never drops silently)
    normalise.py  dates, money, pincode, status/payment/courier maps
    metrics.py    summary, COD/prepaid, courier, pincode, courier×pincode×payment, Wilson CI
    costs.py      recorded vs estimated cost, assumption register
    ndr.py        attempt/timestamp/reason checks (only if fields present)
    findings.py   ranking and recommendation records
    charts.py     charts with n in labels
    report.py     ReportLab PDF (15 sections, disclaimer on every page footer)
    synth.py      deterministic synthetic data generator (no real names/places beyond pincode format)
  tests/
    test_validate.py, test_metrics.py, test_costs.py, test_ndr.py, test_findings.py, test_report.py
    fixtures/ small hand-built CSVs with hand-calculated expected results
```
One small repo change outside `audit_tool/`: add `audit_tool/input/**` and `audit_tool/output/**` (except `.gitkeep` and the synthetic sample) to `.gitignore`.

## Calculations (summary)
- Resolved = DELIVERED + RTO; all rates on resolved, denominator and exclusions shown.
- COD and prepaid never mixed in courier comparisons.
- Courier × pincode × payment table; `LOW SAMPLE SIZE` below 30 resolved; 95% Wilson interval, with a plain-language note that it assumes independent shipments and ignores seasonality.
- Costs: recorded (from data) and estimated (from merchant-approved assumptions) kept in separate columns and labelled in the PDF.
- NDR: attempt count distribution, missing timestamps, out-of-order sequences, attempts after final status, repeated reasons by courier/pincode. Output wording: "flag for review", never "fake" or "fraud".
- Findings ranked by: exposure (₹ where recorded, else shipment count), volume, sample size, CI width, actionability. Each finding carries Finding, Evidence, Sample size, Calculation, Confidence, Potential exposure, Suggested action, Validation needed. Low-sample groups cannot produce a top-three recommendation.

## Testing (Steps 9 and 11)
1. Hand-built fixtures (20–60 rows) with expected counts, rates and costs calculated independently in the test file, not by the tool.
2. Edge cases: empty file, missing header, PII column, duplicates, bad dates/pincodes/money, negative charges, unknown status, conflicting status/timestamps, all-pending file, single courier.
3. Synthetic 5,000-shipment dataset with a known planted pattern (e.g. one courier with higher COD RTO in a pincode cluster) and a test that the tool finds it.
4. PDF smoke test: file generated, has all 15 section headings, disclaimer and the synthetic watermark.
Command: `python -m pytest audit_tool/tests -q`. Results reported exactly as they come out.

## Deliverables after approval
Steps 8–12: working tool on branch `claude/project-thread-bwap2m`, test results, a synthetic demo PDF marked "SYNTHETIC DEMONSTRATION DATA — NOT A REAL MERCHANT CASE STUDY.", and a one-page merchant workflow in `audit_tool/README.md`.

## Out of scope
Any change to the hosted app, database, Firebase, Vercel; web UI; uploads; AI; customer risk scores.
