import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Download,
  FolderDown,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  CategorizedTransaction,
  CategoryConfig,
  ImportedFileRecord,
  MappingConfig,
  PayeeAliasConfig,
  PayeeAliasRule,
  PayeeCategoryMapping,
  RuleMatchType,
  Transaction,
} from '../types/finance';
import {
  computeAllMerchantClusters,
  computeRawPayeeClusters,
  computeUnmappedClusters,
  filterActiveSpending,
  formatCurrency,
  mergeCategoriesIntoConfig,
  testAliasMatches,
  UNKNOWN_CATEGORY,
  UNKNOWN_SUBCATEGORY,
} from '../utils/categorizer';
import { downloadTextFile } from '../utils/download';
import {
  buildCategoriesCsv,
  buildPayeeAliasesCsv,
  buildPayeeMappingCsv,
  parseCategoriesFile,
  parsePayeeAliasesFile,
  parsePayeeMappingFile,
} from '../utils/payeeMappingFile';
import { deduplicateTransactions, parseCsvStatement } from '../utils/parsers';
import { generateCsvExport } from '../utils/reportGenerator';
import {
  isTauriDesktop,
  joinNativePath,
  pickNativeFolder,
  writeNativeTextFile,
} from '../utils/desktopBridge';
import { CategoryCombobox } from './CategoryCombobox';

interface BulkAliasImportSummary {
  added: number;
  updated: number;
  removed: number;
}

interface BulkMappingImportSummary {
  addedCategories: number;
  addedSubcategories: number;
  mappingsAdded: number;
  mappingsUpdated: number;
  mappingsRemoved: number;
}

interface MappingWorkbenchProps {
  transactions: CategorizedTransaction[];
  categoryConfig: CategoryConfig;
  aliasConfig: PayeeAliasConfig;
  mappingConfig: MappingConfig;
  excludePayments: boolean;
  invertCsvSigns: boolean;
  // Stage 1: Payee -> Normalized Payee aliases
  onAddAlias: (alias: Omit<PayeeAliasRule, 'id'>) => void;
  onUpdateAlias: (aliasId: string, updates: Partial<PayeeAliasRule>) => void;
  onDeleteAlias: (aliasId: string) => void;
  onBulkApplyAliases: (
    entries: Array<{
      pattern: string;
      matchType: RuleMatchType;
      priority: number;
      normalizedPayee: string;
    }>,
    options?: { replaceExisting?: boolean }
  ) => BulkAliasImportSummary;
  onClearAllAliases: () => void;
  // Stage 2: Normalized Payee -> Category/Subcategory mappings
  onUpdateMapping: (mappingId: string, updates: Partial<PayeeCategoryMapping>) => void;
  onDeleteMapping: (mappingId: string) => void;
  onBulkApplyMappings: (
    entries: Array<{
      normalizedPayee: string;
      category: string;
      subcategory: string;
    }>,
    importedCategoriesConfig?: CategoryConfig,
    options?: { replaceExisting?: boolean }
  ) => BulkMappingImportSummary;
  onClearAllMappings: () => void;
  // Categories & Transactions CSV sync
  onUpdateCategories: (next: CategoryConfig) => void;
  onImportTransactionsCsv: (
    mergedTransactions: Transaction[],
    newFiles: ImportedFileRecord[]
  ) => void;
  onApplyStarterPresets?: () => void;
}

type AliasSortKey =
  | 'priority-asc'
  | 'priority-desc'
  | 'pattern-asc'
  | 'pattern-desc'
  | 'normalized-asc'
  | 'normalized-desc'
  | 'type-asc'
  | 'type-desc';

type SavedMappingSortKey =
  | 'payee-asc'
  | 'payee-desc'
  | 'category-asc'
  | 'category-desc';

export const MappingWorkbench: React.FC<MappingWorkbenchProps> = ({
  transactions,
  categoryConfig,
  aliasConfig,
  mappingConfig,
  excludePayments,
  invertCsvSigns,
  onAddAlias,
  onUpdateAlias,
  onDeleteAlias,
  onBulkApplyAliases,
  onClearAllAliases,
  onUpdateMapping,
  onDeleteMapping,
  onBulkApplyMappings,
  onClearAllMappings,
  onUpdateCategories,
  onImportTransactionsCsv,
  onApplyStarterPresets,
}) => {
  const txUploadRef = useRef<HTMLInputElement>(null);
  const catUploadRef = useRef<HTMLInputElement>(null);
  const aliasUploadRef = useRef<HTMLInputElement>(null);
  const mappingUploadRef = useRef<HTMLInputElement>(null);

  const [activeStage, setActiveStage] = useState<'mappings' | 'aliases'>('mappings');
  const [replaceOnUpload, setReplaceOnUpload] = useState(true);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const isDesktop = isTauriDesktop();

  // ---------------- Stage 1: Payee Aliases state ----------------
  const [rawPayeeMode, setRawPayeeMode] = useState<'unaliased' | 'all'>('unaliased');
  const [rawSearch, setRawSearch] = useState('');
  const [rawSort, setRawSort] = useState<'spend' | 'count' | 'alpha'>('spend');
  const [rawDraftTargets, setRawDraftTargets] = useState<Record<string, string>>({});
  const [rawDraftMatchTypes, setRawDraftMatchTypes] = useState<Record<string, RuleMatchType>>({});

  const [newAliasPattern, setNewAliasPattern] = useState('');
  const [newAliasMatchType, setNewAliasMatchType] = useState<RuleMatchType>('contains');
  const [newAliasPriority, setNewAliasPriority] = useState(50);
  const [newAliasTarget, setNewAliasTarget] = useState('');

  const [aliasSort, setAliasSort] = useState<AliasSortKey>('priority-asc');
  const [aliasSearch, setAliasSearch] = useState('');
  const [editingAliasCell, setEditingAliasCell] = useState<{
    id: string;
    field: 'pattern' | 'normalizedPayee';
  } | null>(null);
  const [editingAliasText, setEditingAliasText] = useState('');
  const cancelAliasEditRef = useRef(false);

  // ---------------- Stage 2: Normalized Payee -> Category state ----------------
  const [clusterMode, setClusterMode] = useState<'unmapped' | 'all'>('unmapped');
  const [clusterSearch, setClusterSearch] = useState('');
  const [clusterSort, setClusterSort] = useState<'spend' | 'count' | 'alpha'>('spend');
  const [clusterSelections, setClusterSelections] = useState<
    Record<string, { category: string; subcategory: string }>
  >({});

  const [inlineNewCatRow, setInlineNewCatRow] = useState<string | null>(null);
  const [inlineCatInput, setInlineCatInput] = useState('');
  const [inlineCatSubInput, setInlineCatSubInput] = useState('');
  const [inlineNewSubRow, setInlineNewSubRow] = useState<string | null>(null);
  const [inlineSubInput, setInlineSubInput] = useState('');

  const [savedMappingSort, setSavedMappingSort] = useState<SavedMappingSortKey>('payee-asc');
  const [savedMappingSearch, setSavedMappingSearch] = useState('');
  const [editingMappingId, setEditingMappingId] = useState<string | null>(null);
  const [editingMappingPayee, setEditingMappingPayee] = useState('');
  const cancelMappingEditRef = useRef(false);

  // ---------------- Derived Data ----------------
  const activeTxs = useMemo(
    () => filterActiveSpending(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const rawPayeeClusters = useMemo(
    () => computeRawPayeeClusters(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const unaliasedCount = useMemo(
    () => rawPayeeClusters.filter((r) => r.aliasSource === 'raw').length,
    [rawPayeeClusters]
  );

  const visibleRawPayees = useMemo(() => {
    const base =
      rawPayeeMode === 'unaliased'
        ? rawPayeeClusters.filter((r) => r.aliasSource === 'raw')
        : rawPayeeClusters;
    const q = rawSearch.trim().toLowerCase();
    const filtered = q
      ? base.filter(
          (r) =>
            r.rawPayee.toLowerCase().includes(q) ||
            r.resolvedNormalizedPayee.toLowerCase().includes(q)
        )
      : base;

    return [...filtered].sort((a, b) => {
      if (rawSort === 'count') return b.transactionCount - a.transactionCount;
      if (rawSort === 'alpha') {
        return a.rawPayee.localeCompare(b.rawPayee, undefined, { sensitivity: 'base' });
      }
      return b.totalSpend - a.totalSpend;
    });
  }, [rawPayeeClusters, rawPayeeMode, rawSearch, rawSort]);

  const liveAliasPreview = useMemo(() => {
    if (!newAliasPattern.trim()) return { count: 0, spend: 0 };
    const draft = { pattern: newAliasPattern, matchType: newAliasMatchType };
    let count = 0;
    let spend = 0;
    for (const tx of activeTxs) {
      if (testAliasMatches(draft, tx.description)) {
        count++;
        spend += tx.amount;
      }
    }
    return { count, spend };
  }, [newAliasPattern, newAliasMatchType, activeTxs]);

  const visibleSavedAliases = useMemo(() => {
    const q = aliasSearch.trim().toLowerCase();
    const filtered = q
      ? aliasConfig.rules.filter(
          (r) =>
            r.pattern.toLowerCase().includes(q) ||
            r.normalizedPayee.toLowerCase().includes(q) ||
            r.matchType.toLowerCase().includes(q)
        )
      : aliasConfig.rules;

    return [...filtered].sort((a, b) => {
      switch (aliasSort) {
        case 'priority-asc':
          return (
            a.priority - b.priority ||
            b.pattern.length - a.pattern.length ||
            a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
        case 'priority-desc':
          return (
            b.priority - a.priority ||
            a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
        case 'pattern-asc':
          return (
            a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' }) ||
            a.priority - b.priority
          );
        case 'pattern-desc':
          return (
            b.pattern.localeCompare(a.pattern, undefined, { sensitivity: 'base' }) ||
            a.priority - b.priority
          );
        case 'normalized-asc':
          return (
            a.normalizedPayee.localeCompare(b.normalizedPayee, undefined, {
              sensitivity: 'base',
            }) || a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
        case 'normalized-desc':
          return (
            b.normalizedPayee.localeCompare(a.normalizedPayee, undefined, {
              sensitivity: 'base',
            }) || a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
        case 'type-asc':
          return (
            a.matchType.localeCompare(b.matchType, undefined, { sensitivity: 'base' }) ||
            a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
        case 'type-desc':
          return (
            b.matchType.localeCompare(a.matchType, undefined, { sensitivity: 'base' }) ||
            a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
      }
    });
  }, [aliasConfig.rules, aliasSearch, aliasSort]);

  const unmappedRawClusters = useMemo(
    () => computeUnmappedClusters(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const allRawClusters = useMemo(
    () => computeAllMerchantClusters(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const visibleClusters = useMemo(() => {
    const base = clusterMode === 'unmapped' ? unmappedRawClusters : allRawClusters;
    const q = clusterSearch.trim().toLowerCase();
    const filtered = q
      ? base.filter(
          (c) =>
            c.normalizedMerchant.toLowerCase().includes(q) ||
            c.sampleDescriptions.some((d) => d.toLowerCase().includes(q)) ||
            (c.currentCategory || '').toLowerCase().includes(q) ||
            (c.currentSubcategory || '').toLowerCase().includes(q)
        )
      : base;

    return [...filtered].sort((a, b) => {
      if (clusterSort === 'count') return b.transactionCount - a.transactionCount;
      if (clusterSort === 'alpha') {
        return a.normalizedMerchant.localeCompare(b.normalizedMerchant, undefined, {
          sensitivity: 'base',
        });
      }
      return b.totalSpend - a.totalSpend;
    });
  }, [clusterMode, unmappedRawClusters, allRawClusters, clusterSearch, clusterSort]);

  const visibleSavedMappings = useMemo(() => {
    const q = savedMappingSearch.trim().toLowerCase();
    const filtered = q
      ? mappingConfig.mappings.filter(
          (m) =>
            m.normalizedPayee.toLowerCase().includes(q) ||
            m.category.toLowerCase().includes(q) ||
            m.subcategory.toLowerCase().includes(q)
        )
      : mappingConfig.mappings;

    return [...filtered].sort((a, b) => {
      switch (savedMappingSort) {
        case 'payee-asc':
          return a.normalizedPayee.localeCompare(b.normalizedPayee, undefined, {
            sensitivity: 'base',
          });
        case 'payee-desc':
          return b.normalizedPayee.localeCompare(a.normalizedPayee, undefined, {
            sensitivity: 'base',
          });
        case 'category-asc':
          return (
            a.category.localeCompare(b.category, undefined, { sensitivity: 'base' }) ||
            a.subcategory.localeCompare(b.subcategory, undefined, { sensitivity: 'base' }) ||
            a.normalizedPayee.localeCompare(b.normalizedPayee, undefined, {
              sensitivity: 'base',
            })
          );
        case 'category-desc':
          return (
            b.category.localeCompare(a.category, undefined, { sensitivity: 'base' }) ||
            b.subcategory.localeCompare(a.subcategory, undefined, { sensitivity: 'base' }) ||
            a.normalizedPayee.localeCompare(b.normalizedPayee, undefined, {
              sensitivity: 'base',
            })
          );
      }
    });
  }, [mappingConfig.mappings, savedMappingSearch, savedMappingSort]);

  const unknownStats = useMemo(() => {
    let unknownCount = 0;
    let unknownSpend = 0;
    let totalSpend = 0;
    for (const t of activeTxs) {
      totalSpend += t.amount;
      if (t.category === UNKNOWN_CATEGORY) {
        unknownCount++;
        unknownSpend += t.amount;
      }
    }
    return {
      unknownCount,
      unknownSpend,
      totalCount: activeTxs.length,
      totalSpend,
      mappedPct: totalSpend > 0 ? ((totalSpend - unknownSpend) / totalSpend) * 100 : 0,
    };
  }, [activeTxs]);

  const pendingBulkCount = useMemo(() => {
    return Object.entries(clusterSelections).filter(
      ([, sel]) => sel.category && sel.category !== UNKNOWN_CATEGORY
    ).length;
  }, [clusterSelections]);

  // ---------------- Stage 1 Handlers ----------------
  const toggleAliasSort = (col: 'priority' | 'type' | 'pattern' | 'normalized') => {
    setAliasSort((prev) => (prev === `${col}-asc` ? `${col}-desc` : `${col}-asc`));
  };

  const renderAliasSortIcon = (col: 'priority' | 'type' | 'pattern' | 'normalized') => {
    if (aliasSort === `${col}-asc`) return <ArrowUp className="w-3 h-3 text-teal-700" />;
    if (aliasSort === `${col}-desc`) return <ArrowDown className="w-3 h-3 text-teal-700" />;
    return <ArrowUpDown className="w-3 h-3 text-slate-400" />;
  };

  const startEditingAlias = (rule: PayeeAliasRule, field: 'pattern' | 'normalizedPayee') => {
    cancelAliasEditRef.current = false;
    setEditingAliasCell({ id: rule.id, field });
    setEditingAliasText(rule[field]);
  };

  const commitAliasEdit = (rule: PayeeAliasRule, field: 'pattern' | 'normalizedPayee') => {
    if (cancelAliasEditRef.current) {
      cancelAliasEditRef.current = false;
      setEditingAliasCell(null);
      return;
    }
    const trimmed = editingAliasText.trim();
    if (trimmed && trimmed !== rule[field]) {
      onUpdateAlias(rule.id, { [field]: trimmed });
    }
    setEditingAliasCell(null);
  };

  const cancelAliasEdit = () => {
    cancelAliasEditRef.current = true;
    setEditingAliasCell(null);
    setEditingAliasText('');
  };

  const handleSaveInlineRawAlias = (rawPayee: string, defaultTarget: string) => {
    const target = (rawDraftTargets[rawPayee] ?? defaultTarget).trim();
    const matchType = rawDraftMatchTypes[rawPayee] || 'contains';
    if (!target) return;
    onBulkApplyAliases([
      {
        pattern: rawPayee,
        matchType,
        priority: 50,
        normalizedPayee: target,
      },
    ]);
    setRawDraftTargets((prev) => {
      const next = { ...prev };
      delete next[rawPayee];
      return next;
    });
  };

  const handleCreateCustomAlias = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAliasPattern.trim() || !newAliasTarget.trim()) return;
    onAddAlias({
      pattern: newAliasPattern.trim(),
      matchType: newAliasMatchType,
      normalizedPayee: newAliasTarget.trim(),
      priority: Number(newAliasPriority) || 50,
    });
    setNewAliasPattern('');
    setNewAliasTarget('');
  };

  // ---------------- Stage 2 Handlers ----------------
  const toggleSavedMappingSort = (col: 'payee' | 'category') => {
    setSavedMappingSort((prev) => (prev === `${col}-asc` ? `${col}-desc` : `${col}-asc`));
  };

  const renderMappingSortIcon = (col: 'payee' | 'category') => {
    if (savedMappingSort === `${col}-asc`) return <ArrowUp className="w-3 h-3 text-teal-700" />;
    if (savedMappingSort === `${col}-desc`) return <ArrowDown className="w-3 h-3 text-teal-700" />;
    return <ArrowUpDown className="w-3 h-3 text-slate-400" />;
  };

  const startEditingMappingPayee = (mapping: PayeeCategoryMapping) => {
    cancelMappingEditRef.current = false;
    setEditingMappingId(mapping.id);
    setEditingMappingPayee(mapping.normalizedPayee);
  };

  const commitMappingPayeeEdit = (mapping: PayeeCategoryMapping) => {
    if (cancelMappingEditRef.current) {
      cancelMappingEditRef.current = false;
      setEditingMappingId(null);
      return;
    }
    const trimmed = editingMappingPayee.trim();
    if (trimmed && trimmed !== mapping.normalizedPayee) {
      onUpdateMapping(mapping.id, { normalizedPayee: trimmed });
    }
    setEditingMappingId(null);
  };

  const cancelMappingPayeeEdit = () => {
    cancelMappingEditRef.current = true;
    setEditingMappingId(null);
    setEditingMappingPayee('');
  };

  const handleSaveInlineNewCategory = (merchantKey: string) => {
    const catName = inlineCatInput.trim();
    if (!catName || catName.toLowerCase() === UNKNOWN_CATEGORY.toLowerCase()) return;
    const subName = inlineCatSubInput.trim() || 'General';

    const { next } = mergeCategoriesIntoConfig(categoryConfig, [
      { category: catName, subcategory: subName },
    ]);
    onUpdateCategories(next);

    const canonicalCat =
      next.categories.find((c) => c.name.toLowerCase() === catName.toLowerCase())?.name ||
      catName;
    const canonicalObj = next.categories.find((c) => c.name === canonicalCat);
    const canonicalSub =
      canonicalObj?.subcategories.find(
        (s) => s.toLowerCase() === subName.toLowerCase()
      ) ||
      canonicalObj?.subcategories[0] ||
      subName;

    setClusterSelections((prev) => ({
      ...prev,
      [merchantKey]: { category: canonicalCat, subcategory: canonicalSub },
    }));
    setInlineNewCatRow(null);
    setInlineCatInput('');
    setInlineCatSubInput('');
  };

  const handleSaveInlineNewSubcategory = (merchantKey: string, targetCatName: string) => {
    const subName = inlineSubInput.trim();
    if (!subName || subName.toLowerCase() === UNKNOWN_SUBCATEGORY.toLowerCase()) return;

    const { next } = mergeCategoriesIntoConfig(categoryConfig, [
      { category: targetCatName, subcategory: subName },
    ]);
    onUpdateCategories(next);

    const catObj = next.categories.find((c) => c.name === targetCatName);
    const canonicalSub =
      catObj?.subcategories.find((s) => s.toLowerCase() === subName.toLowerCase()) ||
      subName;

    setClusterSelections((prev) => ({
      ...prev,
      [merchantKey]: { category: targetCatName, subcategory: canonicalSub },
    }));
    setInlineNewSubRow(null);
    setInlineSubInput('');
  };

  const handleApplyClusterRow = (
    normalizedPayee: string,
    sel: { category: string; subcategory: string }
  ) => {
    onBulkApplyMappings([
      {
        normalizedPayee,
        category: sel.category,
        subcategory: sel.subcategory,
      },
    ]);
    setClusterSelections((prev) => {
      const next = { ...prev };
      delete next[normalizedPayee];
      return next;
    });
  };

  const handleApplyAllSelectedRows = () => {
    const entries = Object.entries(clusterSelections)
      .filter(([, sel]) => sel.category && sel.category !== UNKNOWN_CATEGORY)
      .map(([normalizedPayee, sel]) => ({
        normalizedPayee,
        category: sel.category,
        subcategory: sel.subcategory,
      }));
    if (entries.length === 0) return;

    const res = onBulkApplyMappings(entries);
    setClusterSelections({});
    setStatusBanner(
      `Applied ${entries.length} payee mappings (${res.mappingsAdded} added, ${res.mappingsUpdated} updated).`
    );
  };

  // ---------------- 4-File Import/Export Handlers ----------------
  const handleDownloadTransactionsCsv = () => {
    const csv = generateCsvExport(activeTxs);
    downloadTextFile(csv, 'transactions.csv', 'text/csv');
  };

  const handleUploadTransactionsCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusBanner(null);
    try {
      const text = await file.text();
      const parsed = await parseCsvStatement(text, file.name, file.name, invertCsvSigns);
      const { merged, addedCount, duplicateCount } = deduplicateTransactions([], parsed);
      const record: ImportedFileRecord = {
        id: `file_${Date.now()}`,
        name: file.name,
        relativePath: file.name,
        size: file.size,
        type: 'csv',
        status: 'parsed',
        transactionCount: merged.length,
        parsedAt: new Date().toISOString(),
      };
      onImportTransactionsCsv(merged, [record]);
      setStatusBanner(
        `Loaded ${addedCount.toLocaleString()} transactions from ${file.name} (${duplicateCount.toLocaleString()} duplicates skipped).`
      );
    } catch (err) {
      setStatusBanner(
        err instanceof Error ? err.message : 'Failed to parse uploaded transactions CSV.'
      );
    }
    e.target.value = '';
  };

  const handleDownloadCategoriesCsv = () => {
    downloadTextFile(buildCategoriesCsv(categoryConfig), 'categories.csv', 'text/csv');
  };

  const handleUploadCategoriesFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusBanner(null);
    try {
      const text = await file.text();
      const parsed = parseCategoriesFile(file.name, text, categoryConfig);
      if (parsed.error || !parsed.config) {
        setStatusBanner(parsed.error || 'Failed to parse categories file.');
        e.target.value = '';
        return;
      }
      onUpdateCategories(parsed.config);
      setStatusBanner(
        `Updated categories from ${file.name}: ${parsed.categoryCount} categories and ${parsed.subcategoryCount} subcategories.`
      );
    } catch {
      setStatusBanner('Failed to read categories file.');
    }
    e.target.value = '';
  };

  const handleDownloadAliasesCsv = () => {
    downloadTextFile(
      buildPayeeAliasesCsv(transactions, aliasConfig, excludePayments),
      'payee-aliases.csv',
      'text/csv'
    );
  };

  const handleUploadAliasesFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusBanner(null);
    try {
      const text = await file.text();
      const parsed = parsePayeeAliasesFile(file.name, text);
      if (parsed.error) {
        setStatusBanner(parsed.error);
        e.target.value = '';
        return;
      }
      const res = onBulkApplyAliases(parsed.entries, { replaceExisting: replaceOnUpload });
      setRawDraftTargets({});
      setStatusBanner(
        `${replaceOnUpload ? 'Replaced' : 'Merged'} payee aliases from ${file.name}: ${res.added} added, ${res.updated} updated, ${res.removed} removed.`
      );
    } catch {
      setStatusBanner('Failed to read payee aliases file.');
    }
    e.target.value = '';
  };

  const handleDownloadMappingsCsv = () => {
    downloadTextFile(
      buildPayeeMappingCsv(transactions, mappingConfig, excludePayments),
      'payee-mappings.csv',
      'text/csv'
    );
  };

  const handleUploadMappingsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusBanner(null);
    try {
      const text = await file.text();
      const parsed = parsePayeeMappingFile(file.name, text);
      if (parsed.error) {
        setStatusBanner(parsed.error);
        e.target.value = '';
        return;
      }
      const res = onBulkApplyMappings(parsed.entries, parsed.importedCategoriesConfig, {
        replaceExisting: replaceOnUpload,
      });
      setClusterSelections({});
      setStatusBanner(
        `${replaceOnUpload ? 'Replaced' : 'Merged'} payee mappings from ${file.name}: ${res.mappingsAdded} added, ${res.mappingsUpdated} updated, ${res.mappingsRemoved} removed (${res.addedCategories} new categories, ${res.addedSubcategories} new subcategories synced).`
      );
    } catch {
      setStatusBanner('Failed to read payee mappings file.');
    }
    e.target.value = '';
  };

  const handleSaveAllFourCsvsToFolder = async () => {
    try {
      const folder = await pickNativeFolder('Choose Folder to Export All 4 CSV Files');
      if (!folder) return;
      await writeNativeTextFile(
        joinNativePath(folder, 'transactions.csv'),
        generateCsvExport(activeTxs)
      );
      await writeNativeTextFile(
        joinNativePath(folder, 'categories.csv'),
        buildCategoriesCsv(categoryConfig)
      );
      await writeNativeTextFile(
        joinNativePath(folder, 'payee-aliases.csv'),
        buildPayeeAliasesCsv(transactions, aliasConfig, excludePayments)
      );
      await writeNativeTextFile(
        joinNativePath(folder, 'payee-mappings.csv'),
        buildPayeeMappingCsv(transactions, mappingConfig, excludePayments)
      );
      setStatusBanner(
        `Saved transactions.csv, categories.csv, payee-aliases.csv, and payee-mappings.csv to ${folder}`
      );
    } catch (err) {
      setStatusBanner(
        err instanceof Error ? `Desktop export failed: ${err.message}` : 'Desktop export failed.'
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Hidden file inputs for all 4 CSV files */}
      <input
        ref={txUploadRef}
        type="file"
        accept=".csv"
        className="hidden"
        onChange={handleUploadTransactionsCsv}
      />
      <input
        ref={catUploadRef}
        type="file"
        accept=".csv,.json"
        className="hidden"
        onChange={handleUploadCategoriesFile}
      />
      <input
        ref={aliasUploadRef}
        type="file"
        accept=".csv,.json"
        className="hidden"
        onChange={handleUploadAliasesFile}
      />
      <input
        ref={mappingUploadRef}
        type="file"
        accept=".csv,.json"
        className="hidden"
        onChange={handleUploadMappingsFile}
      />

      {/* 4-File Import/Export Hub + Coverage */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Two-Stage Payee Normalization &amp; Category Mapping
            </h2>
            <p className="text-sm text-slate-500 mt-1 max-w-3xl">
              Step 1 (<span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">payee-aliases.csv</span>) maps raw statement payees to clean <strong>Normalized Payees</strong> using pattern rules. Step 2 (<span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">payee-mappings.csv</span>) maps each Normalized Payee directly to a Category &amp; Subcategory.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isDesktop && (
              <button
                type="button"
                onClick={handleSaveAllFourCsvsToFolder}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap shrink-0"
              >
                <FolderDown className="w-3.5 h-3.5" />
                Save All 4 CSVs to Folder
              </button>
            )}
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={replaceOnUpload}
                onChange={(e) => setReplaceOnUpload(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>Replace existing rules/mappings on CSV import</span>
            </label>
          </div>
        </div>

        {/* 4 Files Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* 1. transactions.csv */}
          <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/70 flex flex-col justify-between gap-3">
            <div>
              <div className="font-mono text-xs font-semibold text-slate-900">
                transactions.csv
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {activeTxs.length.toLocaleString()} transactions with Payee, NormalizedPayee, Category &amp; Subcategory
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={activeTxs.length === 0}
                onClick={handleDownloadTransactionsCsv}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 rounded"
              >
                <Download className="w-3 h-3" />
                Export
              </button>
              <button
                type="button"
                onClick={() => txUploadRef.current?.click()}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded"
              >
                <Upload className="w-3 h-3" />
                Import
              </button>
            </div>
          </div>

          {/* 2. categories.csv */}
          <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/70 flex flex-col justify-between gap-3">
            <div>
              <div className="font-mono text-xs font-semibold text-slate-900">
                categories.csv
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {categoryConfig.categories.length} categories &amp;{' '}
                {categoryConfig.categories.reduce((s, c) => s + c.subcategories.length, 0)} subcategories
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadCategoriesCsv}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded"
              >
                <Download className="w-3 h-3" />
                Export
              </button>
              <button
                type="button"
                onClick={() => catUploadRef.current?.click()}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded"
              >
                <Upload className="w-3 h-3" />
                Import
              </button>
            </div>
          </div>

          {/* 3. payee-aliases.csv */}
          <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/70 flex flex-col justify-between gap-3">
            <div>
              <div className="font-mono text-xs font-semibold text-slate-900">
                payee-aliases.csv
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {aliasConfig.rules.length} alias rules ({unaliasedCount} un-aliased payees)
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={rawPayeeClusters.length === 0 && aliasConfig.rules.length === 0}
                onClick={handleDownloadAliasesCsv}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 rounded"
              >
                <Download className="w-3 h-3" />
                Export
              </button>
              <button
                type="button"
                onClick={() => aliasUploadRef.current?.click()}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
              >
                <Upload className="w-3 h-3" />
                Import
              </button>
            </div>
          </div>

          {/* 4. payee-mappings.csv */}
          <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/70 flex flex-col justify-between gap-3">
            <div>
              <div className="font-mono text-xs font-semibold text-slate-900">
                payee-mappings.csv
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {mappingConfig.mappings.length} normalized payee mappings ({unmappedRawClusters.length} unmapped)
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={allRawClusters.length === 0 && mappingConfig.mappings.length === 0}
                onClick={handleDownloadMappingsCsv}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 rounded"
              >
                <Download className="w-3 h-3" />
                Export
              </button>
              <button
                type="button"
                onClick={() => mappingUploadRef.current?.click()}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
              >
                <Upload className="w-3 h-3" />
                Import
              </button>
            </div>
          </div>
        </div>

        {statusBanner && (
          <div className="px-4 py-2.5 bg-teal-50 border border-teal-200 rounded-md text-xs text-teal-900">
            {statusBanner}
          </div>
        )}

        {/* Coverage Progress Bar */}
        <div className="pt-2 border-t border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
            <span className="text-slate-600">
              Categorization Coverage:{' '}
              <strong className="font-mono text-slate-900 tabular-nums">
                {unknownStats.mappedPct.toFixed(1)}%
              </strong>{' '}
              of total spend mapped
            </span>
            <span className="text-slate-500 font-mono tabular-nums">
              {unknownStats.unknownCount.toLocaleString()} Unknown transactions (
              {formatCurrency(unknownStats.unknownSpend)}) remaining
            </span>
          </div>
          <div className="w-full h-2.5 bg-amber-100 rounded-xs overflow-hidden">
            <div
              className="h-full bg-teal-700 transition-all duration-300"
              style={{ width: `${Math.min(100, unknownStats.mappedPct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Stage Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg text-xs">
          <button
            type="button"
            onClick={() => setActiveStage('aliases')}
            className={`px-4 py-2 rounded-md font-medium transition-colors whitespace-nowrap ${
              activeStage === 'aliases'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            1. Payee Aliases ({aliasConfig.rules.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveStage('mappings')}
            className={`px-4 py-2 rounded-md font-medium transition-colors whitespace-nowrap ${
              activeStage === 'mappings'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            2. Category Mappings ({mappingConfig.mappings.length})
          </button>
        </div>

        {onApplyStarterPresets && (unmappedRawClusters.length > 0 || unaliasedCount > 0) && (
          <button
            type="button"
            onClick={onApplyStarterPresets}
            className="px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap shrink-0"
          >
            Load Common Aliases &amp; Mappings
          </button>
        )}
      </div>

      {/* =========================================================================
          STAGE 1: PAYEE ALIASES (Raw Payee -> Normalized Payee)
         ========================================================================= */}
      {activeStage === 'aliases' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {rawPayeeMode === 'unaliased' ? 'Un-aliased Raw Payees' : 'All Raw Payees'} (
                  {visibleRawPayees.length.toLocaleString()})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Normalize raw statement descriptions into clean payee names (e.g., <span className="font-mono">BESTBUY WATERLOO ON</span> → <span className="font-mono">BESTBUY</span>), or export <span className="font-mono">payee-aliases.csv</span> for bulk cleanup.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
                  <button
                    type="button"
                    onClick={() => setRawPayeeMode('unaliased')}
                    className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                      rawPayeeMode === 'unaliased'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Un-aliased ({unaliasedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRawPayeeMode('all')}
                    className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                      rawPayeeMode === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All Raw ({rawPayeeClusters.length})
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={rawSearch}
                    onChange={(e) => setRawSearch(e.target.value)}
                    placeholder="Filter raw payees..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md w-48 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <select
                  aria-label="Sort raw payees"
                  value={rawSort}
                  onChange={(e) => setRawSort(e.target.value as 'spend' | 'count' | 'alpha')}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="spend">Sort by Highest Spend</option>
                  <option value="count">Sort by Most Frequent</option>
                  <option value="alpha">Sort by Payee (A–Z)</option>
                </select>
              </div>
            </div>

            {visibleRawPayees.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-md">
                <p className="text-sm font-medium text-slate-700">
                  {activeTxs.length === 0
                    ? 'No transactions loaded yet. Upload transactions.csv or scan statements first.'
                    : rawPayeeMode === 'unaliased'
                    ? 'All active raw payees are covered by alias rules.'
                    : 'No raw payees match your filter.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[420px] overflow-y-auto border border-slate-200 rounded-md">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 z-10">
                    <tr>
                      <th className="text-left font-medium py-2.5 px-3">Raw Payee (from Statement)</th>
                      <th className="text-left font-medium py-2.5 px-3">Span</th>
                      <th className="text-right font-medium py-2.5 px-3">Tx</th>
                      <th className="text-right font-medium py-2.5 px-3">Total Spend</th>
                      <th className="text-left font-medium py-2.5 px-3">Normalized Payee</th>
                      <th className="text-left font-medium py-2.5 px-3">Match</th>
                      <th className="text-right font-medium py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleRawPayees.slice(0, 150).map((raw) => {
                      const draftVal = rawDraftTargets[raw.rawPayee] ?? raw.resolvedNormalizedPayee;
                      const draftType = rawDraftMatchTypes[raw.rawPayee] ?? 'contains';
                      const isModified = draftVal.trim() !== raw.resolvedNormalizedPayee;
                      return (
                        <tr key={raw.rawPayee} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-900 max-w-xs">
                            <div className="truncate" title={raw.rawPayee}>
                              {raw.rawPayee}
                            </div>
                            {raw.aliasSource === 'alias' && (
                              <span className="text-[10px] font-sans text-teal-700">
                                Aliased → {raw.resolvedNormalizedPayee}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                            {raw.firstYear === raw.lastYear
                              ? raw.firstYear
                              : `${raw.firstYear}–${raw.lastYear}`}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-700 tabular-nums">
                            {raw.transactionCount.toLocaleString()}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {formatCurrency(raw.totalSpend)}
                          </td>
                          <td className="py-2 px-3 min-w-[200px]">
                            <input
                              type="text"
                              value={draftVal}
                              onChange={(e) =>
                                setRawDraftTargets((prev) => ({
                                  ...prev,
                                  [raw.rawPayee]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveInlineRawAlias(raw.rawPayee, raw.resolvedNormalizedPayee);
                                }
                              }}
                              aria-label={`Normalized payee for ${raw.rawPayee}`}
                              className="w-full px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={draftType}
                              onChange={(e) =>
                                setRawDraftMatchTypes((prev) => ({
                                  ...prev,
                                  [raw.rawPayee]: e.target.value as RuleMatchType,
                                }))
                              }
                              aria-label={`Match type for ${raw.rawPayee}`}
                              className="px-2 py-1 text-xs bg-white border border-slate-300 rounded text-slate-700"
                            >
                              <option value="contains">contains</option>
                              <option value="startsWith">startsWith</option>
                              <option value="exact">exact</option>
                            </select>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={!draftVal.trim() || (!isModified && raw.aliasSource === 'alias')}
                              onClick={() =>
                                handleSaveInlineRawAlias(raw.rawPayee, raw.resolvedNormalizedPayee)
                              }
                              className="px-3 py-1 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 rounded transition-colors"
                            >
                              Save Alias
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleCreateCustomAlias}
              className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
            >
              <h3 className="text-base font-semibold text-slate-900">Create Alias Rule</h3>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payee Pattern (Text or Regex)
                </label>
                <input
                  type="text"
                  value={newAliasPattern}
                  onChange={(e) => setNewAliasPattern(e.target.value)}
                  placeholder="e.g. AIRBNB or BESTBUY"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Match Type
                  </label>
                  <select
                    value={newAliasMatchType}
                    onChange={(e) => setNewAliasMatchType(e.target.value as RuleMatchType)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="contains">Contains</option>
                    <option value="startsWith">Starts With</option>
                    <option value="exact">Exact Match</option>
                    <option value="regex">Regex</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Priority
                  </label>
                  <input
                    type="number"
                    value={newAliasPriority}
                    onChange={(e) => setNewAliasPriority(Number(e.target.value))}
                    min={1}
                    max={999}
                    className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Normalized Payee
                </label>
                <input
                  type="text"
                  value={newAliasTarget}
                  onChange={(e) => setNewAliasTarget(e.target.value)}
                  placeholder="e.g. AIRBNB or BESTBUY"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              {newAliasPattern.trim() && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-xs text-slate-600 tabular-nums">
                  Preview: Matches <strong>{liveAliasPreview.count}</strong> transactions (
                  <span className="font-mono">{formatCurrency(liveAliasPreview.spend)}</span>)
                </div>
              )}

              <button
                type="submit"
                disabled={!newAliasPattern.trim() || !newAliasTarget.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-md transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Alias Rule
              </button>
            </form>

            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Saved Payee Aliases ({aliasConfig.rules.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Click any Pattern or Normalized Payee to edit it inline. Exported in{' '}
                    <span className="font-mono">payee-aliases.csv</span>.
                  </p>
                </div>
                {aliasConfig.rules.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearAllAliases}
                    className="text-xs text-rose-700 hover:underline whitespace-nowrap"
                  >
                    Clear All Aliases
                  </button>
                )}
              </div>

              {aliasConfig.rules.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={aliasSearch}
                      onChange={(e) => setAliasSearch(e.target.value)}
                      placeholder="Filter saved aliases by pattern or normalized payee..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                  <select
                    value={aliasSort}
                    onChange={(e) => setAliasSort(e.target.value as AliasSortKey)}
                    aria-label="Sort saved payee aliases"
                    className="text-xs bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  >
                    <option value="priority-asc">Sort: Priority (Low → High)</option>
                    <option value="priority-desc">Sort: Priority (High → Low)</option>
                    <option value="pattern-asc">Sort: Pattern (A → Z)</option>
                    <option value="pattern-desc">Sort: Pattern (Z → A)</option>
                    <option value="normalized-asc">Sort: Normalized Payee (A → Z)</option>
                    <option value="normalized-desc">Sort: Normalized Payee (Z → A)</option>
                    <option value="type-asc">Sort: Match Type (A → Z)</option>
                    <option value="type-desc">Sort: Match Type (Z → A)</option>
                  </select>
                </div>
              )}

              {aliasConfig.rules.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-200 rounded-md text-xs text-slate-500">
                  No payee aliases defined yet. Raw payees pass through as-is until normalized.
                </div>
              ) : visibleSavedAliases.length === 0 ? (
                <div className="py-10 text-center border border-dashed border-slate-200 rounded-md text-xs text-slate-500">
                  No saved aliases match &ldquo;{aliasSearch}&rdquo;.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[380px] overflow-y-auto border border-slate-200 rounded-md">
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-left font-medium py-2 px-3">
                          <button
                            type="button"
                            onClick={() => toggleAliasSort('priority')}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            Pri
                            {renderAliasSortIcon('priority')}
                          </button>
                        </th>
                        <th className="text-left font-medium py-2 px-3">
                          <button
                            type="button"
                            onClick={() => toggleAliasSort('type')}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            Type
                            {renderAliasSortIcon('type')}
                          </button>
                        </th>
                        <th className="text-left font-medium py-2 px-3">
                          <button
                            type="button"
                            onClick={() => toggleAliasSort('pattern')}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            Pattern
                            {renderAliasSortIcon('pattern')}
                          </button>
                        </th>
                        <th className="text-left font-medium py-2 px-3">
                          <button
                            type="button"
                            onClick={() => toggleAliasSort('normalized')}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            Normalized Payee
                            {renderAliasSortIcon('normalized')}
                          </button>
                        </th>
                        <th className="text-right font-medium py-2 px-3">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleSavedAliases.map((rule) => {
                        const isEditingPattern =
                          editingAliasCell?.id === rule.id &&
                          editingAliasCell.field === 'pattern';
                        const isEditingTarget =
                          editingAliasCell?.id === rule.id &&
                          editingAliasCell.field === 'normalizedPayee';

                        return (
                          <tr key={rule.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-mono text-slate-500 tabular-nums">
                              {rule.priority}
                            </td>
                            <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                              {rule.matchType}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-900 min-w-[160px] max-w-[230px]">
                              {isEditingPattern ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editingAliasText}
                                    onChange={(e) => setEditingAliasText(e.target.value)}
                                    onBlur={() => commitAliasEdit(rule, 'pattern')}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        commitAliasEdit(rule, 'pattern');
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        cancelAliasEdit();
                                      }
                                    }}
                                    className="w-full min-w-[110px] px-2 py-1 text-xs font-mono bg-white border border-teal-600 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
                                  />
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => commitAliasEdit(rule, 'pattern')}
                                    className="p-1 text-teal-700 hover:bg-teal-50 rounded shrink-0"
                                    aria-label="Save pattern"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={cancelAliasEdit}
                                    className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded shrink-0"
                                    aria-label="Cancel editing"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => startEditingAlias(rule, 'pattern')}
                                  title={`Click to edit pattern: ${rule.pattern}`}
                                  className="group w-full flex items-center justify-between gap-1.5 text-left px-1.5 py-1 -mx-1.5 -my-1 rounded hover:bg-teal-50/70 transition-colors"
                                >
                                  <span className="truncate">{rule.pattern}</span>
                                  <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
                                </button>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono text-teal-900 font-medium min-w-[160px] max-w-[230px]">
                              {isEditingTarget ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editingAliasText}
                                    onChange={(e) => setEditingAliasText(e.target.value)}
                                    onBlur={() => commitAliasEdit(rule, 'normalizedPayee')}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        commitAliasEdit(rule, 'normalizedPayee');
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        cancelAliasEdit();
                                      }
                                    }}
                                    className="w-full min-w-[110px] px-2 py-1 text-xs font-mono bg-white border border-teal-600 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
                                  />
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => commitAliasEdit(rule, 'normalizedPayee')}
                                    className="p-1 text-teal-700 hover:bg-teal-50 rounded shrink-0"
                                    aria-label="Save normalized payee"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={cancelAliasEdit}
                                    className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded shrink-0"
                                    aria-label="Cancel editing"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => startEditingAlias(rule, 'normalizedPayee')}
                                  title={`Click to edit normalized payee: ${rule.normalizedPayee}`}
                                  className="group w-full flex items-center justify-between gap-1.5 text-left px-1.5 py-1 -mx-1.5 -my-1 rounded hover:bg-teal-50/70 transition-colors"
                                >
                                  <span className="truncate">{rule.normalizedPayee}</span>
                                  <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
                                </button>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => onDeleteAlias(rule.id)}
                                className="p-1 text-slate-400 hover:text-rose-700 rounded"
                                aria-label={`Delete alias ${rule.pattern}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          STAGE 2: PAYEE MAPPINGS (Normalized Payee -> Category & Subcategory)
         ========================================================================= */}
      {activeStage === 'mappings' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {clusterMode === 'unmapped'
                    ? 'Unmapped Normalized Payees'
                    : 'All Normalized Payees'}{' '}
                  ({visibleClusters.length.toLocaleString()})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Maps each <strong>Normalized Payee</strong> directly to a Category &amp; Subcategory. Need to merge variants like <span className="font-mono">AIRBNB *</span> first? Use{' '}
                  <button
                    type="button"
                    onClick={() => setActiveStage('aliases')}
                    className="text-teal-700 hover:underline font-medium"
                  >
                    Payee Aliases
                  </button>
                  .
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
                  <button
                    type="button"
                    onClick={() => setClusterMode('unmapped')}
                    className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                      clusterMode === 'unmapped'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Unmapped ({unmappedRawClusters.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setClusterMode('all')}
                    className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                      clusterMode === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All Payees ({allRawClusters.length})
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={clusterSearch}
                    onChange={(e) => setClusterSearch(e.target.value)}
                    placeholder="Filter normalized payees..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-md w-48 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <select
                  aria-label="Sort normalized payees"
                  value={clusterSort}
                  onChange={(e) => setClusterSort(e.target.value as 'spend' | 'count' | 'alpha')}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="spend">Sort by Highest Spend</option>
                  <option value="count">Sort by Most Frequent</option>
                  <option value="alpha">Sort by Payee (A–Z)</option>
                </select>

                {pendingBulkCount > 0 && (
                  <button
                    type="button"
                    onClick={handleApplyAllSelectedRows}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Apply Selected ({pendingBulkCount})
                  </button>
                )}
              </div>
            </div>

            {visibleClusters.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-md">
                <p className="text-sm font-medium text-slate-700">
                  {activeTxs.length === 0
                    ? 'No transactions loaded yet. Upload transactions.csv or scan statements first.'
                    : clusterMode === 'unmapped'
                    ? 'All normalized payees are categorized. Switch to "All Payees" above to review or edit any mapping.'
                    : 'No payees match your filter.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[460px] overflow-y-auto border border-slate-200 rounded-md">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 z-10">
                    <tr>
                      <th className="text-left font-medium py-2.5 px-3">Normalized Payee</th>
                      <th className="text-left font-medium py-2.5 px-3">Span</th>
                      <th className="text-right font-medium py-2.5 px-3">Tx</th>
                      <th className="text-right font-medium py-2.5 px-3">Total Spend</th>
                      <th className="text-left font-medium py-2.5 px-3">Category &amp; Subcategory</th>
                      <th className="text-right font-medium py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleClusters.slice(0, 150).map((cluster) => {
                      const defaultSel = {
                        category: cluster.currentCategory || UNKNOWN_CATEGORY,
                        subcategory: cluster.currentSubcategory || UNKNOWN_SUBCATEGORY,
                      };
                      const sel = clusterSelections[cluster.normalizedMerchant] || defaultSel;
                      const isUnknownCat =
                        !sel.category || sel.category === UNKNOWN_CATEGORY;
                      const isAddingCat = inlineNewCatRow === cluster.normalizedMerchant;
                      const isAddingSub = inlineNewSubRow === cluster.normalizedMerchant;
                      const hasPendingChange =
                        Boolean(clusterSelections[cluster.normalizedMerchant]) &&
                        (sel.category !== defaultSel.category ||
                          sel.subcategory !== defaultSel.subcategory);

                      return (
                        <tr key={cluster.normalizedMerchant} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 max-w-xs">
                            <div className="font-mono font-medium text-slate-900 truncate">
                              {cluster.normalizedMerchant}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {cluster.sampleDescriptions[0]}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                            {cluster.firstYear === cluster.lastYear
                              ? cluster.firstYear
                              : `${cluster.firstYear}–${cluster.lastYear}`}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-700 tabular-nums">
                            {cluster.transactionCount.toLocaleString()}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                              cluster.currentCategory === UNKNOWN_CATEGORY
                                ? 'text-amber-800'
                                : 'text-slate-900'
                            }`}
                          >
                            {formatCurrency(cluster.totalSpend)}
                          </td>
                          <td className="py-2.5 px-3">
                            {isAddingCat ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="text"
                                  autoFocus
                                  value={inlineCatInput}
                                  onChange={(e) => setInlineCatInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleSaveInlineNewCategory(cluster.normalizedMerchant);
                                    } else if (e.key === 'Escape') {
                                      setInlineNewCatRow(null);
                                    }
                                  }}
                                  placeholder="New category..."
                                  className="px-2 py-1 text-xs bg-white border border-teal-500 rounded w-36 focus:outline-none"
                                />
                                <input
                                  type="text"
                                  value={inlineCatSubInput}
                                  onChange={(e) => setInlineCatSubInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleSaveInlineNewCategory(cluster.normalizedMerchant);
                                    }
                                  }}
                                  placeholder="Subcategory (General)"
                                  className="px-2 py-1 text-xs bg-white border border-slate-300 rounded w-36 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSaveInlineNewCategory(cluster.normalizedMerchant)
                                  }
                                  className="px-2 py-1 text-[11px] font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInlineNewCatRow(null)}
                                  className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : isAddingSub ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-medium text-slate-600">
                                  {sel.category} /
                                </span>
                                <input
                                  type="text"
                                  autoFocus
                                  value={inlineSubInput}
                                  onChange={(e) => setInlineSubInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleSaveInlineNewSubcategory(
                                        cluster.normalizedMerchant,
                                        sel.category
                                      );
                                    } else if (e.key === 'Escape') {
                                      setInlineNewSubRow(null);
                                    }
                                  }}
                                  placeholder="New subcategory..."
                                  className="px-2 py-1 text-xs bg-white border border-teal-500 rounded w-40 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSaveInlineNewSubcategory(
                                      cluster.normalizedMerchant,
                                      sel.category
                                    )
                                  }
                                  className="px-2 py-1 text-[11px] font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInlineNewSubRow(null)}
                                  className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <CategoryCombobox
                                categoryConfig={categoryConfig}
                                category={sel.category}
                                subcategory={sel.subcategory}
                                ariaLabel={`Select category and subcategory for ${cluster.normalizedMerchant}`}
                                onChange={(nextCat, nextSub) => {
                                  setClusterSelections((prev) => ({
                                    ...prev,
                                    [cluster.normalizedMerchant]: {
                                      category: nextCat,
                                      subcategory: nextSub,
                                    },
                                  }));
                                }}
                                onRequestNewCategory={(typed) => {
                                  setInlineNewSubRow(null);
                                  setInlineNewCatRow(cluster.normalizedMerchant);
                                  setInlineCatInput(typed || '');
                                  setInlineCatSubInput('');
                                }}
                                onRequestNewSubcategory={(_cat, typed) => {
                                  setInlineNewCatRow(null);
                                  setInlineNewSubRow(cluster.normalizedMerchant);
                                  setInlineSubInput(typed || '');
                                }}
                              />
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {cluster.currentCategory === UNKNOWN_CATEGORY ? (
                              <button
                                type="button"
                                disabled={isUnknownCat}
                                onClick={() =>
                                  handleApplyClusterRow(cluster.normalizedMerchant, sel)
                                }
                                className="px-3 py-1 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 rounded transition-colors whitespace-nowrap"
                              >
                                Map ({cluster.transactionCount})
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!hasPendingChange}
                                onClick={() =>
                                  handleApplyClusterRow(cluster.normalizedMerchant, sel)
                                }
                                className="px-3 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 disabled:opacity-40 rounded transition-colors whitespace-nowrap"
                              >
                                {isUnknownCat ? 'Reset Unknown' : 'Update'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Saved Normalized Payee Mappings */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Saved Payee Mappings ({mappingConfig.mappings.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Exact Normalized Payee → Category &amp; Subcategory mappings (no pattern matching). Click any Normalized Payee to rename it inline, sort columns, or update its category. Saved in{' '}
                  <span className="font-mono">payee-mappings.csv</span>.
                </p>
              </div>
              {mappingConfig.mappings.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAllMappings}
                  className="text-xs text-rose-700 hover:underline whitespace-nowrap"
                >
                  Reset All to Unknown
                </button>
              )}
            </div>

            {mappingConfig.mappings.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={savedMappingSearch}
                    onChange={(e) => setSavedMappingSearch(e.target.value)}
                    placeholder="Filter saved mappings by normalized payee or category..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <select
                  value={savedMappingSort}
                  onChange={(e) => setSavedMappingSort(e.target.value as SavedMappingSortKey)}
                  aria-label="Sort saved payee mappings"
                  className="text-xs bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500"
                >
                  <option value="payee-asc">Sort: Normalized Payee (A → Z)</option>
                  <option value="payee-desc">Sort: Normalized Payee (Z → A)</option>
                  <option value="category-asc">Sort: Category (A → Z)</option>
                  <option value="category-desc">Sort: Category (Z → A)</option>
                </select>
              </div>
            )}

            {mappingConfig.mappings.length === 0 ? (
              <div className="py-12 text-center border border-dashed border-slate-200 rounded-md text-xs text-slate-500">
                No payee mappings defined yet. All transactions currently map to Unknown / Unknown.
              </div>
            ) : visibleSavedMappings.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-md text-xs text-slate-500">
                No saved mappings match &ldquo;{savedMappingSearch}&rdquo;.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[380px] overflow-y-auto border border-slate-200 rounded-md">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left font-medium py-2 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSavedMappingSort('payee')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Normalized Payee
                          {renderMappingSortIcon('payee')}
                        </button>
                      </th>
                      <th className="text-left font-medium py-2 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSavedMappingSort('category')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Category &amp; Subcategory
                          {renderMappingSortIcon('category')}
                        </button>
                      </th>
                      <th className="text-right font-medium py-2 px-3">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleSavedMappings.map((mapping) => {
                      const isEditing = editingMappingId === mapping.id;
                      return (
                        <tr key={mapping.id} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-900 min-w-[200px] max-w-[300px]">
                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingMappingPayee}
                                  onChange={(e) => setEditingMappingPayee(e.target.value)}
                                  onBlur={() => commitMappingPayeeEdit(mapping)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitMappingPayeeEdit(mapping);
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      cancelMappingPayeeEdit();
                                    }
                                  }}
                                  aria-label={`Edit normalized payee for ${mapping.normalizedPayee}`}
                                  className="w-full min-w-[140px] px-2 py-1 text-xs font-mono bg-white border border-teal-600 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
                                />
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => commitMappingPayeeEdit(mapping)}
                                  className="p-1 text-teal-700 hover:bg-teal-50 rounded shrink-0"
                                  title="Save normalized payee"
                                  aria-label="Save normalized payee"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={cancelMappingPayeeEdit}
                                  className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded shrink-0"
                                  title="Cancel editing"
                                  aria-label="Cancel editing"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startEditingMappingPayee(mapping)}
                                title={`Click to edit normalized payee: ${mapping.normalizedPayee}`}
                                className="group w-full flex items-center justify-between gap-1.5 text-left px-1.5 py-1 -mx-1.5 -my-1 rounded hover:bg-teal-50/70 transition-colors"
                              >
                                <span className="truncate">{mapping.normalizedPayee}</span>
                                <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
                              </button>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <CategoryCombobox
                              categoryConfig={categoryConfig}
                              category={mapping.category}
                              subcategory={mapping.subcategory}
                              ariaLabel={`Category for ${mapping.normalizedPayee}`}
                              onChange={(nextCat, nextSub) => {
                                onUpdateMapping(mapping.id, {
                                  category: nextCat,
                                  subcategory: nextSub,
                                });
                              }}
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => onDeleteMapping(mapping.id)}
                              className="p-1 text-slate-400 hover:text-rose-700 rounded"
                              aria-label={`Delete mapping ${mapping.normalizedPayee}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
