import React, { useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  Filter,
  FolderOpen,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  ImportedFileRecord,
  ScanSettings,
  Transaction,
} from '../types/finance';
import { matchesScanPatterns } from '../utils/patternMatch';
import {
  deduplicateExistingArchive,
  deduplicateTransactions,
  parseCsvStatement,
  parseOfxStatement,
  parsePdfStatement,
} from '../utils/parsers';
import { downloadTextFile } from '../utils/download';
import {
  isTauriDesktop,
  pickNativeFolder,
  readNativeFileBytes,
  scanNativeDirectory,
} from '../utils/desktopBridge';

interface StatementScannerProps {
  settings: ScanSettings;
  onUpdateSettings: (next: ScanSettings) => void;
  files: ImportedFileRecord[];
  transactions: Transaction[];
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

interface CandidateFile {
  file: File;
  relativePath: string;
}

export const StatementScanner: React.FC<StatementScannerProps> = ({
  settings,
  onUpdateSettings,
  files,
  transactions,
  onImportComplete,
  onDeduplicateTransactions,
  onClearAllData,
  onLoadDemoArchive,
}) => {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const multiFileInputRef = useRef<HTMLInputElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [nativeRootPath, setNativeRootPath] = useState('');
  const [replaceOnScan, setReplaceOnScan] = useState(false);

  const [newDirKeyword, setNewDirKeyword] = useState('');
  const isDesktop = isTauriDesktop();

  const detectedDuplicatesCount = useMemo(
    () => deduplicateExistingArchive(transactions).removedCount,
    [transactions]
  );

  const handleRemoveDuplicates = () => {
    const removed = onDeduplicateTransactions();
    setStatusBanner(
      removed > 0
        ? `Removed ${removed.toLocaleString()} duplicate transaction${removed === 1 ? '' : 's'} from your archive.`
        : 'No duplicate transactions found in your current archive.'
    );
  };

  const handleAddDirectoryKeyword = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newDirKeyword.trim();
    if (!trimmed) return;
    if (
      settings.directoryKeywords.some(
        (k) => k.toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setNewDirKeyword('');
      return;
    }
    onUpdateSettings({
      ...settings,
      directoryKeywords: [...settings.directoryKeywords, trimmed],
    });
    setNewDirKeyword('');
  };

  const handleRemoveDirectoryKeyword = (kw: string) => {
    onUpdateSettings({
      ...settings,
      directoryKeywords: settings.directoryKeywords.filter((k) => k !== kw),
    });
  };

  const processCandidateFiles = async (
    candidates: CandidateFile[],
    bypassPatternFilter = false
  ) => {
    if (candidates.length === 0) return;

    setIsProcessing(true);
    setStatusBanner(null);

    const parsedRecords: ImportedFileRecord[] = [];
    const extractedBatch: Transaction[] = [];

    for (let i = 0; i < candidates.length; i++) {
      const { file, relativePath } = candidates[i];
      const lower = file.name.toLowerCase();
      setProgressText(`Scanning ${i + 1} / ${candidates.length}: ${relativePath}`);

      const isExplicitDataFile =
        bypassPatternFilter || lower.endsWith('.json');
      const matched =
        isExplicitDataFile ||
        matchesScanPatterns(
          relativePath,
          settings.includePatterns,
          settings.excludePatterns,
          settings.directoryKeywords,
          settings.requireDirectoryMatch
        );

      if (!matched) {
        parsedRecords.push({
          id: `file_${Date.now()}_${i}`,
          name: file.name,
          relativePath,
          size: file.size,
          type: lower.endsWith('.pdf')
            ? 'pdf'
            : lower.endsWith('.csv')
            ? 'csv'
            : lower.endsWith('.ofx') || lower.endsWith('.qfx')
            ? 'ofx'
            : 'unknown',
          status: 'skipped',
          transactionCount: 0,
          errorMessage: lower.endsWith('.csv')
            ? "Skipped by PDF folder filter — use 'Upload Extracted CSV / Files' to load CSV exports"
            : settings.requireDirectoryMatch && settings.directoryKeywords.length > 0
            ? `Path did not match pattern or directory (${settings.directoryKeywords.join(', ')})`
            : 'Did not match include/exclude file patterns',
          parsedAt: new Date().toISOString(),
        });
        continue;
      }

      try {
        let txs: Transaction[] = [];
        let fType: ImportedFileRecord['type'] = 'unknown';

        if (lower.endsWith('.csv')) {
          fType = 'csv';
          const text = await file.text();
          txs = await parseCsvStatement(
            text,
            file.name,
            relativePath,
            settings.invertCsvSigns
          );
        } else if (lower.endsWith('.pdf')) {
          fType = 'pdf';
          const buffer = await file.arrayBuffer();
          txs = await parsePdfStatement(
            buffer,
            file.name,
            relativePath,
            settings.directoryKeywords
          );
        } else if (lower.endsWith('.ofx') || lower.endsWith('.qfx') || lower.endsWith('.qbo')) {
          fType = 'ofx';
          const text = await file.text();
          txs = parseOfxStatement(text, file.name, relativePath);
        } else if (lower.endsWith('.json')) {
          fType = 'json';
          const text = await file.text();
          const parsedJson = JSON.parse(text);
          if (Array.isArray(parsedJson?.transactions)) {
            txs = parsedJson.transactions;
          } else if (Array.isArray(parsedJson)) {
            txs = parsedJson;
          }
        } else {
          parsedRecords.push({
            id: `file_${Date.now()}_${i}`,
            name: file.name,
            relativePath,
            size: file.size,
            type: 'unknown',
            status: 'skipped',
            transactionCount: 0,
            errorMessage: 'Unsupported file extension (expected .pdf)',
            parsedAt: new Date().toISOString(),
          });
          continue;
        }

        extractedBatch.push(...txs);
        parsedRecords.push({
          id: `file_${Date.now()}_${i}`,
          name: file.name,
          relativePath,
          size: file.size,
          type: fType,
          status: 'parsed',
          transactionCount: txs.length,
          parsedAt: new Date().toISOString(),
        });
      } catch (err) {
        parsedRecords.push({
          id: `file_${Date.now()}_${i}`,
          name: file.name,
          relativePath,
          size: file.size,
          type: lower.endsWith('.pdf') ? 'pdf' : lower.endsWith('.csv') ? 'csv' : 'unknown',
          status: 'error',
          transactionCount: 0,
          errorMessage: err instanceof Error ? err.message : 'Failed to parse file',
          parsedAt: new Date().toISOString(),
        });
      }
    }

    const parsedFilesCount = parsedRecords.filter((r) => r.status === 'parsed').length;
    const hasCsvOrJsonExport = parsedRecords.some(
      (r) => r.status === 'parsed' && (r.type === 'csv' || r.type === 'json')
    );
    const shouldReplace =
      extractedBatch.length > 0 && (replaceOnScan || hasCsvOrJsonExport);

    const { merged, addedCount, duplicateCount } = deduplicateTransactions(
      shouldReplace ? [] : transactions,
      extractedBatch
    );

    const msg = shouldReplace
      ? `Replaced archive with ${addedCount.toLocaleString()} transactions from ${parsedFilesCount} file(s) (${duplicateCount.toLocaleString()} duplicates skipped).`
      : `Scanned ${candidates.length} files (${parsedFilesCount} matched & parsed). Added ${addedCount.toLocaleString()} new transactions (${duplicateCount.toLocaleString()} duplicates skipped).`;
    setStatusBanner(msg);
    setProgressText('');
    setIsProcessing(false);
    onImportComplete(merged, parsedRecords, msg, shouldReplace);
  };

  const handleFolderInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const candidates: CandidateFile[] = Array.from(fileList).map((file) => ({
      file,
      relativePath:
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
    processCandidateFiles(candidates);
    e.target.value = '';
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const candidates: CandidateFile[] = Array.from(fileList).map((file) => ({
      file,
      relativePath: file.name,
    }));
    processCandidateFiles(candidates, true);
    e.target.value = '';
  };

  const runNativeDirectoryScan = async (rootPath: string) => {
    const trimmed = rootPath.trim();
    if (!trimmed) return;
    setIsProcessing(true);
    setStatusBanner(null);
    setProgressText(`Discovering files under ${trimmed}...`);

    try {
      const discovered = await scanNativeDirectory(trimmed);
      const parsedRecords: ImportedFileRecord[] = [];
      const extractedBatch: Transaction[] = [];

      for (let i = 0; i < discovered.length; i++) {
        const entry = discovered[i];
        const lower = entry.name.toLowerCase();
        setProgressText(`Scanning ${i + 1} / ${discovered.length}: ${entry.relativePath}`);

        const matched = matchesScanPatterns(
          entry.relativePath,
          settings.includePatterns,
          settings.excludePatterns,
          settings.directoryKeywords,
          settings.requireDirectoryMatch
        );

        if (!matched) {
          parsedRecords.push({
            id: `file_${Date.now()}_${i}`,
            name: entry.name,
            relativePath: entry.relativePath,
            size: entry.size,
            type: lower.endsWith('.pdf')
              ? 'pdf'
              : lower.endsWith('.csv')
              ? 'csv'
              : lower.endsWith('.ofx') || lower.endsWith('.qfx') || lower.endsWith('.qbo')
              ? 'ofx'
              : 'unknown',
            status: 'skipped',
            transactionCount: 0,
            errorMessage:
              settings.requireDirectoryMatch && settings.directoryKeywords.length > 0
                ? `Path did not match pattern or directory (${settings.directoryKeywords.join(', ')})`
                : 'Did not match include/exclude file patterns',
            parsedAt: new Date().toISOString(),
          });
          continue;
        }

        try {
          const bytes = await readNativeFileBytes(entry.fullPath);
          let txs: Transaction[] = [];
          let fType: ImportedFileRecord['type'] = 'unknown';

          if (lower.endsWith('.pdf')) {
            fType = 'pdf';
            const buf = bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength
            ) as ArrayBuffer;
            txs = await parsePdfStatement(
              buf,
              entry.name,
              entry.relativePath,
              settings.directoryKeywords
            );
          } else if (lower.endsWith('.csv')) {
            fType = 'csv';
            const text = new TextDecoder('utf-8').decode(bytes);
            txs = await parseCsvStatement(
              text,
              entry.name,
              entry.relativePath,
              settings.invertCsvSigns
            );
          } else if (lower.endsWith('.ofx') || lower.endsWith('.qfx') || lower.endsWith('.qbo')) {
            fType = 'ofx';
            const text = new TextDecoder('utf-8').decode(bytes);
            txs = parseOfxStatement(text, entry.name, entry.relativePath);
          } else if (lower.endsWith('.json')) {
            fType = 'json';
            const text = new TextDecoder('utf-8').decode(bytes);
            const parsedJson = JSON.parse(text);
            if (Array.isArray(parsedJson?.transactions)) {
              txs = parsedJson.transactions;
            } else if (Array.isArray(parsedJson)) {
              txs = parsedJson;
            }
          }

          extractedBatch.push(...txs);
          parsedRecords.push({
            id: `file_${Date.now()}_${i}`,
            name: entry.name,
            relativePath: entry.relativePath,
            size: entry.size,
            type: fType,
            status: 'parsed',
            transactionCount: txs.length,
            parsedAt: new Date().toISOString(),
          });
        } catch (err) {
          parsedRecords.push({
            id: `file_${Date.now()}_${i}`,
            name: entry.name,
            relativePath: entry.relativePath,
            size: entry.size,
            type: lower.endsWith('.pdf') ? 'pdf' : lower.endsWith('.csv') ? 'csv' : 'unknown',
            status: 'error',
            transactionCount: 0,
            errorMessage: err instanceof Error ? err.message : 'Failed to parse file',
            parsedAt: new Date().toISOString(),
          });
        }
      }

      const parsedFilesCount = parsedRecords.filter((r) => r.status === 'parsed').length;
      const shouldReplace = replaceOnScan && extractedBatch.length > 0;
      const { merged, addedCount, duplicateCount } = deduplicateTransactions(
        shouldReplace ? [] : transactions,
        extractedBatch
      );
      const msg = shouldReplace
        ? `Replaced archive with ${addedCount.toLocaleString()} transactions from ${parsedFilesCount} matched file(s) (${duplicateCount.toLocaleString()} duplicates skipped).`
        : `Scanned ${discovered.length} files (${parsedFilesCount} matched & parsed). Added ${addedCount.toLocaleString()} new transactions (${duplicateCount.toLocaleString()} duplicates skipped).`;
      setStatusBanner(msg);
      setProgressText('');
      setIsProcessing(false);
      onImportComplete(merged, parsedRecords, msg, shouldReplace);
    } catch (err) {
      setStatusBanner(
        err instanceof Error ? `Desktop scan failed: ${err.message}` : 'Desktop folder scan failed.'
      );
      setProgressText('');
      setIsProcessing(false);
    }
  };

  const handleDirectoryPicker = async () => {
    if (isDesktop) {
      try {
        const picked = await pickNativeFolder('Select Statement Folder');
        if (picked) {
          setNativeRootPath(picked);
          await runNativeDirectoryScan(picked);
        }
        return;
      } catch (err) {
        setStatusBanner(
          err instanceof Error ? err.message : 'Could not open native folder dialog.'
        );
        return;
      }
    }

    // Use File System Access API when available (works with mapped Windows drives in Chrome/Edge)
    const win = window as unknown as {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const rootHandle = await win.showDirectoryPicker();
        const collected: CandidateFile[] = [];

        const walk = async (dirHandle: FileSystemDirectoryHandle, prefix: string) => {
          const entries = (
            dirHandle as unknown as {
              values: () => AsyncIterable<FileSystemHandle>;
            }
          ).values();
          for await (const handle of entries) {
            const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
            if (handle.kind === 'file') {
              const file = await (handle as FileSystemFileHandle).getFile();
              collected.push({ file, relativePath: rel });
            } else if (handle.kind === 'directory') {
              await walk(handle as FileSystemDirectoryHandle, rel);
            }
          }
        };

        await walk(rootHandle, '');
        await processCandidateFiles(collected);
        return;
      } catch (err) {
        // User cancelled or iframe blocked showDirectoryPicker — fall back to webkitdirectory input
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    folderInputRef.current?.click();
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length === 0) return;
    processCandidateFiles(
      dropped.map((file) => ({
        file,
        relativePath:
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
      })),
      true
    );
  };

  return (
    <div className="space-y-6">
      {/* Scanner Controls & Pattern Matching */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Statement Directory & Pattern Scanner
            </h2>
            <p className="text-sm text-slate-500 mt-1 max-w-2xl">
              Point to a folder or mapped Windows network drive (e.g. <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">Z:\Finance\Statements</span>) to recursively discover credit card statements matching your file patterns.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onLoadDemoArchive}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Load Sample Demo Archive
            </button>
            {transactions.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleRemoveDuplicates}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 ${
                    detectedDuplicatesCount > 0
                      ? 'text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-300'
                      : 'text-slate-700 bg-white hover:bg-slate-50 border-slate-300'
                  }`}
                >
                  <Filter className="w-3.5 h-3.5" />
                  {detectedDuplicatesCount > 0
                    ? `Remove Duplicates (${detectedDuplicatesCount.toLocaleString()})`
                    : 'Remove Duplicates'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      JSON.stringify(
                        { exportedAt: new Date().toISOString(), transactions },
                        null,
                        2
                      ),
                      'extracted-statements.json',
                      'application/json'
                    )
                  }
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                >
                  Save Extracted JSON
                </button>
                <button
                  type="button"
                  onClick={onClearAllData}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear Data
                </button>
              </>
            )}
          </div>
        </div>

        {/* Pattern Match Configuration */}
        <div className="space-y-4 pt-2">
          {/* Card Directory Keywords */}
          <div className="border border-slate-200 rounded-md p-4 bg-slate-50/50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Target Card Directories (PDF files inside folders matching these names)
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Matches any subdirectory containing these names (case-insensitive). Add new card folder names anytime.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.requireDirectoryMatch}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      requireDirectoryMatch: e.target.checked,
                    })
                  }
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                Require directory name match
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {settings.directoryKeywords.map((kw) => (
                <div
                  key={kw}
                  className="inline-flex items-center gap-2 px-2.5 py-1 bg-white border border-slate-300 rounded text-xs font-mono text-slate-800"
                >
                  <span>{kw}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveDirectoryKeyword(kw)}
                    className="text-slate-400 hover:text-rose-700 text-[11px] font-sans"
                    aria-label={`Remove directory ${kw}`}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddDirectoryKeyword} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newDirKeyword}
                onChange={(e) => setNewDirKeyword(e.target.value)}
                placeholder="Add another directory name (e.g. Discover, Chase, Costco)..."
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-80 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="submit"
                disabled={!newDirKeyword.trim()}
                className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 rounded-md whitespace-nowrap shrink-0"
              >
                Add Directory Name
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Include File Patterns (glob or <span className="font-mono">regex:</span>, comma-separated)
              </label>
              <input
                type="text"
                value={settings.includePatterns}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, includePatterns: e.target.value })
                }
                placeholder="**/*.pdf"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Default: <span className="font-mono">**/*.pdf</span> (or narrow further, e.g.{' '}
                <span className="font-mono">*statement*.pdf</span>)
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Exclude File Patterns (optional)
              </label>
              <input
                type="text"
                value={settings.excludePatterns}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, excludePatterns: e.target.value })
                }
                placeholder="*tax*, *summary*, *checking*"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <div className="flex flex-wrap items-center gap-5 mt-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.excludePayments}
                    onChange={(e) =>
                      onUpdateSettings({ ...settings, excludePayments: e.target.checked })
                    }
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  Exclude bill payments &amp; bank transfers from spending totals
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.invertCsvSigns}
                    onChange={(e) =>
                      onUpdateSettings({ ...settings, invertCsvSigns: e.target.checked })
                    }
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  Invert CSV sign convention
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceOnScan}
                    onChange={(e) => setReplaceOnScan(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  Replace existing transactions on folder scan
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Hidden Inputs */}
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          className="hidden"
          onChange={handleFolderInputChange}
        />
        <input
          ref={multiFileInputRef}
          type="file"
          multiple
          accept=".pdf,.csv,.ofx,.qfx,.qbo,.json"
          className="hidden"
          onChange={handleFileInputChange}
        />

        {/* Dropzone & Folder Actions */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
            isDragging
              ? 'border-teal-600 bg-teal-50/50'
              : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
          }`}
        >
          <UploadCloud className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <div className="text-sm font-medium text-slate-900">
            Upload <span className="font-mono">transactions.csv</span> from Python CLI, or scan a local/network PDF directory
          </div>
          <p className="text-xs text-slate-500 mt-1 mb-5">
            Upload an extracted <span className="font-mono">.csv</span> / <span className="font-mono">.json</span> file directly, or recursively scan <span className="font-mono">.pdf</span> statements inside{' '}
            <span className="font-mono">
              {settings.directoryKeywords.join(', ') || 'all subdirectories'}
            </span>
            .
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => multiFileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-400 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Upload Extracted CSV / Files
            </button>

            <button
              type="button"
              disabled={isProcessing}
              onClick={handleDirectoryPicker}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FolderOpen className="w-4 h-4" />
              Scan Folder & Subdirectories
            </button>
          </div>

          {isDesktop && (
            <div className="mt-5 max-w-xl mx-auto flex flex-wrap items-center justify-center gap-2">
              <input
                type="text"
                value={nativeRootPath}
                onChange={(e) => setNativeRootPath(e.target.value)}
                placeholder="Or enter Windows path / UNC share (e.g. \\\\SERVER\\Finance\\Statements)"
                className="flex-1 min-w-[260px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="button"
                disabled={isProcessing || !nativeRootPath.trim()}
                onClick={() => runNativeDirectoryScan(nativeRootPath)}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-md whitespace-nowrap shrink-0"
              >
                Scan Path
              </button>
            </div>
          )}

          {isProcessing && (
            <div className="mt-4 text-xs font-mono text-teal-800">{progressText}</div>
          )}
          {statusBanner && !isProcessing && (
            <div className="mt-4 inline-block px-3 py-1.5 bg-white border border-slate-200 rounded text-xs text-slate-700">
              {statusBanner}
            </div>
          )}
        </div>
      </div>

      {/* Scanned Files Audit Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Scanned Statement Files ({files.length.toLocaleString()})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Audit log of matched, skipped, and parsed files across your subdirectories.
            </p>
          </div>
        </div>

        {files.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-md">
            No files scanned yet. Choose a statement folder above or use the Python PDF Extractor tab to generate <span className="font-mono">transactions.csv</span>.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[380px] overflow-y-auto border border-slate-200 rounded-md">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="text-left font-medium py-2 px-3">Relative Path</th>
                  <th className="text-left font-medium py-2 px-3">Type</th>
                  <th className="text-left font-medium py-2 px-3">Status</th>
                  <th className="text-right font-medium py-2 px-3">Transactions</th>
                  <th className="text-left font-medium py-2 px-3">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {files.slice(0, 200).map((f) => (
                  <tr key={f.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono text-slate-800 max-w-md truncate">
                      {f.relativePath}
                    </td>
                    <td className="py-2 px-3 font-mono uppercase text-slate-500">{f.type}</td>
                    <td className="py-2 px-3">
                      <span
                        className={`font-medium ${
                          f.status === 'parsed'
                            ? 'text-teal-700'
                            : f.status === 'error'
                            ? 'text-rose-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {f.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                      {f.transactionCount.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-slate-500 truncate max-w-xs">
                      {f.errorMessage || 'OK'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
