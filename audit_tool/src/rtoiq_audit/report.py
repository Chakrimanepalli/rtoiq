"""PDF audit report (ReportLab). 15 sections; disclaimer on every page; synthetic watermark when applicable."""
from __future__ import annotations

import os
from datetime import date

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table,
                                TableStyle)

from . import DISCLAIMER, MIN_SAMPLE, SYNTHETIC_LABEL
from .charts import make_all
from .findings import top_three

NAVY = colors.HexColor("#1f3b57")
GREY = colors.HexColor("#5f6b78")
LIGHT = colors.HexColor("#eef2f5")

SECTIONS = [
    "Executive summary", "Merchant data coverage", "Data quality assessment", "Overall shipment performance",
    "COD versus prepaid performance", "Courier comparison", "Pincode comparison", "Courier × pincode findings",
    "Cost analysis", "NDR and attempt review", "Top three recommended actions",
    "Confidence and sample-size limitations", "Methodology", "Data privacy note",
]


def inr(v, decimals: int = 0) -> str:
    """Indian digit grouping: ₹12,34,567."""
    if v is None or v != v:
        return "—"
    neg = v < 0
    v = abs(float(v))
    whole = int(round(v)) if decimals == 0 else int(v)
    s = str(whole)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts) + "," + tail
    if decimals:
        s += f"{v - whole:.{decimals}f}"[1:]
    return ("-" if neg else "") + "₹" + s


def pct(v) -> str:
    return "—" if v is None or v != v else f"{v:.1%}"


def num(v) -> str:
    return "—" if v is None or v != v else f"{int(v):,}"


def _styles():
    ss = getSampleStyleSheet()
    base = "DejaVu" if _register_fonts() else "Helvetica"
    bold = base + "-Bold" if base == "DejaVu" else "Helvetica-Bold"
    st = {
        "body": ParagraphStyle("body", parent=ss["Normal"], fontName=base, fontSize=9, leading=12.5),
        "small": ParagraphStyle("small", parent=ss["Normal"], fontName=base, fontSize=7.5, leading=10, textColor=GREY),
        "h1": ParagraphStyle("h1", parent=ss["Heading1"], fontName=bold, fontSize=14, textColor=NAVY, spaceBefore=6, spaceAfter=6),
        "h2": ParagraphStyle("h2", parent=ss["Heading2"], fontName=bold, fontSize=10.5, textColor=NAVY, spaceBefore=6, spaceAfter=3),
        "cell": ParagraphStyle("cell", parent=ss["Normal"], fontName=base, fontSize=7.5, leading=9.5),
        "cellb": ParagraphStyle("cellb", parent=ss["Normal"], fontName=bold, fontSize=7.5, leading=9.5, textColor=colors.white),
        "title": ParagraphStyle("title", parent=ss["Title"], fontName=bold, fontSize=26, textColor=NAVY, alignment=TA_CENTER),
        "center": ParagraphStyle("center", parent=ss["Normal"], fontName=base, fontSize=11, alignment=TA_CENTER, leading=15),
        "warn": ParagraphStyle("warn", parent=ss["Normal"], fontName=bold, fontSize=11, alignment=TA_CENTER,
                               textColor=colors.HexColor("#7a4b00"), borderColor=colors.HexColor("#7a4b00"),
                               borderWidth=1, borderPadding=6, leading=15),
    }
    st["font"], st["bold"] = base, bold
    return st


def _register_fonts() -> bool:
    """DejaVu has the ₹ glyph; Helvetica does not. Use the copy bundled with matplotlib (no download)."""
    try:
        import matplotlib
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.ttfonts import TTFont
        d = os.path.join(os.path.dirname(matplotlib.__file__), "mpl-data", "fonts", "ttf")
        if "DejaVu" not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont("DejaVu", os.path.join(d, "DejaVuSans.ttf")))
            pdfmetrics.registerFont(TTFont("DejaVu-Bold", os.path.join(d, "DejaVuSans-Bold.ttf")))
        return True
    except Exception:
        return False


def _table(rows, st, widths=None, max_rows=None):
    head, body = rows[0], rows[1:]
    if max_rows is not None:
        body = body[:max_rows]
    data = [[Paragraph(str(c), st["cellb"]) for c in head]] + [[Paragraph(str(c), st["cell"]) for c in r] for r in body]
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), NAVY),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT]),
        ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#c9d1d9")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
    ]))
    return t


def _p(text, st, style="body"):
    return Paragraph(text, st[style])


def build_pdf(result: dict, path: str, merchant_label: str, period: str = "", synthetic: bool = False,
              analyst: str = "RTOIQ") -> str:
    st = _styles()
    out_dir = os.path.dirname(os.path.abspath(path))
    charts = make_all(result, os.path.join(out_dir, "charts"))
    s, v, c = result["summary"], result["validation"], result["costs"]
    ex = result["exclusions"]
    story = []
    W = A4[0] - 36 * mm

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont(st["font"], 7)
        canvas.setFillColor(GREY)
        canvas.drawString(18 * mm, 10 * mm, DISCLAIMER)
        canvas.drawRightString(A4[0] - 18 * mm, 6 * mm, f"RTOIQ · page {doc.page}")
        if synthetic:
            canvas.setFont(st["bold"], 7.5)
            canvas.setFillColor(colors.HexColor("#7a4b00"))
            canvas.drawString(18 * mm, A4[1] - 10 * mm, SYNTHETIC_LABEL)
            canvas.setFont(st["bold"], 40)
            canvas.setFillColor(colors.Color(0.5, 0.5, 0.5, alpha=0.08))
            canvas.translate(A4[0] / 2, A4[1] / 2)
            canvas.rotate(40)
            canvas.drawCentredString(0, 0, "SYNTHETIC DATA")
        canvas.restoreState()

    # 1. Cover
    story += [Spacer(1, 45 * mm), _p("RTOIQ", st, "title"), Spacer(1, 4 * mm),
              _p("Independent Courier &amp; RTO Performance Analytics", st, "center"), Spacer(1, 14 * mm),
              _p("<b>RTO Leakage Audit</b>", st, "center"), _p(merchant_label, st, "center"),
              _p(period, st, "center") if period else Spacer(1, 1),
              _p(f"Report date: {date.today():%d %B %Y}", st, "center"), Spacer(1, 12 * mm)]
    if synthetic:
        story.append(_p(SYNTHETIC_LABEL, st, "warn"))
        story.append(Spacer(1, 8 * mm))
    story += [_p(DISCLAIMER, st, "center"), PageBreak()]

    def h(i, title):
        story.append(_p(f"{i}. {title}", st, "h1"))

    # 2. Executive summary
    top = top_three(result["findings"])
    h(2, SECTIONS[0])
    story.append(_p(
        f"We analysed <b>{num(s['total_shipments'])}</b> shipments after removing {num(v['duplicate_rows'])} duplicate "
        f"rows. <b>{num(s['resolved'])}</b> reached a final outcome (delivered or RTO); {num(s['excluded_from_denominator'])} "
        f"were pending, cancelled, unknown or contradictory and are excluded from rates. Overall RTO rate: "
        f"<b>{pct(s['rto_rate'])}</b> (95% CI {pct(s['rto_rate_ci'][0])}–{pct(s['rto_rate_ci'][1])}).", st))
    rec = c["recorded"]
    if rec["total_recorded_rto_related"] is not None:
        story.append(_p(f"Recorded freight and charges on RTO shipments: <b>{inr(rec['total_recorded_rto_related'])}</b> "
                        f"(from charges present in the data; see section 10).", st))
    if top:
        story.append(_p("Findings worth investigating first:", st))
        for i, f in enumerate(top, 1):
            story.append(_p(f"{i}. {f['finding']} <i>(confidence {f['confidence']}, n = {num(f['sample_size'])})</i>", st))
    else:
        story.append(_p("No difference in the data was large enough, with enough shipments, to support a confident "
                        "recommendation. See the tables for observations.", st))

    # 3. Coverage
    h(3, SECTIONS[1])
    rows = [["File", "Rows", "Mapped fields", "Unmapped columns"]]
    for fl in v["files"]:
        rows.append([fl["file"], num(fl["rows"]), ", ".join(fl["mapped_columns"]), ", ".join(fl["unmapped_columns"]) or "—"])
    story.append(_table(rows, st, [35 * mm, 15 * mm, 85 * mm, W - 135 * mm]))
    dates = result["df"].loc[~result["df"]["excluded"], "shipment_date"].dropna()
    if len(dates):
        story.append(_p(f"Shipment dates: {dates.min():%d %b %Y} to {dates.max():%d %b %Y}.", st))

    # 4. Data quality
    h(4, SECTIONS[2])
    rows = [["Measure", "Rows"], ["Total rows received", num(v["total_rows"])], ["Rows with no issues", num(v["valid_rows"])],
            ["Rows with a validation issue (kept)", num(v["invalid_rows"])], ["Duplicate rows (excluded)", num(v["duplicate_rows"])],
            ["Unresolved shipments (pending, lost, unknown)", num(v["unresolved_shipments"])],
            ["Cancelled shipments", num(v["cancelled_shipments"])], ["Status conflicts (excluded from rates)", num(v["status_conflicts"])]]
    story.append(_table(rows, st, [100 * mm, 30 * mm]))
    if v["issue_counts"]:
        story.append(Spacer(1, 3 * mm))
        rows = [["Code", "Rows", "Effect"]] + [[k, num(n), v["issue_text"][k]] for k, n in v["issue_counts"].items()]
        story.append(_table(rows, st, [30 * mm, 15 * mm, W - 45 * mm]))
    story.append(_p("No row is silently discarded. Every row and its issue codes are listed in tables/row_issues.csv.", st, "small"))

    # 5. Overall
    h(5, SECTIONS[3])
    if charts["status"]:
        story.append(Image(charts["status"], width=W, height=W * 2.6 / 6.5))
    rows = [["Metric", "Value"], ["Total shipments analysed", num(s["total_shipments"])], ["Delivered", num(s["delivered"])],
            ["RTO", num(s["rto"])], ["Pending", num(s["pending"])], ["Cancelled", num(s["cancelled"])],
            ["Resolved (denominator)", num(s["resolved"])], ["Excluded from denominator", num(s["excluded_from_denominator"])],
            ["RTO rate", pct(s["rto_rate"])], ["Delivery rate", pct(s["delivery_rate"])]]
    story.append(_table(rows, st, [80 * mm, 40 * mm]))

    # 6. COD vs prepaid
    h(6, SECTIONS[4])
    rows = [["Payment mode", "Resolved", "Delivered", "RTO", "RTO rate", "95% CI", "Sample"]]
    for _, r in result["payment"].iterrows():
        rows.append([r["payment_mode"], num(r["resolved_shipments"]), num(r["delivered_shipments"]), num(r["rto_shipments"]),
                     pct(r["rto_rate"]), f"{pct(r['ci_low'])}–{pct(r['ci_high'])}", r["sample_size_warning"] or "OK"])
    story.append(_table(rows, st))
    story.append(_p(f"{num(ex['missing_payment_mode'])} resolved shipments had no usable payment mode and are not in this table.", st, "small"))

    # 7. Courier comparison
    h(7, SECTIONS[5])
    if charts["courier"]:
        story.append(Image(charts["courier"], width=W, height=W * 2.9 / 6.5))
    rows = [["Courier", "Total", "Resolved", "RTO", "RTO rate", "COD RTO (n)", "Prepaid RTO (n)", "AOV", "Recorded return charges"]]
    for _, r in result["courier"].iterrows():
        rows.append([r["courier_name"], num(r["total_shipments"]), num(r["resolved_shipments"]), num(r["rto_shipments"]),
                     pct(r["rto_rate"]), f"{pct(r['cod_rto_rate'])} ({num(r['cod_resolved'])})",
                     f"{pct(r['prepaid_rto_rate'])} ({num(r['prepaid_resolved'])})", inr(r["average_order_value"]),
                     f"{inr(r['recorded_return_charges'])} ({num(r['return_charge_rows'])} rows)"])
    story.append(_table(rows, st))
    story.append(_p("Compare couriers on COD and prepaid separately. The overall rate mixes payment modes and pincode mix.", st, "small"))

    # 8. Pincode comparison
    h(8, SECTIONS[6])
    if charts["pincode"]:
        story.append(Image(charts["pincode"], width=W, height=W * 3.0 / 6.5))
    rows = [["Pincode", "Resolved", "RTO", "RTO rate", "COD RTO (n)", "Prepaid RTO (n)", "Couriers", "Sample"]]
    for _, r in result["pincode"].head(15).iterrows():
        rows.append([r["destination_pincode"], num(r["resolved_shipments"]), num(r["rto_shipments"]), pct(r["rto_rate"]),
                     f"{pct(r['cod_rto_rate'])} ({num(r['cod_resolved'])})", f"{pct(r['prepaid_rto_rate'])} ({num(r['prepaid_resolved'])})",
                     r["courier_distribution"] or "—", r["sample_size_warning"] or "OK"])
    story.append(_table(rows, st, [17 * mm, 16 * mm, 12 * mm, 15 * mm, 22 * mm, 22 * mm, W - 120 * mm, 16 * mm]))
    story.append(_p(f"Top 15 pincodes by RTO count; full list in tables/pincode.csv. {num(ex['missing_or_invalid_pincode'])} resolved shipments had no valid pincode.", st, "small"))

    # 9. Courier × pincode
    h(9, SECTIONS[7])
    cp = result["courier_pincode"]
    ok = cp[cp["sample_size_warning"] == ""]
    rows = [["Courier", "Pincode", "Payment", "Resolved", "Delivered", "RTO", "RTO rate (95% CI)", "Recorded RTO cost", "Sample"]]
    for _, r in ok.head(20).iterrows():
        rows.append([r["courier_name"], r["destination_pincode"], r["payment_mode"], num(r["resolved_shipments"]),
                     num(r["delivered_shipments"]), num(r["rto_shipments"]),
                     f"{pct(r['rto_rate'])} ({pct(r['ci_low'])}–{pct(r['ci_high'])})", inr(r["available_rto_cost"]), "OK"])
    story.append(_table(rows, st) if len(rows) > 1 else _p("No courier × pincode × payment group has 30 or more resolved shipments.", st))
    story.append(_p(f"{num(len(ok))} of {num(len(cp))} groups have ≥{MIN_SAMPLE} resolved shipments; the other "
                    f"{num(len(cp) - len(ok))} are LOW SAMPLE SIZE and listed only in tables/courier_pincode.csv.", st, "small"))
    cpf = [f for f in result["findings"] if f["kind"] == "courier_pincode"]
    for f in cpf[:5]:
        story.append(_p(f"• {f['finding']} <i>{f['evidence']}</i>", st))

    # 10. Cost
    h(10, SECTIONS[8])
    rows = [["Recorded in merchant data", "Amount", "Coverage"],
            ["Forward freight, all shipments", inr(rec["forward_freight_all_shipments"]), f"{num(rec['forward_freight_rows'])} rows"],
            ["COD charges, all shipments", inr(rec["cod_charges_all_shipments"]), f"{num(rec['cod_charge_rows'])} rows"],
            ["Forward freight on RTO shipments", inr(rec["forward_freight_on_rto"]), f"{num(rec['rto_rows_with_forward_charge'])} of {num(rec['rto_shipments'])} RTO"],
            ["Return freight on RTO shipments", inr(rec["return_freight_on_rto"]), f"{num(rec['rto_rows_with_return_charge'])} of {num(rec['rto_shipments'])} RTO"],
            ["COD charges on RTO shipments", inr(rec["cod_charges_on_rto"]), ""],
            ["Packaging / other verified on RTO", inr((rec["packaging_on_rto"] or 0) + (rec["other_verified_on_rto"] or 0)) if (rec["packaging_on_rto"] or rec["other_verified_on_rto"]) else "—", ""],
            ["Total recorded RTO-related charges", inr(rec["total_recorded_rto_related"]), ""]]
    story.append(_table(rows, st, [80 * mm, 35 * mm, W - 115 * mm]))
    est = c["estimated"]
    if est["applied"]:
        story.append(_p(f"<b>ESTIMATED (not recorded):</b> using assumptions approved by {est['approved_by']} on {est['approved_on']}, "
                        f"applied only to RTO rows missing a recorded value.", st))
        rows = [["Assumption", "Per RTO", "RTO rows missing value", "ESTIMATED amount"]]
        for l in est["lines"]:
            rows.append([l["assumption"], inr(l["per_rto_inr"]), num(l["rto_rows_missing_recorded_value"]), inr(l["estimated_inr"])])
        rows.append(["Total ESTIMATED", "", "", inr(est["total_estimated"])])
        story.append(_table(rows, st))
    else:
        story.append(_p(f"No estimates applied ({est['reason']}). Amounts above are recorded values only and are not a full loss figure "
                        "(lost product margin, damaged stock and staff time are not in the data).", st, "small"))

    # 11. NDR
    h(11, SECTIONS[9])
    nd = result["ndr"]
    if not nd.get("available"):
        story.append(_p(nd["note"], st))
    else:
        story.append(_p(nd["note"], st))
        bc = nd["by_courier"]
        rows = [["Courier", "RTO with attempt count", "0 attempts", "1 attempt", "Multi-attempt <1h", "Attempts w/o timestamp", "Sequence conflicts", "Sample"]]
        for _, r in bc.iterrows():
            rows.append([r["courier_name"], num(r["rto_with_attempt_count"]),
                         f"{num(r['rto_zero_attempts'])} ({pct(r['share_rto_zero_attempts'])})",
                         f"{num(r['rto_single_attempt'])} ({pct(r['share_rto_single_attempt'])})",
                         num(r["multi_attempt_under_1h"]), num(r["attempts_without_timestamp"]), num(r["sequence_conflicts"]),
                         r["sample_size_warning"] or "OK"])
        story.append(_table(rows, st))
        rr = nd["rto_reasons"]
        if not rr.empty:
            piv = rr.pivot_table(index="courier_name", columns="reason_category", values="rto_shipments", fill_value=0)
            rows = [["Courier"] + list(piv.columns)] + [[i] + [num(x) for x in r] for i, r in piv.iterrows()]
            story.append(Spacer(1, 3 * mm))
            story.append(_p("Recorded failure reasons on RTO shipments (as reported by the courier):", st, "small"))
            story.append(_table(rows, st))

    # 12. Top three
    h(12, SECTIONS[10])
    if not top:
        story.append(_p("No recommendation meets the evidence threshold (≥30 resolved shipments in each group and "
                        "non-overlapping 95% intervals). Suggested next step: collect more data or a longer period.", st))
    for i, f in enumerate(top, 1):
        rows = [["Field", "Detail"], ["Finding", f["finding"]], ["Evidence", f["evidence"]],
                ["Sample size", num(f["sample_size"]) + " shipments in the comparison"], ["Calculation", f["calculation"]],
                ["Confidence", f["confidence"]], ["Potential financial exposure", f["potential_exposure"]],
                ["Suggested merchant action", f["suggested_action"]], ["Validation needed", f["validation_needed"]]]
        story.append(KeepTogether([_p(f"Action {i}", st, "h2"), _table(rows, st, [42 * mm, W - 42 * mm])]))

    # 13. Limitations
    h(13, SECTIONS[11])
    for t in [
        f"Groups with fewer than {MIN_SAMPLE} resolved shipments are marked LOW SAMPLE SIZE and are never used for recommendations.",
        "A recommendation needs non-overlapping 95% Wilson intervals between the group and its comparison. HIGH confidence also "
        "needs ≥100 resolved shipments on both sides; otherwise MEDIUM.",
        "Intervals assume shipments are independent and the period is representative. They do not account for seasonality, "
        "sale events, product mix or changes in courier allocation during the period.",
        "Many comparisons are made at once, so some differences can appear by chance. Treat every finding as something to test.",
        "Observational data cannot prove cause. A courier may look worse because it serves harder pincodes or customers.",
        "Attempt anomalies may reflect how a courier records events, not missed attempts. They are not evidence of misconduct.",
    ]:
        story.append(_p("• " + t, st))

    # 14. Methodology
    h(14, SECTIONS[12])
    for t in [
        "Columns were mapped to the RTOIQ canonical shipment schema; the original file was not modified.",
        "Statuses were mapped to Delivered, RTO, Pending, Cancelled, Lost/damaged or Unknown. Unmapped statuses stay Unknown.",
        "Resolved shipments = Delivered + RTO. RTO rate = RTO ÷ resolved. Pending, cancelled, unknown and contradictory "
        "records are excluded from the denominator and reported.",
        "Exact duplicate rows and repeated shipment ids with different values are excluded (first copy kept) and listed.",
        "Courier comparisons are made within payment mode. Courier × pincode findings compare one courier against all other "
        "couriers on the same pincode and payment mode.",
        "Costs labelled recorded come directly from the data. Estimated amounts use merchant-approved assumptions and are labelled.",
        "Financial exposure = excess RTO shipments versus the comparison rate × average recorded return charge.",
    ]:
        story.append(_p("• " + t, st))

    # 15. Privacy
    h(15, SECTIONS[13])
    story.append(_p(
        "The merchant supplied an anonymised export without customer names, phone numbers, email addresses or street addresses. "
        "The file was processed offline on the analyst's computer, was not uploaded to any hosted application, cloud database or AI "
        "service, and was not combined with any other merchant's data. Raw files are deleted after the agreed retention period and "
        "deletion is confirmed in writing.", st))
    if synthetic:
        story.append(Spacer(1, 4 * mm))
        story.append(_p(SYNTHETIC_LABEL + " All shipments, couriers and the merchant in this report are generated by a program.", st, "warn"))

    doc = SimpleDocTemplate(path, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm,
                            bottomMargin=16 * mm, title=f"RTOIQ RTO Leakage Audit — {merchant_label}", author=analyst)
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return path
