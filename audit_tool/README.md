# RTOIQ Offline Audit Tool

Turns one merchant's **anonymised** shipment CSV into a validation report, analysis tables and a PDF RTO Leakage Audit. It runs entirely on your computer: no internet, no database, no RTOIQ app, no AI service. Cost: ₹0 (open-source Python packages only).

## One-time setup
```bash
python3 --version                 # 3.11+ (developed on 3.13)
pip install -r audit_tool/requirements.txt
python3 -m pytest audit_tool/tests -q   # should report all tests passed
```

## Merchant workflow (one audit)
1. **Before data arrives**: merchant has the data handling notice (`business/legal/data_handling_notice.md`) and the advance is received (`business/payment_tracker.csv`).
2. **Ask for the header first** if unsure what the export contains (`business/outreach/dataset_request.md`).
3. **Save the file locally** in `audit_tool/input/<merchant_id>/raw/`. This folder is git-ignored. Never open it in an online tool or AI chat. Follow `business/legal/data_processing_checklist.md`.
4. **Write the mapping**: copy `schemas/mapping.example.yaml` to `audit_tool/input/<merchant_id>/mapping.yaml` and match the merchant's headers. Confirm how they treat "RTO Initiated" and record it in `status_map`.
5. **Optional cost assumptions**: copy `schemas/assumptions.example.yaml` to `input/<merchant_id>/assumptions.yaml` only after the merchant approves the numbers in writing; fill `approved_by` and `approved_on` or they are ignored.
6. **Run**:
   ```bash
   python3 audit_tool/run_audit.py run \
     --input audit_tool/input/M001/raw \
     --mapping audit_tool/input/M001/mapping.yaml \
     --assumptions audit_tool/input/M001/assumptions.yaml \
     --out audit_tool/output/M001 \
     --label "M001" --period "Sep–Nov 2026"
   ```
   If the file has a name, phone, email or address column, the run stops with `E_PII_COLUMN`: delete the file and ask for a cleaned export.
7. **Review before sending**: read `output/M001/validation_report.json` and `tables/row_issues.csv`. Unmapped statuses or payment modes? Fix the mapping and re-run. Read every finding and check it makes operational sense; the tool ranks evidence, you decide what goes to the merchant.
8. **Deliver** `output/M001/report.pdf` with `business/outreach/pilot_completion_message.md`, hold the walkthrough call, request the balance.
9. **Delete** raw and output files on the agreed date and send `business/legal/data_deletion_confirmation.md`.
10. Run `git status` before any commit. No merchant file should ever appear.

## Outputs
| File | Content |
|---|---|
| `report.pdf` | 15-section audit report, disclaimer on every page |
| `validation_report.json` | Total, valid, invalid, duplicate, unresolved, cancelled, excluded rows and reasons |
| `normalised.csv` | Analysis copy in canonical schema, one row per input row, with issue codes |
| `tables/*.csv` | Payment, courier, pincode, courier × pincode, row issues, NDR tables |
| `findings.json` | All findings that meet the evidence threshold, ranked |

## Rules built into the tool
- Resolved = Delivered + RTO; rates never include pending, cancelled, unknown or contradictory rows, and the denominator is always shown.
- COD and prepaid are compared separately.
- Fewer than 30 resolved shipments: `LOW SAMPLE SIZE`, never a recommendation. A finding needs non-overlapping 95% Wilson intervals.
- Recorded costs come only from the data; estimates are labelled ESTIMATED and need merchant approval.
- Attempt anomalies are "flagged for review", never called fraud.

## Demo
```bash
python3 audit_tool/run_audit.py synth --out /tmp/rtoiq_demo/synthetic.csv
python3 audit_tool/run_audit.py run --input /tmp/rtoiq_demo/synthetic.csv --out /tmp/rtoiq_demo/out \
  --label "Demo Brand (fictional)" --period "Aug–Oct 2026" --synthetic
```
`reports/sample/RTOIQ_sample_audit_SYNTHETIC.pdf` was made this way. It is synthetic demonstration data, not a real merchant case study. Never mix it with merchant results.

Specs: `docs/data/CANONICAL_SCHEMA.md`, `docs/data/COLUMN_MAPPING_GUIDE.md`, `docs/data/DATA_DICTIONARY.md`, `docs/business/AUDIT_TOOL_IMPLEMENTATION_PLAN.md`.
