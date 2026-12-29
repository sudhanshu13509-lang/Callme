import type { CallRecordingItem } from '../types';

const DB_NAME = 'callscribe_local_v2';
const DB_VERSION = 2;
const AUDIO_STORE = 'audio_blobs';
const PDF_STORE = 'pdf_blobs';
const HANDLE_STORE = 'dir_handles';
const META_STORE = 'app_meta';

const ITEMS_KEY = 'call_items_v1';
const SETTINGS_KEY = 'app_settings_v1';

export interface PersistedAppMeta {
  sourceFolder?: string;
  outputFolder?: string;
  driveFolderId?: string;
  driveFolderUrl?: string;
  driveSourceFolderId?: string;
  driveSourceFolderName?: string;
  driveEmail?: string;
  driveDisplayName?: string;
  ownerName?: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        db.createObjectStore(AUDIO_STORE);
      }
      if (!db.objectStoreNames.contains(PDF_STORE)) {
        db.createObjectStore(PDF_STORE);
      }
      if (!db.objectStoreNames.contains(HANDLE_STORE)) {
        db.createObjectStore(HANDLE_STORE);
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

async function putValue(storeName: string, key: string, value: unknown): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore private-mode IndexedDB errors gracefully
  }
}

async function getValue<T>(storeName: string, key: string): Promise<T | undefined> {
  try {
    const db = await openDb();
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

async function deleteKey(storeName: string, key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export const saveAudioBlob = (id: string, blob: Blob) => putValue(AUDIO_STORE, id, blob);
export const getAudioBlob = (id: string) => getValue<Blob>(AUDIO_STORE, id);
export const savePdfBlob = (id: string, blob: Blob) => putValue(PDF_STORE, id, blob);
export const getPdfBlob = (id: string) => getValue<Blob>(PDF_STORE, id);

export async function deleteRecordingBlobs(id: string): Promise<void> {
  await deleteKey(AUDIO_STORE, id);
  await deleteKey(PDF_STORE, id);
}

export const saveDirHandle = (slot: 'source' | 'output', handle: FileSystemDirectoryHandle) =>
  putValue(HANDLE_STORE, slot, handle);
export const getDirHandle = (slot: 'source' | 'output') =>
  getValue<FileSystemDirectoryHandle>(HANDLE_STORE, slot);
export const clearDirHandle = (slot: 'source' | 'output') => deleteKey(HANDLE_STORE, slot);

/**
 * Persists full call recording items + transcripts in IndexedDB (no 5 MB localStorage cap!).
 */
export const saveAllItemsDb = (items: CallRecordingItem[]) =>
  putValue(META_STORE, ITEMS_KEY, items);

export const loadAllItemsDb = () =>
  getValue<CallRecordingItem[]>(META_STORE, ITEMS_KEY);

export const saveAppMetaDb = (meta: PersistedAppMeta) =>
  putValue(META_STORE, SETTINGS_KEY, meta);

export const loadAppMetaDb = () =>
  getValue<PersistedAppMeta>(META_STORE, SETTINGS_KEY);

const CONTACTS_KEY = 'saved_contacts_v1';

export const saveContactsDb = (contacts: unknown[]) =>
  putValue(META_STORE, CONTACTS_KEY, contacts);

export const loadContactsDb = <T,>() =>
  getValue<T[]>(META_STORE, CONTACTS_KEY);

/**
 * Requests browser persistent storage so local call recordings, transcripts,
 * PDFs, and contacts are protected from automatic eviction when storage is tight.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage) return false;
    if (navigator.storage.persisted && (await navigator.storage.persisted())) {
      return true;
    }
    if (navigator.storage.persist) {
      return await navigator.storage.persist();
    }
    return false;
  } catch {
    return false;
  }
}

export interface LocalStorageStats {
  usedBytes: number;
  quotaBytes: number;
  persisted: boolean;
  audioCount: number;
  pdfCount: number;
}

async function countStoreKeys(storeName: string): Promise<number> {
  try {
    const db = await openDb();
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

export async function getLocalStorageStats(): Promise<LocalStorageStats> {
  let usedBytes = 0;
  let quotaBytes = 0;
  let persisted = false;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usedBytes = est.usage || 0;
      quotaBytes = est.quota || 0;
    }
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Ignore unsupported storage API
  }
  const [audioCount, pdfCount] = await Promise.all([
    countStoreKeys(AUDIO_STORE),
    countStoreKeys(PDF_STORE),
  ]);
  return { usedBytes, quotaBytes, persisted, audioCount, pdfCount };
}

