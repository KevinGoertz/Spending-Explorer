import { describe, expect, it } from 'vitest';
import { Transaction } from '../types/finance';
import {
  deduplicateExistingArchive,
  deduplicateTransactions,
  inferCardNameFromPath,
  isLikelyPaymentOrTransfer,
  normalizeMerchantName,
  parseCsvStatement,
  parseOfxStatement,
} from './parsers';

describe('isLikelyPaymentOrTransfer', () => {
  it('flags credit card bill payments and bank transfers', () => {
    expect(isLikelyPaymentOrTransfer('PAYMENT - THANK YOU')).toBe(true);
    expect(isLikelyPaymentOrTransfer('ONLINE PAYMENT THANK YOU')).toBe(true);
    expect(isLikelyPaymentOrTransfer('INTERAC E-TRANSFER SENT')).toBe(true);
    expect(isLikelyPaymentOrTransfer('TRANSFER TO SAVINGS ACCOUNT')).toBe(true);
    expect(isLikelyPaymentOrTransfer('MB-CREDIT CARD PAYMENT')).toBe(true);
  });

  it('does not flag genuine merchant purchases or refunds', () => {
    expect(isLikelyPaymentOrTransfer('AMAZON.COM REFUND')).toBe(false);
    expect(isLikelyPaymentOrTransfer('TRADER JOES #142 SEATTLE WA')).toBe(false);
    expect(isLikelyPaymentOrTransfer('COSTCO WHSE RETURN')).toBe(false);
  });
});

describe('normalizeMerchantName & inferCardNameFromPath', () => {
  it('strips processor prefixes and normalizes high-fragmentation merchants', () => {
    expect(normalizeMerchantName('PAYPAL *AMZN MKTP US*2K8X91')).toBe('AMAZON');
    expect(normalizeMerchantName('COSTCO WHOLESALE #0012')).toBe('COSTCO WHOLESALE');
    expect(normalizeMerchantName('SQ *BLUE BOTTLE COFFEE')).toBe('BLUE BOTTLE COFFEE');
  });

  it('infers card name from directory keywords or filename', () => {
    expect(inferCardNameFromPath('Mastercard/2025/stmt.pdf', 'stmt.pdf')).toBe('Mastercard');
    expect(inferCardNameFromPath('Statements/chase_sapphire_2025.csv', 'chase_sapphire_2025.csv')).toBe(
      'Chase Sapphire'
    );
  });
});

describe('parseCsvStatement', () => {
  it('parses standard credit card CSV with positive charges and refunds', async () => {
    const csv = [
      'Date,Description,Amount',
      '2025-04-01,TRADER JOES #142,45.25',
      '2025-04-03,TRADER JOES RETURN,-12.00',
      '2025-04-05,PAYMENT - THANK YOU,-250.00',
    ].join('\n');

    const txs = await parseCsvStatement(csv, 'visa.csv', 'VISA/2025/visa.csv');
    expect(txs).toHaveLength(3);
    expect(txs[0]).toMatchObject({
      date: '2025-04-01',
      year: 2025,
      month: 4,
      description: 'TRADER JOES #142',
      amount: 45.25,
      isPaymentOrCredit: false,
      cardName: 'VISA',
    });
    expect(txs[1]).toMatchObject({
      amount: -12,
      isPaymentOrCredit: false,
    });
    expect(txs[2]).toMatchObject({
      amount: -250,
      isPaymentOrCredit: true,
    });
  });

  it('auto-inverts bank CSVs where charges are negative (Chase style)', async () => {
    const csv = [
      'Transaction Date,Description,Amount,Type',
      '05/10/2025,WHOLE FOODS MKT,-82.40,Sale',
      '05/12/2025,SHELL OIL,-44.10,Sale',
      '05/15/2025,AUTOMATIC PAYMENT - THANK YOU,500.00,Payment',
    ].join('\n');

    const txs = await parseCsvStatement(csv, 'chase_2025.csv', 'Chase/chase_2025.csv');
    expect(txs).toHaveLength(3);
    expect(txs[0].amount).toBe(82.4);
    expect(txs[1].amount).toBe(44.1);
    expect(txs[2]).toMatchObject({ amount: -500, isPaymentOrCredit: true });
  });

  it('preserves Spending Explorer structured CSV exports including Overridden and IsPaymentOrCredit', async () => {
    const csv = [
      'Date,Year,Month,Card,Payee,Amount,Category,Subcategory,Overridden,IsPaymentOrCredit,SourceFile,SourcePath',
      '2025-06-01,2025,6,VISA,COSTCO WHSE,120.00,Food & Dining,Groceries & Supermarkets,false,false,stmt.pdf,VISA/2025/stmt.pdf',
      '2025-06-02,2025,6,VISA,TARGET 001,35.00,Shopping & Retail,Department Stores,true,false,stmt.pdf,VISA/2025/stmt.pdf',
    ].join('\n');

    const txs = await parseCsvStatement(csv, 'transactions.csv', 'transactions.csv');
    expect(txs).toHaveLength(2);
    expect(txs[0].manualCategory).toBeUndefined();
    expect(txs[1].manualCategory).toBe('Shopping & Retail');
    expect(txs[1].manualSubcategory).toBe('Department Stores');
  });

  it('throws a descriptive error when required columns are missing', async () => {
    const badCsv = 'Foo,Bar\n1,2\n';
    await expect(parseCsvStatement(badCsv, 'bad.csv', 'bad.csv')).rejects.toThrow(
      /Unrecognized CSV columns/
    );
  });
});

describe('parseOfxStatement', () => {
  it('parses SGML/XML OFX STMTTRN blocks and flags transfers', () => {
    const ofx = `
<OFX>
  <BANKMSGSRSV1>
    <STMTTRN>
      <TRNTYPE>DEBIT
      <DTPOSTED>20250714120000
      <TRNAMT>-49.99
      <FITID>fit-1
      <NAME>SPOTIFY USA
    </STMTTRN>
    <STMTTRN>
      <TRNTYPE>XFER
      <DTPOSTED>20250715120000
      <TRNAMT>300.00
      <FITID>fit-2
      <NAME>ONLINE TRANSFER
    </STMTTRN>
  </BANKMSGSRSV1>
</OFX>`;

    const txs = parseOfxStatement(ofx, 'amex.ofx', 'American Express/amex.ofx');
    expect(txs).toHaveLength(2);
    expect(txs[0]).toMatchObject({
      id: 'fit-1',
      date: '2025-07-14',
      amount: 49.99,
      description: 'SPOTIFY USA',
      isPaymentOrCredit: false,
      cardName: 'American Express',
    });
    expect(txs[1]).toMatchObject({
      id: 'fit-2',
      amount: -300,
      isPaymentOrCredit: true,
    });
  });
});

describe('deduplicateTransactions & deduplicateExistingArchive', () => {
  const baseTx = (overrides: Partial<Transaction> = {}): Transaction => ({
    id: '1',
    date: '2025-05-01',
    year: 2025,
    month: 5,
    description: 'STARBUCKS STORE 04812',
    amount: 6.75,
    isPaymentOrCredit: false,
    cardName: 'VISA',
    sourceFile: 'may.pdf',
    sourcePath: 'VISA/2025/may.pdf',
    ...overrides,
  });

  it('deduplicates across imports while keeping repeat identical charges inside one statement', () => {
    const existing = [baseTx({ id: 'a' }), baseTx({ id: 'b' })];
    const incoming = [
      baseTx({ id: 'c', sourcePath: 'other.csv', sourceFile: 'other.csv' }),
      baseTx({ id: 'd', description: 'CHIPOTLE 1942', amount: 14.5 }),
    ];

    const res = deduplicateTransactions(existing, incoming);
    expect(res.duplicateCount).toBe(1);
    expect(res.addedCount).toBe(1);
    expect(res.merged).toHaveLength(3);
  });

  it('removes spacing-variant duplicates while preferring manual overrides and spaced names', () => {
    const archive: Transaction[] = [
      baseTx({
        id: 'compact',
        description: 'STARBUCKS MississaugaON',
        sourcePath: 'cli/transactions.csv',
      }),
      baseTx({
        id: 'spaced-manual',
        description: 'STARBUCKS Mississauga ON',
        sourcePath: 'VISA/2025/may.pdf',
        manualCategory: 'Food & Dining',
        manualSubcategory: 'Coffee, Bakery & Snacks',
      }),
    ];

    const { cleaned, removedCount } = deduplicateExistingArchive(archive);
    expect(removedCount).toBe(1);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].id).toBe('spaced-manual');
  });
});
