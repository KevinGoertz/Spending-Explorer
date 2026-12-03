/**
 * Generates a self-contained Python CLI application (analyze_statements.py) and
 * requirements.txt for scanning a Windows shared network drive locally, extracting
 * credit card transactions from PDF statements inside directories matching
 * configured card names (VISA, Mastercard, American Express, etc.), applying
 * a single payee-mappings.csv (or mapping-rules.json fallback, defaulting
 * everything unmapped to Unknown), printing an annual + requested-year terminal
 * summary, and writing transactions.csv for upload into Spending Explorer.
 */

export function generatePythonRequirements(): string {
  return `pdfplumber>=0.11.0
pypdf>=4.0.0
`;
}

export function generatePythonCliScript(params: {
  windowsRootPath: string;
  includePattern: string;
  excludePattern: string;
  directoryKeywords: string[];
  requireDirectoryMatch: boolean;
  focusYear: number;
}): string {
  return `#!/usr/bin/env python3
r"""
Spending Explorer Local Python PDF Statement Extractor & CLI Analyzer
====================================================================
Runs 100% locally on Windows (supports UNC paths like \\\\SERVER\\Share\\Statements
and mapped drives like Z:\\Statements).

Setup (once):
    pip install -r requirements.txt

Usage:
    python analyze_statements.py --root "${params.windowsRootPath}" --year ${params.focusYear} --output transactions.csv

Optional flags:
    --config-dir .          Directory containing scanner.config.json and payee-mappings.csv
    --mappings FILE         Path to payee-mappings.csv (defaults to <config-dir>/payee-mappings.csv)
    --year 2025             Print category & subcategory breakdown for a specific year in the terminal
    --include-payments      Include credit card payments/credits in terminal spending totals
"""

import argparse
import csv
import fnmatch
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

PAYMENT_KEYWORDS = [
    "PAYMENT - THANK YOU",
    "PAYMENT THANK YOU",
    "PAYMENT FROM",
    "PAYMENT BANK OF",
    "AUTOPAY",
    "AUTO PAY",
    "ONLINE PAYMENT",
    "ELECTRONIC PAYMENT",
    "MOBILE PAYMENT",
    "CREDIT CARD PAYMENT",
    "CARD PAYMENT",
    "CREDIT CARD PMT",
    "PAYMENT RECEIVED",
    "THANK YOU FOR YOUR PAYMENT",
    "PREAUTHORIZED PAYMENT",
    "PRE-AUTHORIZED PAYMENT",
    "PREAUTH PAYMENT",
    "PAIEMENT MERCI",
    "PAIEMENT RECU",
    "ACH PMT",
    "DIRECT DEBIT PAYMENT",
    "BILL PAYMENT",
    "BILL PMT",
    "MB-CREDIT CARD",
    "CREDIT CARD/LOC PAY",
    "LOAN PAYMENT",
    "MORTGAGE PAYMENT",
    "LOC PAYMENT",
    "LINE OF CREDIT PAYMENT",
    "VISA INFINITE CASH BACK",
    "CASH BACK SENT TO",
    "CREDITBALANCEREFUND",
    "CREDIT BALANCE REFUND",
    "CREDIT VOUCHER",
    "STATEMENT CREDIT",
    "REWARD CREDIT",
    "CASH BACK CREDIT",
    "BANK TRANSFER",
    "ACCOUNT TRANSFER",
    "INTERNAL TRANSFER",
    "ONLINE TRANSFER",
    "MOBILE TRANSFER",
    "FUNDS TRANSFER",
    "WIRE TRANSFER",
    "BALANCE TRANSFER",
    "OVERDRAFT TRANSFER",
    "INTERAC E-TRANSFER",
    "E-TRANSFER",
    "ETRANSFER",
    "MB-TRANSFER",
    "SAVINGS TRANSFER",
    "CHECKING TRANSFER",
    "CHEQUING TRANSFER",
    "TFSA TRANSFER",
    "RRSP TRANSFER",
]

PAYMENT_PATTERNS = [
    re.compile(r"\\b(?:TRANSFER|TFR|XFER|TRF)\\s+(?:TO|FROM)\\b", re.I),
    re.compile(r"\\b(?:TO|FROM)\\s+(?:CHEQ(?:U|I)NG|CHECKING|SAVINGS|LOC|LINE OF CREDIT|TFSA|RRSP|VISA|MASTERCARD|AMEX|CREDIT CARD)\\b", re.I),
    re.compile(r"\\bE-?TRF\\b", re.I),
    re.compile(r"\\bPAY\\s+(?:VISA|MASTERCARD|AMEX|C/C|CREDIT CARD)\\b", re.I),
]

MONTH_ABBR = {
    "JAN": 1, "JANUARY": 1,
    "FEB": 2, "FEBRUARY": 2,
    "MAR": 3, "MARCH": 3,
    "APR": 4, "APRIL": 4,
    "MAY": 5,
    "JUN": 6, "JUNE": 6,
    "JUL": 7, "JULY": 7,
    "AUG": 8, "AUGUST": 8,
    "SEP": 9, "SEPT": 9, "SEPTEMBER": 9,
    "OCT": 10, "OCTOBER": 10,
    "NOV": 11, "NOVEMBER": 11,
    "DEC": 12, "DECEMBER": 12,
}

DATE_TOKEN = (
    r"(?:"
    r"\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}"
    r"|\\d{1,2}[-/]\\d{1,2}(?:[-/]\\d{2,4})?"
    r"|[A-Za-z]{3,9}\\.?\\s+\\d{1,2}(?:,\\s*\\d{2,4}|\\s+(?:19|20)\\d{2})?"
    r"|\\d{1,2}[-\\s]+[A-Za-z]{3,9}\\.?(?:[-\\s]+(?:19|20)\\d{2})?"
    r")"
)

AMT_TOKEN = (
    r"("
    r"-?\\$?-?\\d{1,3}(?:,\\d{3})*\\.\\d{2}(?:\\s*-|\\s*CR)?"
    r"|\\(\\$?\\d{1,3}(?:,\\d{3})*\\.\\d{2}\\)"
    r")"
)

# Matches optional icon symbol + optional REF.# (e.g. "001") + Trans Date + optional Post Date + Details + Amount
TX_LINE_RE = re.compile(
    rf"^(?:[^A-Za-z0-9\\s]{{1,4}}\\s*)?(?:\\d{{3,4}}\\s+)?({DATE_TOKEN})\\*?\\s+"
    rf"(?:({DATE_TOKEN})\\*?\\s+)?(.+?)\\s+{AMT_TOKEN}$",
    re.IGNORECASE,
)

# Matches a line that starts a transaction (optional icon + optional ref# + date) without an amount on the same line
TX_START_ONLY_RE = re.compile(
    rf"^(?:[^A-Za-z0-9\\s]{{1,4}}\\s*)?(?:\\d{{3,4}}\\s+)?({DATE_TOKEN})\\*?\\s+"
    rf"(?:({DATE_TOKEN})\\*?\\s+)?(.+)$",
    re.IGNORECASE,
)

TRAILING_AMT_RE = re.compile(rf"^(?:(.+?)\\s+)?{AMT_TOKEN}$", re.IGNORECASE)

SKIP_LINE_PREFIXES = (
    "TOTAL",
    "SUB-TOTAL",
    "SUBTOTAL",
    "PREVIOUS BALANCE",
    "NEW BALANCE",
    "MINIMUM PAYMENT",
    "TOTAL MINIMUM PAYMENT",
    "CURRENT MINIMUM",
    "ACCOUNT BALANCE",
    "CREDIT LIMIT",
    "AVAILABLE CREDIT",
    "PAYMENTS/CREDITS",
    "PURCHASES/CHARGES",
    "CASH ADVANCES",
    "SPECIAL RATE OFFERS",
    "BALANCE TRANSFERS",
    "ESTIMATE OF THE TIME",
    "4% CASH BACK",
    "2% CASH BACK",
    "1% CASH BACK",
    "TOTAL CASH BACK",
    "TOTAL INTEREST",
)


def load_json(path: Path, default: dict) -> dict:
    if path.exists():
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)
    return default


def normalize_merchant(raw: str) -> str:
    s = raw.upper().strip()
    s = re.sub(
        r"^(?:SQ\\s*\\*|TST\\*\\s?|PAYPAL\\s*\\*|SP\\s*\\*|SP\\s+|PP\\*|STRIPE\\*|CLOVER\\*|NBX\\*|IN\\s*\\*|LS\\s+)\\s*",
        "",
        s,
        flags=re.I,
    )
    if re.match(r"^(?:AMZN\\s*MKTP|AMZNMKTP|AMAZON\\.COM|AMAZON\\s+MKTPL|AMAZON\\.CA|AMAZON\\b)", s):
        return "AMAZON"
    if s.startswith("AIRBNB"):
        return "AIRBNB"
    if s.startswith("SPOTIFY"):
        return "SPOTIFY"
    if s.startswith("NETFLIX"):
        return "NETFLIX"
    if s.startswith("APPLE.COM/BILL") or s.startswith("APPLE.COM "):
        return "APPLE.COM/BILL"
    if "COSTCOWHOLESALE" in s or "COSTCO WHOLESALE" in s:
        return "COSTCO WHOLESALE"
    if "COSTCO GAS" in s or "COSTCOGAS" in s:
        return "COSTCO GAS"
    if re.match(r"^(?:WAL-?MART|WAL\\s+MART|WAL\\*MART|WM\\s+SUPERCENTER|WALMART\\b)", s):
        return "WALMART"
    s = re.sub(r"#\\s*\\d+[A-Z0-9-]*", " ", s)
    s = re.sub(r"\\bSTORE\\s*\\d+\\b", " ", s)
    s = re.sub(r"\\d{3}[-.]?\\d{3}[-.]?\\d{4}(?:[A-Z]{2})?", " ", s)
    s = re.sub(r"\\b\\d+\\.\\d{2}\\s+(?:USD|EUR|GBP|CAD)\\b", " ", s)
    s = re.sub(r"\\b\\d{5}(?:-\\d{4})?\\b", " ", s)
    s = re.sub(r"\\b[A-Z0-9]*\\d{6,}[A-Z0-9]*\\b", " ", s)
    s = re.sub(r"\\s+\\d{4}$", "", s)
    s = re.sub(r"\\s+[A-Z]{2}$", "", s)
    s = re.sub(r"\\s+\\d{4}$", "", s)
    s = re.sub(r"[^A-Z0-9&'/. -]", " ", s)
    s = re.sub(r"\\s+", " ", s).strip()
    return s or raw.upper().strip()


def is_likely_payment(description: str) -> bool:
    up = description.upper()
    if any(kw in up for kw in PAYMENT_KEYWORDS):
        return True
    return any(rx.search(description) for rx in PAYMENT_PATTERNS)


def parse_amount(raw: str) -> Optional[float]:
    s = raw.strip()
    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg = True
        s = s[1:-1]
    if s.upper().endswith("CR"):
        neg = True
        s = s[:-2].strip()
    if s.endswith("-"):
        neg = True
        s = s[:-1].strip()
    if s.startswith("-"):
        neg = True
        s = s[1:].strip()
    s = s.replace("$", "").replace(",", "").replace("-", "").strip()
    if not s:
        return None
    try:
        val = float(s)
        return -abs(val) if neg else val
    except ValueError:
        return None


def parse_date(
    raw: str, fallback_year: Optional[int], closing_month: Optional[int]
) -> Optional[Tuple[str, int, int]]:
    s = raw.strip().rstrip("*")

    # YYYY-MM-DD
    m = re.match(r"^(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})$", s)
    if m:
        year, month, day = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= month <= 12 and 1 <= day <= 31:
            return f"{year:04d}-{month:02d}-{day:02d}", year, month

    # MM/DD/YYYY or MM/DD/YY
    m = re.match(r"^(\\d{1,2})[-/](\\d{1,2})[-/](\\d{2,4})$", s)
    if m:
        month, day, year = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if year < 100:
            year += 1900 if year >= 70 else 2000
        if 1 <= month <= 12 and 1 <= day <= 31:
            return f"{year:04d}-{month:02d}-{day:02d}", year, month

    # MM/DD
    m = re.match(r"^(\\d{1,2})[-/](\\d{1,2})$", s)
    if m and fallback_year:
        month, day = int(m.group(1)), int(m.group(2))
        if 1 <= month <= 12 and 1 <= day <= 31:
            year = fallback_year
            if closing_month and closing_month <= 2 and month >= 11:
                year -= 1
            return f"{year:04d}-{month:02d}-{day:02d}", year, month

    # Month Day[, Year] e.g. "Dec 14", "Dec. 14", "Jan 13, 2025"
    m = re.match(r"^([A-Za-z]{3,9})\\.?\\s+(\\d{1,2})(?:,\\s*(\\d{2,4})|\\s+((?:19|20)\\d{2}))?$", s)
    if m:
        month = MONTH_ABBR.get(m.group(1).upper())
        day = int(m.group(2))
        yr_str = m.group(3) or m.group(4)
        year = int(yr_str) if yr_str else fallback_year
        if year and year < 100:
            year += 1900 if year >= 70 else 2000
        if month and year and 1 <= day <= 31:
            if not yr_str and closing_month and closing_month <= 2 and month >= 11:
                year -= 1
            return f"{year:04d}-{month:02d}-{day:02d}", year, month

    # Day Month [Year] e.g. "14 Dec", "14-Dec", "14 Dec 2024"
    m = re.match(r"^(\\d{1,2})[-\\s]+([A-Za-z]{3,9})\\.?(?:[-\\s]+((?:19|20)\\d{2}))?$", s)
    if m:
        day = int(m.group(1))
        month = MONTH_ABBR.get(m.group(2).upper())
        year = int(m.group(3)) if m.group(3) else fallback_year
        if month and year and 1 <= day <= 31:
            if not m.group(3) and closing_month and closing_month <= 2 and month >= 11:
                year -= 1
            return f"{year:04d}-{month:02d}-{day:02d}", year, month

    return None


def matches_glob_list(rel_path: str, patterns_raw: str) -> bool:
    patterns = [p.strip() for p in re.split(r"[,;\\n]+", patterns_raw) if p.strip()]
    if not patterns:
        return False
    norm = rel_path.replace("\\\\", "/")
    fname = norm.split("/")[-1]
    for pat in patterns:
        if pat.lower().startswith("regex:"):
            if re.search(pat[6:].strip(), norm, re.IGNORECASE):
                return True
        else:
            p_norm = pat.replace("\\\\", "/").lstrip("**/")
            if fnmatch.fnmatch(norm.lower(), pat.replace("\\\\", "/").lower()) or fnmatch.fnmatch(
                fname.lower(), p_norm.lower()
            ):
                return True
    return False


def find_matched_directory(rel_path: str, keywords: List[str]) -> Optional[str]:
    parts = rel_path.replace("\\\\", "/").split("/")
    dir_only = "/".join(parts[:-1]).upper() if len(parts) > 1 else ""
    for kw in keywords:
        clean = kw.strip()
        if clean and clean.upper() in dir_only:
            return clean
    return None


def extract_pdf_lines(pdf_path: Path) -> List[str]:
    try:
        import pdfplumber  # type: ignore

        lines: List[str] = []
        with pdfplumber.open(str(pdf_path)) as pdf:
            for page in pdf.pages:
                # Reconstruct lines via word coordinates so multi-column amounts stay on the transaction row
                words = page.extract_words(keep_blank_chars=False, use_text_flow=False) or []
                if words:
                    buckets: List[Tuple[float, List[dict]]] = []
                    for w in words:
                        top = float(w["top"])
                        placed = False
                        for idx, (by, blist) in enumerate(buckets):
                            if abs(by - top) <= 3.0:
                                blist.append(w)
                                placed = True
                                break
                        if not placed:
                            buckets.append((top, [w]))
                    buckets.sort(key=lambda b: b[0])
                    for _, blist in buckets:
                        blist.sort(key=lambda w: float(w["x0"]))
                        line = re.sub(r"\\s+", " ", " ".join(w["text"] for w in blist)).strip()
                        if line:
                            lines.append(line)
                else:
                    text = page.extract_text() or ""
                    for line in text.splitlines():
                        cleaned = re.sub(r"\\s+", " ", line).strip()
                        if cleaned:
                            lines.append(cleaned)
        return lines
    except ImportError:
        pass

    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(str(pdf_path))
        lines = []
        for page in reader.pages:
            text = page.extract_text() or ""
            for line in text.splitlines():
                cleaned = re.sub(r"\\s+", " ", line).strip()
                if cleaned:
                    lines.append(cleaned)
        return lines
    except ImportError:
        print(
            "Error: Neither 'pdfplumber' nor 'pypdf' is installed. Run: pip install -r requirements.txt",
            file=sys.stderr,
        )
        sys.exit(1)


def infer_statement_period(lines: List[str], rel_path: str, file_name: str) -> Tuple[int, Optional[int]]:
    header = "\\n".join(lines[:75])
    inferred_year: Optional[int] = None
    closing_month: Optional[int] = None

    # Numeric closing date: e.g. Statement Date 01/13/2025 or 2025-01-13
    cm = re.search(
        r"(?:Closing Date|Statement Date|Payment Due Date|Opening/Closing Date|Billing Period)[^\\d]*(\\d{1,2})[/-](\\d{1,2})[/-](\\d{2,4})",
        header,
        re.IGNORECASE,
    )
    if cm:
        closing_month = int(cm.group(1))
        yr = int(cm.group(3))
        if yr < 100:
            yr += 1900 if yr >= 70 else 2000
        if 1995 <= yr <= 2035:
            inferred_year = yr

    # Month-name closing date: e.g. Statement Date: Jan 13, 2025 or Statement Period: Dec 14, 2024 - Jan 13, 2025
    if not inferred_year:
        mm = re.search(
            r"(?:(?:Statement Date|Closing Date|Billing Date)[:\\s]+|Statement Period[^\\n]*?(?:[-–—]|\\bto\\b)[:\\s]*)([A-Za-z]{3,9})\\.?\\s+(\\d{1,2}),?\\s*(\\d{4})",
            header,
            re.IGNORECASE,
        )
        if mm:
            closing_month = MONTH_ABBR.get(mm.group(1).upper())
            yr = int(mm.group(3))
            if 1995 <= yr <= 2035:
                inferred_year = yr

    if not inferred_year:
        ym = re.search(r"\\b(199\\d|20[0-3]\\d)\\b", f"{rel_path}/{file_name}") or re.search(
            r"\\b(199\\d|20[0-3]\\d)\\b", header
        )
        inferred_year = int(ym.group(1)) if ym else datetime.now().year

    if not closing_month:
        fm = re.search(r"(?:199\\d|20[0-3]\\d)[-_.](0?[1-9]|1[0-2])\\b", file_name)
        if fm:
            closing_month = int(fm.group(1))

    return inferred_year, closing_month


def normalize_account_number(raw: str) -> str:
    cleaned = re.sub(r"\\s+", " ", raw).strip(" :-")
    if not cleaned:
        return ""
    compact = re.sub(r"[\\s-]+", "", cleaned)
    # Mask unmasked 15-16 digit card numbers so older unmasked PDFs match newer masked PDFs
    if re.fullmatch(r"\\d{15,16}", compact):
        if len(compact) == 16:
            return f"{compact[:4]} XXXX XXXX {compact[-4:]}"
        return f"{compact[:4]} XXXXXX {compact[-4:]}"
    return cleaned


def infer_folder_account(rel_path: str, card_name: str) -> str:
    parts = [p.strip() for p in rel_path.replace("\\\\", "/").split("/") if p.strip()]
    dirs = parts[:-1]
    for d in reversed(dirs):
        if re.fullmatch(r"(?:199\\d|20[0-3]\\d)", d):
            continue
        if d.upper() == card_name.upper() or d.upper() in ("STATEMENTS", "CREDIT CARDS", "CARDS", "PDF", "PDFS"):
            continue
        return d
    return ""


def extract_account_info(lines: List[str], rel_path: str, card_name: str) -> Tuple[str, str]:
    page1_lines = lines[:65]
    header_text = "\\n".join(lines[:85])

    acct_num = ""
    num_match = re.search(
        r"(?:Account\\s*(?:#|No\\.?|Number)|Card\\s*(?:#|No\\.?|Number)|Acct\\s*(?:#|No\\.?))[:\\s]+([0-9Xx*\\s-]{3,25}\\d{3,4})\\b",
        header_text,
        re.IGNORECASE,
    )
    if num_match:
        acct_num = normalize_account_number(num_match.group(1))
    else:
        ending_match = re.search(
            r"(?:Account|Card)\\s+(?:Number\\s+)?ending\\s+(?:in\\s+)?(\\d{4})\\b",
            header_text,
            re.IGNORECASE,
        )
        if ending_match:
            acct_num = f"XXXX {ending_match.group(1)}"
        else:
            card_pat = re.search(
                r"\\b((?:4\\d{3}|5[1-5]\\d{2}|3[47]\\d{2}|6\\d{3})(?:[\\s-]*[0-9Xx*]{3,4}){2,4}[\\s-]*\\d{3,4})\\b",
                header_text,
            )
            if card_pat:
                acct_num = normalize_account_number(card_pat.group(1))

    acct_name = ""
    banner_re = re.compile(
        r"^([A-Za-z0-9&'/.\\-\\s]{6,58}?(?:Card|Visa(?:\\s+Infinite(?:\\s+Privilege)?)?|Mastercard|World\\s+Elite|American Express|Amex))$",
        re.IGNORECASE,
    )
    brand_kw_re = re.compile(
        r"(?:Scotia|Momentum|Triangle|Canadian Tire|TD|RBC|BMO|CIBC|Tangerine|MBNA|PC\\s*Financial|Rogers|Costco|Chase|Capital\\s*One|American\\s*Express|Amex|Citi|Discover|Wells\\s*Fargo|Barclays|Apple)",
        re.IGNORECASE,
    )
    noise_phrase_re = re.compile(
        r"(?:DUE AND OWING|PROVINCE OF RESIDENCE|PURCHASES\\s*-\\s*CARD|CREDIT CARD PAYMENTS|MINIMUM PAYMENT|ACCOUNT AGREEMENT|CASH BACK SUMMARY|SEE PAGE|DETAILS OF YOUR|INFORMATION ABOUT)",
        re.IGNORECASE,
    )

    def clean_banner(text: str) -> str:
        c = re.sub(r"[®™*]+", "", text)
        c = re.sub(r"\\s+", " ", c).strip()
        c = re.sub(r"^Your\\s+", "", c, flags=re.IGNORECASE)
        c = re.sub(r"\\s+Statement$", "", c, flags=re.IGNORECASE)
        return c.strip()

    # Check both single lines and adjacent stacked 2-line title headers on Page 1
    candidates: List[str] = []
    for idx, ln in enumerate(page1_lines):
        c1 = clean_banner(ln)
        if c1:
            candidates.append(c1)
        if idx + 1 < len(page1_lines):
            c2 = clean_banner(f"{ln} {page1_lines[idx + 1]}")
            if c2:
                candidates.append(c2)

    for cand in candidates:
        if len(cand) > 60 or len(cand) < 8 or " " not in cand:
            continue
        if cand.upper().startswith(("FOR ", "IF ", "TO ", "THIS ", "WHEN ", "SEE ", "PLEASE ", "YOUR ", "ON YOUR ", "BASED ON ", "INFORMATION ")):
            continue
        if noise_phrase_re.search(cand):
            continue
        if banner_re.match(cand) and brand_kw_re.search(cand):
            acct_name = cand
            break

    if not acct_name:
        parts = [p for p in rel_path.replace("\\\\", "/").split("/") if p]
        acct_name = parts[-2] if len(parts) >= 2 else card_name

    return acct_name, acct_num


def parse_pdf_statement(pdf_path: Path, rel_path: str, card_name: str) -> Tuple[List[dict], dict]:
    lines = extract_pdf_lines(pdf_path)
    inferred_year, closing_month = infer_statement_period(lines, rel_path, pdf_path.name)
    account_name, account_number = extract_account_info(lines, rel_path, card_name)
    folder_account = infer_folder_account(rel_path, card_name)
    meta = {
        "year": inferred_year,
        "closing_month": closing_month,
        "card": card_name,
        "account_name": account_name,
        "account_number": account_number,
        "folder_account": folder_account,
        "file": rel_path,
    }
    if not lines:
        return [], meta

    txs: List[dict] = []
    in_payments = False
    in_itemized_detail = False
    pending_tx: Optional[Tuple[str, Optional[str], str]] = None  # (raw_date, raw_post_date, desc_parts)

    def record_tx(raw_date: str, desc: str, raw_amt: str) -> None:
        parsed_dt = parse_date(raw_date, inferred_year, closing_month)
        amount = parse_amount(raw_amt)
        if not parsed_dt or amount is None or amount == 0:
            return
        desc_clean = re.sub(r"\\s+", " ", desc).strip()
        if len(desc_clean) < 2:
            return
        desc_up = desc_clean.upper()
        if desc_up.startswith(
            (
                "PREVIOUS BALANCE",
                "NEW BALANCE",
                "OPENING BALANCE",
                "CLOSING BALANCE",
                "STATEMENT BALANCE",
                "MINIMUM PAYMENT",
                "CREDIT LIMIT",
                "AVAILABLE CREDIT",
            )
        ):
            return
        iso, year, month = parsed_dt
        is_payment = in_payments or is_likely_payment(desc_clean)
        txs.append(
            {
                "Date": iso,
                "Year": year,
                "Month": month,
                "Card": card_name,
                "AccountName": account_name,
                "AccountNumber": account_number,
                "Payee": desc_clean,
                "Description": desc_clean,
                "Amount": f"{amount:.2f}",
                "AmountNum": amount,
                "IsPaymentOrCredit": "true" if is_payment else "false",
                "SourceFile": pdf_path.name,
                "SourcePath": rel_path,
            }
        )

    for line in lines:
        up = line.upper().strip()

        # Skip itemized Canadian Tire / Mark's receipt breakdowns (already summed in Purchases)
        if any(
            h in up
            for h in (
                "DETAILS OF YOUR CANADIAN TIRE",
                "DETAILS OF YOUR MARK'S",
                "DETAILS OF YOUR L'ÉQUIPEUR",
                "THE TOTAL OF EACH TRANSACTION IS INCLUDED IN THE PURCHASES SECTION",
                "OTHER DETAILS ABOUT YOUR ACCOUNT",
            )
        ):
            in_itemized_detail = True
            pending_tx = None
            continue

        if in_itemized_detail:
            if any(
                h in up
                for h in (
                    "TRANSACTIONS - CONTINUED",
                    "TRANSACTIONS SINCE YOUR LAST STATEMENT",
                    "PURCHASES - CARD #",
                )
            ):
                in_itemized_detail = False
                in_payments = False
            else:
                continue

        if up in ("PAYMENTS", "PAYMENTS RECEIVED", "CREDIT CARD PAYMENTS", "PAIEMENTS"):
            in_payments = True
            pending_tx = None
            continue
        if any(
            h in up
            for h in (
                "PAYMENTS AND OTHER CREDITS",
                "PAYMENTS & CREDITS",
                "RETURNS AND OTHER CREDITS",
            )
        ):
            in_payments = False
            pending_tx = None
            continue
        if any(
            h in up
            for h in (
                "PURCHASES",
                "NEW CHARGES",
                "STANDARD PURCHASES",
                "FEES CHARGED",
                "INTEREST CHARGED",
                "TRANSACTIONS SINCE YOUR LAST STATEMENT",
                "TRANSACTIONS - CONTINUED",
            )
        ):
            if "PURCHASES/CHARGES" not in up:
                in_payments = False
            pending_tx = None
            continue

        if up.startswith(SKIP_LINE_PREFIXES) or re.search(r"\\d+(?:\\.\\d+)?%\\s*CASH\\s*BACK", up) or "CASH BACK* =" in up:
            pending_tx = None
            continue

        m = TX_LINE_RE.match(line)
        if m:
            pending_tx = None
            record_tx(m.group(1), m.group(3), m.group(4))
            continue

        # Handle wrapped multi-line transactions where the dollar amount sits on the next line
        if pending_tx is not None:
            amt_m = TRAILING_AMT_RE.match(line)
            if amt_m and not TX_START_ONLY_RE.match(line):
                extra_desc = amt_m.group(1) or ""
                full_desc = f"{pending_tx[2]} {extra_desc}".strip()
                record_tx(pending_tx[0], full_desc, amt_m.group(2))
                pending_tx = None
                continue
            elif not TX_START_ONLY_RE.match(line) and len(pending_tx[2]) < 160:
                pending_tx = (pending_tx[0], pending_tx[1], f"{pending_tx[2]} {line}".strip())
                continue
            else:
                pending_tx = None

        start_m = TX_START_ONLY_RE.match(line)
        if start_m:
            # Make sure it's not a statement header like "Statement Period Dec 14, 2024 - Jan 13, 2025"
            cand_date = start_m.group(1)
            if parse_date(cand_date, inferred_year, closing_month):
                pending_tx = (cand_date, start_m.group(2), start_m.group(3))

    return txs, meta


def parse_pdf_transactions(pdf_path: Path, rel_path: str, card_name: str) -> List[dict]:
    txs, _ = parse_pdf_statement(pdf_path, rel_path, card_name)
    return txs


def load_mapping_rules(config_dir: Path, mappings_arg: Optional[str]) -> List[dict]:
    csv_path = Path(mappings_arg) if mappings_arg else (config_dir / "payee-mappings.csv")
    rules: List[dict] = []
    if csv_path.exists():
        try:
            with csv_path.open("r", newline="", encoding="utf-8-sig") as f:
                reader = csv.DictReader(f)
                fieldnames = reader.fieldnames or []
                lower_map = {h.strip().lower(): h for h in fieldnames}
                payee_col = (
                    lower_map.get("payee")
                    or lower_map.get("normalizedmerchant")
                    or lower_map.get("merchant")
                    or lower_map.get("pattern")
                )
                cat_col = lower_map.get("category")
                sub_col = lower_map.get("subcategory")
                mtype_col = lower_map.get("matchtype")
                pri_col = lower_map.get("priority")
                if payee_col and cat_col:
                    for row in reader:
                        pat = (row.get(payee_col) or "").strip()
                        cat = (row.get(cat_col) or "").strip()
                        sub = (row.get(sub_col) or "").strip() if sub_col else ""
                        if not pat or not cat or cat.lower() == "unknown":
                            continue
                        mtype = (row.get(mtype_col) or "contains").strip() if mtype_col else "contains"
                        try:
                            pri = int(row.get(pri_col) or 50) if pri_col else 50
                        except ValueError:
                            pri = 50
                        rules.append({
                            "pattern": pat,
                            "matchType": mtype or "contains",
                            "category": cat,
                            "subcategory": sub or "General",
                            "priority": pri,
                        })
        except Exception:
            rules = []

    if not rules:
        mapping_cfg = load_json(config_dir / "mapping-rules.json", {"version": 1, "rules": []})
        rules = list(mapping_cfg.get("rules", []))

    return sorted(rules, key=lambda r: (int(r.get("priority", 50)), -len(str(r.get("pattern") or ""))))


def apply_mapping_rules(tx: dict, rules: List[dict]) -> Tuple[str, str, str]:
    desc_raw = tx["Description"]
    for r in rules:
        pat = (r.get("pattern") or "").strip()
        if not pat:
            continue
        mtype = r.get("matchType", "contains")
        cs = bool(r.get("caseSensitive", False))
        matched = False

        if mtype == "regex":
            flags = 0 if cs else re.IGNORECASE
            try:
                matched = bool(re.search(pat, desc_raw, flags))
            except re.error:
                matched = False
        else:
            needle = pat if cs else pat.upper()
            hay = desc_raw if cs else desc_raw.upper()
            if mtype == "exact" and hay == needle:
                matched = True
            elif mtype == "startsWith" and hay.startswith(needle):
                matched = True
            elif mtype == "contains" and needle in hay:
                matched = True

        if matched:
            return r.get("category") or "Unknown", r.get("subcategory") or "General", pat

    return "Unknown", "Unknown", ""


def print_statement_coverage(statement_records: List[dict]) -> None:
    if not statement_records:
        return

    by_year_card: Dict[int, Counter] = defaultdict(Counter)
    by_year_acct: Dict[int, Counter] = defaultdict(Counter)
    acct_name_votes: Dict[Tuple[str, str], Counter] = defaultdict(Counter)
    year_totals: Counter = Counter()

    def acct_group_key(rec: dict) -> Tuple[str, str]:
        card = rec.get("card") or "Credit Card"
        folder_acct = (rec.get("folder_account") or "").strip()
        if folder_acct:
            return (card, f"DIR:{folder_acct.upper()}")
        num = (rec.get("account_number") or "").strip()
        digits_only = re.sub(r"[^0-9]", "", num)
        if len(digits_only) >= 4:
            ident = digits_only[-4:]
        elif num:
            ident = re.sub(r"\\s+", "", num).upper()
        else:
            ident = (rec.get("account_name") or card).strip().upper()
        return (card, ident)

    acct_num_votes: Dict[Tuple[str, str], Counter] = defaultdict(Counter)
    for rec in statement_records:
        key = acct_group_key(rec)
        acct_name = (rec.get("account_name") or key[0]).strip()
        acct_num = (rec.get("account_number") or "").strip()
        acct_name_votes[key][acct_name] += 1
        if acct_num:
            acct_num_votes[key][acct_num] += 1

    canonical_labels: Dict[Tuple[str, str], str] = {}
    for key, votes in acct_name_votes.items():
        best_name = votes.most_common(1)[0][0]
        num_votes = acct_num_votes.get(key)
        best_num = num_votes.most_common(1)[0][0] if num_votes else ""
        acct_label = f"{best_name} ({best_num})" if best_num else best_name
        canonical_labels[key] = f"[{key[0]}] {acct_label}"

    for rec in statement_records:
        yr = int(rec["year"])
        card = rec.get("card") or "Credit Card"
        key = acct_group_key(rec)
        year_totals[yr] += 1
        by_year_card[yr][card] += 1
        by_year_acct[yr][canonical_labels[key]] += 1

    print("\\n=== Statement Count by Year & Account Type ===")
    for yr in sorted(year_totals.keys()):
        card_parts = ", ".join(f"{c}: {cnt}" for c, cnt in sorted(by_year_card[yr].items()))
        print(f"  {yr} ({year_totals[yr]} statements total — {card_parts}):")
        for acct_label, cnt in sorted(by_year_acct[yr].items()):
            gap_note = "  [possible missing months: < 12]" if cnt < 12 else ""
            print(f"    {acct_label:<56} {cnt:2d} statement(s){gap_note}")


def print_terminal_summary(
    rows: List[dict],
    focus_year: Optional[int],
    include_payments: bool,
    statement_records: Optional[List[dict]] = None,
) -> None:
    if statement_records:
        print_statement_coverage(statement_records)

    active = [r for r in rows if include_payments or r["IsPaymentOrCredit"] != "true"]
    if not active:
        print("\\nNo spending transactions extracted.")
        return

    by_year: Dict[int, float] = defaultdict(float)
    unk_by_year: Dict[int, float] = defaultdict(float)
    for r in active:
        y = int(r["Year"])
        amt = float(r["AmountNum"])
        by_year[y] += amt
        if r["Category"] == "Unknown":
            unk_by_year[y] += amt

    years = sorted(by_year.keys())
    max_yr_spend = max(by_year.values()) if by_year else 1.0

    print("\\n=== Annual Spending Summary ===")
    for y in years:
        tot = by_year[y]
        unk = unk_by_year[y]
        bar_len = int((tot / max_yr_spend) * 32) if max_yr_spend > 0 else 0
        bar = "#" * max(1, bar_len)
        unk_note = f" (Unknown: \${unk:,.2f})" if unk > 0 else ""
        print(f"  {y}: \${tot:11,.2f}  {bar}{unk_note}")

    target_year = focus_year if (focus_year and focus_year in by_year) else years[-1]
    yr_rows = [r for r in active if int(r["Year"]) == target_year]
    yr_total = sum(float(r["AmountNum"]) for r in yr_rows)

    cat_totals: Dict[str, float] = defaultdict(float)
    sub_totals: Dict[Tuple[str, str], float] = defaultdict(float)
    for r in yr_rows:
        amt = float(r["AmountNum"])
        cat_totals[r["Category"]] += amt
        sub_totals[(r["Category"], r["Subcategory"])] += amt

    print(f"\\n=== {target_year} Category & Subcategory Breakdown (Total: \${yr_total:,.2f}) ===")
    for cat, c_tot in sorted(cat_totals.items(), key=lambda kv: (kv[0] == "Unknown", -kv[1])):
        pct = (c_tot / yr_total * 100) if yr_total else 0.0
        print(f"  {cat:<32} \${c_tot:10,.2f}  ({pct:5.1f}%)")
        subs = [(s, v) for (c, s), v in sub_totals.items() if c == cat]
        for sub, s_tot in sorted(subs, key=lambda kv: -kv[1]):
            s_pct = (s_tot / yr_total * 100) if yr_total else 0.0
            print(f"    - {sub:<28} \${s_tot:10,.2f}  ({s_pct:5.1f}%)")

    acct_totals: Dict[str, float] = defaultdict(float)
    for r in yr_rows:
        acct_label = r.get("AccountName") or r["Card"]
        if r.get("AccountNumber"):
            acct_label = f"{acct_label} ({r['AccountNumber']})"
        acct_totals[acct_label] += float(r["AmountNum"])
    if acct_totals:
        print(f"\\n=== {target_year} Spending by Account ===")
        for acct_label, a_tot in sorted(acct_totals.items(), key=lambda kv: -kv[1]):
            a_pct = (a_tot / yr_total * 100) if yr_total else 0.0
            print(f"  {acct_label:<48} \${a_tot:10,.2f}  ({a_pct:5.1f}%)")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Scan PDF credit card statements locally and export transactions CSV."
    )
    parser.add_argument(
        "--root",
        default=${JSON.stringify(params.windowsRootPath)},
        help="Root directory or Windows UNC share path to scan recursively",
    )
    parser.add_argument(
        "--output",
        default="transactions.csv",
        help="Output CSV file path (default: transactions.csv)",
    )
    parser.add_argument(
        "--config-dir",
        default=".",
        help="Directory containing scanner.config.json and payee-mappings.csv",
    )
    parser.add_argument(
        "--mappings",
        default=None,
        help="Optional path to payee-mappings.csv",
    )
    parser.add_argument(
        "--year",
        type=int,
        default=${params.focusYear},
        help="Focus year for terminal category/subcategory breakdown",
    )
    parser.add_argument(
        "--include-payments",
        action="store_true",
        help="Include credit card payments/credits in terminal summary totals",
    )
    args = parser.parse_args()

    config_dir = Path(args.config_dir)
    scanner_cfg = load_json(
        config_dir / "scanner.config.json",
        {
            "includePatterns": ${JSON.stringify(params.includePattern)},
            "excludePatterns": ${JSON.stringify(params.excludePattern)},
            "directoryKeywords": ${JSON.stringify(params.directoryKeywords)},
            "requireDirectoryMatch": ${params.requireDirectoryMatch ? 'True' : 'False'},
        },
    )
    rules = load_mapping_rules(config_dir, args.mappings)

    include_pat = scanner_cfg.get("includePatterns", "**/*.pdf")
    exclude_pat = scanner_cfg.get("excludePatterns", "")
    dir_keywords = [k for k in scanner_cfg.get("directoryKeywords", []) if str(k).strip()]
    require_dir = bool(scanner_cfg.get("requireDirectoryMatch", True))

    root_path = Path(args.root)
    if not root_path.exists():
        print(f"Error: Root path does not exist or is unreachable: {root_path}", file=sys.stderr)
        sys.exit(1)

    print(f"Scanning: {root_path}")
    print(f"Directory keywords: {', '.join(dir_keywords) if dir_keywords else '(any)'}")

    matched_files: List[Tuple[Path, str, str]] = []
    for dirpath, _, filenames in os.walk(root_path):
        for fname in filenames:
            if not fname.lower().endswith(".pdf"):
                continue
            full_path = Path(dirpath) / fname
            rel_path = os.path.relpath(full_path, root_path).replace("\\\\", "/")
            if exclude_pat and matches_glob_list(rel_path, exclude_pat):
                continue
            matched_card = find_matched_directory(rel_path, dir_keywords)
            if require_dir and dir_keywords and not matched_card:
                continue
            if include_pat and not matches_glob_list(rel_path, include_pat):
                continue
            matched_files.append((full_path, rel_path, matched_card or "Credit Card"))

    print(f"Matched {len(matched_files)} PDF statements. Extracting transactions...")

    # Occurrence-indexed dedup so two identical legitimate charges inside the same PDF are both preserved
    seen_keys = set()
    all_rows: List[dict] = []
    statement_records: List[dict] = []
    duplicates = 0

    for idx, (full_path, rel_path, card_name) in enumerate(matched_files, start=1):
        try:
            extracted, stmt_meta = parse_pdf_statement(full_path, rel_path, card_name)
            statement_records.append(stmt_meta)
            print(f"  [{idx}/{len(matched_files)}] {rel_path} ({card_name}) -> {len(extracted)} tx")
            file_counts: Counter = Counter()
            for tx in extracted:
                base_key = (tx["Date"], tx["Amount"], tx["Payee"], tx["Card"])
                file_counts[base_key] += 1
                dedup_key = (*base_key, file_counts[base_key])
                if dedup_key in seen_keys:
                    duplicates += 1
                    continue
                seen_keys.add(dedup_key)
                cat, sub, pat = apply_mapping_rules(tx, rules)
                tx["Category"] = cat
                tx["Subcategory"] = sub
                tx["Overridden"] = "false"
                tx["MatchedPattern"] = pat
                all_rows.append(tx)
        except Exception as exc:
            fallback_yr, _ = infer_statement_period([], rel_path, full_path.name)
            fallback_acct, _ = extract_account_info([], rel_path, card_name)
            statement_records.append({
                "year": fallback_yr,
                "card": card_name,
                "account_name": fallback_acct,
                "account_number": "",
                "folder_account": infer_folder_account(rel_path, card_name),
                "file": rel_path,
            })
            print(f"  [{idx}/{len(matched_files)}] Failed {rel_path}: {exc}", file=sys.stderr)

    all_rows.sort(key=lambda r: r["Date"], reverse=True)

    out_path = Path(args.output)
    fieldnames = [
        "Date",
        "Year",
        "Month",
        "Card",
        "AccountName",
        "AccountNumber",
        "Payee",
        "Amount",
        "Category",
        "Subcategory",
        "Overridden",
        "MatchedPattern",
        "IsPaymentOrCredit",
        "SourceFile",
        "SourcePath",
    ]
    with out_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(all_rows)

    print(
        f"\\nSaved {len(all_rows)} transactions to {out_path.resolve()} ({duplicates} duplicates skipped)."
    )
    print_terminal_summary(all_rows, args.year, args.include_payments, statement_records)


if __name__ == "__main__":
    main()
`;
}
