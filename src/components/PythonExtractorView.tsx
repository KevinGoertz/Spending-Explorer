import React, { useState } from 'react';
import { ArrowLeftRight, Check, Code2, Copy, Download, Terminal } from 'lucide-react';
import { ScanSettings } from '../types/finance';
import { downloadTextFile } from '../utils/download';
import {
  generatePythonCliScript,
  generatePythonRequirements,
} from '../utils/pythonCliGenerator';

interface PythonExtractorViewProps {
  scanSettings: ScanSettings;
  focusYear: number;
  onNavigateToImport?: () => void;
}

export const PythonExtractorView: React.FC<PythonExtractorViewProps> = ({
  scanSettings,
  focusYear,
  onNavigateToImport,
}) => {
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

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <Terminal className="w-5 h-5 text-slate-700 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-xl font-semibold text-slate-900">
                Python PDF Extractor
              </h2>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                Run locally in Python against a folder or Windows network share to scan PDF statements inside{' '}
                <span className="font-mono">
                  {scanSettings.directoryKeywords.join(', ') || 'all subdirectories'}
                </span>{' '}
                and extract your transactions into <span className="font-mono">transactions.csv</span>.
              </p>
            </div>
          </div>

          {onNavigateToImport && (
            <button
              type="button"
              onClick={onNavigateToImport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-slate-500" />
              Upload CSV in Import &amp; Export
            </button>
          )}
        </div>

        <div>
          <label
            htmlFor="python-extractor-root"
            className="block text-xs font-medium text-slate-700 mb-1"
          >
            Statement Folder or Windows Network Share Path
          </label>
          <input
            id="python-extractor-root"
            type="text"
            value={windowsRootPath}
            onChange={(e) => setWindowsRootPath(e.target.value)}
            placeholder="\\FILESERVER\Finance\CreditCards"
            className="w-full max-w-2xl px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <p className="text-[11px] text-slate-500 mt-1.5">
            Active statement filters ({scanSettings.includePatterns} · Dirs:{' '}
            {scanSettings.directoryKeywords.join(', ') || 'Any'}) are embedded directly in{' '}
            <span className="font-mono">analyze_statements.py</span>.
          </p>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-900">
            Step 1: Download local Python script &amp; dependencies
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
            Step 2: Run locally to extract transactions.csv
          </div>
          <pre className="p-3 bg-slate-900 text-slate-100 rounded text-[11px] font-mono overflow-x-auto leading-relaxed">
{`pip install -r requirements.txt
python analyze_statements.py --root "${windowsRootPath}" --output transactions.csv`}
          </pre>
        </div>
      </div>
    </div>
  );
};
