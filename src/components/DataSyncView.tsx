import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  FolderOpen,
  RefreshCw,
  Save,
  Sparkles,
  Unlink,
  Upload,
} from 'lucide-react';
import {
  CategorizedTransaction,
  CategoryConfig,
  ImportedFileRecord,
  MappingConfig,
  RuleMatchType,
  ScanSettings,
  Transaction,
} from '../types/finance';
import { StatementScanner } from './StatementScanner';
import {
  computePayeesBySpend,
  filterActiveSpending,
  formatCurrency,
  UNKNOWN_CATEGORY,
} from '../utils/categorizer';
import { downloadTextFile } from '../utils/download';
import {
  buildAiMappingInstructions,
  buildCategoriesCsv,
  buildPayeeMappingCsv,
  buildPayeesBySpendCsv,
  parseCategoriesFile,
  parsePayeeMappingFile,
} from '../utils/payeeMappingFile';
import { deduplicateTransactions, parseCsvStatement } from '../utils/parsers';
import { generateCsvExport } from '../utils/reportGenerator';

interface BulkMappingImportSummary {
  addedCategories: number;
  addedSubcategories: number;
  mappingsAdded: number;
  mappingsUpdated: number;
  mappingsRemoved: number;
}

interface DataSyncViewProps {
  transactions: CategorizedTransaction[];
  categoryConfig: CategoryConfig;
  mappingConfig: MappingConfig;
  excludePayments: boolean;
  invertCsvSigns: boolean;
  onBulkApplyMappings: (
    entries: Array<{
      pattern: string;
      matchType: RuleMatchType;
      priority: number;
      category: string;
      subcategory: string;
    }>,
    importedCategoriesConfig?: CategoryConfig,
    options?: { replaceExisting?: boolean }
  ) => BulkMappingImportSummary;
  onUpdateCategories: (next: CategoryConfig) => void;
  onImportTransactionsCsv: (
    mergedTransactions: Transaction[],
    newFiles: ImportedFileRecord[]
  ) => void;
  onRestoreStarterMappings?: () => void;
  onSaveWorkspaceSnapshot?: () => void;
  onOpenWorkspaceSnapshot?: () => void;
  localFolderLabel?: string | null;
  folderAutoSave?: boolean;
  folderNeedsPermission?: boolean;
  folderSyncStatus?: string | null;
  onConnectLocalFolder?: () => void;
  onLoadFromLocalFolder?: () => void;
  onSaveToLocalFolder?: () => void;
  onDisconnectLocalFolder?: () => void;
  onToggleFolderAutoSave?: (enabled: boolean) => void;
  // Statement & directory scanner props
  scanSettings: ScanSettings;
  onUpdateScanSettings: (next: ScanSettings) => void;
  importedFiles: ImportedFileRecord[];
  rawTransactions: Transaction[];
  onImportComplete: (
    mergedTransactions: Transaction[],
    newFiles: ImportedFileRecord[],
    summaryMessage: string,
    replaceExisting?: boolean
  ) => void;
  onDeduplicateTransactions: () => number;
  onClearAllData: () => void;
  onLoadDemoArchive: () => void;
}

export const DataSyncView: React.FC<DataSyncViewProps> = ({
  transactions,
  categoryConfig,
  mappingConfig,
  excludePayments,
  invertCsvSigns,
  onBulkApplyMappings,
  onUpdateCategories,
  onImportTransactionsCsv,
  onRestoreStarterMappings,
  onSaveWorkspaceSnapshot,
  onOpenWorkspaceSnapshot,
  localFolderLabel,
  folderAutoSave = true,
  folderNeedsPermission = false,
  folderSyncStatus,
  onConnectLocalFolder,
  onLoadFromLocalFolder,
  onSaveToLocalFolder,
  onDisconnectLocalFolder,
  onToggleFolderAutoSave,
  scanSettings,
  onUpdateScanSettings,
  importedFiles,
  rawTransactions,
  onImportComplete,
  onDeduplicateTransactions,
  onClearAllData,
  onLoadDemoArchive,
}) => {
  const txUploadRef = useRef<HTMLInputElement>(null);
  const catUploadRef = useRef<HTMLInputElement>(null);
  const mappingUploadRef = useRef<HTMLInputElement>(null);

  const [replaceOnUpload, setReplaceOnUpload] = useState(true);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const activeTxs = useMemo(
    () => filterActiveSpending(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const payeesBySpend = useMemo(
    () => computePayeesBySpend(transactions, excludePayments),
    [transactions, excludePayments]
  );

  const unmappedPayeesCount = useMemo(
    () => payeesBySpend.filter((p) => p.category === UNKNOWN_CATEGORY).length,
    [payeesBySpend]
  );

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
      totalSpend,
      mappedPct: totalSpend > 0 ? ((totalSpend - unknownSpend) / totalSpend) * 100 : 0,
    };
  }, [activeTxs]);

  const handleDownloadTransactionsCsv = () => {
    const csv = generateCsvExport(transactions);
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

  const handleDownloadMappingsCsv = () => {
    downloadTextFile(
      buildPayeeMappingCsv(transactions, mappingConfig, excludePayments),
      'payee-mappings.csv',
      'text/csv'
    );
  };

  const handleDownloadPayeesBySpendCsv = () => {
    downloadTextFile(
      buildPayeesBySpendCsv(transactions, excludePayments),
      'payees-by-spend.csv',
      'text/csv'
    );
  };

  const handleDownloadAiInstructions = () => {
    downloadTextFile(
      buildAiMappingInstructions({
        totalPayees: payeesBySpend.length,
        unmappedPayees: unmappedPayeesCount,
        unmappedSpend: unknownStats.unknownSpend,
        ruleCount: mappingConfig.mappings.length,
      }),
      'ai-mapping-instructions.md',
      'text/markdown'
    );
  };

  const handleDownloadAllAiFiles = () => {
    handleDownloadPayeesBySpendCsv();
    window.setTimeout(() => handleDownloadMappingsCsv(), 150);
    window.setTimeout(() => handleDownloadCategoriesCsv(), 300);
    window.setTimeout(() => handleDownloadAiInstructions(), 450);
    setStatusBanner(
      'Downloaded AI assistance bundle: payees-by-spend.csv, payee-mappings.csv, categories.csv, and ai-mapping-instructions.md.'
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
      setStatusBanner(
        `${replaceOnUpload ? 'Replaced' : 'Merged'} payee mappings from ${file.name}: ${res.mappingsAdded} added, ${res.mappingsUpdated} updated, ${res.mappingsRemoved} removed (${res.addedCategories} new categories, ${res.addedSubcategories} new subcategories synced).`
      );
    } catch {
      setStatusBanner('Failed to read payee mappings file.');
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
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
        ref={mappingUploadRef}
        type="file"
        accept=".csv,.json"
        className="hidden"
        onChange={handleUploadMappingsFile}
      />

      {/* 3-File Import/Export Hub + Folder Sync */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Import, Export &amp; Local Folder Sync
            </h2>
            <p className="text-sm text-slate-500 mt-1 max-w-3xl">
              Your workspace is saved automatically on your device between sessions. Link a local folder for automatic CSV sync, import or export individual CSV tables (<span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">transactions.csv</span>, <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">categories.csv</span>, <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">payee-mappings.csv</span>), or back up a full workspace file.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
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

        {/* Connected Local Data Folder */}
        {onConnectLocalFolder && (
          <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <FolderOpen className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>
                  {localFolderLabel
                    ? `Local Data Folder: ${localFolderLabel}`
                    : 'Local Data Folder (Auto-Sync 3 CSVs on Disk)'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {folderSyncStatus ||
                  'Connect a local folder on your computer so CSV files stay synced on disk and private.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {localFolderLabel ? (
                <>
                  {folderNeedsPermission ? (
                    <button
                      type="button"
                      onClick={onLoadFromLocalFolder}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Reconnect &amp; Load
                    </button>
                  ) : (
                    <>
                      {onToggleFolderAutoSave && (
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 mr-1 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={folderAutoSave}
                            onChange={(e) => onToggleFolderAutoSave(e.target.checked)}
                            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                          />
                          <span>Auto-save</span>
                        </label>
                      )}
                      <button
                        type="button"
                        onClick={onLoadFromLocalFolder}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Reload
                      </button>
                      <button
                        type="button"
                        onClick={onSaveToLocalFolder}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
                      >
                        <Save className="w-3 h-3" />
                        Save Now
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={onConnectLocalFolder}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={onDisconnectLocalFolder}
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-slate-500 hover:text-rose-700 rounded-md"
                    title="Disconnect local folder"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onConnectLocalFolder}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Connect Local Data Folder
                </button>
              )}
            </div>
          </div>
        )}

        {/* 3 Files Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* 1. transactions.csv */}
          <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/70 flex flex-col justify-between gap-3">
            <div>
              <div className="font-mono text-xs font-semibold text-slate-900">
                transactions.csv
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {activeTxs.length.toLocaleString()} included ({transactions.length.toLocaleString()} total with Payee, Category, Overridden &amp; Included flag)
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={transactions.length === 0}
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

          {/* 3. payee-mappings.csv */}
          <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/70 flex flex-col justify-between gap-3">
            <div>
              <div className="font-mono text-xs font-semibold text-slate-900">
                payee-mappings.csv
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {mappingConfig.mappings.length} pattern rules ({unmappedPayeesCount} unique unmapped payees)
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={mappingConfig.mappings.length === 0 && payeesBySpend.length === 0}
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

        {/* Full Workspace Snapshot + Starter Retailer Rules */}
        {(onSaveWorkspaceSnapshot || onOpenWorkspaceSnapshot || onRestoreStarterMappings) && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-2">
              {onSaveWorkspaceSnapshot && (
                <button
                  type="button"
                  onClick={onSaveWorkspaceSnapshot}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save Full Workspace (.json)
                </button>
              )}
              {onOpenWorkspaceSnapshot && (
                <button
                  type="button"
                  onClick={onOpenWorkspaceSnapshot}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Open Workspace (.json)
                </button>
              )}
            </div>

            {onRestoreStarterMappings && (
              <button
                type="button"
                onClick={onRestoreStarterMappings}
                className="px-3.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap shrink-0"
              >
                Add Default Starter Retailers
              </button>
            )}
          </div>
        )}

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

      {/* AI Assistance Bundle Export */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-700" />
              <h3 className="text-base font-semibold text-slate-900">
                AI Assistance (External Rule Builder)
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-3xl">
              Download your unique payees (sorted by total dollar spend descending), your current{' '}
              <span className="font-mono bg-slate-100 px-1 py-0.5 rounded">payee-mappings.csv</span>, your{' '}
              <span className="font-mono bg-slate-100 px-1 py-0.5 rounded">categories.csv</span>, and an AI instruction guide so any AI agent can extend your pattern mappings highest-spend payees first. Then upload the updated{' '}
              <span className="font-mono bg-slate-100 px-1 py-0.5 rounded">payee-mappings.csv</span> above.
            </p>
          </div>

          <button
            type="button"
            disabled={payeesBySpend.length === 0 && mappingConfig.mappings.length === 0}
            onClick={handleDownloadAllAiFiles}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-md whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download All AI Assistance Files (4)
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="border border-slate-200 rounded-md px-3.5 py-2.5 bg-slate-50/70">
            <div className="text-slate-500">Unique Payees</div>
            <div className="font-mono font-semibold text-slate-900 tabular-nums text-sm mt-0.5">
              {payeesBySpend.length.toLocaleString()}
            </div>
          </div>
          <div className="border border-slate-200 rounded-md px-3.5 py-2.5 bg-slate-50/70">
            <div className="text-slate-500">Unmapped Payees</div>
            <div className="font-mono font-semibold text-amber-800 tabular-nums text-sm mt-0.5">
              {unmappedPayeesCount.toLocaleString()} ({formatCurrency(unknownStats.unknownSpend)})
            </div>
          </div>
          <div className="border border-slate-200 rounded-md px-3.5 py-2.5 bg-slate-50/70">
            <div className="text-slate-500">Active Pattern Rules</div>
            <div className="font-mono font-semibold text-teal-800 tabular-nums text-sm mt-0.5">
              {mappingConfig.mappings.length.toLocaleString()}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={payeesBySpend.length === 0}
            onClick={handleDownloadPayeesBySpendCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-300 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            payees-by-spend.csv (sorted $)
          </button>
          <button
            type="button"
            onClick={handleDownloadMappingsCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            payee-mappings.csv
          </button>
          <button
            type="button"
            onClick={handleDownloadCategoriesCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            categories.csv
          </button>
          <button
            type="button"
            onClick={handleDownloadAiInstructions}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-md"
          >
            <FileText className="w-3.5 h-3.5" />
            ai-mapping-instructions.md
          </button>
        </div>
      </div>

      {/* Statement Directory & File Upload Scanner */}
      <StatementScanner
        settings={scanSettings}
        onUpdateSettings={onUpdateScanSettings}
        files={importedFiles}
        transactions={rawTransactions}
        onImportComplete={onImportComplete}
        onDeduplicateTransactions={onDeduplicateTransactions}
        onClearAllData={onClearAllData}
        onLoadDemoArchive={onLoadDemoArchive}
      />
    </div>
  );
};
