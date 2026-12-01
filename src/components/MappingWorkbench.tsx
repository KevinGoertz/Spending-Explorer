import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  CategorizedTransaction,
  CategoryConfig,
  MappingConfig,
  MappingViewMode,
  PayeeAliasConfig,
  PayeeAliasRule,
  PayeeCategoryMapping,
  RuleMatchType,
  TransactionFilterState,
} from '../types/finance';
import {
  computeRawPayeeClusters,
  computeUnmappedClusters,
  filterActiveSpending,
  formatCurrency,
  testAliasMatches,
  UNKNOWN_CATEGORY,
} from '../utils/categorizer';
import type { RawPayeeCluster } from '../types/finance';
import { CategoryCombobox } from './CategoryCombobox';
import { TransactionsView } from './TransactionsView';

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
  activeMode: MappingViewMode;
  onChangeMode: (mode: MappingViewMode) => void;
  groupTransactions: boolean;
  onToggleGroupTransactions: (grouped: boolean) => void;
  txFilter: TransactionFilterState;
  onChangeTxFilter: (next: TransactionFilterState) => void;
  onBackToOrigin?: () => void;
  onManualCategorize: (txId: string, category: string, subcategory: string) => void;
  onClearManualCategorize?: (txId: string) => void;
  onQuickMapNormalizedPayee: (
    normalizedPayee: string,
    category: string,
    subcategory: string
  ) => void;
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
  // Categories
  onUpdateCategories: (next: CategoryConfig) => void;
  onApplyStarterPresets?: () => void;
  onNavigateToData?: () => void;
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
  activeMode,
  onChangeMode,
  groupTransactions,
  onToggleGroupTransactions,
  txFilter,
  onChangeTxFilter,
  onBackToOrigin,
  onManualCategorize,
  onClearManualCategorize,
  onQuickMapNormalizedPayee,
  onAddAlias,
  onUpdateAlias,
  onDeleteAlias,
  onBulkApplyAliases,
  onClearAllAliases,
  onUpdateMapping,
  onDeleteMapping,
  onClearAllMappings,
  onUpdateCategories,
  onApplyStarterPresets,
  onNavigateToData,
}) => {
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [showSavedRules, setShowSavedRules] = useState(false);

  // ---------------- Stage 1: Payee Aliases state ----------------
  const [rawPayeeMode, setRawPayeeMode] = useState<'unaliased' | 'all'>('unaliased');
  const [rawSearch, setRawSearch] = useState('');
  const [rawSort, setRawSort] = useState<'spend' | 'count' | 'alpha'>('spend');
  const [rawDraftPatterns, setRawDraftPatterns] = useState<Record<string, string>>({});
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

  // ---------------- Saved Mapping Rules state ----------------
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

  const aliasRuleById = useMemo(() => {
    const map = new Map<string, PayeeAliasRule>();
    for (const rule of aliasConfig.rules) {
      map.set(rule.id, rule);
    }
    return map;
  }, [aliasConfig.rules]);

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
      if (field === 'pattern') {
        const existingOther = aliasConfig.rules.find(
          (r) =>
            r.id !== rule.id &&
            r.pattern.trim().toUpperCase() === trimmed.toUpperCase() &&
            r.matchType === rule.matchType
        );
        if (existingOther) {
          onUpdateAlias(existingOther.id, {
            pattern: trimmed,
            normalizedPayee: rule.normalizedPayee,
          });
          onDeleteAlias(rule.id);
          setStatusBanner(
            `Merged Payee Alias rule into "${trimmed}" → "${rule.normalizedPayee}".`
          );
        } else {
          onUpdateAlias(rule.id, { pattern: trimmed });
        }
      } else {
        onUpdateAlias(rule.id, { normalizedPayee: trimmed });
      }
    }
    setEditingAliasCell(null);
  };

  const cancelAliasEdit = () => {
    cancelAliasEditRef.current = true;
    setEditingAliasCell(null);
    setEditingAliasText('');
  };

  const clearRawRowDraft = (rawPayee: string) => {
    setRawDraftPatterns((prev) => {
      if (!(rawPayee in prev)) return prev;
      const next = { ...prev };
      delete next[rawPayee];
      return next;
    });
    setRawDraftTargets((prev) => {
      if (!(rawPayee in prev)) return prev;
      const next = { ...prev };
      delete next[rawPayee];
      return next;
    });
    setRawDraftMatchTypes((prev) => {
      if (!(rawPayee in prev)) return prev;
      const next = { ...prev };
      delete next[rawPayee];
      return next;
    });
  };

  const handleSaveInlineRawAlias = (
    raw: RawPayeeCluster,
    matchedRule?: PayeeAliasRule
  ) => {
    const baselinePattern = matchedRule?.pattern ?? raw.rawPayee;
    const baselineTarget = matchedRule?.normalizedPayee ?? raw.resolvedNormalizedPayee;
    const baselineType: RuleMatchType = matchedRule?.matchType ?? 'contains';

    const pattern = (rawDraftPatterns[raw.rawPayee] ?? baselinePattern).trim();
    const target = (rawDraftTargets[raw.rawPayee] ?? baselineTarget).trim();
    const matchType = rawDraftMatchTypes[raw.rawPayee] ?? baselineType;
    if (!pattern || !target) return;

    const existingOther = aliasConfig.rules.find(
      (r) =>
        r.id !== matchedRule?.id &&
        r.pattern.trim().toUpperCase() === pattern.toUpperCase() &&
        r.matchType === matchType
    );

    if (matchedRule) {
      if (existingOther) {
        onUpdateAlias(existingOther.id, {
          pattern,
          matchType,
          normalizedPayee: target,
        });
        onDeleteAlias(matchedRule.id);
        setStatusBanner(
          `Merged Payee Alias into "${pattern}" → "${target}".`
        );
      } else {
        onUpdateAlias(matchedRule.id, {
          pattern,
          matchType,
          normalizedPayee: target,
        });
        setStatusBanner(
          `Updated Payee Alias "${pattern}" → "${target}".`
        );
      }
    } else {
      onBulkApplyAliases([
        {
          pattern,
          matchType,
          priority: 50,
          normalizedPayee: target,
        },
      ]);
      setStatusBanner(
        `Saved Payee Alias "${pattern}" → "${target}".`
      );
    }

    clearRawRowDraft(raw.rawPayee);
  };

  const handleDeleteRawMatchedAlias = (
    rawPayee: string,
    matchedRule: PayeeAliasRule
  ) => {
    onDeleteAlias(matchedRule.id);
    clearRawRowDraft(rawPayee);
    setStatusBanner(
      `Deleted Payee Alias "${matchedRule.pattern}" → "${matchedRule.normalizedPayee}".`
    );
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

  return (
    <div className="space-y-6">
      {/* Header, Coverage & Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Transactions &amp; Category Mapping
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-3xl">
              Review transactions, toggle <strong>Group transactions</strong> to map payees in the same table, or switch to <strong>Payee Aliases</strong> to manage raw payee alias rules.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onApplyStarterPresets && (unmappedRawClusters.length > 0 || unaliasedCount > 0) && (
              <button
                type="button"
                onClick={onApplyStarterPresets}
                className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap shrink-0"
              >
                Load Common Aliases &amp; Mappings
              </button>
            )}
            {onNavigateToData && (
              <button
                type="button"
                onClick={onNavigateToData}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-slate-500" />
                Import &amp; Export CSVs
              </button>
            )}
          </div>
        </div>

        {/* Categorization Coverage Strip */}
        <div className="pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1.5">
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
          <div className="w-full h-2 bg-amber-100 rounded-xs overflow-hidden">
            <div
              className="h-full bg-teal-700 transition-all duration-300"
              style={{ width: `${Math.min(100, unknownStats.mappedPct)}%` }}
            />
          </div>
        </div>

        {/* Mode Toggle Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div
            role="tablist"
            aria-label="Transactions and Mapping view mode"
            className="inline-flex flex-wrap items-center p-1 bg-slate-100 border border-slate-200 rounded-lg text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'transactions'}
              onClick={() => onChangeMode('transactions')}
              className={`px-4 py-2 rounded-md font-medium transition-colors whitespace-nowrap ${
                activeMode === 'transactions'
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              Transactions &amp; Payees ({activeTxs.length.toLocaleString()})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'aliases'}
              onClick={() => onChangeMode('aliases')}
              className={`px-4 py-2 rounded-md font-medium transition-colors whitespace-nowrap ${
                activeMode === 'aliases'
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              Payee Aliases ({aliasConfig.rules.length.toLocaleString()})
              {unaliasedCount > 0 && (
                <span
                  className={`ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                    activeMode === 'aliases'
                      ? 'bg-teal-800 text-amber-200'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {unaliasedCount} without alias
                </span>
              )}
            </button>
          </div>

          {statusBanner && (
            <div className="px-3 py-1.5 bg-teal-50 border border-teal-200 rounded-md text-xs text-teal-900 flex items-center gap-2">
              <span>{statusBanner}</span>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                className="text-teal-700 hover:text-teal-950"
                aria-label="Dismiss status message"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* =========================================================================
          UNIFIED TRANSACTIONS & NORMALIZED PAYEES VIEW
         ========================================================================= */}
      {activeMode === 'transactions' && (
        <div className="space-y-6">
          <TransactionsView
            transactions={transactions}
            categoryConfig={categoryConfig}
            aliasConfig={aliasConfig}
            excludePayments={excludePayments}
            filter={txFilter}
            onChangeFilter={onChangeTxFilter}
            groupTransactions={groupTransactions}
            onToggleGroupTransactions={onToggleGroupTransactions}
            onBackToOrigin={onBackToOrigin}
            onManualCategorize={onManualCategorize}
            onClearManualCategorize={onClearManualCategorize}
            onUpdateCategories={onUpdateCategories}
            onQuickMapNormalizedPayee={onQuickMapNormalizedPayee}
            onBulkApplyAliases={onBulkApplyAliases}
            onUpdateAlias={onUpdateAlias}
            onDeleteAlias={onDeleteAlias}
          />

          {/* Collapsible Saved Payee Mapping Rules Manager */}
          {mappingConfig.mappings.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg">
              <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setShowSavedRules((prev) => !prev)}
                  className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 hover:text-teal-800"
                >
                  {showSavedRules ? (
                    <ChevronDown className="w-4 h-4 text-slate-500" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500" />
                  )}
                  <span>
                    Saved Payee Mapping Rules ({mappingConfig.mappings.length.toLocaleString()})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onClearAllMappings}
                  className="text-xs text-rose-700 hover:underline whitespace-nowrap"
                >
                  Reset All Rules to Unknown
                </button>
              </div>

              {showSavedRules && (
                <div className="px-5 pb-5 pt-3 border-t border-slate-100 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 min-w-[180px]">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={savedMappingSearch}
                        onChange={(e) => setSavedMappingSearch(e.target.value)}
                        placeholder="Filter saved mapping rules by payee or category..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                    </div>
                  </div>

                  {visibleSavedMappings.length === 0 ? (
                    <div className="py-8 text-center border border-dashed border-slate-200 rounded-md text-xs text-slate-500">
                      No saved mappings match &ldquo;{savedMappingSearch}&rdquo;.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[340px] overflow-y-auto border border-slate-200 rounded-md">
                      <table className="w-full text-xs border-collapse">
                        <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="text-left font-medium py-2 px-3">
                              <button
                                type="button"
                                onClick={() => toggleSavedMappingSort('payee')}
                                className="inline-flex items-center gap-1 hover:text-slate-900"
                              >
                                Payee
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
                                        aria-label={`Edit payee for ${mapping.normalizedPayee}`}
                                        className="w-full min-w-[140px] px-2 py-1 text-xs font-mono bg-white border border-teal-600 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
                                      />
                                      <button
                                        type="button"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => commitMappingPayeeEdit(mapping)}
                                        className="p-1 text-teal-700 hover:bg-teal-50 rounded shrink-0"
                                        title="Save payee"
                                        aria-label="Save payee"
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
                                      title={`Click to edit payee: ${mapping.normalizedPayee}`}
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
              )}
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          STAGE 1: PAYEE ALIASES (Raw Payee -> Normalized Payee)
         ========================================================================= */}
      {activeMode === 'aliases' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {rawPayeeMode === 'unaliased' ? 'Raw Payees Without Alias' : 'All Raw Payees'} (
                  {visibleRawPayees.length.toLocaleString()})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Replace noisy raw payees with a <strong>Payee Alias</strong> whenever a <strong>Payee Search Pattern</strong> matches (e.g., <span className="font-mono">BESTBUY</span> → <span className="font-mono">BESTBUY</span>), or export <span className="font-mono">payee-aliases.csv</span> for bulk cleanup.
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
                    Without Alias ({unaliasedCount})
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
                      <th className="text-left font-medium py-2.5 px-3">Raw Payee</th>
                      <th className="text-left font-medium py-2.5 px-3">Span</th>
                      <th className="text-right font-medium py-2.5 px-3">Tx</th>
                      <th className="text-right font-medium py-2.5 px-3">Total Spend</th>
                      <th className="text-left font-medium py-2.5 px-3">Payee Search Pattern</th>
                      <th className="text-left font-medium py-2.5 px-3">Payee Alias</th>
                      <th className="text-left font-medium py-2.5 px-3">Match</th>
                      <th className="text-right font-medium py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleRawPayees.slice(0, 150).map((raw) => {
                      const matchedRule = raw.matchedAliasId
                        ? aliasRuleById.get(raw.matchedAliasId)
                        : undefined;
                      const baselinePattern = matchedRule?.pattern ?? raw.rawPayee;
                      const baselineTarget =
                        matchedRule?.normalizedPayee ?? raw.resolvedNormalizedPayee;
                      const baselineType: RuleMatchType = matchedRule?.matchType ?? 'contains';

                      const draftPattern = rawDraftPatterns[raw.rawPayee] ?? baselinePattern;
                      const draftVal = rawDraftTargets[raw.rawPayee] ?? baselineTarget;
                      const draftType = rawDraftMatchTypes[raw.rawPayee] ?? baselineType;
                      const isPatternModified = draftPattern.trim() !== baselinePattern;
                      const isTypeModified = draftType !== baselineType;
                      const isModified =
                        draftVal.trim() !== baselineTarget ||
                        isPatternModified ||
                        isTypeModified;
                      const matchedClusterCount =
                        rawDraftPatterns[raw.rawPayee] !== undefined && draftPattern.trim()
                          ? rawPayeeClusters.filter((c) =>
                              testAliasMatches(
                                { pattern: draftPattern, matchType: draftType },
                                c.rawPayee
                              )
                            ).length
                          : null;
                      return (
                        <tr key={raw.rawPayee} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-900 max-w-[220px]">
                            <div className="truncate" title={raw.rawPayee}>
                              {raw.rawPayee}
                            </div>
                            {raw.aliasSource === 'alias' && (
                              <div
                                className="text-[10px] font-sans text-teal-700 truncate"
                                title={
                                  matchedRule
                                    ? `Payee Search Pattern: ${matchedRule.pattern}`
                                    : undefined
                                }
                              >
                                Payee Alias → {raw.resolvedNormalizedPayee}
                              </div>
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
                          <td className="py-2 px-3 min-w-[185px]">
                            <input
                              type="text"
                              value={draftPattern}
                              onChange={(e) =>
                                setRawDraftPatterns((prev) => ({
                                  ...prev,
                                  [raw.rawPayee]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveInlineRawAlias(raw, matchedRule);
                                }
                              }}
                              aria-label={`Payee Search Pattern for ${raw.rawPayee}`}
                              className="w-full px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
                            />
                            {matchedClusterCount !== null && (
                              <div className="text-[10px] text-teal-700 mt-0.5 tabular-nums">
                                Matches {matchedClusterCount} raw payee{matchedClusterCount === 1 ? '' : 's'}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 min-w-[175px]">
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
                                  handleSaveInlineRawAlias(raw, matchedRule);
                                }
                              }}
                              aria-label={`Payee Alias for ${raw.rawPayee}`}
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
                              <option value="regex">regex</option>
                            </select>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={
                                  !draftPattern.trim() ||
                                  !draftVal.trim() ||
                                  (!isModified && raw.aliasSource === 'alias')
                                }
                                onClick={() => handleSaveInlineRawAlias(raw, matchedRule)}
                                className="px-3 py-1 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 rounded transition-colors"
                              >
                                Save Alias
                              </button>
                              {matchedRule && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRawMatchedAlias(raw.rawPayee, matchedRule)}
                                  className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors"
                                  title={`Delete Payee Alias rule "${matchedRule.pattern}" → "${matchedRule.normalizedPayee}"`}
                                  aria-label={`Delete alias for ${raw.rawPayee}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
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
                  Payee Search Pattern (Text or Regex)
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
                  Payee Alias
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
                    Click any Payee Search Pattern or Payee Alias to edit it inline. Exported in{' '}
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
                      placeholder="Filter saved aliases by Payee Search Pattern or Payee Alias..."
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
                    <option value="pattern-asc">Sort: Payee Search Pattern (A → Z)</option>
                    <option value="pattern-desc">Sort: Payee Search Pattern (Z → A)</option>
                    <option value="normalized-asc">Sort: Payee Alias (A → Z)</option>
                    <option value="normalized-desc">Sort: Payee Alias (Z → A)</option>
                    <option value="type-asc">Sort: Match Type (A → Z)</option>
                    <option value="type-desc">Sort: Match Type (Z → A)</option>
                  </select>
                </div>
              )}

              {aliasConfig.rules.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-200 rounded-md text-xs text-slate-500">
                  No payee aliases defined yet. Raw payees pass through as Payee until a Payee Search Pattern matches.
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
                            Payee Search Pattern
                            {renderAliasSortIcon('pattern')}
                          </button>
                        </th>
                        <th className="text-left font-medium py-2 px-3">
                          <button
                            type="button"
                            onClick={() => toggleAliasSort('normalized')}
                            className="inline-flex items-center gap-1 hover:text-slate-900"
                          >
                            Payee Alias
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
                                    aria-label="Save Payee Search Pattern"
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
                                  title={`Click to edit Payee Search Pattern: ${rule.pattern}`}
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
                                    aria-label="Save Payee Alias"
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
                                  title={`Click to edit Payee Alias: ${rule.normalizedPayee}`}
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

    </div>
  );
};
