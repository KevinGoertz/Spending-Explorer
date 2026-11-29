import { useEffect, useMemo, useState } from 'react';
import { FileOutput, FolderOpen } from 'lucide-react';
import {
  ActiveSection,
  CategoryConfig,
  ImportedFileRecord,
  MappingConfig,
  PayeeAliasConfig,
  PayeeAliasRule,
  PayeeCategoryMapping,
  RuleMatchType,
  ScanSettings,
  Transaction,
} from './types/finance';
import {
  categorizeTransactions,
  computeAnnualSummaries,
  computeYearCategoryBreakdown,
  filterActiveSpending,
  formatCurrency,
  mergeCategoriesIntoConfig,
  UNKNOWN_CATEGORY,
} from './utils/categorizer';
import {
  generateTwentyYearDemoArchive,
  SAMPLE_STARTER_ALIASES,
  SAMPLE_STARTER_MAPPINGS,
} from './utils/demoData';
import { Sidebar } from './components/Sidebar';
import { AnnualBarChart } from './components/AnnualBarChart';
import { YearBreakdownView } from './components/YearBreakdownView';
import { MappingWorkbench } from './components/MappingWorkbench';
import { StatementScanner } from './components/StatementScanner';
import { ConfigEditor } from './components/ConfigEditor';
import { ReportView } from './components/ReportView';

const STORAGE_KEYS = {
  CATEGORIES: 'ledgerspan_categories_v1',
  ALIASES: 'ledgerspan_aliases_v2',
  MAPPINGS: 'ledgerspan_mappings_v2',
  TRANSACTIONS: 'ledgerspan_transactions_v1',
  FILES: 'ledgerspan_files_v1',
  SETTINGS: 'ledgerspan_scan_settings_v1',
};

const FALLBACK_CATEGORIES: CategoryConfig = {
  version: 1,
  updatedAt: new Date().toISOString(),
  categories: [
    {
      id: 'housing-utilities',
      name: 'Housing & Utilities',
      subcategories: [
        'Home Improvement & Hardware',
        'Electric, Gas & Water',
        'Internet, Phone & Cable',
        'Furnishings & Appliances',
      ],
    },
    {
      id: 'food-dining',
      name: 'Food & Dining',
      subcategories: [
        'Groceries & Supermarkets',
        'Restaurants & Dining Out',
        'Coffee, Bakery & Snacks',
        'Food Delivery & Takeout',
      ],
    },
    {
      id: 'cycling',
      name: 'Cycling',
      subcategories: [
        'Bikes, Frames & Wheels',
        'Bike Parts, Gear & Apparel',
        'Bike Shops & Service',
        'Race Entries, Clubs & Licensing',
        'Training Apps, Coaching & Media',
      ],
    },
    {
      id: 'transportation',
      name: 'Transportation',
      subcategories: [
        'Gas & EV Charging',
        'Auto Maintenance & Parts',
        'Parking, Tolls & Transit',
        'Rideshare & Taxi',
      ],
    },
    {
      id: 'travel',
      name: 'Travel & Lodging',
      subcategories: ['Airlines & Flights', 'Hotels & Vacation Rentals', 'Car Rentals'],
    },
    {
      id: 'shopping',
      name: 'Shopping & Retail',
      subcategories: ['General Merchandise', 'Clothing & Apparel', 'Electronics & Software', 'Department Stores'],
    },
    {
      id: 'health',
      name: 'Health & Medical',
      subcategories: ['Pharmacy & Prescriptions', 'Doctor, Dental & Vision', 'Fitness & Gym'],
    },
    {
      id: 'entertainment',
      name: 'Entertainment & Subscriptions',
      subcategories: ['Streaming & Digital Media', 'Events, Concerts & Movies'],
    },
  ],
};

const DEFAULT_SETTINGS: ScanSettings = {
  includePatterns: '**/*.pdf',
  excludePatterns: '*tax*, *checking*',
  directoryKeywords: ['VISA', 'Mastercard', 'American Express'],
  requireDirectoryMatch: true,
  excludePayments: true,
  invertCsvSigns: false,
};

function safeReadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota overflow for large transaction archives
  }
}

export default function App() {
  const [activeSection, setActiveSection] = useState<ActiveSection>('overview');

  const [categoryConfig, setCategoryConfig] = useState<CategoryConfig>(() =>
    safeReadStorage(STORAGE_KEYS.CATEGORIES, FALLBACK_CATEGORIES)
  );

  // Stage 1: Raw Payee -> Normalized Payee alias rules
  const [aliasConfig, setAliasConfig] = useState<PayeeAliasConfig>(() =>
    safeReadStorage(STORAGE_KEYS.ALIASES, {
      version: 1,
      updatedAt: new Date().toISOString(),
      rules: [],
    })
  );

  // Stage 2: Normalized Payee -> Category & Subcategory exact mappings
  const [mappingConfig, setMappingConfig] = useState<MappingConfig>(() =>
    safeReadStorage(STORAGE_KEYS.MAPPINGS, {
      version: 1,
      updatedAt: new Date().toISOString(),
      mappings: [],
    })
  );

  const [rawTransactions, setRawTransactions] = useState<Transaction[]>(() =>
    safeReadStorage(STORAGE_KEYS.TRANSACTIONS, [])
  );

  const [importedFiles, setImportedFiles] = useState<ImportedFileRecord[]>(() =>
    safeReadStorage(STORAGE_KEYS.FILES, [])
  );

  const [scanSettings, setScanSettings] = useState<ScanSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...safeReadStorage<Partial<ScanSettings>>(STORAGE_KEYS.SETTINGS, {}),
  }));

  const [selectedYear, setSelectedYear] = useState<number>(2025);

  // Load /categories.config.json on first run if no user customization exists,
  // and ensure Cycling default category is merged once for returning users
  useEffect(() => {
    const hasSaved = localStorage.getItem(STORAGE_KEYS.CATEGORIES);
    if (!hasSaved) {
      fetch('/categories.config.json')
        .then((res) => (res.ok ? res.json() : null))
        .then((data: CategoryConfig | null) => {
          if (data && Array.isArray(data.categories)) {
            setCategoryConfig(data);
          }
        })
        .catch(() => {});
      return;
    }

    const cyclingSeedKey = 'ledgerspan_cycling_default_v1';
    if (!localStorage.getItem(cyclingSeedKey)) {
      localStorage.setItem(cyclingSeedKey, '1');
      const cyclingDefault = FALLBACK_CATEGORIES.categories.find((c) => c.id === 'cycling');
      if (cyclingDefault) {
        setCategoryConfig((prev) => {
          const exists = prev.categories.some(
            (c) => c.name.trim().toLowerCase() === 'cycling'
          );
          if (exists) return prev;
          return {
            ...prev,
            updatedAt: new Date().toISOString(),
            categories: [...prev.categories, cyclingDefault],
          };
        });
      }
    }
  }, []);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.CATEGORIES, categoryConfig);
  }, [categoryConfig]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.ALIASES, aliasConfig);
  }, [aliasConfig]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.MAPPINGS, mappingConfig);
  }, [mappingConfig]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.TRANSACTIONS, rawTransactions);
  }, [rawTransactions]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.FILES, importedFiles);
  }, [importedFiles]);

  useEffect(() => {
    safeWriteStorage(STORAGE_KEYS.SETTINGS, scanSettings);
  }, [scanSettings]);

  const categorizedTransactions = useMemo(
    () =>
      categorizeTransactions(
        rawTransactions,
        aliasConfig.rules,
        mappingConfig.mappings,
        categoryConfig
      ),
    [rawTransactions, aliasConfig.rules, mappingConfig.mappings, categoryConfig]
  );

  const annualSummaries = useMemo(
    () => computeAnnualSummaries(categorizedTransactions, scanSettings.excludePayments),
    [categorizedTransactions, scanSettings.excludePayments]
  );

  // Ensure selectedYear points to a valid year in dataset when data loads
  useEffect(() => {
    if (annualSummaries.length > 0) {
      const exists = annualSummaries.some((a) => a.year === selectedYear);
      if (!exists) {
        const latestWithSpend = [...annualSummaries]
          .reverse()
          .find((a) => a.totalSpend > 0);
        setSelectedYear(
          latestWithSpend ? latestWithSpend.year : annualSummaries[annualSummaries.length - 1].year
        );
      }
    }
  }, [annualSummaries, selectedYear]);

  const activeTransactions = useMemo(
    () => filterActiveSpending(categorizedTransactions, scanSettings.excludePayments),
    [categorizedTransactions, scanSettings.excludePayments]
  );

  const unknownCount = useMemo(
    () => activeTransactions.filter((t) => t.category === UNKNOWN_CATEGORY).length,
    [activeTransactions]
  );

  const unknownSpend = useMemo(
    () =>
      activeTransactions
        .filter((t) => t.category === UNKNOWN_CATEGORY)
        .reduce((sum, t) => sum + t.amount, 0),
    [activeTransactions]
  );

  const totalSpendAllYears = useMemo(
    () => annualSummaries.reduce((sum, a) => sum + a.totalSpend, 0),
    [annualSummaries]
  );

  const selectedYearBreakdown = useMemo(
    () =>
      computeYearCategoryBreakdown(
        categorizedTransactions,
        selectedYear,
        scanSettings.excludePayments
      ),
    [categorizedTransactions, selectedYear, scanSettings.excludePayments]
  );

  // ---------------- Stage 1: Alias Handlers ----------------
  const handleAddAlias = (alias: Omit<PayeeAliasRule, 'id'>) => {
    const newAlias: PayeeAliasRule = {
      ...alias,
      id: `alias_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    };
    setAliasConfig((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      rules: [...prev.rules, newAlias],
    }));
  };

  const handleUpdateAlias = (aliasId: string, updates: Partial<PayeeAliasRule>) => {
    setAliasConfig((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      rules: prev.rules.map((r) => (r.id === aliasId ? { ...r, ...updates } : r)),
    }));
  };

  const handleDeleteAlias = (aliasId: string) => {
    setAliasConfig((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      rules: prev.rules.filter((r) => r.id !== aliasId),
    }));
  };

  const handleBulkApplyAliases = (
    entries: Array<{
      pattern: string;
      matchType: RuleMatchType;
      priority: number;
      normalizedPayee: string;
    }>,
    options?: { replaceExisting?: boolean }
  ) => {
    let added = 0;
    let updated = 0;
    let removed = 0;

    if (options?.replaceExisting) {
      const prevByKey = new Map<string, PayeeAliasRule>();
      for (const r of aliasConfig.rules) {
        prevByKey.set(`${r.pattern.trim().toUpperCase()}|${r.matchType}`, r);
      }
      const nextRules: PayeeAliasRule[] = [];
      const seenKeys = new Set<string>();

      for (const entry of entries) {
        const pattern = entry.pattern.trim();
        const normalizedPayee = entry.normalizedPayee.trim();
        if (!pattern || !normalizedPayee) continue;
        const matchType = entry.matchType || 'contains';
        const priority = entry.priority ?? 50;
        const key = `${pattern.toUpperCase()}|${matchType}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const existing = prevByKey.get(key);
        if (existing) {
          if (
            existing.pattern !== pattern ||
            existing.normalizedPayee !== normalizedPayee ||
            existing.priority !== priority
          ) {
            updated += 1;
          }
          nextRules.push({
            ...existing,
            pattern,
            matchType,
            priority,
            normalizedPayee,
          });
        } else {
          added += 1;
          nextRules.push({
            id: `alias_${Date.now()}_${added}_${Math.random().toString(36).slice(2, 6)}`,
            pattern,
            matchType,
            priority,
            normalizedPayee,
          });
        }
      }

      removed = aliasConfig.rules.filter(
        (r) => !seenKeys.has(`${r.pattern.trim().toUpperCase()}|${r.matchType}`)
      ).length;

      setAliasConfig({
        ...aliasConfig,
        updatedAt: new Date().toISOString(),
        rules: nextRules,
      });
    } else {
      const nextRules = [...aliasConfig.rules];
      for (const entry of entries) {
        const pattern = entry.pattern.trim();
        const normalizedPayee = entry.normalizedPayee.trim();
        if (!pattern || !normalizedPayee) continue;
        const matchType = entry.matchType || 'contains';
        const priority = entry.priority ?? 50;
        const idx = nextRules.findIndex(
          (r) =>
            r.pattern.trim().toUpperCase() === pattern.toUpperCase() &&
            r.matchType === matchType
        );
        if (idx >= 0) {
          if (
            nextRules[idx].normalizedPayee !== normalizedPayee ||
            nextRules[idx].priority !== priority
          ) {
            nextRules[idx] = {
              ...nextRules[idx],
              pattern,
              normalizedPayee,
              priority,
            };
            updated += 1;
          }
        } else {
          added += 1;
          nextRules.push({
            id: `alias_${Date.now()}_${added}_${Math.random().toString(36).slice(2, 6)}`,
            pattern,
            matchType,
            priority,
            normalizedPayee,
          });
        }
      }

      setAliasConfig({
        ...aliasConfig,
        updatedAt: new Date().toISOString(),
        rules: nextRules,
      });
    }

    return { added, updated, removed };
  };

  // ---------------- Stage 2: Normalized Payee -> Category Handlers ----------------
  const handleUpdateMapping = (
    mappingId: string,
    updates: Partial<PayeeCategoryMapping>
  ) => {
    setMappingConfig((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      mappings: prev.mappings.map((m) => (m.id === mappingId ? { ...m, ...updates } : m)),
    }));
  };

  const handleDeleteMapping = (mappingId: string) => {
    setMappingConfig((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      mappings: prev.mappings.filter((m) => m.id !== mappingId),
    }));
  };

  const handleBulkApplyMappings = (
    entries: Array<{
      normalizedPayee: string;
      category: string;
      subcategory: string;
    }>,
    importedCategoriesConfig?: CategoryConfig,
    options?: { replaceExisting?: boolean }
  ) => {
    const { next: mergedCategories, addedCategories, addedSubcategories } =
      mergeCategoriesIntoConfig(
        categoryConfig,
        entries.map((e) => ({ category: e.category, subcategory: e.subcategory })),
        importedCategoriesConfig
      );

    if (addedCategories > 0 || addedSubcategories > 0 || importedCategoriesConfig) {
      setCategoryConfig(mergedCategories);
    }

    const findCanonical = (rawCat: string, rawSub: string) => {
      const cat = mergedCategories.categories.find(
        (c) => c.name.toLowerCase() === rawCat.trim().toLowerCase()
      );
      if (!cat) return { category: rawCat.trim(), subcategory: rawSub.trim() || 'General' };
      const sub =
        cat.subcategories.find((s) => s.toLowerCase() === rawSub.trim().toLowerCase()) ||
        cat.subcategories[0] ||
        'General';
      return { category: cat.name, subcategory: sub };
    };

    let mappingsAdded = 0;
    let mappingsUpdated = 0;
    let mappingsRemoved = 0;

    if (options?.replaceExisting) {
      const prevByKey = new Map<string, PayeeCategoryMapping>();
      for (const m of mappingConfig.mappings) {
        prevByKey.set(m.normalizedPayee.trim().toUpperCase(), m);
      }
      const nextMappings: PayeeCategoryMapping[] = [];
      const seenKeys = new Set<string>();

      for (const entry of entries) {
        const normalizedPayee = entry.normalizedPayee.trim();
        const isUnk =
          !entry.category.trim() ||
          entry.category.trim().toLowerCase() === UNKNOWN_CATEGORY.toLowerCase();
        if (!normalizedPayee || isUnk) continue;

        const key = normalizedPayee.toUpperCase();
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const canonical = findCanonical(entry.category, entry.subcategory);
        const existing = prevByKey.get(key);
        if (existing) {
          if (
            existing.normalizedPayee !== normalizedPayee ||
            existing.category !== canonical.category ||
            existing.subcategory !== canonical.subcategory
          ) {
            mappingsUpdated += 1;
          }
          nextMappings.push({
            ...existing,
            normalizedPayee,
            category: canonical.category,
            subcategory: canonical.subcategory,
          });
        } else {
          mappingsAdded += 1;
          nextMappings.push({
            id: `map_${Date.now()}_${mappingsAdded}_${Math.random().toString(36).slice(2, 6)}`,
            normalizedPayee,
            category: canonical.category,
            subcategory: canonical.subcategory,
          });
        }
      }

      mappingsRemoved = mappingConfig.mappings.filter(
        (m) => !seenKeys.has(m.normalizedPayee.trim().toUpperCase())
      ).length;

      setMappingConfig({
        ...mappingConfig,
        updatedAt: new Date().toISOString(),
        mappings: nextMappings,
      });
    } else {
      const nextMappings = [...mappingConfig.mappings];
      for (const entry of entries) {
        const normalizedPayee = entry.normalizedPayee.trim();
        if (!normalizedPayee) continue;
        const idx = nextMappings.findIndex(
          (m) => m.normalizedPayee.trim().toUpperCase() === normalizedPayee.toUpperCase()
        );
        const isUnk =
          !entry.category.trim() ||
          entry.category.trim().toLowerCase() === UNKNOWN_CATEGORY.toLowerCase();

        if (isUnk) {
          if (idx >= 0) {
            nextMappings.splice(idx, 1);
            mappingsRemoved += 1;
          }
          continue;
        }

        const canonical = findCanonical(entry.category, entry.subcategory);
        if (idx >= 0) {
          if (
            nextMappings[idx].category !== canonical.category ||
            nextMappings[idx].subcategory !== canonical.subcategory
          ) {
            nextMappings[idx] = {
              ...nextMappings[idx],
              category: canonical.category,
              subcategory: canonical.subcategory,
            };
            mappingsUpdated += 1;
          }
        } else {
          mappingsAdded += 1;
          nextMappings.push({
            id: `map_${Date.now()}_${mappingsAdded}_${Math.random().toString(36).slice(2, 6)}`,
            normalizedPayee,
            category: canonical.category,
            subcategory: canonical.subcategory,
          });
        }
      }

      setMappingConfig({
        ...mappingConfig,
        updatedAt: new Date().toISOString(),
        mappings: nextMappings,
      });
    }

    // Clear per-tx manual overrides for any normalized payees updated in bulk
    const payeeSet = new Set(entries.map((e) => e.normalizedPayee.trim().toUpperCase()));
    const sortedAliases = [...aliasConfig.rules].sort(
      (a, b) => a.priority - b.priority || b.pattern.length - a.pattern.length
    );
    setRawTransactions((prev) =>
      prev.map((tx) => {
        if (!tx.manualCategory) return tx;
        const matchedAlias = sortedAliases.find((al) => {
          const pat = al.pattern.trim().toUpperCase();
          const desc = tx.description.trim().toUpperCase();
          if (!pat) return false;
          if (al.matchType === 'exact') return desc === pat;
          if (al.matchType === 'startsWith') return desc.startsWith(pat);
          if (al.matchType === 'regex') {
            try {
              return new RegExp(al.pattern, al.caseSensitive ? '' : 'i').test(tx.description);
            } catch {
              return false;
            }
          }
          return desc.includes(pat);
        });
        const resolved = (matchedAlias?.normalizedPayee || tx.description).trim().toUpperCase();
        return payeeSet.has(resolved)
          ? { ...tx, manualCategory: undefined, manualSubcategory: undefined }
          : tx;
      })
    );

    return {
      addedCategories,
      addedSubcategories,
      mappingsAdded,
      mappingsUpdated,
      mappingsRemoved,
    };
  };

  const handleQuickMapNormalizedPayee = (
    normalizedPayee: string,
    category: string,
    subcategory: string
  ) => {
    handleBulkApplyMappings([{ normalizedPayee, category, subcategory }]);
  };

  const handleManualCategorize = (
    txId: string,
    category: string,
    subcategory: string
  ) => {
    setRawTransactions((prev) =>
      prev.map((tx) =>
        tx.id === txId
          ? {
              ...tx,
              manualCategory: category,
              manualSubcategory: subcategory,
            }
          : tx
      )
    );
  };

  const handleApplyStarterPresets = () => {
    handleBulkApplyAliases(SAMPLE_STARTER_ALIASES);
    handleBulkApplyMappings(SAMPLE_STARTER_MAPPINGS);
  };

  const handleLoadDemoArchive = () => {
    const demo = generateTwentyYearDemoArchive();
    setRawTransactions(demo.transactions);
    setImportedFiles(demo.files);
    setSelectedYear(2025);
    setActiveSection('overview');
  };

  const handleClearAllData = () => {
    setRawTransactions([]);
    setImportedFiles([]);
  };

  const handleResetDefaultCategories = () => {
    fetch('/categories.config.json')
      .then((res) => (res.ok ? res.json() : FALLBACK_CATEGORIES))
      .then((data: CategoryConfig) => setCategoryConfig(data))
      .catch(() => setCategoryConfig(FALLBACK_CATEGORIES));
  };

  const sectionTitles: Record<ActiveSection, string> = {
    overview: 'Annual Spending Overview',
    year: `${selectedYear} Category & Subcategory Analysis`,
    mapping: 'Transaction Category Mapping',
    scanner: 'Statement Directory Scanner',
    config: 'Categories Config & Windows Runner',
    report: 'Output Report',
  };

  const yearSpanLabel =
    annualSummaries.length > 0
      ? annualSummaries[0].year === annualSummaries[annualSummaries.length - 1].year
        ? `${annualSummaries[0].year}`
        : `${annualSummaries[0].year}–${annualSummaries[annualSummaries.length - 1].year}`
      : 'No Archive Loaded';

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 text-slate-900">
      <Sidebar
        activeSection={activeSection}
        onNavigate={setActiveSection}
        totalTransactions={activeTransactions.length}
        unknownCount={unknownCount}
        selectedYear={selectedYear}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on left, 1 Primary CTA on right */}
        <header className="no-print bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap shrink-0">Spending Explorer</span>
            <span className="text-slate-300" aria-hidden="true">/</span>
            <h1 className="font-semibold text-slate-900 truncate">
              {sectionTitles[activeSection]}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() =>
                setActiveSection(activeTransactions.length > 0 ? 'report' : 'scanner')
              }
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {activeTransactions.length > 0 ? (
                <>
                  <FileOutput className="w-3.5 h-3.5" />
                  Generate Report
                </>
              ) : (
                <>
                  <FolderOpen className="w-3.5 h-3.5" />
                  Scan Statements
                </>
              )}
            </button>
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 p-6 max-w-[1280px] w-full mx-auto">
          {activeSection === 'overview' && (
            <>
              {activeTransactions.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-lg p-10">
                  <div className="max-w-2xl">
                    <h2 className="text-2xl font-semibold text-slate-900 text-balance">
                      Analyze credit card PDFs locally on Windows
                    </h2>
                    <p className="text-sm text-slate-600 mt-3 leading-relaxed">
                      Run the local Python CLI (<span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">analyze_statements.py</span>) on your Windows network drive to scan PDFs inside <strong>VISA</strong>, <strong>Mastercard</strong>, and <strong>American Express</strong> folders and output a simple <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">transactions.csv</span>—then upload that CSV here for annual charting, merchant mapping, and reporting across whatever years you supply.
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-7 pt-7 border-t border-slate-200 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">01. Extract Locally (Python CLI)</div>
                        <p className="text-slate-500 mt-1">
                          Download <span className="font-mono">analyze_statements.py</span>, point it at your Windows share, and generate <span className="font-mono">transactions.csv</span> without raw PDFs ever leaving your PC.
                        </p>
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900">02. Normalize &amp; Map Payees</div>
                        <p className="text-slate-500 mt-1">
                          Normalize raw statement payees via <span className="font-mono">payee-aliases.csv</span>, then map each normalized payee to a category in <span className="font-mono">payee-mappings.csv</span>.
                        </p>
                      </div>
                      <div>
                        <div className="font-semibold text-slate-900">03. Year & Report Export</div>
                        <p className="text-slate-500 mt-1">
                          Explore the annual bar graph, click any year for category & subcategory breakdowns, and export standalone HTML, Markdown, or CSV reports.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 mt-8">
                      <button
                        type="button"
                        onClick={() => setActiveSection('scanner')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        <FolderOpen className="w-4 h-4" />
                        Upload CSV or Scan Folder
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveSection('config')}
                        className="px-4 py-2.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        Get Python Local CLI
                      </button>

                      <button
                        type="button"
                        onClick={handleLoadDemoArchive}
                        className="px-4 py-2.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        Load Sample Demo Dataset
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  {/* KPI Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white border border-slate-200 rounded-lg p-4">
                      <div className="text-xs text-slate-500">Total Archive Spend ({yearSpanLabel})</div>
                      <div className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-1">
                        {formatCurrency(totalSpendAllYears)}
                      </div>
                      <div className="text-xs text-slate-500 mt-1 tabular-nums">
                        {activeTransactions.length.toLocaleString()} transactions across{' '}
                        {(() => {
                          const yrCount = annualSummaries.filter((a) => a.transactionCount > 0).length;
                          return `${yrCount} ${yrCount === 1 ? 'year' : 'years'}`;
                        })()}
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-4">
                      <div className="text-xs text-slate-500">Average Annual Spend</div>
                      <div className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-1">
                        {formatCurrency(
                          totalSpendAllYears /
                            Math.max(
                              1,
                              annualSummaries.filter((a) => a.totalSpend > 0).length
                            )
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-1 tabular-nums">
                        {importedFiles.filter((f) => f.status === 'parsed').length.toLocaleString()}{' '}
                        statement files parsed
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-4">
                      <div className="text-xs text-slate-500">Focus Year ({selectedYear})</div>
                      <div className="text-2xl font-semibold font-mono text-teal-800 tabular-nums mt-1">
                        {formatCurrency(
                          annualSummaries.find((a) => a.year === selectedYear)?.totalSpend ?? 0
                        )}
                      </div>
                      <div className="mt-1">
                        <button
                          type="button"
                          onClick={() => setActiveSection('year')}
                          className="text-xs font-medium text-teal-700 hover:underline"
                        >
                          Open {selectedYear} Breakdown
                        </button>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-4">
                      <div className="text-xs text-slate-500">Unmapped (Unknown)</div>
                      <div
                        className={`text-2xl font-semibold font-mono tabular-nums mt-1 ${
                          unknownCount > 0 ? 'text-amber-700' : 'text-slate-900'
                        }`}
                      >
                        {formatCurrency(unknownSpend)}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1">
                        <span className="text-xs text-slate-500 tabular-nums">
                          {unknownCount.toLocaleString()} transactions
                        </span>
                        {unknownCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setActiveSection('mapping')}
                            className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
                          >
                            Map Merchants
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Annual Bar Chart */}
                  <AnnualBarChart
                    summaries={annualSummaries}
                    selectedYear={selectedYear}
                    onSelectYear={setSelectedYear}
                    onInspectYear={(yr) => {
                      setSelectedYear(yr);
                      setActiveSection('year');
                    }}
                  />

                  {/* Selected Year Quick Category Preview + All-Years Ledger */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-lg p-5">
                      <div className="flex items-center justify-between gap-3 mb-4">
                        <div>
                          <h3 className="text-base font-semibold text-slate-900">
                            {selectedYear} Category Snapshot
                          </h3>
                          <p className="text-xs text-slate-500">
                            Top categories for the currently selected year bar.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveSection('year')}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0"
                        >
                          Full {selectedYear} Breakdown
                        </button>
                      </div>

                      <div className="space-y-2.5">
                        {selectedYearBreakdown.map((cat) => {
                          const isUnk = cat.category === UNKNOWN_CATEGORY;
                          return (
                            <div key={cat.category} className="space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <span
                                  className={`font-medium ${
                                    isUnk ? 'text-amber-800' : 'text-slate-800'
                                  }`}
                                >
                                  {cat.category}
                                </span>
                                <span className="font-mono tabular-nums text-slate-900">
                                  {formatCurrency(cat.totalSpend)}{' '}
                                  <span className="text-slate-400">
                                    ({cat.pctOfYear.toFixed(1)}%)
                                  </span>
                                </span>
                              </div>
                              <div className="w-full h-2 bg-slate-100 rounded-xs overflow-hidden">
                                <div
                                  className={`h-full ${
                                    isUnk ? 'bg-amber-500' : 'bg-teal-700'
                                  }`}
                                  style={{
                                    width: `${Math.min(100, Math.max(1.5, cat.pctOfYear))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-5">
                      <div className="flex items-center justify-between gap-3 mb-4">
                        <div>
                          <h3 className="text-base font-semibold text-slate-900">
                            Year-by-Year Totals
                          </h3>
                          <p className="text-xs text-slate-500">
                            Click any row to switch the focus year.
                          </p>
                        </div>
                      </div>

                      <div className="overflow-y-auto max-h-[300px] border border-slate-200 rounded-md">
                        <table className="w-full text-xs border-collapse">
                          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                            <tr>
                              <th className="text-left font-medium py-2 px-3">Year</th>
                              <th className="text-right font-medium py-2 px-3">Tx</th>
                              <th className="text-right font-medium py-2 px-3">Unknown</th>
                              <th className="text-right font-medium py-2 px-3">YoY</th>
                              <th className="text-right font-medium py-2 px-3">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {[...annualSummaries].reverse().map((a) => (
                              <tr
                                key={a.year}
                                onClick={() => setSelectedYear(a.year)}
                                className={`cursor-pointer ${
                                  a.year === selectedYear
                                    ? 'bg-teal-50 font-semibold'
                                    : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-2 px-3 font-mono text-slate-900">{a.year}</td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                                  {a.transactionCount}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-700">
                                  {formatCurrency(a.unknownSpend)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                                  {a.yoyDeltaPct === null
                                    ? '—'
                                    : `${a.yoyDeltaPct >= 0 ? '+' : ''}${a.yoyDeltaPct.toFixed(1)}%`}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                                  {formatCurrency(a.totalSpend)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {activeSection === 'year' && (
            <YearBreakdownView
              selectedYear={selectedYear}
              onSelectYear={setSelectedYear}
              annualSummaries={annualSummaries}
              transactions={categorizedTransactions}
              categoryConfig={categoryConfig}
              excludePayments={scanSettings.excludePayments}
              onManualCategorize={handleManualCategorize}
              onUpdateCategories={setCategoryConfig}
              onQuickMapNormalizedPayee={handleQuickMapNormalizedPayee}
              onNavigateToMapping={() => setActiveSection('mapping')}
            />
          )}

          {activeSection === 'mapping' && (
            <MappingWorkbench
              transactions={categorizedTransactions}
              categoryConfig={categoryConfig}
              aliasConfig={aliasConfig}
              mappingConfig={mappingConfig}
              excludePayments={scanSettings.excludePayments}
              invertCsvSigns={scanSettings.invertCsvSigns}
              onAddAlias={handleAddAlias}
              onUpdateAlias={handleUpdateAlias}
              onDeleteAlias={handleDeleteAlias}
              onBulkApplyAliases={handleBulkApplyAliases}
              onClearAllAliases={() =>
                setAliasConfig((prev) => ({
                  ...prev,
                  updatedAt: new Date().toISOString(),
                  rules: [],
                }))
              }
              onUpdateMapping={handleUpdateMapping}
              onDeleteMapping={handleDeleteMapping}
              onBulkApplyMappings={handleBulkApplyMappings}
              onClearAllMappings={() =>
                setMappingConfig((prev) => ({
                  ...prev,
                  updatedAt: new Date().toISOString(),
                  mappings: [],
                }))
              }
              onUpdateCategories={setCategoryConfig}
              onImportTransactionsCsv={(merged, newFiles) => {
                setRawTransactions(merged);
                setImportedFiles(newFiles);
              }}
              onApplyStarterPresets={handleApplyStarterPresets}
            />
          )}

          {activeSection === 'scanner' && (
            <StatementScanner
              settings={scanSettings}
              onUpdateSettings={setScanSettings}
              files={importedFiles}
              transactions={rawTransactions}
              onImportComplete={(merged, newFiles, _msg, replaceExisting) => {
                setRawTransactions(merged);
                setImportedFiles((prev) =>
                  replaceExisting ? newFiles : [...newFiles, ...prev].slice(0, 500)
                );
              }}
              onClearAllData={handleClearAllData}
              onLoadDemoArchive={handleLoadDemoArchive}
            />
          )}

          {activeSection === 'config' && (
            <ConfigEditor
              categoryConfig={categoryConfig}
              aliasConfig={aliasConfig}
              mappingConfig={mappingConfig}
              transactions={categorizedTransactions}
              scanSettings={scanSettings}
              focusYear={selectedYear}
              onUpdateCategories={setCategoryConfig}
              onResetDefaultCategories={handleResetDefaultCategories}
            />
          )}

          {activeSection === 'report' && (
            <ReportView
              annualSummaries={annualSummaries}
              selectedYear={selectedYear}
              onSelectYear={setSelectedYear}
              transactions={categorizedTransactions}
              excludePayments={scanSettings.excludePayments}
            />
          )}
        </main>
      </div>
    </div>
  );
}
