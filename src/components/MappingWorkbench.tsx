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
  PayeeCategoryMapping,
  RuleMatchType,
  TransactionFilterState,
} from '../types/finance';
import {
  filterActiveSpending,
  formatCurrency,
  testPatternMatches,
  UNKNOWN_CATEGORY,
} from '../utils/categorizer';
import { CategoryCombobox } from './CategoryCombobox';
import { TransactionsView } from './TransactionsView';

interface MappingWorkbenchProps {
  transactions: CategorizedTransaction[];
  categoryConfig: CategoryConfig;
  mappingConfig: MappingConfig;
  excludePayments: boolean;
  groupTransactions: boolean;
  onToggleGroupTransactions: (grouped: boolean) => void;
  txFilter: TransactionFilterState;
  onChangeTxFilter: (next: TransactionFilterState) => void;
  onBackToOrigin?: () => void;
  onManualCategorize: (txId: string, category: string, subcategory: string) => void;
  onClearManualCategorize?: (txId: string) => void;
  onSavePatternMapping: (params: {
    existingRuleId?: string;
    pattern: string;
    matchType: RuleMatchType;
    priority?: number;
    category: string;
    subcategory: string;
  }) => { ruleId: string; clearedOverrides: number };
  onUpdateMapping: (mappingId: string, updates: Partial<PayeeCategoryMapping>) => void;
  onDeleteMapping: (mappingId: string) => void;
  onClearAllMappings: () => void;
  onRestoreStarterMappings?: () => void;
  onUpdateCategories: (next: CategoryConfig) => void;
  onToggleIncludeTransaction?: (txId: string, included: boolean) => void;
  onToggleIncludeTransactionsBulk?: (txIds: string[], included: boolean) => void;
  onNavigateToData?: () => void;
}

type SavedRuleSortKey =
  | 'priority-asc'
  | 'priority-desc'
  | 'pattern-asc'
  | 'pattern-desc'
  | 'category-asc'
  | 'category-desc'
  | 'matches-desc'
  | 'matches-asc';

export const MappingWorkbench: React.FC<MappingWorkbenchProps> = ({
  transactions,
  categoryConfig,
  mappingConfig,
  excludePayments,
  groupTransactions,
  onToggleGroupTransactions,
  txFilter,
  onChangeTxFilter,
  onBackToOrigin,
  onManualCategorize,
  onClearManualCategorize,
  onSavePatternMapping,
  onUpdateMapping,
  onDeleteMapping,
  onClearAllMappings,
  onRestoreStarterMappings,
  onUpdateCategories,
  onToggleIncludeTransaction,
  onToggleIncludeTransactionsBulk,
  onNavigateToData,
}) => {
  const [showSavedRules, setShowSavedRules] = useState(false);
  const [savedSort, setSavedSort] = useState<SavedRuleSortKey>('priority-asc');
  const [savedSearch, setSavedSearch] = useState('');
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editingPattern, setEditingPattern] = useState('');
  const cancelEditRef = useRef(false);

  // Add Rule form inside Saved Pattern Rules panel
  const [newPattern, setNewPattern] = useState('');
  const [newMatchType, setNewMatchType] = useState<RuleMatchType>('contains');
  const [newPriority, setNewPriority] = useState(50);
  const [newCategory, setNewCategory] = useState(UNKNOWN_CATEGORY);
  const [newSubcategory, setNewSubcategory] = useState('Unknown');

  const activeTxs = useMemo(
    () => filterActiveSpending(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const ruleMatchStats = useMemo(() => {
    const map = new Map<string, { count: number; spend: number }>();
    for (const tx of activeTxs) {
      if (!tx.matchedRuleId) continue;
      const prev = map.get(tx.matchedRuleId) || { count: 0, spend: 0 };
      prev.count += 1;
      prev.spend += tx.amount;
      map.set(tx.matchedRuleId, prev);
    }
    return map;
  }, [activeTxs]);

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

  const liveNewRulePreview = useMemo(() => {
    const clean = newPattern.trim();
    if (!clean) return { count: 0, spend: 0 };
    let count = 0;
    let spend = 0;
    for (const tx of activeTxs) {
      if (testPatternMatches({ pattern: clean, matchType: newMatchType }, tx.description)) {
        count += 1;
        spend += tx.amount;
      }
    }
    return { count, spend };
  }, [newPattern, newMatchType, activeTxs]);

  const visibleSavedRules = useMemo(() => {
    const q = savedSearch.trim().toLowerCase();
    const filtered = q
      ? mappingConfig.mappings.filter(
          (m) =>
            m.pattern.toLowerCase().includes(q) ||
            m.category.toLowerCase().includes(q) ||
            m.subcategory.toLowerCase().includes(q) ||
            m.matchType.toLowerCase().includes(q)
        )
      : mappingConfig.mappings;

    return [...filtered].sort((a, b) => {
      const catA = `${a.category} / ${a.subcategory}`;
      const catB = `${b.category} / ${b.subcategory}`;
      const countA = ruleMatchStats.get(a.id)?.count ?? 0;
      const countB = ruleMatchStats.get(b.id)?.count ?? 0;

      switch (savedSort) {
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
        case 'category-asc':
          return (
            catA.localeCompare(catB, undefined, { sensitivity: 'base' }) ||
            a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
        case 'category-desc':
          return (
            catB.localeCompare(catA, undefined, { sensitivity: 'base' }) ||
            a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
        case 'matches-desc':
          return countB - countA || a.priority - b.priority;
        case 'matches-asc':
          return countA - countB || a.priority - b.priority;
        case 'priority-asc':
        default:
          return (
            a.priority - b.priority ||
            b.pattern.length - a.pattern.length ||
            a.pattern.localeCompare(b.pattern, undefined, { sensitivity: 'base' })
          );
      }
    });
  }, [mappingConfig.mappings, savedSearch, savedSort, ruleMatchStats]);

  const toggleSavedSort = (col: 'priority' | 'pattern' | 'category' | 'matches') => {
    setSavedSort((prev) => {
      if (col === 'matches') return prev === 'matches-desc' ? 'matches-asc' : 'matches-desc';
      return prev === `${col}-asc` ? `${col}-desc` : `${col}-asc`;
    });
  };

  const renderSortIcon = (col: 'priority' | 'pattern' | 'category' | 'matches') => {
    if (savedSort === `${col}-asc`) return <ArrowUp className="w-3 h-3 text-teal-700" />;
    if (savedSort === `${col}-desc`) return <ArrowDown className="w-3 h-3 text-teal-700" />;
    return <ArrowUpDown className="w-3 h-3 text-slate-400" />;
  };

  const startEditingPattern = (rule: PayeeCategoryMapping) => {
    cancelEditRef.current = false;
    setEditingRuleId(rule.id);
    setEditingPattern(rule.pattern);
  };

  const commitPatternEdit = (rule: PayeeCategoryMapping) => {
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      setEditingRuleId(null);
      return;
    }
    const trimmed = editingPattern.trim();
    if (trimmed && trimmed !== rule.pattern) {
      onUpdateMapping(rule.id, { pattern: trimmed });
    }
    setEditingRuleId(null);
  };

  const cancelPatternEdit = () => {
    cancelEditRef.current = true;
    setEditingRuleId(null);
    setEditingPattern('');
  };

  const handleCreateRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPattern.trim() || !newCategory || newCategory === UNKNOWN_CATEGORY) return;
    onSavePatternMapping({
      pattern: newPattern.trim(),
      matchType: newMatchType,
      priority: Number(newPriority) || 50,
      category: newCategory,
      subcategory: newSubcategory.trim() || 'General',
    });
    setNewPattern('');
    setNewCategory(UNKNOWN_CATEGORY);
    setNewSubcategory('Unknown');
  };

  return (
    <div className="space-y-6">
      {/* Header & Coverage Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Transactions &amp; Pattern Mapping
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-3xl">
              Map credit card payees directly to categories using short text patterns (e.g.{' '}
              <span className="font-mono">WALMART</span>, <span className="font-mono">WESTJET</span>,{' '}
              <span className="font-mono">AMAZON</span>). Toggle{' '}
              <strong>Group transactions</strong> to collapse matching payees, or switch a row to{' '}
              <strong>Override tx</strong> for one-off exceptions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRestoreStarterMappings && (
              <button
                type="button"
                onClick={onRestoreStarterMappings}
                className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap shrink-0"
              >
                Restore Starter Retailers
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
              of total spend mapped ({mappingConfig.mappings.length.toLocaleString()} active pattern rules)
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
      </div>

      {/* Main Unified Transactions & Pattern Mapping Table */}
      <TransactionsView
        transactions={transactions}
        categoryConfig={categoryConfig}
        mappingConfig={mappingConfig}
        excludePayments={excludePayments}
        filter={txFilter}
        onChangeFilter={onChangeTxFilter}
        groupTransactions={groupTransactions}
        onToggleGroupTransactions={onToggleGroupTransactions}
        onBackToOrigin={onBackToOrigin}
        onManualCategorize={onManualCategorize}
        onClearManualCategorize={onClearManualCategorize}
        onUpdateCategories={onUpdateCategories}
        onSavePatternMapping={onSavePatternMapping}
        onToggleIncludeTransaction={onToggleIncludeTransaction}
        onToggleIncludeTransactionsBulk={onToggleIncludeTransactionsBulk}
      />

      {/* Collapsible Saved Pattern Rules Manager */}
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
              Saved Pattern Mapping Rules ({mappingConfig.mappings.length.toLocaleString()})
            </span>
          </button>
          {mappingConfig.mappings.length > 0 && (
            <button
              type="button"
              onClick={onClearAllMappings}
              className="text-xs text-rose-700 hover:underline whitespace-nowrap"
            >
              Clear All Rules
            </button>
          )}
        </div>

        {showSavedRules && (
          <div className="px-5 pb-5 pt-3 border-t border-slate-100 space-y-5">
            {/* Add Rule Form */}
            <form
              onSubmit={handleCreateRule}
              className="p-4 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
            >
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Payee Pattern
                </label>
                <input
                  type="text"
                  value={newPattern}
                  onChange={(e) => setNewPattern(e.target.value)}
                  placeholder="e.g. WESTJET, SPOTIFY"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Match Type
                </label>
                <select
                  value={newMatchType}
                  onChange={(e) => setNewMatchType(e.target.value as RuleMatchType)}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                >
                  <option value="contains">Contains</option>
                  <option value="startsWith">Starts With</option>
                  <option value="exact">Exact</option>
                  <option value="regex">Regex</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Priority
                </label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={newPriority}
                  onChange={(e) => setNewPriority(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Category &amp; Subcategory
                </label>
                <CategoryCombobox
                  categoryConfig={categoryConfig}
                  category={newCategory}
                  subcategory={newSubcategory}
                  includeUnknown={false}
                  ariaLabel="Category for new mapping rule"
                  onChange={(cat, sub) => {
                    setNewCategory(cat);
                    setNewSubcategory(sub);
                  }}
                />
              </div>

              <div className="flex flex-col items-stretch">
                {newPattern.trim() && (
                  <span className="text-[10px] text-slate-500 mb-1 tabular-nums">
                    Matches {liveNewRulePreview.count} tx ({formatCurrency(liveNewRulePreview.spend)})
                  </span>
                )}
                <button
                  type="submit"
                  disabled={!newPattern.trim() || !newCategory || newCategory === UNKNOWN_CATEGORY}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Apply Rule
                </button>
              </div>
            </form>

            {/* Filter & Rules Table */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={savedSearch}
                onChange={(e) => setSavedSearch(e.target.value)}
                placeholder="Filter saved pattern rules by pattern, match type, or category..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            {visibleSavedRules.length === 0 ? (
              <div className="py-8 text-center border border-dashed border-slate-200 rounded-md text-xs text-slate-500">
                {mappingConfig.mappings.length === 0
                  ? 'No saved pattern rules yet.'
                  : `No saved rules match "${savedSearch}".`}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[380px] overflow-y-auto border border-slate-200 rounded-md">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left font-medium py-2 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSavedSort('priority')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Pri
                          {renderSortIcon('priority')}
                        </button>
                      </th>
                      <th className="text-left font-medium py-2 px-3">Type</th>
                      <th className="text-left font-medium py-2 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSavedSort('pattern')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Pattern
                          {renderSortIcon('pattern')}
                        </button>
                      </th>
                      <th className="text-left font-medium py-2 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSavedSort('category')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          Category &amp; Subcategory
                          {renderSortIcon('category')}
                        </button>
                      </th>
                      <th className="text-right font-medium py-2 px-3">
                        <button
                          type="button"
                          onClick={() => toggleSavedSort('matches')}
                          className="inline-flex items-center justify-end gap-1 hover:text-slate-900 ml-auto"
                        >
                          Matches
                          {renderSortIcon('matches')}
                        </button>
                      </th>
                      <th className="text-right font-medium py-2 px-3">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleSavedRules.map((rule) => {
                      const isEditing = editingRuleId === rule.id;
                      const stat = ruleMatchStats.get(rule.id);

                      return (
                        <tr key={rule.id} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-600 tabular-nums w-16">
                            <input
                              type="number"
                              min={1}
                              max={999}
                              value={rule.priority}
                              onChange={(e) =>
                                onUpdateMapping(rule.id, {
                                  priority: Number(e.target.value) || 50,
                                })
                              }
                              aria-label={`Priority for ${rule.pattern}`}
                              className="w-14 px-1.5 py-0.5 text-xs font-mono bg-white border border-slate-200 rounded"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={rule.matchType}
                              onChange={(e) =>
                                onUpdateMapping(rule.id, {
                                  matchType: e.target.value as RuleMatchType,
                                })
                              }
                              aria-label={`Match type for ${rule.pattern}`}
                              className="px-2 py-0.5 text-xs bg-white border border-slate-200 rounded text-slate-700"
                            >
                              <option value="contains">contains</option>
                              <option value="startsWith">startsWith</option>
                              <option value="exact">exact</option>
                              <option value="regex">regex</option>
                            </select>
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-900 min-w-[180px] max-w-[280px]">
                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingPattern}
                                  onChange={(e) => setEditingPattern(e.target.value)}
                                  onBlur={() => commitPatternEdit(rule)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitPatternEdit(rule);
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      cancelPatternEdit();
                                    }
                                  }}
                                  aria-label={`Edit pattern ${rule.pattern}`}
                                  className="w-full min-w-[130px] px-2 py-1 text-xs font-mono bg-white border border-teal-600 rounded focus:outline-none focus:ring-2 focus:ring-teal-500"
                                />
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => commitPatternEdit(rule)}
                                  className="p-1 text-teal-700 hover:bg-teal-50 rounded shrink-0"
                                  aria-label="Save pattern"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={cancelPatternEdit}
                                  className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded shrink-0"
                                  aria-label="Cancel editing"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startEditingPattern(rule)}
                                title={`Click to edit pattern: ${rule.pattern}`}
                                className="group w-full flex items-center justify-between gap-1.5 text-left px-1.5 py-1 -mx-1.5 -my-1 rounded hover:bg-teal-50/70 transition-colors"
                              >
                                <span className="truncate">{rule.pattern}</span>
                                <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
                              </button>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <CategoryCombobox
                              categoryConfig={categoryConfig}
                              category={rule.category}
                              subcategory={rule.subcategory}
                              includeUnknown={false}
                              ariaLabel={`Category for ${rule.pattern}`}
                              onChange={(nextCat, nextSub) => {
                                onUpdateMapping(rule.id, {
                                  category: nextCat,
                                  subcategory: nextSub,
                                });
                              }}
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                            {stat ? `${stat.count} (${formatCurrency(stat.spend)})` : '0'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => onDeleteMapping(rule.id)}
                              className="p-1 text-slate-400 hover:text-rose-700 rounded"
                              aria-label={`Delete mapping ${rule.pattern}`}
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
    </div>
  );
};
