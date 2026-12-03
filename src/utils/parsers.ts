import Papa from 'papaparse';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { Transaction } from '../types/finance';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const PAYMENT_OR_TRANSFER_KEYWORDS = [
  'PAYMENT - THANK YOU',
  'PAYMENT THANK YOU',
  'PAYMENT FROM',
  'PAYMENT BANK OF',
  'AUTOPAY',
  'AUTO PAY',
  'ONLINE PAYMENT',
  'ELECTRONIC PAYMENT',
  'MOBILE PAYMENT',
  'CREDIT CARD PAYMENT',
  'CARD PAYMENT',
  'CREDIT CARD PMT',
  'PAYMENT RECEIVED',
  'THANK YOU FOR YOUR PAYMENT',
  'PREAUTHORIZED PAYMENT',
  'PRE-AUTHORIZED PAYMENT',
  'PREAUTH PAYMENT',
  'PAIEMENT MERCI',
  'PAIEMENT RECU',
  'ACH PMT',
  'DIRECT DEBIT PAYMENT',
  'BILL PAYMENT',
  'BILL PMT',
  'MB-CREDIT CARD',
  'CREDIT CARD/LOC PAY',
  'LOAN PAYMENT',
  'MORTGAGE PAYMENT',
  'LOC PAYMENT',
  'LINE OF CREDIT PAYMENT',
  'VISA INFINITE CASH BACK',
  'CASH BACK SENT TO',
  'CREDITBALANCEREFUND',
  'CREDIT BALANCE REFUND',
  'CREDIT VOUCHER',
  'STATEMENT CREDIT',
  'REWARD CREDIT',
  'CASH BACK CREDIT',
  'BANK TRANSFER',
  'ACCOUNT TRANSFER',
  'INTERNAL TRANSFER',
  'ONLINE TRANSFER',
  'MOBILE TRANSFER',
  'FUNDS TRANSFER',
  'WIRE TRANSFER',
  'BALANCE TRANSFER',
  'OVERDRAFT TRANSFER',
  'INTERAC E-TRANSFER',
  'E-TRANSFER',
  'ETRANSFER',
  'MB-TRANSFER',
  'SAVINGS TRANSFER',
  'CHECKING TRANSFER',
  'CHEQUING TRANSFER',
  'TFSA TRANSFER',
  'RRSP TRANSFER',
];

const PAYMENT_OR_TRANSFER_PATTERNS = [
  /\b(?:TRANSFER|TFR|XFER|TRF)\s+(?:TO|FROM)\b/i,
  /\b(?:TO|FROM)\s+(?:CHEQ(?:U|I)NG|CHECKING|SAVINGS|LOC|LINE OF CREDIT|TFSA|RRSP|VISA|MASTERCARD|AMEX|CREDIT CARD)\b/i,
  /\bE-?TRF\b/i,
  /\bPAY\s+(?:VISA|MASTERCARD|AMEX|C\/C|CREDIT CARD)\b/i,
];

export function isLikelyPaymentOrTransfer(description: string): boolean {
  const upper = description.toUpperCase();
  if (PAYMENT_OR_TRANSFER_KEYWORDS.some((kw) => upper.includes(kw))) return true;
  return PAYMENT_OR_TRANSFER_PATTERNS.some((rx) => rx.test(description));
}

export function isLikelyPayment(description: string): boolean {
  return isLikelyPaymentOrTransfer(description);
}

export function normalizeMerchantName(raw: string): string {
  let s = raw.toUpperCase().trim();
  // Strip common payment aggregator prefixes
  s = s.replace(
    /^(?:SQ\s*\*|TST\*\s?|PAYPAL\s*\*|SP\s*\*|SP\s+|PP\*|STRIPE\*|CLOVER\*|NBX\*|IN\s*\*|LS\s+)\s*/i,
    ''
  );
  // Normalize high-fragmentation merchant/subscription platforms with unique order or booking codes
  if (/^(?:AMZN\s*MKTP|AMZNMKTP|AMAZON\.COM|AMAZON\s+MKTPL|AMAZON\.CA|AMAZON\b)/.test(s)) {
    return 'AMAZON';
  }
  if (s.startsWith('AIRBNB')) return 'AIRBNB';
  if (s.startsWith('SPOTIFY')) return 'SPOTIFY';
  if (s.startsWith('NETFLIX')) return 'NETFLIX';
  if (s.startsWith('APPLE.COM/BILL') || s.startsWith('APPLE.COM ')) return 'APPLE.COM/BILL';
  if (s.includes('COSTCOWHOLESALE') || s.includes('COSTCO WHOLESALE')) return 'COSTCO WHOLESALE';
  if (s.includes('COSTCO GAS') || s.includes('COSTCOGAS')) return 'COSTCO GAS';
  if (/^(?:WAL-?MART|WAL\s+MART|WAL\*MART|WM\s+SUPERCENTER|WALMART\b)/.test(s)) {
    return 'WALMART';
  }
  // Strip trailing store numbers (#1234, STORE 0123), phone numbers, currency suffixes, and trailing state/auth codes
  s = s.replace(/#\s*\d+[A-Z0-9-]*/g, ' ');
  s = s.replace(/\bSTORE\s*\d+\b/g, ' ');
  s = s.replace(/\d{3}[-.]?\d{3}[-.]?\d{4}(?:[A-Z]{2})?/g, ' ');
  s = s.replace(/\b\d+\.\d{2}\s+(?:USD|EUR|GBP|CAD)\b/g, ' ');
  s = s.replace(/\b\d{5}(?:-\d{4})?\b/g, ' ');
  // Strip long numeric transaction/reference codes (6+ digits)
  s = s.replace(/\b[A-Z0-9]*\d{6,}[A-Z0-9]*\b/g, ' ');
  s = s.replace(/\s+\d{4}$/, '');
  // Strip trailing 2-letter province/state code
  s = s.replace(/\s+[A-Z]{2}$/, '');
  s = s.replace(/\s+\d{4}$/, '');
  // Collapse whitespace and punctuation edges
  s = s.replace(/[^A-Z0-9&'/. -]/g, ' ').replace(/\s+/g, ' ').trim();
  return s || raw.toUpperCase().trim();
}

function makeTxId(date: string, amount: number, desc: string, index: number): string {
  const slug = desc.replace(/[^A-Za-z0-9]/g, '').slice(0, 14);
  return `tx_${date}_${amount.toFixed(2)}_${slug}_${index}`;
}

export function inferCardNameFromPath(
  relativePath: string,
  fileName: string,
  directoryKeywords: string[] = ['VISA', 'Mastercard', 'American Express']
): string {
  const normalizedPath = relativePath.replace(/\\/g, '/');
  const parts = normalizedPath.split('/').filter(Boolean);
  const dirOnly = parts.length > 1 ? parts.slice(0, -1).join('/') : '';

  // Check configured directory keywords first (e.g. VISA, Mastercard, American Express, etc.)
  for (const kw of directoryKeywords) {
    const trimmed = kw.trim();
    if (trimmed && dirOnly.toUpperCase().includes(trimmed.toUpperCase())) {
      return trimmed;
    }
  }

  const upper = `${relativePath}/${fileName}`.toUpperCase();
  if (upper.includes('AMERICAN EXPRESS') || upper.includes('AMEX')) return 'American Express';
  if (upper.includes('MASTERCARD')) return 'Mastercard';
  if (upper.includes('VISA')) return 'VISA';
  if (upper.includes('SAPPHIRE')) return 'Chase Sapphire';
  if (upper.includes('CHASE')) return 'Chase';
  if (upper.includes('CITI')) return 'Citi';
  if (upper.includes('CAPITAL ONE') || upper.includes('CAPONE') || upper.includes('VENTURE')) {
    return 'Capital One';
  }
  if (upper.includes('DISCOVER')) return 'Discover';
  if (upper.includes('BOFA') || upper.includes('BANK OF AMERICA')) return 'Bank of America';
  if (upper.includes('WELLS')) return 'Wells Fargo';
  if (upper.includes('BARCLAY')) return 'Barclays';
  if (upper.includes('APPLE')) return 'Apple Card';
  const folder = parts[0];
  return folder && !/^\d{4}$/.test(folder) ? folder : 'Credit Card';
}

function parseFlexibleDate(
  raw: string,
  fallbackYear?: number,
  closingMonth?: number
): { iso: string; year: number; month: number } | null {
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year,
        month,
      };
    }
  }

  // MM/DD/YYYY or MM-DD-YYYY or MM/DD/YY
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (m) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) {
      year += year >= 70 ? 1900 : 2000;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year,
        month,
      };
    }
  }

  // MM/DD without year (common in credit card PDFs)
  m = s.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (m && fallbackYear) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      // Handle Dec transactions on a Jan closing statement
      let year = fallbackYear;
      if (closingMonth && closingMonth <= 2 && month >= 11) {
        year = fallbackYear - 1;
      }
      return {
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year,
        month,
      };
    }
  }

  // Month name: "Jan 14, 2021" or "Jan 14" or "14 Jan 2021" or "14 Jan"
  const months: Record<string, number> = {
    JAN: 1, JANUARY: 1, FEB: 2, FEBRUARY: 2, MAR: 3, MARCH: 3,
    APR: 4, APRIL: 4, MAY: 5, JUN: 6, JUNE: 6, JUL: 7, JULY: 7,
    AUG: 8, AUGUST: 8, SEP: 9, SEPT: 9, SEPTEMBER: 9,
    OCT: 10, OCTOBER: 10, NOV: 11, NOVEMBER: 11, DEC: 12, DECEMBER: 12,
  };
  m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2})(?:,\s*(\d{2,4})|\s+((?:19|20)\d{2}))?$/);
  if (m) {
    const month = months[m[1].toUpperCase()];
    const day = Number(m[2]);
    const yrStr = m[3] || m[4];
    let year = yrStr ? Number(yrStr) : fallbackYear;
    if (year && year < 100) year += year >= 70 ? 1900 : 2000;
    if (month && year && day >= 1 && day <= 31) {
      if (!yrStr && closingMonth && closingMonth <= 2 && month >= 11) {
        year -= 1;
      }
      return {
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year,
        month,
      };
    }
  }

  m = s.match(/^(\d{1,2})[-\s]+([A-Za-z]{3,9})(?:[-\s]+((?:19|20)\d{2}))?$/);
  if (m) {
    const day = Number(m[1]);
    const month = months[m[2].toUpperCase()];
    let year = m[3] ? Number(m[3]) : fallbackYear;
    if (month && year && day >= 1 && day <= 31) {
      if (!m[3] && closingMonth && closingMonth <= 2 && month >= 11) {
        year -= 1;
      }
      return {
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year,
        month,
      };
    }
  }

  return null;
}

function parseAmountNumber(raw: string): number | null {
  if (!raw) return null;
  let s = raw.trim();
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith('CR') || s.endsWith('cr')) {
    negative = true;
    s = s.slice(0, -2);
  }
  if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1);
  }
  s = s.replace(/[$,\s]/g, '');
  if (!s) return null;
  const val = Number(s);
  if (Number.isNaN(val)) return null;
  return negative ? -Math.abs(val) : val;
}

export async function parseCsvStatement(
  text: string,
  fileName: string,
  relativePath: string,
  invertCsvSigns = false
): Promise<Transaction[]> {
  const cleanedText = text.replace(/^\uFEFF/, '');
  const result = Papa.parse<Record<string, string>>(cleanedText, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
  });

  if (!result.data || result.data.length === 0) {
    return [];
  }

  const headers = result.meta.fields || Object.keys(result.data[0]);
  const findCol = (candidates: string[], exclude: Set<string> = new Set()) =>
    headers.find(
      (h) => !exclude.has(h) && candidates.some((c) => h.toLowerCase() === c.toLowerCase())
    ) ||
    headers.find(
      (h) => !exclude.has(h) && candidates.some((c) => h.toLowerCase().includes(c.toLowerCase()))
    );

  const booleanCols = new Set(headers.filter((h) => /^is[A-Z_]/i.test(h)));
  const paymentFlagCol = findCol(['IsPaymentOrCredit', 'IsPayment', 'Excluded']);
  if (paymentFlagCol) booleanCols.add(paymentFlagCol);
  const includedFlagCol = !paymentFlagCol ? findCol(['Included', 'Include']) : undefined;
  if (includedFlagCol) booleanCols.add(includedFlagCol);
  const overriddenCol = findCol(['Overridden', 'IsOverridden', 'Is Overridden']);
  if (overriddenCol) booleanCols.add(overriddenCol);

  const dateCol = findCol(
    ['Transaction Date', 'Trans. Date', 'Trans Date', 'Date', 'Post Date', 'Posted Date'],
    booleanCols
  );
  const postDateCol = findCol(['Post Date', 'Posted Date'], booleanCols);
  const descCol = findCol(
    ['Payee', 'Description', 'Merchant', 'Original Description', 'Memo', 'Name'],
    booleanCols
  );
  const amountCol = findCol(['Amount', 'Transaction Amount'], booleanCols);
  const debitCol = findCol(['Debit', 'Debits', 'Charges', 'Withdrawal'], booleanCols);
  const creditCol = findCol(['Credit', 'Credits', 'Payment'], booleanCols);
  const cardCol = findCol(['Card', 'Account', 'Card Number', 'Account Name', 'Member Name'], booleanCols);
  const accountNameCol = findCol(['AccountName', 'Account Name'], booleanCols);
  const accountNumberCol = findCol(['AccountNumber', 'Account Number', 'Account #'], booleanCols);
  const typeCol = findCol(['Type', 'Transaction Type'], booleanCols);
  const categoryCol = findCol(['Category'], booleanCols);
  const subcategoryCol = findCol(['Subcategory'], booleanCols);
  const mappingSourceCol = findCol(['MappingSource', 'Mapping Source'], booleanCols);
  const sourceFileCol = findCol(['SourceFile', 'Source File'], booleanCols);
  const sourcePathCol = findCol(['SourcePath', 'Source Path'], booleanCols);

  if (!dateCol || !descCol || (!amountCol && !debitCol && !creditCol)) {
    throw new Error(
      `Unrecognized CSV columns in ${fileName}. Found: ${headers.join(', ')}`
    );
  }

  // Detect bank sign convention automatically if majority of non-payment rows are negative (e.g. Chase CSV)
  // Skip auto-inversion when CSV already includes our explicit IsPaymentOrCredit / Category schema
  const isStructuredExport = Boolean(categoryCol && (sourcePathCol || paymentFlagCol));
  const rawSamples = result.data.slice(0, 30);
  let negCount = 0;
  let posCount = 0;
  if (amountCol && !isStructuredExport) {
    for (const row of rawSamples) {
      const desc = row[descCol] || '';
      if (isLikelyPayment(desc)) continue;
      const amt = parseAmountNumber(row[amountCol] || '');
      if (amt !== null) {
        if (amt < 0) negCount++;
        else if (amt > 0) posCount++;
      }
    }
  }
  const autoInvertNegativeCharges = Boolean(amountCol && !isStructuredExport && negCount > posCount);

  const defaultCard = inferCardNameFromPath(relativePath, fileName);
  const transactions: Transaction[] = [];

  result.data.forEach((row, idx) => {
    const rawDate = row[dateCol] || '';
    const parsedDate = parseFlexibleDate(rawDate);
    if (!parsedDate) return;

    const description = (row[descCol] || '').trim();
    if (!description) return;

    let amount: number | null = null;
    if (!isStructuredExport && (debitCol || creditCol)) {
      const debit = debitCol ? parseAmountNumber(row[debitCol] || '') : null;
      const credit = creditCol ? parseAmountNumber(row[creditCol] || '') : null;
      if (debit && debit !== 0) amount = Math.abs(debit);
      else if (credit && credit !== 0) amount = -Math.abs(credit);
    }
    if (amount === null && amountCol) {
      amount = parseAmountNumber(row[amountCol] || '');
      if (amount !== null) {
        if (autoInvertNegativeCharges) amount = -amount;
        if (invertCsvSigns) amount = -amount;
      }
    }

    if (amount === null || amount === 0) return;

    const typeVal = typeCol ? (row[typeCol] || '').toUpperCase() : '';
    const explicitPaymentFlag = paymentFlagCol
      ? ['true', '1', 'yes'].includes((row[paymentFlagCol] || '').trim().toLowerCase())
      : includedFlagCol
      ? !['true', '1', 'yes'].includes((row[includedFlagCol] || '').trim().toLowerCase())
      : null;

    const isPayment =
      explicitPaymentFlag !== null
        ? explicitPaymentFlag
        : isLikelyPaymentOrTransfer(description) ||
          typeVal.includes('PAYMENT') ||
          typeVal.includes('TRANSFER');

    const cardName = (cardCol && row[cardCol]?.trim()) || defaultCard;
    const accountName = accountNameCol ? row[accountNameCol]?.trim() || undefined : undefined;
    const accountNumber = accountNumberCol ? row[accountNumberCol]?.trim() || undefined : undefined;
    const postDateParsed = postDateCol ? parseFlexibleDate(row[postDateCol] || '') : null;
    const rawCat = categoryCol ? (row[categoryCol] || '').trim() : '';
    const rawSub = subcategoryCol ? (row[subcategoryCol] || '').trim() : '';
    const rawOverridden = overriddenCol ? (row[overriddenCol] || '').trim().toLowerCase() : '';
    const rawMapSrc = mappingSourceCol ? (row[mappingSourceCol] || '').trim().toLowerCase() : '';
    const hasAssignedCategory = Boolean(rawCat && rawCat.toLowerCase() !== 'unknown');
    const shouldPersistManual = overriddenCol
      ? ['true', '1', 'yes'].includes(rawOverridden)
      : mappingSourceCol
      ? rawMapSrc === 'manual' && hasAssignedCategory
      : hasAssignedCategory;

    transactions.push({
      id: makeTxId(parsedDate.iso, amount, description, idx),
      date: parsedDate.iso,
      year: parsedDate.year,
      month: parsedDate.month,
      postDate: postDateParsed?.iso,
      description,
      amount,
      isPaymentOrCredit: isPayment,
      cardName,
      accountName,
      accountNumber,
      sourceFile: (sourceFileCol && row[sourceFileCol]?.trim()) || fileName,
      sourcePath: (sourcePathCol && row[sourcePathCol]?.trim()) || relativePath,
      manualCategory: shouldPersistManual ? rawCat || 'Unknown' : undefined,
      manualSubcategory: shouldPersistManual
        ? rawSub || (rawCat && rawCat.toLowerCase() !== 'unknown' ? 'General' : 'Unknown')
        : undefined,
    });
  });

  return transactions;
}

export async function parsePdfStatement(
  buffer: ArrayBuffer,
  fileName: string,
  relativePath: string,
  directoryKeywords: string[] = ['VISA', 'Mastercard', 'American Express']
): Promise<Transaction[]> {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const allLines: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    // Group text items by Y coordinate (rounded within 2.5pt) to reconstruct table rows
    const rowBuckets: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];

    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const x = item.transform[4];
      const y = item.transform[5];
      let bucket = rowBuckets.find((b) => Math.abs(b.y - y) <= 2.5);
      if (!bucket) {
        bucket = { y, items: [] };
        rowBuckets.push(bucket);
      }
      bucket.items.push({ x, str: item.str });
    }

    rowBuckets.sort((a, b) => b.y - a.y);
    for (const bucket of rowBuckets) {
      bucket.items.sort((a, b) => a.x - b.x);
      const line = bucket.items
        .map((it) => it.str.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (line) allLines.push(line);
    }
  }

  // Infer statement year and closing month from PDF text or filename
  let inferredYear: number | undefined;
  let closingMonth: number | undefined;

  const monthLookup: Record<string, number> = {
    JAN: 1, JANUARY: 1, FEB: 2, FEBRUARY: 2, MAR: 3, MARCH: 3,
    APR: 4, APRIL: 4, MAY: 5, JUN: 6, JUNE: 6, JUL: 7, JULY: 7,
    AUG: 8, AUGUST: 8, SEP: 9, SEPT: 9, SEPTEMBER: 9,
    OCT: 10, OCTOBER: 10, NOV: 11, NOVEMBER: 11, DEC: 12, DECEMBER: 12,
  };

  const joinedHeader = allLines.slice(0, 75).join('\n');
  const closingMatch =
    joinedHeader.match(
      /(?:Closing Date|Statement Date|Payment Due Date|Opening\/Closing Date|Billing Period)[^\d]*(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i
    ) ||
    joinedHeader.match(/(?:Statement Period|Billing Cycle)[^\n]*?(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/i);

  if (closingMatch) {
    closingMonth = Number(closingMatch[1]);
    let yr = Number(closingMatch[3]);
    if (yr < 100) yr += yr >= 70 ? 1900 : 2000;
    if (yr >= 1995 && yr <= 2035) inferredYear = yr;
  }

  if (!inferredYear) {
    const monthClosing = joinedHeader.match(
      /(?:(?:Statement Date|Closing Date|Billing Date)[:\s]+|Statement Period[^\n]*?(?:[-–—]|\bto\b)[:\s]*)([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s*(\d{4})/i
    );
    if (monthClosing) {
      closingMonth = monthLookup[monthClosing[1].toUpperCase()];
      const yr = Number(monthClosing[3]);
      if (yr >= 1995 && yr <= 2035) inferredYear = yr;
    }
  }

  if (!inferredYear) {
    const fileYearMatch = `${relativePath}/${fileName}`.match(/\b(199\d|20[0-3]\d)\b/);
    if (fileYearMatch) inferredYear = Number(fileYearMatch[1]);
  }
  if (!inferredYear) {
    const anyYearMatch = joinedHeader.match(/\b(199\d|20[0-3]\d)\b/);
    if (anyYearMatch) inferredYear = Number(anyYearMatch[1]);
  }
  if (!inferredYear) {
    inferredYear = new Date().getFullYear();
  }
  if (!closingMonth) {
    const fm = fileName.match(/(?:199\d|20[0-3]\d)[-_.](0?[1-9]|1[0-2])\b/);
    if (fm) closingMonth = Number(fm[1]);
  }

  const cardName = inferCardNameFromPath(relativePath, fileName, directoryKeywords);

  // Extract account number & account product name from Page 1 header lines
  const page1Lines = allLines.slice(0, 65);
  const fullHeaderText = allLines.slice(0, 85).join('\n');
  const normalizeAccountNumber = (raw: string): string => {
    const cleaned = raw.replace(/\s+/g, ' ').replace(/^[:\-\s]+|[:\-\s]+$/g, '');
    if (!cleaned) return '';
    const compact = cleaned.replace(/[\s-]+/g, '');
    if (/^\d{15,16}$/.test(compact)) {
      return compact.length === 16
        ? `${compact.slice(0, 4)} XXXX XXXX ${compact.slice(-4)}`
        : `${compact.slice(0, 4)} XXXXXX ${compact.slice(-4)}`;
    }
    return cleaned;
  };

  let accountNumber = '';
  const numMatch = fullHeaderText.match(
    /(?:Account\s*(?:#|No\.?|Number)|Card\s*(?:#|No\.?|Number)|Acct\s*(?:#|No\.?))[:\s]+([0-9Xx*\s-]{3,25}\d{3,4})\b/i
  );
  if (numMatch) {
    accountNumber = normalizeAccountNumber(numMatch[1]);
  } else {
    const endingMatch = fullHeaderText.match(
      /(?:Account|Card)\s+(?:Number\s+)?ending\s+(?:in\s+)?(\d{4})\b/i
    );
    if (endingMatch) {
      accountNumber = `XXXX ${endingMatch[1]}`;
    } else {
      const cardPat = fullHeaderText.match(
        /\b((?:4\d{3}|5[1-5]\d{2}|3[47]\d{2}|6\d{3})(?:[\s-]*[0-9Xx*]{3,4}){2,4}[\s-]*\d{3,4})\b/
      );
      if (cardPat) accountNumber = normalizeAccountNumber(cardPat[1]);
    }
  }

  let accountName = '';
  const bannerRx =
    /^([A-Za-z0-9&'/.\-\s]{6,58}?(?:Card|Visa(?:\s+Infinite(?:\s+Privilege)?)?|Mastercard|World\s+Elite|American Express|Amex))$/i;
  const brandKwRx =
    /(?:Scotia|Momentum|Triangle|Canadian Tire|TD|RBC|BMO|CIBC|Tangerine|MBNA|PC\s*Financial|Rogers|Costco|Chase|Capital\s*One|American\s*Express|Amex|Citi|Discover|Wells\s*Fargo|Barclays|Apple)/i;
  const noisePhraseRx =
    /(?:DUE AND OWING|PROVINCE OF RESIDENCE|PURCHASES\s*-\s*CARD|CREDIT CARD PAYMENTS|MINIMUM PAYMENT|ACCOUNT AGREEMENT|CASH BACK SUMMARY|SEE PAGE|DETAILS OF YOUR|INFORMATION ABOUT)/i;

  const cleanBanner = (text: string) =>
    text
      .replace(/[®™*]+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^Your\s+/i, '')
      .replace(/\s+Statement$/i, '')
      .trim();

  const bannerCandidates: string[] = [];
  for (let i = 0; i < page1Lines.length; i++) {
    const c1 = cleanBanner(page1Lines[i]);
    if (c1) bannerCandidates.push(c1);
    if (i + 1 < page1Lines.length) {
      const c2 = cleanBanner(`${page1Lines[i]} ${page1Lines[i + 1]}`);
      if (c2) bannerCandidates.push(c2);
    }
  }

  for (const cand of bannerCandidates) {
    if (cand.length > 60 || cand.length < 8 || !cand.includes(' ')) continue;
    if (/^(FOR |IF |TO |THIS |WHEN |SEE |PLEASE |YOUR |ON YOUR |BASED ON |INFORMATION )/i.test(cand)) {
      continue;
    }
    if (noisePhraseRx.test(cand)) continue;
    if (bannerRx.test(cand) && brandKwRx.test(cand)) {
      accountName = cand;
      break;
    }
  }
  if (!accountName) {
    const parts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
    accountName = parts.length >= 2 ? parts[parts.length - 2] : cardName;
  }

  const transactions: Transaction[] = [];
  let inPaymentsSection = false;
  let inItemizedDetail = false;
  let pendingTx: { rawDate: string; rawPostDate?: string; desc: string } | null = null;

  const dateTok =
    '(?:\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}(?:[-/]\\d{2,4})?|[A-Za-z]{3,9}\\.?\\s+\\d{1,2}(?:,\\s*\\d{2,4}|\\s+(?:19|20)\\d{2})?|\\d{1,2}[-\\s]+[A-Za-z]{3,9}\\.?(?:[-\\s]+(?:19|20)\\d{2})?)';
  const amtTok =
    '(-?\\$?-?\\d{1,3}(?:,\\d{3})*\\.\\d{2}(?:\\s*-|\\s*CR)?|\\(\\$?\\d{1,3}(?:,\\d{3})*\\.\\d{2}\\))';

  const txLineRegex = new RegExp(
    `^(?:[^A-Za-z0-9\\s]{1,4}\\s*)?(?:\\d{3,4}\\s+)?(${dateTok})\\*?\\s+(?:(${dateTok})\\*?\\s+)?(.+?)\\s+${amtTok}$`,
    'i'
  );
  const txStartOnlyRegex = new RegExp(
    `^(?:[^A-Za-z0-9\\s]{1,4}\\s*)?(?:\\d{3,4}\\s+)?(${dateTok})\\*?\\s+(?:(${dateTok})\\*?\\s+)?(.+)$`,
    'i'
  );
  const trailingAmtRegex = new RegExp(`^(?:(.+?)\\s+)?${amtTok}$`, 'i');

  const recordTx = (rawDate: string, desc: string, rawAmt: string, idx: number, rawPostDate?: string) => {
    const parsedDate = parseFlexibleDate(rawDate.replace(/\./g, ''), inferredYear, closingMonth);
    if (!parsedDate) return;

    const amount = parseAmountNumber(rawAmt);
    if (amount === null || amount === 0) return;

    const cleanDesc = desc.replace(/\s+/g, ' ').trim();
    if (cleanDesc.length < 2) return;
    if (
      /^(PREVIOUS BALANCE|NEW BALANCE|OPENING BALANCE|CLOSING BALANCE|STATEMENT BALANCE|MINIMUM PAYMENT|CREDIT LIMIT|AVAILABLE CREDIT)/i.test(
        cleanDesc
      )
    ) {
      return;
    }

    const isPayment = inPaymentsSection || isLikelyPaymentOrTransfer(cleanDesc);
    const postParsed = rawPostDate
      ? parseFlexibleDate(rawPostDate.replace(/\./g, ''), inferredYear, closingMonth)
      : null;

    transactions.push({
      id: makeTxId(parsedDate.iso, amount, cleanDesc, idx),
      date: parsedDate.iso,
      year: parsedDate.year,
      month: parsedDate.month,
      postDate: postParsed?.iso,
      description: cleanDesc,
      amount,
      isPaymentOrCredit: isPayment,
      cardName,
      accountName: accountName || undefined,
      accountNumber: accountNumber || undefined,
      sourceFile: fileName,
      sourcePath: relativePath,
    });
  };

  allLines.forEach((line, idx) => {
    const upper = line.toUpperCase();
    if (
      upper.includes('DETAILS OF YOUR CANADIAN TIRE') ||
      upper.includes("DETAILS OF YOUR MARK'S") ||
      upper.includes("DETAILS OF YOUR L'ÉQUIPEUR") ||
      upper.includes('THE TOTAL OF EACH TRANSACTION IS INCLUDED IN THE PURCHASES SECTION') ||
      upper.includes('OTHER DETAILS ABOUT YOUR ACCOUNT')
    ) {
      inItemizedDetail = true;
      pendingTx = null;
      return;
    }

    if (inItemizedDetail) {
      if (
        upper.includes('TRANSACTIONS - CONTINUED') ||
        upper.includes('TRANSACTIONS SINCE YOUR LAST STATEMENT') ||
        upper.includes('PURCHASES - CARD #')
      ) {
        inItemizedDetail = false;
        inPaymentsSection = false;
      } else {
        return;
      }
    }

    if (upper === 'PAYMENTS' || upper === 'PAYMENTS RECEIVED' || upper === 'CREDIT CARD PAYMENTS' || upper === 'PAIEMENTS') {
      inPaymentsSection = true;
      pendingTx = null;
      return;
    }
    if (
      upper.includes('PAYMENTS AND OTHER CREDITS') ||
      upper.includes('PAYMENTS & CREDITS') ||
      upper.includes('RETURNS AND OTHER CREDITS')
    ) {
      // Mixed payments + merchant refunds section: classify each row by description
      inPaymentsSection = false;
      pendingTx = null;
      return;
    }
    if (
      upper.includes('PURCHASES') ||
      upper.includes('NEW CHARGES') ||
      upper.includes('STANDARD PURCHASES') ||
      upper.includes('FEES CHARGED') ||
      upper.includes('INTEREST CHARGED') ||
      upper.includes('TRANSACTIONS SINCE YOUR LAST STATEMENT') ||
      upper.includes('TRANSACTIONS - CONTINUED')
    ) {
      if (!upper.includes('PURCHASES/CHARGES')) inPaymentsSection = false;
      pendingTx = null;
      return;
    }

    if (
      /^(TOTAL|SUB-TOTAL|SUBTOTAL|PREVIOUS BALANCE|NEW BALANCE|MINIMUM PAYMENT|TOTAL MINIMUM PAYMENT|CURRENT MINIMUM|ACCOUNT BALANCE|CREDIT LIMIT|AVAILABLE CREDIT|PAYMENTS\/CREDITS|PURCHASES\/CHARGES|ESTIMATE OF THE TIME|4% CASH BACK|2% CASH BACK|1% CASH BACK)/i.test(
        upper
      ) ||
      /\d+(?:\.\d+)?%\s*CASH\s*BACK/i.test(upper) ||
      upper.includes('CASH BACK* =')
    ) {
      pendingTx = null;
      return;
    }

    const match = line.match(txLineRegex);
    if (match) {
      pendingTx = null;
      recordTx(match[1], match[3], match[4], idx, match[2]);
      return;
    }

    if (pendingTx) {
      const amtMatch = line.match(trailingAmtRegex);
      if (amtMatch && !txStartOnlyRegex.test(line)) {
        const extra = amtMatch[1] || '';
        recordTx(pendingTx.rawDate, `${pendingTx.desc} ${extra}`, amtMatch[2], idx, pendingTx.rawPostDate);
        pendingTx = null;
        return;
      } else if (!txStartOnlyRegex.test(line) && pendingTx.desc.length < 160) {
        pendingTx.desc = `${pendingTx.desc} ${line}`.trim();
        return;
      } else {
        pendingTx = null;
      }
    }

    const startMatch = line.match(txStartOnlyRegex);
    if (startMatch && parseFlexibleDate(startMatch[1].replace(/\./g, ''), inferredYear, closingMonth)) {
      pendingTx = {
        rawDate: startMatch[1],
        rawPostDate: startMatch[2],
        desc: startMatch[3],
      };
    }
  });

  return transactions;
}

export function parseOfxStatement(
  text: string,
  fileName: string,
  relativePath: string
): Transaction[] {
  const cardName = inferCardNameFromPath(relativePath, fileName);
  const transactions: Transaction[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);

  blocks.forEach((block, idx) => {
    const getTag = (tag: string) => {
      const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i'));
      return m ? m[1].trim() : '';
    };

    const trnType = getTag('TRNTYPE').toUpperCase();
    const dtRaw = getTag('DTPOSTED');
    const amtRaw = getTag('TRNAMT');
    const name = getTag('NAME') || getTag('MEMO');
    const memo = getTag('MEMO');
    const fitid = getTag('FITID');

    if (!dtRaw || !amtRaw || !name) return;

    const year = Number(dtRaw.slice(0, 4));
    const month = Number(dtRaw.slice(4, 6));
    const day = Number(dtRaw.slice(6, 8));
    if (!year || !month || !day) return;
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    const rawNum = parseAmountNumber(amtRaw);
    if (rawNum === null || rawNum === 0) return;
    // OFX credit card charges are typically negative TRNAMT
    const amount = -rawNum;
    const description = memo && memo !== name ? `${name} ${memo}` : name;

    transactions.push({
      id: fitid || makeTxId(iso, amount, description, idx),
      date: iso,
      year,
      month,
      description,
      amount,
      isPaymentOrCredit:
        isLikelyPaymentOrTransfer(description) || trnType === 'XFER' || trnType === 'PAYMENT',
      cardName,
      sourceFile: fileName,
      sourcePath: relativePath,
      referenceId: fitid || undefined,
    });
  });

  return transactions;
}

function compactDescKey(desc: string): string {
  return desc.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function deduplicateTransactions(
  existing: Transaction[],
  incoming: Transaction[]
): { merged: Transaction[]; addedCount: number; duplicateCount: number } {
  const seen = new Set<string>();
  const baseKeyOf = (t: Transaction) =>
    `${t.date}|${t.amount.toFixed(2)}|${compactDescKey(t.description)}`;

  // Track occurrences per (sourcePath, baseKey) within existing so legitimate identical
  // charges inside a single statement keep distinct indices (1, 2, ...), while cross-source
  // or cross-run imports share occ=1 and get deduplicated cleanly.
  const existingBySourceCounts = new Map<string, Map<string, number>>();
  for (const tx of existing) {
    const src = tx.sourcePath || tx.sourceFile || 'existing';
    let fileMap = existingBySourceCounts.get(src);
    if (!fileMap) {
      fileMap = new Map<string, number>();
      existingBySourceCounts.set(src, fileMap);
    }
    const base = baseKeyOf(tx);
    const occ = (fileMap.get(base) || 0) + 1;
    fileMap.set(base, occ);
    seen.add(`${base}|${occ}`);
  }

  // Group incoming by sourcePath so identical charges inside one statement never dedup each other
  const bySourceCounts = new Map<string, Map<string, number>>();
  const merged = [...existing];
  let addedCount = 0;
  let duplicateCount = 0;

  for (const tx of incoming) {
    const src = tx.sourcePath || tx.sourceFile || 'upload';
    let fileMap = bySourceCounts.get(src);
    if (!fileMap) {
      fileMap = new Map<string, number>();
      bySourceCounts.set(src, fileMap);
    }
    const base = baseKeyOf(tx);
    const occ = (fileMap.get(base) || 0) + 1;
    fileMap.set(base, occ);

    const key = `${base}|${occ}`;
    if (seen.has(key)) {
      duplicateCount++;
    } else {
      seen.add(key);
      merged.push(tx);
      addedCount++;
    }
  }

  merged.sort((a, b) => b.date.localeCompare(a.date));
  return { merged, addedCount, duplicateCount };
}

/**
 * Cleans duplicates out of an already-loaded transaction archive (for example when
 * Python CLI transactions.csv and desktop PDF scans were both imported into the same list).
 * Preserves legitimate identical charges from the exact same file & raw description,
 * while collapsing cross-file or spacing-variant duplicates (preferring spaced descriptions
 * and manually categorized entries).
 */
export function deduplicateExistingArchive(
  transactions: Transaction[]
): { cleaned: Transaction[]; removedCount: number } {
  const baseKeyOf = (t: Transaction) =>
    `${t.date}|${t.amount.toFixed(2)}|${compactDescKey(t.description)}`;

  const groups = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    const k = baseKeyOf(tx);
    const list = groups.get(k);
    if (list) list.push(tx);
    else groups.set(k, [tx]);
  }

  const cleaned: Transaction[] = [];
  let removedCount = 0;

  for (const list of groups.values()) {
    if (list.length === 1) {
      cleaned.push(list[0]);
      continue;
    }

    // Group by (sourcePath, normalized spacing description): two identical rows inside
    // one single statement with identical raw text are treated as genuine separate charges.
    // Rows differing in sourcePath OR raw spacing (e.g. "MississaugaON" vs "Mississauga ON")
    // represent duplicate extractions of the same underlying transaction.
    const byVariant = new Map<string, Transaction[]>();
    for (const tx of list) {
      const variantKey = `${tx.sourcePath || tx.sourceFile || ''}|||${tx.description.trim().toUpperCase()}`;
      const bucket = byVariant.get(variantKey);
      if (bucket) bucket.push(tx);
      else byVariant.set(variantKey, [tx]);
    }

    const variants = Array.from(byVariant.values());
    if (variants.length === 1) {
      // All entries share the exact same sourcePath and exact raw description -> genuine repeat charges
      cleaned.push(...variants[0]);
      continue;
    }

    // Multiple extraction variants exist for this (date, amount, compactDesc):
    // Keep the best variant (prefer manualCategory, then more spaces in description)
    // up to the max occurrence count found in any single variant.
    const maxCount = Math.max(...variants.map((v) => v.length));
    variants.sort((a, b) => {
      const aManual = a.some((t) => Boolean(t.manualCategory)) ? 1 : 0;
      const bManual = b.some((t) => Boolean(t.manualCategory)) ? 1 : 0;
      if (bManual !== aManual) return bManual - aManual;
      const aSpaces = (a[0].description.match(/\s/g) || []).length;
      const bSpaces = (b[0].description.match(/\s/g) || []).length;
      return bSpaces - aSpaces;
    });

    const chosen = variants[0].slice(0, maxCount);
    cleaned.push(...chosen);
    removedCount += list.length - chosen.length;
  }

  cleaned.sort((a, b) => b.date.localeCompare(a.date));
  return { cleaned, removedCount };
}
