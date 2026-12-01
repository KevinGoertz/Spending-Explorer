/**
 * Browser & Desktop local persistence utilities:
 * 1. IndexedDB storage (avoids 5 MB localStorage quota overflow on large transaction archives
 *    and persists FileSystemDirectoryHandle across sessions in Chrome/Edge).
 * 2. Local Data Folder sync (reads & auto-writes transactions.csv, categories.csv,
 *    payee-aliases.csv, and payee-mappings.csv to a real folder on disk via Tauri or
 *    the browser File System Access API — never committed to Git).
 */

import {
  CategorizedTransaction,
  CategoryConfig,
  ImportedFileRecord,
  MappingConfig,
  PayeeAliasConfig,
  ScanSettings,
  Transaction,
} from '../types/finance';
import {
  ensureNativeDir,
  isTauriDesktop,
  joinNativePath,
  pickNativeFolder,
  readNativeTextFile,
  writeNativeTextFile,
} from './desktopBridge';
import {
  buildCategoriesCsv,
  buildPayeeAliasesCsv,
  buildPayeeMappingCsv,
  parseCategoriesFile,
  parsePayeeAliasesFile,
  parsePayeeMappingFile,
} from './payeeMappingFile';
import { deduplicateTransactions, parseCsvStatement } from './parsers';
import { generateCsvExport } from './reportGenerator';

const IDB_NAME = 'spending_explorer_db';
const IDB_VERSION = 1;
const IDB_STORE = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore IndexedDB write failures in restricted private tabs
  }
}

export async function idbDelete(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore
  }
}

export const IDB_KEYS = {
  CATEGORIES: 'categories',
  ALIASES: 'aliases',
  MAPPINGS: 'mappings',
  TRANSACTIONS: 'transactions',
  FILES: 'files',
  SETTINGS: 'settings',
  BROWSER_DIR_HANDLE: 'browser_data_dir_handle',
  TAURI_DATA_DIR: 'tauri_data_dir',
  AUTO_SAVE_ENABLED: 'auto_save_data_dir',
} as const;

export interface LocalFolderConnection {
  kind: 'tauri' | 'browser';
  label: string;
  tauriPath?: string;
  browserHandle?: FileSystemDirectoryHandle;
}

export function supportsBrowserDirectoryPicker(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  };
  return typeof win.showDirectoryPicker === 'function';
}

export async function pickLocalDataFolder(): Promise<LocalFolderConnection> {
  if (isTauriDesktop()) {
    const picked = await pickNativeFolder('Select Local Data Folder for Spending Explorer CSVs');
    if (!picked) {
      throw new Error('CANCELLED');
    }
    await ensureNativeDir(picked);
    await idbSet(IDB_KEYS.TAURI_DATA_DIR, picked);
    return { kind: 'tauri', label: picked, tauriPath: picked };
  }

  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error(
      'Direct folder access is not supported in this browser view. Open the app directly in Chrome/Edge (or run the Windows desktop app) to link a local folder.'
    );
  }

  try {
    const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
    await idbSet(IDB_KEYS.BROWSER_DIR_HANDLE, handle);
    return { kind: 'browser', label: handle.name, browserHandle: handle };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('CANCELLED');
    }
    throw new Error(
      'Your browser or preview frame blocked direct folder access. Open the app in its own browser tab or use the Windows desktop app to connect a local folder.'
    );
  }
}

export async function restoreLocalFolderConnection(): Promise<LocalFolderConnection | null> {
  if (isTauriDesktop()) {
    const savedPath = await idbGet<string>(IDB_KEYS.TAURI_DATA_DIR);
    if (savedPath && savedPath.trim()) {
      return { kind: 'tauri', label: savedPath, tauriPath: savedPath };
    }
    return null;
  }

  const handle = await idbGet<FileSystemDirectoryHandle>(IDB_KEYS.BROWSER_DIR_HANDLE);
  if (!handle) return null;
  return { kind: 'browser', label: handle.name, browserHandle: handle };
}

export async function disconnectLocalDataFolder(): Promise<void> {
  await idbDelete(IDB_KEYS.BROWSER_DIR_HANDLE);
  await idbDelete(IDB_KEYS.TAURI_DATA_DIR);
}

export async function clearAllLocalPersistence(): Promise<void> {
  await Promise.all(Object.values(IDB_KEYS).map((key) => idbDelete(key)));
}

async function ensureBrowserDirPermission(
  handle: FileSystemDirectoryHandle,
  requestIfNeeded: boolean
): Promise<boolean> {
  const h = handle as unknown as {
    queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
    requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  };
  if (typeof h.queryPermission !== 'function') return true;
  const current = await h.queryPermission({ mode: 'readwrite' });
  if (current === 'granted') return true;
  if (!requestIfNeeded || typeof h.requestPermission !== 'function') return false;
  const next = await h.requestPermission({ mode: 'readwrite' });
  return next === 'granted';
}

async function readFolderTextFile(
  conn: LocalFolderConnection,
  fileName: string,
  requestPermission: boolean
): Promise<string | null> {
  if (conn.kind === 'tauri' && conn.tauriPath) {
    return readNativeTextFile(joinNativePath(conn.tauriPath, fileName));
  }
  if (conn.kind === 'browser' && conn.browserHandle) {
    const ok = await ensureBrowserDirPermission(conn.browserHandle, requestPermission);
    if (!ok) {
      throw new Error('PERMISSION_REQUIRED');
    }
    try {
      const fh = await conn.browserHandle.getFileHandle(fileName);
      const file = await fh.getFile();
      return await file.text();
    } catch {
      return null;
    }
  }
  return null;
}

async function writeFolderTextFile(
  conn: LocalFolderConnection,
  fileName: string,
  content: string,
  requestPermission: boolean
): Promise<void> {
  if (conn.kind === 'tauri' && conn.tauriPath) {
    await writeNativeTextFile(joinNativePath(conn.tauriPath, fileName), content);
    return;
  }
  if (conn.kind === 'browser' && conn.browserHandle) {
    const ok = await ensureBrowserDirPermission(conn.browserHandle, requestPermission);
    if (!ok) {
      throw new Error('PERMISSION_REQUIRED');
    }
    const fh = await conn.browserHandle.getFileHandle(fileName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(content);
    await writable.close();
  }
}

export interface LoadedFolderWorkspace {
  foundAnyFile: boolean;
  loadedFiles: string[];
  categoryConfig?: CategoryConfig;
  aliasConfig?: PayeeAliasConfig;
  mappingConfig?: MappingConfig;
  transactions?: Transaction[];
  importedFiles?: ImportedFileRecord[];
}

export async function loadFourCsvsFromFolder(
  conn: LocalFolderConnection,
  currentCategories: CategoryConfig,
  invertCsvSigns: boolean,
  requestPermission = false
): Promise<LoadedFolderWorkspace> {
  const loadedFiles: string[] = [];
  let nextCategories: CategoryConfig | undefined;
  let nextAliases: PayeeAliasConfig | undefined;
  let nextMappings: MappingConfig | undefined;
  let nextTransactions: Transaction[] | undefined;
  let nextImportedFiles: ImportedFileRecord[] | undefined;

  const catText = await readFolderTextFile(conn, 'categories.csv', requestPermission);
  if (catText !== null) {
    const parsed = parseCategoriesFile('categories.csv', catText, currentCategories);
    if (parsed.config && !parsed.error) {
      nextCategories = parsed.config;
      loadedFiles.push('categories.csv');
    }
  }

  const aliasText = await readFolderTextFile(conn, 'payee-aliases.csv', requestPermission);
  if (aliasText !== null) {
    const parsed = parsePayeeAliasesFile('payee-aliases.csv', aliasText);
    if (!parsed.error) {
      nextAliases = {
        version: 1,
        updatedAt: new Date().toISOString(),
        rules: parsed.entries.map((e, idx) => ({
          id: `alias_disk_${Date.now()}_${idx}`,
          pattern: e.pattern,
          matchType: e.matchType,
          priority: e.priority,
          normalizedPayee: e.normalizedPayee,
        })),
      };
      loadedFiles.push('payee-aliases.csv');
    }
  }

  const mappingText = await readFolderTextFile(conn, 'payee-mappings.csv', requestPermission);
  if (mappingText !== null) {
    const parsed = parsePayeeMappingFile('payee-mappings.csv', mappingText);
    if (!parsed.error) {
      nextMappings = {
        version: 1,
        updatedAt: new Date().toISOString(),
        mappings: parsed.entries.map((e, idx) => ({
          id: `map_disk_${Date.now()}_${idx}`,
          normalizedPayee: e.normalizedPayee,
          category: e.category,
          subcategory: e.subcategory,
        })),
      };
      loadedFiles.push('payee-mappings.csv');
    }
  }

  const txText = await readFolderTextFile(conn, 'transactions.csv', requestPermission);
  if (txText !== null) {
    const parsed = await parseCsvStatement(txText, 'transactions.csv', 'transactions.csv', invertCsvSigns);
    const { merged } = deduplicateTransactions([], parsed);
    nextTransactions = merged;
    nextImportedFiles = [
      {
        id: `file_disk_${Date.now()}`,
        name: 'transactions.csv',
        relativePath: `${conn.label}/transactions.csv`,
        size: txText.length,
        type: 'csv',
        status: 'parsed',
        transactionCount: merged.length,
        parsedAt: new Date().toISOString(),
      },
    ];
    loadedFiles.push('transactions.csv');
  }

  return {
    foundAnyFile: loadedFiles.length > 0,
    loadedFiles,
    categoryConfig: nextCategories,
    aliasConfig: nextAliases,
    mappingConfig: nextMappings,
    transactions: nextTransactions,
    importedFiles: nextImportedFiles,
  };
}

export async function saveFourCsvsToFolder(
  conn: LocalFolderConnection,
  params: {
    transactions: CategorizedTransaction[];
    categoryConfig: CategoryConfig;
    aliasConfig: PayeeAliasConfig;
    mappingConfig: MappingConfig;
    excludePayments: boolean;
  },
  requestPermission = false
): Promise<void> {
  await writeFolderTextFile(
    conn,
    'categories.csv',
    buildCategoriesCsv(params.categoryConfig),
    requestPermission
  );
  await writeFolderTextFile(
    conn,
    'payee-aliases.csv',
    buildPayeeAliasesCsv(params.transactions, params.aliasConfig, params.excludePayments),
    requestPermission
  );
  await writeFolderTextFile(
    conn,
    'payee-mappings.csv',
    buildPayeeMappingCsv(params.transactions, params.mappingConfig, params.excludePayments),
    requestPermission
  );
  await writeFolderTextFile(
    conn,
    'transactions.csv',
    generateCsvExport(params.transactions),
    requestPermission
  );
}
