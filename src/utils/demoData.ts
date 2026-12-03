import {
  ImportedFileRecord,
  MappingConfig,
  PayeeCategoryMapping,
  Transaction,
} from '../types/finance';

/**
 * Default starter pattern mappings shipped out of the box for common retailers
 * and subscriptions. Users can edit, delete, or extend these at any time.
 */
export const DEFAULT_STARTER_MAPPINGS: Array<Omit<PayeeCategoryMapping, 'id'>> = [
  { pattern: 'WALMART', matchType: 'contains', priority: 50, category: 'Food & Dining', subcategory: 'Groceries & Supermarkets' },
  { pattern: 'WAL-MART', matchType: 'contains', priority: 50, category: 'Food & Dining', subcategory: 'Groceries & Supermarkets' },
  { pattern: 'AMAZON', matchType: 'contains', priority: 50, category: 'Shopping & Retail', subcategory: 'General Merchandise' },
  { pattern: 'AMZN', matchType: 'contains', priority: 50, category: 'Shopping & Retail', subcategory: 'General Merchandise' },
  { pattern: 'APPLE.COM', matchType: 'contains', priority: 40, category: 'Entertainment & Subscriptions', subcategory: 'Streaming & Digital Media' },
  { pattern: 'APPLE STORE', matchType: 'contains', priority: 40, category: 'Shopping & Retail', subcategory: 'Electronics & Software' },
  { pattern: 'ITUNES', matchType: 'contains', priority: 50, category: 'Entertainment & Subscriptions', subcategory: 'Streaming & Digital Media' },
  { pattern: 'GOOGLE', matchType: 'contains', priority: 50, category: 'Entertainment & Subscriptions', subcategory: 'Streaming & Digital Media' },
  { pattern: 'SPOTIFY', matchType: 'contains', priority: 50, category: 'Entertainment & Subscriptions', subcategory: 'Streaming & Digital Media' },
  { pattern: 'NETFLIX', matchType: 'contains', priority: 50, category: 'Entertainment & Subscriptions', subcategory: 'Streaming & Digital Media' },
  { pattern: 'COSTCO GAS', matchType: 'contains', priority: 40, category: 'Transportation', subcategory: 'Gas & EV Charging' },
  { pattern: 'COSTCO', matchType: 'contains', priority: 50, category: 'Food & Dining', subcategory: 'Groceries & Supermarkets' },
  { pattern: 'TRADER JOE', matchType: 'contains', priority: 50, category: 'Food & Dining', subcategory: 'Groceries & Supermarkets' },
  { pattern: 'WHOLE FOODS', matchType: 'contains', priority: 50, category: 'Food & Dining', subcategory: 'Groceries & Supermarkets' },
  { pattern: 'TARGET', matchType: 'contains', priority: 50, category: 'Shopping & Retail', subcategory: 'Department Stores' },
  { pattern: 'STARBUCKS', matchType: 'contains', priority: 50, category: 'Food & Dining', subcategory: 'Coffee, Bakery & Snacks' },
  { pattern: 'CHIPOTLE', matchType: 'contains', priority: 50, category: 'Food & Dining', subcategory: 'Restaurants & Dining Out' },
  { pattern: 'OLIVE GARDEN', matchType: 'contains', priority: 50, category: 'Food & Dining', subcategory: 'Restaurants & Dining Out' },
  { pattern: 'CHEVRON', matchType: 'contains', priority: 50, category: 'Transportation', subcategory: 'Gas & EV Charging' },
  { pattern: 'SHELL', matchType: 'contains', priority: 50, category: 'Transportation', subcategory: 'Gas & EV Charging' },
  { pattern: 'HOME DEPOT', matchType: 'contains', priority: 50, category: 'Housing & Utilities', subcategory: 'Home Improvement & Hardware' },
  { pattern: 'LOWES', matchType: 'contains', priority: 50, category: 'Housing & Utilities', subcategory: 'Home Improvement & Hardware' },
  { pattern: 'UBER', matchType: 'contains', priority: 50, category: 'Transportation', subcategory: 'Rideshare & Taxi' },
  { pattern: 'DELTA AIR', matchType: 'contains', priority: 50, category: 'Travel & Lodging', subcategory: 'Airlines & Flights' },
  { pattern: 'AIRBNB', matchType: 'contains', priority: 50, category: 'Travel & Lodging', subcategory: 'Hotels & Vacation Rentals' },
  { pattern: 'MARRIOTT', matchType: 'contains', priority: 50, category: 'Travel & Lodging', subcategory: 'Hotels & Vacation Rentals' },
  { pattern: 'WALGREENS', matchType: 'contains', priority: 50, category: 'Health & Medical', subcategory: 'Pharmacy & Prescriptions' },
  { pattern: 'CVS', matchType: 'contains', priority: 50, category: 'Health & Medical', subcategory: 'Pharmacy & Prescriptions' },
  { pattern: 'COMCAST', matchType: 'contains', priority: 50, category: 'Housing & Utilities', subcategory: 'Internet, Phone & Cable' },
  { pattern: 'VERIZON', matchType: 'contains', priority: 50, category: 'Housing & Utilities', subcategory: 'Internet, Phone & Cable' },
];

export function createDefaultMappingConfig(): MappingConfig {
  const now = new Date().toISOString();
  return {
    version: 1,
    updatedAt: now,
    mappings: DEFAULT_STARTER_MAPPINGS.map((m, idx) => ({
      ...m,
      id: `starter_${idx + 1}_${m.pattern.toLowerCase().replace(/[^a-z0-9]+/g, '')}`,
    })),
  };
}

/**
 * Generates a realistic 20-year credit card statement dataset (2006–2026)
 * strictly for optional preview/testing when explicitly requested by the user.
 * Never loaded automatically on startup.
 */
export function generateTwentyYearDemoArchive(): {
  transactions: Transaction[];
  files: ImportedFileRecord[];
} {
  const merchants: Array<{
    desc: string;
    card: string;
    minAmt: number;
    maxAmt: number;
    weight: number;
    minYear?: number;
    maxYear?: number;
  }> = [
    { desc: 'TRADER JOES #142 SEATTLE WA', card: 'VISA', minAmt: 42, maxAmt: 165, weight: 8 },
    { desc: 'WHOLE FOODS MKT #10248', card: 'American Express', minAmt: 55, maxAmt: 210, weight: 6 },
    { desc: 'COSTCO WHSE #0012', card: 'VISA', minAmt: 110, maxAmt: 390, weight: 4 },
    { desc: 'CHEVRON 0094821', card: 'Mastercard', minAmt: 35, maxAmt: 78, weight: 6 },
    { desc: 'SHELL OIL 574429102', card: 'VISA', minAmt: 32, maxAmt: 74, weight: 4 },
    { desc: 'HOME DEPOT #4701', card: 'Mastercard', minAmt: 28, maxAmt: 440, weight: 4 },
    { desc: 'LOWES #01042', card: 'Mastercard', minAmt: 24, maxAmt: 320, weight: 3 },
    { desc: 'AMAZON.COM*2K8X91 AMZN.COM/BILL', card: 'VISA', minAmt: 16, maxAmt: 185, weight: 7, minYear: 2010 },
    { desc: 'STARBUCKS STORE 04812', card: 'VISA', minAmt: 5.25, maxAmt: 16.5, weight: 7 },
    { desc: 'CHIPOTLE 1942', card: 'VISA', minAmt: 13, maxAmt: 38, weight: 4 },
    { desc: 'OLIVE GARDEN 00142', card: 'Mastercard', minAmt: 48, maxAmt: 115, weight: 2, maxYear: 2018 },
    { desc: 'NETFLIX.COM', card: 'American Express', minAmt: 9.99, maxAmt: 22.99, weight: 3, minYear: 2011 },
    { desc: 'COMCAST CABLE COMM', card: 'Mastercard', minAmt: 68, maxAmt: 138, weight: 3 },
    { desc: 'DELTA AIR LINES 0062381', card: 'American Express', minAmt: 260, maxAmt: 790, weight: 1.5 },
    { desc: 'MARRIOTT HOTELS SAN DIEGO', card: 'American Express', minAmt: 185, maxAmt: 520, weight: 1.2 },
    { desc: 'WALGREENS #04192', card: 'VISA', minAmt: 12, maxAmt: 68, weight: 3 },
    { desc: 'CVS/PHARMACY #09124', card: 'VISA', minAmt: 14, maxAmt: 72, weight: 3 },
    { desc: 'VERIZON WIRELESS', card: 'Mastercard', minAmt: 82, maxAmt: 148, weight: 3 },
    { desc: 'TARGET 00018294', card: 'Mastercard', minAmt: 28, maxAmt: 145, weight: 4 },
    { desc: 'UBER TRIP HELP.UBER.COM', card: 'American Express', minAmt: 16, maxAmt: 62, weight: 3, minYear: 2015 },
    { desc: 'JIFFY LUBE #2140', card: 'Mastercard', minAmt: 65, maxAmt: 145, weight: 1 },
    { desc: 'BLOCKBUSTER VIDEO #4102', card: 'Mastercard', minAmt: 6.5, maxAmt: 19, weight: 2, maxYear: 2010 },
    { desc: 'BANFIELD PET HOSPITAL', card: 'American Express', minAmt: 75, maxAmt: 310, weight: 1.2, minYear: 2014 },
  ];

  // Deterministic pseudo-random generator
  let seed = 4202026;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const transactions: Transaction[] = [];
  const files: ImportedFileRecord[] = [];

  for (let year = 2006; year <= 2026; year++) {
    // Realistic inflation + household spending shift across 20 years
    const inflationScale = 0.72 + ((year - 2006) / 20) * 0.65;
    const yearFactor = year === 2020 ? 0.78 : year === 2023 ? 1.15 : 1.0;
    const txTarget = Math.round(52 + rand() * 24);
    const eligible = merchants.filter(
      (m) => (!m.minYear || year >= m.minYear) && (!m.maxYear || year <= m.maxYear)
    );
    const totalWeight = eligible.reduce((s, m) => s + m.weight, 0);

    const fileMap = new Map<string, number>();

    for (let i = 0; i < txTarget; i++) {
      let pick = rand() * totalWeight;
      let chosen = eligible[0];
      for (const m of eligible) {
        pick -= m.weight;
        if (pick <= 0) {
          chosen = m;
          break;
        }
      }

      const month = Math.floor(rand() * 12) + 1;
      const day = Math.floor(rand() * 28) + 1;
      const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const rawAmt = chosen.minAmt + rand() * (chosen.maxAmt - chosen.minAmt);
      const amount = Math.round(rawAmt * inflationScale * yearFactor * 100) / 100;

      const fileName = `${chosen.card.replace(/\s+/g, '_')}_Statement_${year}_${String(month).padStart(2, '0')}.pdf`;
      const relativePath = `${chosen.card}/${year}/${fileName}`;

      fileMap.set(relativePath, (fileMap.get(relativePath) || 0) + 1);

      transactions.push({
        id: `demo_${year}_${i}_${Math.round(amount * 100)}`,
        date,
        year,
        month,
        description: chosen.desc,
        amount,
        isPaymentOrCredit: false,
        cardName: chosen.card,
        sourceFile: fileName,
        sourcePath: relativePath,
      });
    }

    for (const [relPath, count] of fileMap.entries()) {
      const name = relPath.split('/').pop() || relPath;
      files.push({
        id: `file_${relPath}`,
        name,
        relativePath: relPath,
        size: 48000 + count * 1240,
        type: name.endsWith('.pdf') ? 'pdf' : 'csv',
        status: 'parsed',
        transactionCount: count,
        parsedAt: new Date().toISOString(),
      });
    }
  }

  transactions.sort((a, b) => b.date.localeCompare(a.date));
  return { transactions, files };
}
