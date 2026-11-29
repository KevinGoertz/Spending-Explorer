/**
 * Native desktop bridge for Tauri v2 (Windows, macOS, Linux, and future Android).
 * Uses Tauri's `withGlobalTauri` IPC global when running inside the desktop shell,
 * and safely reports `isTauriDesktop() === false` when running in a standard browser.
 */

export interface NativeDiscoveredFile {
  name: string;
  relativePath: string;
  fullPath: string;
  size: number;
}

interface TauriGlobal {
  core?: {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  dialog?: {
    open: (options?: {
      directory?: boolean;
      multiple?: boolean;
      title?: string;
      defaultPath?: string;
    }) => Promise<string | string[] | null>;
  };
}

function getTauriGlobal(): TauriGlobal | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { __TAURI__?: TauriGlobal };
  return win.__TAURI__?.core?.invoke ? win.__TAURI__ : null;
}

export function isTauriRuntime(): boolean {
  return getTauriGlobal() !== null;
}

export function isTauriDesktop(): boolean {
  if (!isTauriRuntime()) return false;
  if (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    return false;
  }
  return true;
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = getTauriGlobal();
  if (!tauri?.core?.invoke) {
    throw new Error('Spending Explorer desktop runtime is not active.');
  }
  return tauri.core.invoke<T>(cmd, args);
}

export async function pickNativeFolder(title = 'Select Statement Folder'): Promise<string | null> {
  const tauri = getTauriGlobal();
  if (tauri?.dialog?.open) {
    const selected = await tauri.dialog.open({
      directory: true,
      multiple: false,
      title,
    });
    if (typeof selected === 'string' && selected.trim()) return selected;
    return null;
  }
  return invokeTauri<string | null>('pick_folder', { title });
}

export async function scanNativeDirectory(rootPath: string): Promise<NativeDiscoveredFile[]> {
  return invokeTauri<NativeDiscoveredFile[]>('scan_directory_files', { rootPath });
}

export async function readNativeFileBytes(fullPath: string): Promise<Uint8Array> {
  const bytes = await invokeTauri<number[]>('read_file_bytes', { fullPath });
  return new Uint8Array(bytes);
}

export async function readNativeTextFile(fullPath: string): Promise<string | null> {
  return invokeTauri<string | null>('read_text_file', { fullPath });
}

export async function writeNativeTextFile(fullPath: string, content: string): Promise<void> {
  await invokeTauri<void>('write_text_file', { fullPath, content });
}

export async function ensureNativeDir(dirPath: string): Promise<void> {
  await invokeTauri<void>('ensure_dir', { dirPath });
}

export function joinNativePath(dirPath: string, fileName: string): string {
  const sep = dirPath.includes('\\') && !dirPath.includes('/') ? '\\' : '/';
  const cleanedDir = dirPath.replace(/[\\/]+$/, '');
  const cleanedFile = fileName.replace(/^[\\/]+/, '');
  return `${cleanedDir}${sep}${cleanedFile}`;
}
