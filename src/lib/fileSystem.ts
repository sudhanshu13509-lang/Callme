import JSZip from 'jszip';
import type { CallRecordingItem, DeviceFolderEntry } from '../types';
import {
  clearDirHandle,
  getAudioBlob,
  getDirHandle,
  getPdfBlob,
  saveDirHandle,
} from './audioStore';
import { isAudioFileName } from './format';

export const DEFAULT_OUTPUT_FOLDER_NAME = 'CallScribe_Paired';

let watchedDirHandle: FileSystemDirectoryHandle | null = null;
let outputDirHandle: FileSystemDirectoryHandle | null = null;

interface PickerWindow extends Window {
  showDirectoryPicker?: (opts?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandle>;
}

interface PermissionHandle extends FileSystemDirectoryHandle {
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

export function sanitizeFolderName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .trim()
    .replace(/\s+/g, '_');
  return cleaned || DEFAULT_OUTPUT_FOLDER_NAME;
}

export function hasActiveWatchHandle(): boolean {
  return Boolean(watchedDirHandle);
}

export function hasActiveOutputHandle(): boolean {
  return Boolean(outputDirHandle);
}

export function isUsingSameFolder(): boolean {
  return Boolean(watchedDirHandle && outputDirHandle && watchedDirHandle === outputDirHandle);
}

/**
 * Checks read permission for the Source folder (so read-only grants still allow
 * background scanning of new call recordings!).
 */
export async function ensureReadPermission(
  handle: FileSystemDirectoryHandle,
  promptUser = false
): Promise<boolean> {
  const h = handle as PermissionHandle;
  try {
    if (h.queryPermission) {
      const state = await h.queryPermission({ mode: 'read' });
      if (state === 'granted') return true;
      if (promptUser && h.requestPermission) {
        const req = await h.requestPermission({ mode: 'read' });
        return req === 'granted';
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function ensureReadWritePermission(
  handle: FileSystemDirectoryHandle,
  promptUser = false
): Promise<boolean> {
  const h = handle as PermissionHandle;
  try {
    if (h.queryPermission) {
      const state = await h.queryPermission({ mode: 'readwrite' });
      if (state === 'granted') return true;
      if (promptUser && h.requestPermission) {
        const req = await h.requestPermission({ mode: 'readwrite' });
        return req === 'granted';
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function restoreSavedHandles(): Promise<{
  sourceName: string | null;
  sourceGranted: boolean;
  outputName: string | null;
  outputGranted: boolean;
  sameFolder: boolean;
}> {
  const src = await getDirHandle('source');
  const out = await getDirHandle('output');

  let sourceName: string | null = null;
  let sourceGranted = false;
  let outputName: string | null = null;
  let outputGranted = false;
  let sameFolder = false;

  if (src) {
    watchedDirHandle = src;
    sourceName = src.name;
    sourceGranted = await ensureReadPermission(src, false);
  }
  if (out) {
    outputDirHandle = out;
    outputName = out.name;
    outputGranted = await ensureReadWritePermission(out, false);
    if (src && out.name === src.name) {
      sameFolder = true;
    }
  } else if (src) {
    // Default single-folder mode: write paired audio + PDF right into the dedicated folder
    outputDirHandle = src;
    outputName = src.name;
    outputGranted = await ensureReadWritePermission(src, false);
    sameFolder = true;
  }

  return { sourceName, sourceGranted, outputName, outputGranted, sameFolder };
}

export async function clearSavedSource(): Promise<void> {
  watchedDirHandle = null;
  await clearDirHandle('source');
}

export async function clearSavedOutput(): Promise<void> {
  outputDirHandle = watchedDirHandle;
  await clearDirHandle('output');
}

export type PickFolderOutcome =
  | {
      ok: true;
      name: string;
      files: File[];
      canWrite: boolean;
      boundAsOutput: boolean;
    }
  | { ok: false; reason: 'cancelled' | 'iframe_blocked' | 'unsupported' | 'permission_denied'; message: string };

export async function pickFixedFolder(options?: {
  hasSeparateOutput?: boolean;
}): Promise<PickFolderOutcome> {
  const win = window as PickerWindow;
  if (!win.showDirectoryPicker) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'This browser does not support live folder watching. Open CallScribe in Chrome or Edge.',
    };
  }

  try {
    let handle: FileSystemDirectoryHandle;
    let canWrite = false;

    // Request readwrite on the single dedicated folder so picking ONE folder handles
    // both background watching AND automatic audio + PDF saving in place.
    try {
      handle = await win.showDirectoryPicker({ id: 'callscribe-folder', mode: 'readwrite' });
      canWrite = await ensureReadWritePermission(handle, true);
    } catch (rwErr) {
      const rwDomErr = rwErr as DOMException;
      if (rwDomErr?.name === 'AbortError' || rwDomErr?.name === 'SecurityError') {
        throw rwErr;
      }
      // Graceful fallback to read-only if write access is refused
      handle = await win.showDirectoryPicker({ id: 'callscribe-folder', mode: 'read' });
      canWrite = false;
    }

    const canRead = canWrite || (await ensureReadPermission(handle, true));
    if (!canRead) {
      return { ok: false, reason: 'permission_denied', message: 'Folder read permission denied.' };
    }

    watchedDirHandle = handle;
    await saveDirHandle('source', handle);

    let boundAsOutput = false;
    if (!options?.hasSeparateOutput && canWrite) {
      outputDirHandle = handle;
      await saveDirHandle('output', handle);
      boundAsOutput = true;
    }

    const files = await readAudioFilesInWatchedFolder();
    return { ok: true, name: handle.name, files, canWrite, boundAsOutput };
  } catch (err) {
    const domErr = err as DOMException;
    if (domErr?.name === 'AbortError') {
      return { ok: false, reason: 'cancelled', message: '' };
    }
    if (domErr?.name === 'SecurityError') {
      return {
        ok: false,
        reason: 'iframe_blocked',
        message: 'Open in a full Chrome tab (or installed PWA) for live folder access.',
      };
    }
    return {
      ok: false,
      reason: 'permission_denied',
      message: domErr?.message || 'Could not open folder.',
    };
  }
}

export type PickOutputOutcome =
  | { ok: true; name: string }
  | { ok: false; reason: 'cancelled' | 'iframe_blocked' | 'unsupported' | 'permission_denied'; message: string };

export async function pickSeparateOutputFolder(): Promise<PickOutputOutcome> {
  const win = window as PickerWindow;
  if (!win.showDirectoryPicker) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'This browser cannot write directly to a folder. Use ZIP download instead.',
    };
  }

  try {
    const handle = await win.showDirectoryPicker({ id: 'callscribe-output', mode: 'readwrite' });
    const granted = await ensureReadWritePermission(handle, true);
    if (!granted) {
      return { ok: false, reason: 'permission_denied', message: 'Write permission denied for output folder.' };
    }
    outputDirHandle = handle;
    await saveDirHandle('output', handle);
    return { ok: true, name: handle.name };
  } catch (err) {
    const domErr = err as DOMException;
    if (domErr?.name === 'AbortError') {
      return { ok: false, reason: 'cancelled', message: '' };
    }
    if (domErr?.name === 'SecurityError') {
      return {
        ok: false,
        reason: 'iframe_blocked',
        message: 'Open in a full Chrome tab (or installed PWA) to write output folders.',
      };
    }
    return {
      ok: false,
      reason: 'permission_denied',
      message: domErr?.message || 'Could not open output folder.',
    };
  }
}

export async function reconnectSavedSource(
  knownOutputNames?: Set<string>
): Promise<{ ok: boolean; files: File[]; canWrite: boolean; message?: string }> {
  if (!watchedDirHandle) return { ok: false, files: [], canWrite: false };
  const canWrite = await ensureReadWritePermission(watchedDirHandle, true);
  const granted = canWrite || (await ensureReadPermission(watchedDirHandle, true));
  if (!granted) {
    return { ok: false, files: [], canWrite: false, message: 'Folder read permission required.' };
  }
  const files = await readAudioFilesInWatchedFolder(undefined, knownOutputNames);
  return { ok: true, files, canWrite };
}

export async function reconnectSavedOutput(): Promise<{ ok: boolean; message?: string }> {
  if (!outputDirHandle) return { ok: false };
  const granted = await ensureReadWritePermission(outputDirHandle, true);
  if (!granted) {
    return { ok: false, message: 'Output write permission required.' };
  }
  return { ok: true };
}

export async function readAudioFilesInWatchedFolder(
  ignoreSubfolder?: string,
  knownOutputNames?: Set<string>
): Promise<File[]> {
  if (!watchedDirHandle) return [];
  const ok = await ensureReadPermission(watchedDirHandle, false);
  if (!ok) return [];

  const sameDir = isUsingSameFolder();
  const ignored = new Set([DEFAULT_OUTPUT_FOLDER_NAME]);
  if (!sameDir) {
    if (ignoreSubfolder) ignored.add(ignoreSubfolder);
    if (outputDirHandle) ignored.add(outputDirHandle.name);
  }

  const now = Date.now();
  const found: File[] = [];
  const walk = async (dir: FileSystemDirectoryHandle) => {
    const iterable = dir as unknown as {
      entries: () => AsyncIterable<[string, FileSystemHandle]>;
    };
    for await (const [name, entry] of iterable.entries()) {
      if (name.startsWith('.') || ignored.has(name)) continue;
      if (entry.kind === 'directory') {
        await walk(entry as FileSystemDirectoryHandle);
      } else if (entry.kind === 'file' && isAudioFileName(name)) {
        // Never re-ingest paired audio copies that CallScribe itself wrote into the same folder
        if (knownOutputNames && knownOutputNames.has(name)) continue;
        try {
          const f = await (entry as FileSystemFileHandle).getFile();
          // Skip files actively being written within the last 1.5 seconds
          if (f.lastModified && now - f.lastModified < 1500) continue;
          found.push(f);
        } catch {
          // Skip locked files still being recorded
        }
      }
    }
  };

  await walk(watchedDirHandle);
  return found;
}

async function writeBlob(dir: FileSystemDirectoryHandle, name: string, blob: Blob): Promise<void> {
  const fh = await dir.getFileHandle(name, { create: true });
  const writable = await fh.createWritable();
  await writable.write(blob);
  await writable.close();
}

export async function writePairedOutput(
  item: CallRecordingItem,
  audioBlob: Blob,
  pdfBlob: Blob
): Promise<{ savedPath: string; wroteDirectly: boolean; error?: string; needsPermission?: boolean }> {
  try {
    if (!outputDirHandle) {
      return { savedPath: '', wroteDirectly: false };
    }
    const ok = await ensureReadWritePermission(outputDirHandle, false);
    if (!ok) {
      return {
        savedPath: '',
        wroteDirectly: false,
        needsPermission: true,
        error: 'Folder write permission needed. Tap Resume.',
      };
    }

    const sameDir = isUsingSameFolder();
    const writes: Promise<void>[] = [writeBlob(outputDirHandle, item.pdfFileName, pdfBlob)];
    // In single-folder mode, avoid overwriting/duplicating the file if it already has the target name
    if (!sameDir || item.originalName !== item.fileName) {
      writes.push(writeBlob(outputDirHandle, item.fileName, audioBlob));
    }
    await Promise.all(writes);

    return {
      savedPath: `${outputDirHandle.name}/${item.baseName}`,
      wroteDirectly: true,
    };
  } catch (err) {
    return {
      savedPath: '',
      wroteDirectly: false,
      error: err instanceof Error ? err.message : 'Write failed',
    };
  }
}

export async function deleteLocalOutputPair(item: CallRecordingItem): Promise<void> {
  try {
    if (!outputDirHandle) return;
    const ok = await ensureReadWritePermission(outputDirHandle, false);
    if (!ok) return;
    await Promise.all([
      outputDirHandle.removeEntry(item.fileName).catch(() => undefined),
      outputDirHandle.removeEntry(item.pdfFileName).catch(() => undefined),
    ]);
  } catch {
    // Ignore if already removed locally
  }
}

export async function hasWriteAccessOnWatchFolder(): Promise<boolean> {
  if (!watchedDirHandle) return false;
  return ensureReadWritePermission(watchedDirHandle, false);
}

/**
 * Lists every audio file currently sitting inside the watched local device folder,
 * including files still finishing write or waiting to be queued/uploaded.
 */
export async function listWatchedFolderEntries(
  knownOutputNames?: Set<string>
): Promise<DeviceFolderEntry[]> {
  if (!watchedDirHandle) return [];
  const ok = await ensureReadPermission(watchedDirHandle, false);
  if (!ok) return [];

  const sameDir = isUsingSameFolder();
  const ignored = new Set([DEFAULT_OUTPUT_FOLDER_NAME]);
  if (!sameDir && outputDirHandle) {
    ignored.add(outputDirHandle.name);
  }

  const now = Date.now();
  const results: DeviceFolderEntry[] = [];
  const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
    const iterable = dir as unknown as {
      entries: () => AsyncIterable<[string, FileSystemHandle]>;
    };
    for await (const [name, entry] of iterable.entries()) {
      if (name.startsWith('.') || ignored.has(name)) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === 'directory') {
        await walk(entry as FileSystemDirectoryHandle, rel);
      } else if (entry.kind === 'file' && isAudioFileName(name)) {
        if (knownOutputNames && knownOutputNames.has(name)) continue;
        try {
          const f = await (entry as FileSystemFileHandle).getFile();
          results.push({
            name: f.name,
            relativePath: rel,
            sizeBytes: f.size,
            lastModified: f.lastModified || 0,
            mimeType: f.type || 'audio/mpeg',
            isWriting: Boolean(f.lastModified && now - f.lastModified < 1500),
          });
        } catch {
          // Skip locked files still being recorded
        }
      }
    }
  };

  await walk(watchedDirHandle, '');
  return results.sort((a, b) => b.lastModified - a.lastModified);
}

/**
 * Deletes a raw recording file from the watched local device folder (requires readwrite grant).
 */
export async function removeFileFromWatchedFolder(
  relativePath: string
): Promise<{ ok: boolean; error?: string }> {
  if (!watchedDirHandle) {
    return { ok: false, error: 'No live folder connected.' };
  }
  const canWrite = await ensureReadWritePermission(watchedDirHandle, true);
  if (!canWrite) {
    return { ok: false, error: 'Folder is read-only. Re-pick with write permission to delete files.' };
  }
  const parts = relativePath.split('/').filter(Boolean);
  if (parts.length === 0) {
    return { ok: false, error: 'Invalid file path.' };
  }
  try {
    let dir = watchedDirHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i]);
    }
    await dir.removeEntry(parts[parts.length - 1]);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not delete file from folder.',
    };
  }
}

/**
 * Reads a raw audio file directly from the watched device folder for instant in-app playback.
 */
export async function getFileBlobFromWatchedFolder(
  relativePath: string
): Promise<Blob | null> {
  if (!watchedDirHandle) return null;
  const ok = await ensureReadPermission(watchedDirHandle, false);
  if (!ok) return null;
  const parts = relativePath.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  try {
    let dir = watchedDirHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i]);
    }
    const fh = await dir.getFileHandle(parts[parts.length - 1]);
    return await fh.getFile();
  } catch {
    return null;
  }
}

export function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export async function downloadAllPairedZip(
  items: CallRecordingItem[],
  customFolderName = DEFAULT_OUTPUT_FOLDER_NAME
): Promise<number> {
  const safeName = sanitizeFolderName(customFolderName);
  const zip = new JSZip();
  const root = zip.folder(safeName)!;
  let pairs = 0;

  for (const item of items) {
    if (item.status !== 'done') continue;
    const audio = await getAudioBlob(item.id);
    const pdf = await getPdfBlob(item.id);
    if (audio) root.file(item.fileName, audio);
    if (pdf) root.file(item.pdfFileName, pdf);
    if (audio || pdf) pairs++;
  }

  if (pairs === 0) return 0;
  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, `${safeName}.zip`);
  return pairs;
}
