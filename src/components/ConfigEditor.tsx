import React, { useRef, useState } from 'react';
import { Check, Code2, Copy, Download, Plus, RotateCcw, Terminal, Trash2, Upload } from 'lucide-react';
import {
  CategorizedTransaction,
  CategoryConfig,
  MappingConfig,
  PayeeAliasConfig,
  ScanSettings,
} from '../types/finance';
import { downloadTextFile } from '../utils/download';
import {
  buildCategoriesCsv,
  buildPayeeAliasesCsv,
  buildPayeeMappingCsv,
  parseCategoriesFile,
} from '../utils/payeeMappingFile';
import {
  generatePowerShellLauncher,
  generateWindowsNodeScannerScript,
} from '../utils/windowsScriptGenerator';
import {
  generatePythonCliScript,
  generatePythonRequirements,
} from '../utils/pythonCliGenerator';

interface ConfigEditorProps {
  categoryConfig: CategoryConfig;
  aliasConfig: PayeeAliasConfig;
  mappingConfig: MappingConfig;
  transactions: CategorizedTransaction[];
  scanSettings: ScanSettings;
  focusYear: number;
  onUpdateCategories: (next: CategoryConfig) => void;
  onResetDefaultCategories: () => void;
}

export const ConfigEditor: React.FC<ConfigEditorProps> = ({
  categoryConfig,
  aliasConfig,
  mappingConfig,
  transactions,
  scanSettings,
  focusYear,
  onUpdateCategories,
  onResetDefaultCategories,
}) => {
  const importCatRef = useRef<HTMLInputElement>(null);
  const [editMode, setEditMode] = useState<'visual' | 'json'>('visual');
  const [rawJson, setRawJson] = useState(() => JSON.stringify(categoryConfig, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const [newCategoryName, setNewCategoryName] = useState('');
  const [newSubInputs, setNewSubInputs] = useState<Record<string, string>>({});

  // Windows network drive script parameters
  const [windowsRootPath, setWindowsRootPath] = useState(
    '\\\\FILESERVER\\Finance\\CreditCards'
  );
  const [showPythonSource, setShowPythonSource] = useState(false);
  const [copiedPython, setCopiedPython] = useState(false);

  const pythonScriptText = generatePythonCliScript({
    windowsRootPath,
    includePattern: scanSettings.includePatterns,
    excludePattern: scanSettings.excludePatterns,
    directoryKeywords: scanSettings.directoryKeywords,
    requireDirectoryMatch: scanSettings.requireDirectoryMatch,
    focusYear,
  });

  const handleCopyPython = async () => {
    try {
      await navigator.clipboard.writeText(pythonScriptText);
      setCopiedPython(true);
      setTimeout(() => setCopiedPython(false), 2000);
    } catch {
      setShowPythonSource(true);
    }
  };

  const syncJsonView = (next: CategoryConfig) => {
    onUpdateCategories(next);
    setRawJson(JSON.stringify(next, null, 2));
    setJsonError(null);
  };

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    if (
      trimmed.toLowerCase() === 'unknown' ||
      categoryConfig.categories.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())
    ) {
      return;
    }
    const id = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    syncJsonView({
      ...categoryConfig,
      updatedAt: new Date().toISOString(),
      categories: [
        ...categoryConfig.categories,
        { id, name: trimmed, subcategories: ['General'] },
      ],
    });
    setNewCategoryName('');
  };

  const handleDeleteCategory = (catId: string) => {
    syncJsonView({
      ...categoryConfig,
      updatedAt: new Date().toISOString(),
      categories: categoryConfig.categories.filter((c) => c.id !== catId),
    });
  };

  const handleAddSubcategory = (catId: string) => {
    const val = (newSubInputs[catId] || '').trim();
    if (!val) return;
    syncJsonView({
      ...categoryConfig,
      updatedAt: new Date().toISOString(),
      categories: categoryConfig.categories.map((c) =>
        c.id === catId && !c.subcategories.includes(val)
          ? { ...c, subcategories: [...c.subcategories, val] }
          : c
      ),
    });
    setNewSubInputs((prev) => ({ ...prev, [catId]: '' }));
  };

  const handleRemoveSubcategory = (catId: string, sub: string) => {
    syncJsonView({
      ...categoryConfig,
      updatedAt: new Date().toISOString(),
      categories: categoryConfig.categories.map((c) =>
        c.id === catId
          ? { ...c, subcategories: c.subcategories.filter((s) => s !== sub) }
          : c
      ),
    });
  };

  const handleSaveRawJson = () => {
    try {
      const parsed = JSON.parse(rawJson) as CategoryConfig;
      if (!Array.isArray(parsed.categories)) {
        setJsonError('Config JSON must contain a "categories" array.');
        return;
      }
      for (const c of parsed.categories) {
        if (!c.name || !Array.isArray(c.subcategories)) {
          setJsonError('Each category must include "name" and "subcategories" array.');
          return;
        }
      }
      syncJsonView({
        version: parsed.version || 1,
        updatedAt: new Date().toISOString(),
        categories: parsed.categories.map((c, idx) => ({
          id: c.id || `cat-${idx}`,
          name: c.name,
          subcategories: c.subcategories,
        })),
      });
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Invalid JSON syntax');
    }
  };

  const handleImportCategoryFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportStatus(null);
    setJsonError(null);
    try {
      const text = await file.text();
      const parsed = parseCategoriesFile(file.name, text, categoryConfig);
      if (parsed.error || !parsed.config) {
        setImportStatus(parsed.error || 'Could not parse uploaded categories file.');
        e.target.value = '';
        return;
      }
      syncJsonView(parsed.config);
      setImportStatus(
        `Updated from ${file.name}: ${parsed.categoryCount} categories and ${parsed.subcategoryCount} subcategories.`
      );
    } catch {
      setImportStatus('Could not read uploaded categories file.');
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Local Python CLI Extractor (shown first for immediate access) */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-start gap-3">
          <Terminal className="w-5 h-5 text-slate-700 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Local Python CLI Extractor (Windows Shared Network Drive)
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              Run locally in Python against your Windows network share (<span className="font-mono">\\SERVER\Share\...</span>) to discover PDFs inside <span className="font-mono">{scanSettings.directoryKeywords.join(', ') || 'all subdirectories'}</span>, extract every transaction, and write <span className="font-mono">transactions.csv</span> for upload into this dashboard.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Windows Network Share or Drive Root Path
            </label>
            <input
              type="text"
              value={windowsRootPath}
              onChange={(e) => setWindowsRootPath(e.target.value)}
              placeholder="\\FILESERVER\Finance\CreditCards"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Active Directory & File Filters (from Statement Scanner)
            </label>
            <input
              type="text"
              readOnly
              value={`${scanSettings.includePatterns} · Dirs: ${
                scanSettings.directoryKeywords.join(', ') || 'Any'
              }`}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-100 border border-slate-200 rounded-md text-slate-600"
            />
          </div>
        </div>

        {/* Python CLI Download & Commands */}
        <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-900">
            Step 1: Download (or copy) Python CLI & Config Files into a local folder
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  pythonScriptText,
                  'analyze_statements.py',
                  'text/x-python'
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download analyze_statements.py
            </button>

            <button
              type="button"
              onClick={handleCopyPython}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              {copiedPython ? (
                <>
                  <Check className="w-3.5 h-3.5 text-teal-700" />
                  Copied Script
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Python Script
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowPythonSource((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Code2 className="w-3.5 h-3.5" />
              {showPythonSource ? 'Hide Code' : 'View Code'}
            </button>

            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  generatePythonRequirements(),
                  'requirements.txt',
                  'text/plain'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              requirements.txt
            </button>

            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  JSON.stringify(
                    {
                      includePatterns: scanSettings.includePatterns,
                      excludePatterns: scanSettings.excludePatterns,
                      directoryKeywords: scanSettings.directoryKeywords,
                      requireDirectoryMatch: scanSettings.requireDirectoryMatch,
                    },
                    null,
                    2
                  ),
                  'scanner.config.json',
                  'application/json'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              scanner.config.json
            </button>

            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  buildPayeeAliasesCsv(transactions, aliasConfig, scanSettings.excludePayments),
                  'payee-aliases.csv',
                  'text/csv'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              payee-aliases.csv
            </button>

            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  buildPayeeMappingCsv(transactions, mappingConfig, scanSettings.excludePayments),
                  'payee-mappings.csv',
                  'text/csv'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              payee-mappings.csv
            </button>
          </div>

          {showPythonSource && (
            <textarea
              readOnly
              value={pythonScriptText}
              rows={14}
              spellCheck={false}
              onClick={(e) => e.currentTarget.select()}
              className="w-full p-3 font-mono text-[11px] bg-slate-900 text-slate-100 rounded-md border border-slate-700"
            />
          )}

          <div className="text-xs font-semibold text-slate-900 pt-2">
            Step 2: Run locally on Windows to generate transactions.csv
          </div>
          <pre className="p-3 bg-slate-900 text-slate-100 rounded text-[11px] font-mono overflow-x-auto leading-relaxed">
{`pip install -r requirements.txt
python analyze_statements.py --root "${windowsRootPath}" --year ${focusYear} --output transactions.csv`}
          </pre>
        </div>

        {/* Optional PowerShell / Node Alternative */}
        <div className="pt-2 border-t border-slate-200">
          <div className="text-xs text-slate-500 mb-2">
            Optional PowerShell / Node.js local runner:
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  generatePowerShellLauncher({
                    windowsRootPath,
                    includePattern: scanSettings.includePatterns,
                    excludePattern: scanSettings.excludePatterns,
                    directoryKeywords: scanSettings.directoryKeywords,
                    requireDirectoryMatch: scanSettings.requireDirectoryMatch,
                    focusYear,
                    categoryConfig,
                    mappingConfig,
                  }),
                  'Analyze-Statements.ps1',
                  'text/plain'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Analyze-Statements.ps1
            </button>

            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  generateWindowsNodeScannerScript({
                    windowsRootPath,
                    includePattern: scanSettings.includePatterns,
                    excludePattern: scanSettings.excludePatterns,
                    directoryKeywords: scanSettings.directoryKeywords,
                    requireDirectoryMatch: scanSettings.requireDirectoryMatch,
                    focusYear,
                  }),
                  'scan-statements.mjs',
                  'text/javascript'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              scan-statements.mjs
            </button>
          </div>
        </div>
      </div>

      {/* Categories & Subcategories Config Editor */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Categories & Subcategories Configuration
            </h2>
            <p className="text-sm text-slate-500 mt-1 max-w-2xl">
              Manage your available categories and subcategories below, or let <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">payee-mappings.csv</span> add new ones automatically on upload. <strong>Unknown / Unknown</strong> is reserved automatically for any unmapped transaction.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importCatRef}
              type="file"
              accept=".csv,.json"
              className="hidden"
              onChange={handleImportCategoryFile}
            />
            <button
              type="button"
              onClick={() => importCatRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload categories.csv / JSON
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  buildCategoriesCsv(categoryConfig),
                  'categories.csv',
                  'text/csv'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download categories.csv
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  JSON.stringify(categoryConfig, null, 2),
                  'categories.config.json',
                  'application/json'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download categories.config.json
            </button>
          </div>
        </div>

        {importStatus && (
          <div className="px-4 py-2.5 bg-teal-50 border border-teal-200 rounded-md text-xs text-teal-900">
            {importStatus}
          </div>
        )}

        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setEditMode('visual')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                editMode === 'visual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Visual Editor
            </button>
            <button
              type="button"
              onClick={() => {
                setRawJson(JSON.stringify(categoryConfig, null, 2));
                setEditMode('json');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                editMode === 'json'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Raw JSON Editor
            </button>
          </div>

          <button
            type="button"
            onClick={onResetDefaultCategories}
            className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restore Default Categories
          </button>
        </div>

        {editMode === 'visual' ? (
          <div className="space-y-4">
            <form onSubmit={handleAddCategory} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="New top-level category name..."
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-md w-72 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="submit"
                disabled={!newCategoryName.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-md whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Category
              </button>
            </form>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {categoryConfig.categories.map((cat) => (
                <div
                  key={cat.id}
                  className="border border-slate-200 rounded-md p-4 bg-slate-50/40 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                      <h4 className="text-sm font-semibold text-slate-900">{cat.name}</h4>
                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(cat.id)}
                        className="p-1 text-slate-400 hover:text-rose-700 rounded"
                        aria-label={`Delete ${cat.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <ul className="mt-2.5 space-y-1.5">
                      {cat.subcategories.map((sub) => (
                        <li
                          key={sub}
                          className="flex items-center justify-between gap-2 text-xs text-slate-700 py-0.5"
                        >
                          <span className="truncate">{sub}</span>
                          {cat.subcategories.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSubcategory(cat.id, sub)}
                              className="text-slate-400 hover:text-rose-700 text-[11px] shrink-0"
                              aria-label={`Remove ${sub}`}
                            >
                              Remove
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex items-center gap-1.5 pt-2 border-t border-slate-200">
                    <input
                      type="text"
                      value={newSubInputs[cat.id] || ''}
                      onChange={(e) =>
                        setNewSubInputs((prev) => ({ ...prev, [cat.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddSubcategory(cat.id);
                        }
                      }}
                      placeholder="Add subcategory..."
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-teal-600"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddSubcategory(cat.id)}
                      className="px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded whitespace-nowrap shrink-0"
                    >
                      Add
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <textarea
              value={rawJson}
              onChange={(e) => setRawJson(e.target.value)}
              rows={16}
              spellCheck={false}
              className="w-full p-4 font-mono text-xs bg-slate-900 text-slate-100 rounded-md border border-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            {jsonError && <div className="text-xs text-rose-700">{jsonError}</div>}
            <button
              type="button"
              onClick={handleSaveRawJson}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md"
            >
              Apply JSON Config
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
