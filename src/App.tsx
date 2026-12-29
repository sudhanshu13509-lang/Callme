import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  Folder,
  HardDrive,
  LogOut,
  Menu,
  MessageSquareText,
  Phone,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Square,
  Upload,
  Users,
} from 'lucide-react';
import type {
  AppLayout,
  CallRecordingItem,
  DeviceFolderEntry,
  DiagnosticInfo,
  SavedContact,
  SummaryStyle,
  TranscriptResult,
} from './types';
import { LogoMark } from './components/LogoMark';
import { MenuDrawer } from './components/MenuDrawer';
import { PWAInstallButton } from './components/PWAInstallButton';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { CallsFolderView } from './components/CallsFolderView';
import { DialerView } from './components/DialerView';
import { ContactsView } from './components/ContactsView';
import { AskCallsView } from './components/AskCallsView';
import { TranscriptViewerModal } from './components/TranscriptViewerModal';
import {
  IssuesAndSummaryView,
  type GeneratedSummaryPayload,
} from './components/IssuesAndSummaryView';
import { splitAudioForUpload } from './lib/audioChunker';
import { startDeviceGuard } from './lib/deviceGuard';
import {
  deleteRecordingBlobs,
  getAudioBlob,
  getLocalStorageStats,
  getPdfBlob,
  loadAllItemsDb,
  loadAppMetaDb,
  loadContactsDb,
  requestPersistentStorage,
  saveAllItemsDb,
  saveAppMetaDb,
  saveAudioBlob,
  saveContactsDb,
  savePdfBlob,
  type LocalStorageStats,
} from './lib/audioStore';
import { DriveFolderPickerModal } from './components/DriveFolderPickerModal';
import {
  downloadAllPairedZip,
  hasActiveWatchHandle,
  hasWriteAccessOnWatchFolder,
  isUsingSameFolder,
  listWatchedFolderEntries,
  pickFixedFolder,
  readAudioFilesInWatchedFolder,
  reconnectSavedSource,
  removeFileFromWatchedFolder,
  restoreSavedHandles,
  deleteLocalOutputPair,
  sanitizeFolderName,
  triggerDownload,
  writePairedOutput,
} from './lib/fileSystem';
import {
  buildAccuratePairName,
  buildCallerFolderName,
  copyTextReliable,
  extractOtherCallerName,
  extractPhoneNumber,
  formatBytes,
  getExtension,
  isAudioFileName,
  normalizePhoneKey,
  openExternalLink,
  readAudioDuration,
} from './lib/format';
import { generateTranscriptPdfBlob } from './lib/pdfGenerator';
import { downloadMinimalAndroidZip } from './lib/androidProject';
import {
  clearCachedToken,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './lib/googleAuth';
import {
  downloadDriveFileBlob,
  ensureDriveFolder,
  listAudioFilesInDriveFolder,
  syncCallPairToDrive,
  uploadAudioOnlyToDrive,
  type DriveFolderInfo,
} from './lib/googleDrive';

const STORAGE_KEY = 'callscribe_simple_v2';
const SOURCE_KEY = 'callscribe_fixed_folder_v2';
const OUTPUT_KEY = 'callscribe_output_parent_v2';
const CUSTOM_OUT_NAME_KEY = 'callscribe_custom_output_name_v2';
const DRIVE_DEDICATED_OUTPUT_FOLDER = 'CallScribe_Transcripts';
const DRIVE_FOLDER_ID_KEY = 'callscribe_drive_folder_id_v1';
const DRIVE_FOLDER_URL_KEY = 'callscribe_drive_folder_url_v1';
const DRIVE_SRC_ID_KEY = 'callscribe_drive_src_id_v1';
const DRIVE_SRC_NAME_KEY = 'callscribe_drive_src_name_v1';
const DRIVE_EMAIL_KEY = 'callscribe_drive_email_v1';
const OWNER_NAME_KEY = 'callscribe_owner_name_v1';

function safeGetStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore
  }
}

function loadItems(): CallRecordingItem[] {
  try {
    const raw = safeGetStorage(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CallRecordingItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((it) =>
      it.status === 'processing' ? { ...it, status: 'stopped', progressText: undefined } : it
    );
  } catch {
    return [];
  }
}

function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

class TranscribeError extends Error {
  code: string;
  hint: string;
  httpStatus?: number;
  attempts: number;

  constructor(message: string, opts: { code?: string; hint?: string; httpStatus?: number; attempts?: number } = {}) {
    super(message);
    this.name = 'TranscribeError';
    this.code = opts.code || 'TRANSCRIPTION_ERROR';
    this.hint =
      opts.hint || 'Try Retry or AI Fallback in Issues & Summary to inspect this recording.';
    this.httpStatus = opts.httpStatus;
    this.attempts = opts.attempts ?? 1;
  }
}

function formatElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

async function postTranscribeChunk(
  blob: Blob,
  fileName: string,
  signal: AbortSignal,
  speakers?: { ownerName: string; otherName: string },
  onRetryStatus?: (text: string) => void
): Promise<{ text: string; attempts: number; mimeType?: string; engine?: 'transcribe' | 'ai_fallback' }> {
  // Fast bounded retries (server handles primary + automatic gemini-helium fallback inside 1 call)
  const maxAttempts = 2;
  const CLIENT_TIMEOUT_MS = 105_000;
  let lastError = 'Network error while transcribing.';
  let lastCode = 'NETWORK_ERROR';
  let lastHint = 'Check internet connection and retry.';
  let lastStatus: number | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

    const attemptController = new AbortController();
    let timedOut = false;
    const onParentAbort = () => attemptController.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, CLIENT_TIMEOUT_MS);

    try {
      const form = new FormData();
      form.append('audio', blob, fileName);
      if (speakers?.ownerName) form.append('ownerName', speakers.ownerName);
      if (speakers?.otherName) form.append('otherName', speakers.otherName);

      const res = await fetch('/api/transcribe', {
        method: 'POST',
        body: form,
        signal: attemptController.signal,
      });

      const rawText = await res.text();
      let payload: {
        transcript?: string;
        error?: string;
        code?: string;
        hint?: string;
        attempts?: number;
        mimeType?: string;
        engine?: 'transcribe' | 'ai_fallback';
      } = {};
      try {
        payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
      } catch {
        payload = {
          code: res.ok ? 'INVALID_RESPONSE' : `HTTP_${res.status}`,
          error: res.ok
            ? 'Invalid server response.'
            : `Server error (${res.status}). Please retry.`,
          hint: 'Temporary server response issue. Tap Retry or AI Fallback.',
        };
      }

      if (!res.ok) {
        lastError = payload.error || `Request failed (${res.status}).`;
        lastCode = payload.code || `HTTP_${res.status}`;
        lastHint = payload.hint || 'Check network or retry shortly.';
        lastStatus = res.status;
        const retryable =
          res.status === 408 ||
          res.status === 429 ||
          res.status >= 500 ||
          lastCode === 'TIMEOUT' ||
          lastCode === 'NETWORK_ERROR' ||
          lastCode === 'RATE_LIMIT';
        if (attempt < maxAttempts && retryable) {
          onRetryStatus?.('Retrying…');
          await waitMs(2000, signal);
          continue;
        }
        throw new TranscribeError(lastError, {
          code: lastCode,
          hint: lastHint,
          httpStatus: lastStatus,
          attempts: attempt,
        });
      }

      return {
        text: (payload.transcript || '').trim(),
        attempts: payload.attempts ?? attempt,
        mimeType: payload.mimeType,
        engine: payload.engine,
      };
    } catch (err) {
      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (err instanceof TranscribeError) {
        throw err;
      }
      lastError = timedOut
        ? 'Transcription took too long (timed out).'
        : err instanceof Error
          ? err.message
          : 'Connection failed.';
      lastCode = timedOut ? 'TIMEOUT' : 'NETWORK_ERROR';
      lastHint = timedOut
        ? 'Audio was saved to Drive first. Tap Retry on Wi-Fi.'
        : 'Connection interrupted. Audio is safe on Drive if linked.';
      if (attempt < maxAttempts) {
        onRetryStatus?.('Retrying…');
        await waitMs(2000, signal);
        continue;
      }
    } finally {
      window.clearTimeout(timeoutId);
      signal.removeEventListener('abort', onParentAbort);
    }
  }

  throw new TranscribeError(lastError, {
    code: lastCode,
    hint: lastHint,
    httpStatus: lastStatus,
    attempts: maxAttempts,
  });
}

export default function App() {
  const [sourceFolder, setSourceFolder] = useState<string>(() => safeGetStorage(SOURCE_KEY) || '');
  const [outputFolder, setOutputFolder] = useState<string>(
    () => safeGetStorage(OUTPUT_KEY) || DRIVE_DEDICATED_OUTPUT_FOLDER
  );
  const [newFolderName, setNewFolderName] = useState<string>(
    () => safeGetStorage(CUSTOM_OUT_NAME_KEY) || DRIVE_DEDICATED_OUTPUT_FOLDER
  );
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [needsOutputReconnect, setNeedsOutputReconnect] = useState(false);
  const [sameFolderMode, setSameFolderMode] = useState(true);
  const [items, setItems] = useState<CallRecordingItem[]>(loadItems);
  const [isWatching, setIsWatching] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeLayout, setActiveLayout] = useState<AppLayout>('dial');
  const [focusedSummaryId, setFocusedSummaryId] = useState<string | null>(null);
  const [fallbackBusyId, setFallbackBusyId] = useState<string | null>(null);
  const [activeTranscript, setActiveTranscript] = useState<CallRecordingItem | null>(null);
  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState<string>(() => {
    const saved = safeGetStorage(OWNER_NAME_KEY);
    if (!saved || saved.trim().toLowerCase() === 'sudhanshu') return 'Sudhanshu Sahu';
    return saved;
  });
  const [viewerOtherName, setViewerOtherName] = useState<string>('Caller');
  const [isRelabeling, setIsRelabeling] = useState(false);
  const [confirmDeleteLocal, setConfirmDeleteLocal] = useState<CallRecordingItem | null>(null);
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);
  const [showMenuDrawer, setShowMenuDrawer] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const [copiedAppUrl, setCopiedAppUrl] = useState(false);
  const [thermalPausedLabel, setThermalPausedLabel] = useState<string | null>(null);
  const [deviceEntries, setDeviceEntries] = useState<DeviceFolderEntry[]>([]);
  const [localFolderWritable, setLocalFolderWritable] = useState(false);
  const [isScanningFolder, setIsScanningFolder] = useState(false);
  const [askContactScope, setAskContactScope] = useState('');
  const [savedContacts, setSavedContacts] = useState<SavedContact[]>(() => {
    try {
      const raw = safeGetStorage('callscribe_contacts_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw) as SavedContact[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const savedContactsRef = useRef<SavedContact[]>(savedContacts);
  savedContactsRef.current = savedContacts;
  const phoneFolderInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [localStats, setLocalStats] = useState<LocalStorageStats | null>(null);

  // Google Drive state (account persists via Firebase Auth + IndexedDB; OAuth token strictly in memory)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveEmail, setDriveEmail] = useState<string>(
    () => safeGetStorage(DRIVE_EMAIL_KEY) || ''
  );
  const [hasLiveDriveToken, setHasLiveDriveToken] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [isRunningUnifiedSync, setIsRunningUnifiedSync] = useState(false);
  const [driveFolderId, setDriveFolderId] = useState<string>(
    () => safeGetStorage(DRIVE_FOLDER_ID_KEY) || ''
  );
  const [driveFolderUrl, setDriveFolderUrl] = useState<string>(
    () => safeGetStorage(DRIVE_FOLDER_URL_KEY) || ''
  );
  const [driveSourceFolderId, setDriveSourceFolderId] = useState<string>(
    () => safeGetStorage(DRIVE_SRC_ID_KEY) || ''
  );
  const [driveSourceFolderName, setDriveSourceFolderName] = useState<string>(
    () => safeGetStorage(DRIVE_SRC_NAME_KEY) || ''
  );
  const [showDrivePicker, setShowDrivePicker] = useState(false);
  const [drivePickerToken, setDrivePickerToken] = useState<string | null>(null);
  const [copiedDriveLink, setCopiedDriveLink] = useState(false);

  const dbHydratedRef = useRef(false);
  const processedKeysRef = useRef<Set<string>>(new Set(items.map((i) => i.sourceKey)));
  const itemsRef = useRef<CallRecordingItem[]>(items);
  const driveFolderIdRef = useRef<string>(driveFolderId);
  driveFolderIdRef.current = driveFolderId;
  const chunkCacheRef = useRef<Map<string, string[]>>(new Map());
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastAutoSyncAttemptRef = useRef(0);
  const lastAutoRetrySweepRef = useRef(0);
  const autoRetryCountsRef = useRef<Map<string, number>>(new Map());
  const thermalPauseRef = useRef(false);
  const processingRef = useRef(false);
  const driveScanInFlightRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const getKnownOutputNames = useCallback((): Set<string> => {
    const names = new Set<string>();
    itemsRef.current.forEach((it) => {
      if (it.fileName) names.add(it.fileName);
    });
    return names;
  }, []);

  const acquireWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock && !wakeLockRef.current) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
    } catch {
      // Ignore unsupported or denied wake lock
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    try {
      void wakeLockRef.current?.release();
    } catch {
      // Ignore
    }
    wakeLockRef.current = null;
  }, []);

  const flash = useCallback((text: string, isError = false) => {
    setNotice({ text, isError });
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), isError ? 5500 : 3500);
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, hasLiveToken) => {
        setDriveUser(user);
        setHasLiveDriveToken(hasLiveToken);
        if (user.email) {
          setDriveEmail(user.email);
          safeSetStorage(DRIVE_EMAIL_KEY, user.email);
        }
        setIsCheckingAuth(false);
      },
      () => {
        setDriveUser(null);
        setHasLiveDriveToken(false);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  // Hydrate full recordings, transcripts, and Drive/folder metadata from IndexedDB (no 5 MB cap!)
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadAllItemsDb(),
      loadAppMetaDb(),
      loadContactsDb<SavedContact>(),
      restoreSavedHandles(),
      requestPersistentStorage(),
    ]).then(([dbItems, dbMeta, dbContacts, res, persisted]) => {
      if (cancelled) return;

      if (Array.isArray(dbContacts) && dbContacts.length > 0) {
        setSavedContacts((current) => {
          const map = new Map<string, SavedContact>();
          const keyOf = (c: SavedContact) =>
            normalizePhoneKey(c.phone) || c.name.trim().toLowerCase() || c.id;
          for (const c of dbContacts) {
            if (c && typeof c.name === 'string') map.set(keyOf(c), c);
          }
          for (const c of current) {
            if (c && typeof c.name === 'string') map.set(keyOf(c), c);
          }
          return Array.from(map.values());
        });
      }

      if (Array.isArray(dbItems) && dbItems.length > 0) {
        setItems((current) => {
          const byKey = new Map<string, CallRecordingItem>();
          // Prefer IndexedDB first (holds full transcripts), merge any fresh localStorage entries
          for (const it of dbItems) {
            const normalized =
              it.status === 'processing'
                ? { ...it, status: 'stopped' as const, progressText: undefined }
                : it;
            byKey.set(normalized.sourceKey, normalized);
          }
          for (const it of current) {
            const existing = byKey.get(it.sourceKey);
            if (!existing) {
              byKey.set(it.sourceKey, it);
            } else if (
              (it.result?.transcript?.length || 0) > (existing.result?.transcript?.length || 0) ||
              (it.driveSynced && !existing.driveSynced)
            ) {
              byKey.set(it.sourceKey, it);
            }
          }
          const merged = Array.from(byKey.values()).sort(
            (a, b) => (b.lastModified || 0) - (a.lastModified || 0)
          );
          merged.forEach((m) => processedKeysRef.current.add(m.sourceKey));
          itemsRef.current = merged;
          return merged;
        });
      }

      if (dbMeta) {
        if (dbMeta.sourceFolder) {
          setSourceFolder((prev) => prev || dbMeta.sourceFolder!);
          safeSetStorage(SOURCE_KEY, dbMeta.sourceFolder);
        }
        if (dbMeta.outputFolder) {
          setOutputFolder((prev) => prev || dbMeta.outputFolder!);
          safeSetStorage(OUTPUT_KEY, dbMeta.outputFolder);
        }
        if (dbMeta.driveFolderId) {
          setDriveFolderId((prev) => prev || dbMeta.driveFolderId!);
          safeSetStorage(DRIVE_FOLDER_ID_KEY, dbMeta.driveFolderId);
        }
        if (dbMeta.driveFolderUrl) {
          setDriveFolderUrl((prev) => prev || dbMeta.driveFolderUrl!);
          safeSetStorage(DRIVE_FOLDER_URL_KEY, dbMeta.driveFolderUrl);
        }
        if (dbMeta.driveSourceFolderId) {
          setDriveSourceFolderId((prev) => prev || dbMeta.driveSourceFolderId!);
          safeSetStorage(DRIVE_SRC_ID_KEY, dbMeta.driveSourceFolderId);
        }
        if (dbMeta.driveSourceFolderName) {
          setDriveSourceFolderName((prev) => prev || dbMeta.driveSourceFolderName!);
          safeSetStorage(DRIVE_SRC_NAME_KEY, dbMeta.driveSourceFolderName);
        }
        if (dbMeta.driveEmail) {
          setDriveEmail((prev) => prev || dbMeta.driveEmail!);
          safeSetStorage(DRIVE_EMAIL_KEY, dbMeta.driveEmail);
        }
        if (dbMeta.ownerName && dbMeta.ownerName.trim().toLowerCase() !== 'sudhanshu') {
          setOwnerName(dbMeta.ownerName);
        }
      }

      setSameFolderMode(res.sameFolder || !res.outputName || res.outputName === res.sourceName);
      if (res.sourceName) {
        setSourceFolder(res.sourceName);
        safeSetStorage(SOURCE_KEY, res.sourceName);
        if (res.sourceGranted) {
          setIsWatching(true);
          setNeedsReconnect(false);
          void hasWriteAccessOnWatchFolder().then(setLocalFolderWritable);
          void listWatchedFolderEntries(getKnownOutputNames()).then(setDeviceEntries);
        } else {
          setNeedsReconnect(true);
        }
      }
      if (res.outputName) {
        setOutputFolder(res.outputName);
        safeSetStorage(OUTPUT_KEY, res.outputName);
        setNeedsOutputReconnect(!res.outputGranted);
      }

      dbHydratedRef.current = true;
      void getLocalStorageStats().then((stats) => {
        if (!cancelled) {
          setLocalStats({ ...stats, persisted: stats.persisted || persisted });
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    itemsRef.current = items;
    items.forEach((i) => processedKeysRef.current.add(i.sourceKey));
    if (dbHydratedRef.current) {
      void saveAllItemsDb(items);
      void getLocalStorageStats().then(setLocalStats);
    }
    // Best-effort lightweight mirror in localStorage (ignore 5 MB quota errors silently; IndexedDB is source of truth)
    safeSetStorage(STORAGE_KEY, JSON.stringify(items));
  }, [items]);

  // Keep Drive + folder settings backed up inside IndexedDB too
  useEffect(() => {
    if (!dbHydratedRef.current) return;
    void saveAppMetaDb({
      sourceFolder,
      outputFolder,
      driveFolderId,
      driveFolderUrl,
      driveSourceFolderId,
      driveSourceFolderName,
      driveEmail,
      ownerName,
    });
  }, [
    driveEmail,
    driveFolderId,
    driveFolderUrl,
    driveSourceFolderId,
    driveSourceFolderName,
    outputFolder,
    ownerName,
    sourceFolder,
  ]);

  useEffect(() => {
    safeSetStorage(CUSTOM_OUT_NAME_KEY, newFolderName);
  }, [newFolderName]);

  useEffect(() => {
    safeSetStorage(OWNER_NAME_KEY, ownerName);
  }, [ownerName]);

  useEffect(() => {
    if (dbHydratedRef.current) {
      void saveContactsDb(savedContacts);
    }
    safeSetStorage('callscribe_contacts_v1', JSON.stringify(savedContacts));
  }, [savedContacts]);

  const resolveDialerCallerName = useCallback(
    (fileName: string, currentOwner: string): string => {
      const ph = extractPhoneNumber(fileName);
      const pKey = normalizePhoneKey(ph);
      if (pKey) {
        const hit = savedContactsRef.current.find(
          (c) => normalizePhoneKey(c.phone) === pKey
        );
        if (hit?.name?.trim()) return hit.name.trim();
      }
      return extractOtherCallerName(fileName, currentOwner);
    },
    []
  );

  useEffect(() => {
    if (activeTranscript) {
      setViewerOtherName(
        activeTranscript.result?.otherSpeaker ||
          activeTranscript.otherSpeaker ||
          resolveDialerCallerName(activeTranscript.originalName, ownerName)
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTranscript?.id]);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    if (!activeTranscript || activeTranscript.localDeleted) {
      setActiveAudioUrl(null);
      return;
    }
    getAudioBlob(activeTranscript.id).then((blob) => {
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      setActiveAudioUrl(url);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [activeTranscript]);

  const handleDriveAuthExpired = useCallback(() => {
    clearCachedToken();
    setHasLiveDriveToken(false);
    flash('Google Drive token refreshed on next Sync All.', true);
  }, [flash]);

  const handleConnectDrive = async (): Promise<string | null> => {
    setIsSigningIn(true);
    try {
      const { user, accessToken } = await googleSignIn(driveEmail || undefined);
      setDriveUser(user);
      setHasLiveDriveToken(true);
      if (user.email) {
        setDriveEmail(user.email);
        safeSetStorage(DRIVE_EMAIL_KEY, user.email);
      }
      const folder = await ensureDriveFolder(
        accessToken,
        DRIVE_DEDICATED_OUTPUT_FOLDER,
        driveFolderId || undefined
      );
      driveFolderIdRef.current = folder.id;
      setDriveFolderId(folder.id);
      setDriveFolderUrl(folder.webViewLink);
      setOutputFolder(folder.name);
      setNewFolderName(folder.name);
      safeSetStorage(DRIVE_FOLDER_ID_KEY, folder.id);
      safeSetStorage(DRIVE_FOLDER_URL_KEY, folder.webViewLink);
      safeSetStorage(OUTPUT_KEY, folder.name);
      flash(`Drive linked: ${folder.name}`);
      return accessToken;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (msg === 'DRIVE_AUTH_EXPIRED') handleDriveAuthExpired();
      else flash(msg, true);
      return null;
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleDisconnectDrive = async () => {
    await logout();
    setDriveUser(null);
    setHasLiveDriveToken(false);
    setDriveEmail('');
    safeSetStorage(DRIVE_EMAIL_KEY, '');
    flash('Disconnected Google Drive.');
  };

  const uploadSingleToDrive = useCallback(
    async (
      item: CallRecordingItem,
      audioBlob: Blob,
      pdfBlob: Blob,
      options?: { updatePdfOnly?: boolean }
    ): Promise<CallRecordingItem> => {
      const token = getAccessToken();
      if (!token) return item;

      const folderName = DRIVE_DEDICATED_OUTPUT_FOLDER;
      const subfolderName = buildCallerFolderName(
        item.originalName,
        item.result?.otherSpeaker || item.otherSpeaker,
        item.result?.ownerSpeaker || item.ownerSpeaker || ownerName,
        item.baseName
      );
      const synced = await syncCallPairToDrive(
        token,
        folderName,
        item,
        audioBlob,
        pdfBlob,
        driveFolderIdRef.current || undefined,
        { ...options, subfolderName }
      );

      // Keep the parent CallScribe_Transcripts folder cached as the root
      driveFolderIdRef.current = synced.rootFolder.id;
      setDriveFolderId(synced.rootFolder.id);
      setDriveFolderUrl(synced.rootFolder.webViewLink);
      safeSetStorage(DRIVE_FOLDER_ID_KEY, synced.rootFolder.id);
      safeSetStorage(DRIVE_FOLDER_URL_KEY, synced.rootFolder.webViewLink);

      return {
        ...item,
        driveSynced: true,
        drivePdfNeedsUpdate: false,
        driveFolderId: synced.folder.id,
        driveFolderUrl: synced.folder.webViewLink,
        driveAudioFileId: synced.audio.id,
        drivePdfFileId: synced.pdf.id,
        driveAudioUrl: synced.audio.webViewLink,
        drivePdfUrl: synced.pdf.webViewLink,
      };
    },
    [ownerName]
  );

  // Step 1 (Audio-First): Upload the raw voice recording to Google Drive BEFORE transcribing
  const uploadAudioFirstToDrive = useCallback(
    async (item: CallRecordingItem, audioBlob: Blob): Promise<CallRecordingItem> => {
      const token = getAccessToken();
      if (!token || item.driveAudioFileId) return item;

      const folderName = DRIVE_DEDICATED_OUTPUT_FOLDER;
      const subfolderName = buildCallerFolderName(
        item.originalName,
        item.result?.otherSpeaker || item.otherSpeaker,
        item.result?.ownerSpeaker || item.ownerSpeaker || ownerName,
        item.baseName
      );
      const uploaded = await uploadAudioOnlyToDrive(
        token,
        folderName,
        item,
        audioBlob,
        driveFolderIdRef.current || undefined,
        subfolderName
      );

      driveFolderIdRef.current = uploaded.rootFolder.id;
      setDriveFolderId(uploaded.rootFolder.id);
      setDriveFolderUrl(uploaded.rootFolder.webViewLink);
      safeSetStorage(DRIVE_FOLDER_ID_KEY, uploaded.rootFolder.id);
      safeSetStorage(DRIVE_FOLDER_URL_KEY, uploaded.rootFolder.webViewLink);

      return {
        ...item,
        driveFolderId: uploaded.folder.id,
        driveFolderUrl: uploaded.folder.webViewLink,
        driveAudioFileId: uploaded.audio.id,
        driveAudioUrl: uploaded.audio.webViewLink,
      };
    },
    [ownerName]
  );

  const handleSyncAllNow = useCallback(async () => {
    const token = getAccessToken();
    if (!token) {
      flash('Sign in with Google first.', true);
      return;
    }

    const targets = itemsRef.current.filter(
      (it) =>
        it.status === 'done' &&
        !it.localDeleted &&
        (!it.driveSynced || Boolean(it.drivePdfNeedsUpdate))
    );
    if (targets.length === 0) {
      flash('All calls are synced to Drive.');
      return;
    }

    setIsSyncingDrive(true);
    let uploaded = 0;
    try {
      for (const it of targets) {
        const audio = await getAudioBlob(it.id);
        let pdf = await getPdfBlob(it.id);
        if (!audio) continue;
        if (!pdf && it.result) {
          pdf = await generateTranscriptPdfBlob(it);
          await savePdfBlob(it.id, pdf);
        }
        if (!pdf) continue;

        const updated = await uploadSingleToDrive(it, audio, pdf, {
          updatePdfOnly: Boolean(it.driveSynced && it.drivePdfNeedsUpdate),
        });
        if (updated.driveSynced) {
          uploaded++;
          setItems((prev) => prev.map((row) => (row.id === it.id ? updated : row)));
        }
      }
      flash(`Synced ${uploaded} ${uploaded === 1 ? 'call' : 'calls'} to Google Drive.`);
    } catch (err) {
      if (err instanceof Error && err.message === 'DRIVE_AUTH_EXPIRED') {
        handleDriveAuthExpired();
      } else {
        flash(err instanceof Error ? err.message : 'Drive sync failed.', true);
      }
    } finally {
      setIsSyncingDrive(false);
    }
  }, [flash, handleDriveAuthExpired, uploadSingleToDrive]);

  const handleStopAll = useCallback(() => {
    stopRequestedRef.current = true;
    setIsWatching(false);
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    releaseWakeLock();
    processingRef.current = false;
    setIsProcessing(false);
    setItems((prev) =>
      prev.map((it) =>
        it.status === 'processing'
          ? { ...it, status: 'stopped', progressText: undefined, errorMessage: undefined }
          : it
      )
    );
    flash('Stopped.');
  }, [flash, releaseWakeLock]);

  const flushDoneItemsToOutput = useCallback(async () => {
    let flushed = 0;
    const doneItems = itemsRef.current.filter(
      (it) => it.status === 'done' && !it.savedToDisk && !it.localDeleted
    );
    for (const it of doneItems) {
      const audio = await getAudioBlob(it.id);
      const pdf = await getPdfBlob(it.id);
      if (!audio || !pdf) continue;
      const wr = await writePairedOutput(it, audio, pdf);
      if (wr.wroteDirectly) {
        flushed++;
        setItems((prev) =>
          prev.map((row) =>
            row.id === it.id ? { ...row, savedToDisk: true, savedPath: wr.savedPath } : row
          )
        );
      } else if (wr.needsPermission) {
        setNeedsOutputReconnect(true);
      }
    }
    return flushed;
  }, []);

  const finalizeTranscribedItem = useCallback(
    async (
      item: CallRecordingItem,
      audioBlob: Blob,
      result: TranscriptResult,
      openViewer = true
    ): Promise<CallRecordingItem> => {
      const doneItem: CallRecordingItem = {
        ...item,
        status: 'done',
        progressText: undefined,
        errorMessage: undefined,
        diagnostics: undefined,
        forwardedToReview: false,
        result,
      };

      const pdfBlob = await generateTranscriptPdfBlob(doneItem);
      await savePdfBlob(item.id, pdfBlob);

      // Save BOTH audio + black PDF simultaneously to the single local Output folder
      // AND the single linked Google Drive folder so both stay at one place.
      const shouldSyncDrive = Boolean(getAccessToken());
      if (shouldSyncDrive) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id ? { ...doneItem, progressText: 'Saving to folder & Drive…' } : it
          )
        );
      }

      const [writeRes, driveResult] = await Promise.all([
        writePairedOutput(doneItem, audioBlob, pdfBlob),
        shouldSyncDrive
          ? uploadSingleToDrive(doneItem, audioBlob, pdfBlob, {
              updatePdfOnly: Boolean(doneItem.driveAudioFileId),
            }).catch((driveErr) => {
              if (driveErr instanceof Error && driveErr.message === 'DRIVE_AUTH_EXPIRED') {
                handleDriveAuthExpired();
              } else {
                flash(
                  driveErr instanceof Error
                    ? `Drive sync failed: ${driveErr.message}`
                    : 'Drive sync failed.',
                  true
                );
              }
              return null;
            })
          : Promise.resolve(null),
      ]);

      let savedToDisk = false;
      let savedPath: string | undefined;
      if (writeRes.wroteDirectly) {
        savedToDisk = true;
        savedPath = writeRes.savedPath;
        setNeedsOutputReconnect(false);
      } else if (writeRes.needsPermission) {
        setNeedsOutputReconnect(true);
        flash(writeRes.error || 'Output folder permission needed.', true);
      } else if (writeRes.error) {
        flash(`Local save skipped: ${writeRes.error}`, true);
      }

      const finalItem: CallRecordingItem = {
        ...(driveResult || doneItem),
        savedToDisk,
        savedPath,
        progressText: undefined,
      };
      setItems((prev) => prev.map((it) => (it.id === item.id ? finalItem : it)));
      if (openViewer) setActiveTranscript(finalItem);
      return finalItem;
    },
    [flash, handleDriveAuthExpired, uploadSingleToDrive]
  );

  const transcribeStoredItem = useCallback(
    async (
      item: CallRecordingItem,
      audioBlob: Blob,
      options?: { openViewer?: boolean }
    ): Promise<boolean> => {
      if (audioBlob.size === 0) {
        const diagnostics: DiagnosticInfo = {
          code: 'EMPTY_AUDIO',
          stage: 'reading',
          detail: 'Audio file is 0 bytes (empty recording).',
          hint: 'Your recorder saved an empty file without any audio data.',
          mimeType: item.mimeType,
          occurredAt: new Date().toISOString(),
        };
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: 'no_recording',
                  progressText: undefined,
                  errorMessage: diagnostics.detail,
                  diagnostics,
                  forwardedToReview: true,
                }
              : it
          )
        );
        flash(`Forwarded "${item.originalName}" to Issues & Summary (empty file).`, true);
        return false;
      }

      const durationSec = item.durationSec ?? (await readAudioDuration(audioBlob));
      const controller = new AbortController();
      abortRef.current = controller;

      const startedAt = Date.now();
      let liveStatusLabel = 'Preparing…';
      let elapsedTimer: number | null = null;
      const pushProgress = (label?: string) => {
        if (label !== undefined) liveStatusLabel = label;
        const elapsed = formatElapsed((Date.now() - startedAt) / 1000);
        const text =
          Date.now() - startedAt >= 5000 ? `${liveStatusLabel} · ${elapsed}` : liveStatusLabel;
        setItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, progressText: text } : it))
        );
      };

      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                durationSec,
                status: 'processing',
                progressText: 'Preparing…',
                errorMessage: undefined,
              }
            : it
        )
      );

      elapsedTimer = window.setInterval(() => {
        if (!controller.signal.aborted) pushProgress();
      }, 1000);

      let activeStage: DiagnosticInfo['stage'] = 'chunking';
      let totalAttempts = 0;

      let workingItem: CallRecordingItem = {
        ...item,
        durationSec,
      };

      try {
        // STEP 1 (AUDIO-FIRST): Immediately push the voice recording to Google Drive before transcribing
        if (getAccessToken() && !workingItem.driveAudioFileId) {
          activeStage = 'reading';
          pushProgress('Uploading audio…');
          try {
            workingItem = await uploadAudioFirstToDrive(workingItem, audioBlob);
            setItems((prev) =>
              prev.map((it) =>
                it.id === workingItem.id
                  ? {
                      ...it,
                      driveFolderId: workingItem.driveFolderId,
                      driveFolderUrl: workingItem.driveFolderUrl,
                      driveAudioFileId: workingItem.driveAudioFileId,
                      driveAudioUrl: workingItem.driveAudioUrl,
                    }
                  : it
              )
            );
          } catch (uploadErr) {
            if (uploadErr instanceof Error && uploadErr.message === 'DRIVE_AUTH_EXPIRED') {
              handleDriveAuthExpired();
            }
            // Do not block transcription if Drive temporarily fails; finalize step will retry Drive sync
          }
        }

        if (stopRequestedRef.current || controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        // STEP 2 (FAST TRANSCRIBE): Direct compressed upload + server-side timeout + auto gemini-helium fallback
        pushProgress('Transcribing…');
        const chunks = await splitAudioForUpload(audioBlob, workingItem.originalName, durationSec);
        const cachedParts = chunkCacheRef.current.get(workingItem.id) || [];
        const parts: string[] = [...cachedParts];
        const startIndex = Math.min(cachedParts.length, chunks.length);
        activeStage = 'transcribing';

        const currentOwner = ownerName.trim() || 'Sudhanshu Sahu';
        let currentOther =
          workingItem.otherSpeaker && workingItem.otherSpeaker !== 'Caller'
            ? workingItem.otherSpeaker
            : resolveDialerCallerName(workingItem.originalName, currentOwner);
        let usedEngine: TranscriptResult['sourceEngine'] = 'transcribe';

        for (let i = startIndex; i < chunks.length; i++) {
          if (stopRequestedRef.current || controller.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const chunkLabel =
            chunks.length > 1 ? `Part ${i + 1}/${chunks.length}` : 'Transcribing…';
          pushProgress(chunkLabel);

          const res = await postTranscribeChunk(
            chunks[i].blob,
            chunks[i].fileName,
            controller.signal,
            {
              ownerName: currentOwner,
              otherName: currentOther,
            },
            (retryText) => pushProgress(`${chunkLabel} · ${retryText}`)
          );
          totalAttempts += res.attempts;
          if (res.engine === 'ai_fallback') usedEngine = 'ai_fallback';
          parts[i] = res.text || '';
          chunkCacheRef.current.set(workingItem.id, [...parts]);
        }

        const transcriptText = parts
          .map((p) => p.trim())
          .filter(Boolean)
          .join('\n\n')
          .trim();
        const detectedLanguage = 'Auto';

        if (!transcriptText) {
          chunkCacheRef.current.delete(workingItem.id);
          const diagnostics: DiagnosticInfo = {
            code: 'NO_SPEECH_DETECTED',
            stage: 'transcribing',
            detail: 'No intelligible speech detected in this recording.',
            hint: workingItem.driveAudioFileId
              ? 'Audio is already backed up on Google Drive. Listen or add notes manually.'
              : 'Listen to the audio below or add notes manually if this call had faint audio.',
            attempts: totalAttempts || 1,
            mimeType: workingItem.mimeType,
            durationSec,
            occurredAt: new Date().toISOString(),
          };
          setItems((prev) =>
            prev.map((it) =>
              it.id === workingItem.id
                ? {
                    ...it,
                    durationSec,
                    status: 'no_recording',
                    progressText: undefined,
                    errorMessage: diagnostics.detail,
                    diagnostics,
                    forwardedToReview: true,
                    driveFolderId: workingItem.driveFolderId ?? it.driveFolderId,
                    driveFolderUrl: workingItem.driveFolderUrl ?? it.driveFolderUrl,
                    driveAudioFileId: workingItem.driveAudioFileId ?? it.driveAudioFileId,
                    driveAudioUrl: workingItem.driveAudioUrl ?? it.driveAudioUrl,
                  }
                : it
            )
          );
          flash(`Saved audio; no speech detected in "${workingItem.originalName}".`);
          return false;
        }

        chunkCacheRef.current.delete(workingItem.id);

        const result: TranscriptResult = {
          transcript: transcriptText,
          summary: '',
          keyPoints: [],
          detectedLanguage,
          transcribedAt: new Date().toISOString(),
          sourceEngine: usedEngine,
          ownerSpeaker: currentOwner,
          otherSpeaker: currentOther,
        };

        // STEP 3 (PDF UPLOAD): Generates pure-black A4 PDF and uploads ONLY the PDF when audio is already on Drive
        await finalizeTranscribedItem(
          { ...workingItem, durationSec, ownerSpeaker: currentOwner, otherSpeaker: currentOther },
          audioBlob,
          result,
          Boolean(options?.openViewer)
        );
        return true;
      } catch (err) {
        const preservedDrive = {
          driveFolderId: workingItem.driveFolderId,
          driveFolderUrl: workingItem.driveFolderUrl,
          driveAudioFileId: workingItem.driveAudioFileId,
          driveAudioUrl: workingItem.driveAudioUrl,
        };
        if ((err as DOMException)?.name === 'AbortError' || stopRequestedRef.current) {
          // If paused by the heat/heavy-load safeguard, keep queued as pending so it auto-resumes when cool
          if (thermalPauseRef.current) {
            setItems((prev) =>
              prev.map((it) =>
                it.id === item.id
                  ? {
                      ...it,
                      durationSec,
                      driveFolderId: preservedDrive.driveFolderId ?? it.driveFolderId,
                      driveFolderUrl: preservedDrive.driveFolderUrl ?? it.driveFolderUrl,
                      driveAudioFileId: preservedDrive.driveAudioFileId ?? it.driveAudioFileId,
                      driveAudioUrl: preservedDrive.driveAudioUrl ?? it.driveAudioUrl,
                      status: 'pending',
                      progressText: 'Cooling down — auto-resumes when cool',
                      errorMessage: undefined,
                    }
                  : it
              )
            );
            return false;
          }
          const diagnostics: DiagnosticInfo = {
            code: 'STOPPED_BY_USER',
            stage: activeStage,
            detail: 'Transcription paused. Completed parts are cached so Retry resumes faster.',
            hint: 'Tap Retry whenever you want to continue transcribing this call.',
            attempts: totalAttempts || undefined,
            mimeType: item.mimeType,
            durationSec,
            occurredAt: new Date().toISOString(),
          };
          setItems((prev) =>
            prev.map((it) =>
              it.id === item.id
                ? {
                    ...it,
                    durationSec,
                    driveFolderId: preservedDrive.driveFolderId ?? it.driveFolderId,
                    driveFolderUrl: preservedDrive.driveFolderUrl ?? it.driveFolderUrl,
                    driveAudioFileId: preservedDrive.driveAudioFileId ?? it.driveAudioFileId,
                    driveAudioUrl: preservedDrive.driveAudioUrl ?? it.driveAudioUrl,
                    status: 'stopped',
                    progressText: undefined,
                    errorMessage: undefined,
                    diagnostics,
                    forwardedToReview: true,
                  }
                : it
            )
          );
          return false;
        }
        const msg = err instanceof Error ? err.message : 'Transcription failed.';
        const te = err instanceof TranscribeError ? err : null;
        const diagnostics: DiagnosticInfo = {
          code: te?.code || 'TRANSCRIPTION_ERROR',
          stage: activeStage,
          detail: msg,
          hint:
            te?.hint ||
            'Completed parts are kept. Tap Retry to resume, or try AI Fallback in Issues & Summary.',
          httpStatus: te?.httpStatus,
          attempts: te?.attempts ?? (totalAttempts || 1),
          mimeType: item.mimeType,
          durationSec,
          occurredAt: new Date().toISOString(),
        };
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  durationSec,
                  driveFolderId: preservedDrive.driveFolderId ?? it.driveFolderId,
                  driveFolderUrl: preservedDrive.driveFolderUrl ?? it.driveFolderUrl,
                  driveAudioFileId: preservedDrive.driveAudioFileId ?? it.driveAudioFileId,
                  driveAudioUrl: preservedDrive.driveAudioUrl ?? it.driveAudioUrl,
                  status: 'error',
                  progressText: undefined,
                  errorMessage: msg,
                  diagnostics,
                  forwardedToReview: true,
                }
              : it
          )
        );
        flash(`Forwarded to Issues & Summary: ${msg}`, true);
        return false;
      } finally {
        if (elapsedTimer !== null) window.clearInterval(elapsedTimer);
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [finalizeTranscribedItem, flash, handleDriveAuthExpired, ownerName, resolveDialerCallerName, uploadAudioFirstToDrive]
  );

  const handleAiFallback = useCallback(
    async (item: CallRecordingItem) => {
      if (fallbackBusyId || processingRef.current) return;
      const blob = await getAudioBlob(item.id);
      if (!blob || blob.size === 0) {
        flash('Local audio file is missing or empty.', true);
        return;
      }

      setFallbackBusyId(item.id);
      try {
        const chunks = await splitAudioForUpload(blob, item.originalName, item.durationSec);
        const collectedParts: string[] = [];
        let lastReason = '';
        let lastLang = 'Auto';
        let lastQuality = 'Silent';

        const currentOwner = ownerName.trim() || 'Sudhanshu Sahu';
        let currentOther =
          item.otherSpeaker && item.otherSpeaker !== 'Caller'
            ? item.otherSpeaker
            : resolveDialerCallerName(item.originalName, currentOwner);

        // Process EVERY chunk so long recordings (>12 MB) are never truncated
        for (let i = 0; i < chunks.length; i++) {
          const target = chunks[i];
          const form = new FormData();
          form.append('audio', target.blob, target.fileName);
          form.append('ownerName', currentOwner);
          form.append('otherName', currentOther);

          const res = await fetch('/api/transcribe-fallback', {
            method: 'POST',
            body: form,
          });
          const raw = await res.text();
          let data: {
            hasSpeech?: boolean;
            transcript?: string;
            reason?: string;
            detectedLanguage?: string;
            detectedOtherName?: string;
            audioQuality?: string;
            error?: string;
          } = {};
          try {
            data = raw ? (JSON.parse(raw) as typeof data) : {};
          } catch {
            throw new Error(`AI Fallback returned invalid response (${res.status}).`);
          }
          if (!res.ok) {
            throw new Error(data.error || `AI Fallback failed (${res.status}).`);
          }

          if (data.detectedOtherName && currentOther === 'Caller') {
            currentOther = data.detectedOtherName;
          }
          if (data.hasSpeech && data.transcript?.trim()) {
            collectedParts.push(data.transcript.trim());
            if (data.detectedLanguage && data.detectedLanguage !== 'None') {
              lastLang = data.detectedLanguage;
            }
          } else {
            lastReason = data.reason || lastReason;
            lastQuality = data.audioQuality || lastQuality;
          }
        }

        const mergedTranscript = collectedParts.join('\n\n').trim();
        if (!mergedTranscript) {
          const diagnostics: DiagnosticInfo = {
            code: 'NO_SPEECH_CONFIRMED',
            stage: 'fallback',
            detail: `AI check (${lastQuality}): ${
              lastReason || 'No intelligible speech found in this recording.'
            }`,
            hint: 'Left unchanged because no clear words were detected. You can still Add notes below if needed.',
            mimeType: item.mimeType,
            durationSec: item.durationSec,
            occurredAt: new Date().toISOString(),
          };
          setItems((prev) =>
            prev.map((it) =>
              it.id === item.id
                ? {
                    ...it,
                    status: 'no_recording',
                    errorMessage: diagnostics.detail,
                    diagnostics,
                    forwardedToReview: true,
                  }
                : it
            )
          );
          flash('AI Fallback checked: no clear speech found.');
          return;
        }

        const result: TranscriptResult = {
          transcript: mergedTranscript,
          summary: '',
          keyPoints: [],
          detectedLanguage: lastLang,
          transcribedAt: new Date().toISOString(),
          sourceEngine: 'ai_fallback',
          ownerSpeaker: currentOwner,
          otherSpeaker: currentOther,
        };
        await finalizeTranscribedItem(
          { ...item, ownerSpeaker: currentOwner, otherSpeaker: currentOther },
          blob,
          result,
          true
        );
        flash('Recovered transcript using AI Fallback.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI Fallback failed.';
        const diagnostics: DiagnosticInfo = {
          code: 'FALLBACK_FAILED',
          stage: 'fallback',
          detail: msg,
          hint: 'AI transcription fallback is unavailable for this file. You can keep it as-is or Add notes manually.',
          mimeType: item.mimeType,
          durationSec: item.durationSec,
          occurredAt: new Date().toISOString(),
        };
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? { ...it, diagnostics, errorMessage: msg, forwardedToReview: true }
              : it
          )
        );
        flash(msg, true);
      } finally {
        setFallbackBusyId(null);
      }
    },
    [fallbackBusyId, finalizeTranscribedItem, flash, ownerName]
  );

  const handleSaveManualTranscript = useCallback(
    async (item: CallRecordingItem, text: string) => {
      const result: TranscriptResult = {
        transcript: text.trim(),
        summary: '',
        keyPoints: [],
        detectedLanguage: 'Auto',
        transcribedAt: new Date().toISOString(),
        sourceEngine: 'manual',
      };
      const blob = await getAudioBlob(item.id);
      if (blob) {
        await finalizeTranscribedItem(item, blob, result, false);
      } else {
        const doneItem: CallRecordingItem = {
          ...item,
          status: 'done',
          errorMessage: undefined,
          diagnostics: undefined,
          forwardedToReview: false,
          result,
        };
        const pdfBlob = await generateTranscriptPdfBlob(doneItem);
        await savePdfBlob(item.id, pdfBlob);
        setItems((prev) => prev.map((it) => (it.id === item.id ? doneItem : it)));
      }
      flash('Saved transcript & updated black PDF.');
    },
    [finalizeTranscribedItem, flash]
  );

  const handleGenerateSummary = useCallback(
    async (
      transcript: string,
      style: SummaryStyle,
      fileName?: string,
      speakers?: { ownerName: string; otherName: string }
    ): Promise<GeneratedSummaryPayload> => {
      const res = await fetch('/api/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript,
          style,
          fileName,
          ownerName: speakers?.ownerName || ownerName.trim() || 'Sudhanshu Sahu',
          otherName: speakers?.otherName || 'Caller',
        }),
      });
      const raw = await res.text();
      let payload: GeneratedSummaryPayload & { error?: string };
      try {
        payload = raw ? (JSON.parse(raw) as typeof payload) : ({} as typeof payload);
      } catch {
        throw new Error(`Summary server error (${res.status}).`);
      }
      if (!res.ok) {
        throw new Error(payload.error || `Summary failed (${res.status}).`);
      }
      return payload;
    },
    [ownerName]
  );

  const handleRelabelSpeakers = useCallback(
    async (item: CallRecordingItem, nextOwner: string, nextOther: string) => {
      if (!item.result?.transcript) return;
      const cleanOwner = nextOwner.trim() || 'Sudhanshu Sahu';
      const cleanOther = nextOther.trim() || 'Caller';
      setIsRelabeling(true);
      try {
        const res = await fetch('/api/label-speakers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transcript: item.result.transcript,
            ownerName: cleanOwner,
            otherName: cleanOther,
          }),
        });
        const raw = await res.text();
        let data: { transcript?: string; error?: string } = {};
        try {
          data = raw ? (JSON.parse(raw) as typeof data) : {};
        } catch {
          throw new Error(`Relabel failed (${res.status}).`);
        }
        if (!res.ok || !data.transcript) {
          throw new Error(data.error || `Relabel failed (${res.status}).`);
        }

        const updatedItem: CallRecordingItem = {
          ...item,
          ownerSpeaker: cleanOwner,
          otherSpeaker: cleanOther,
          drivePdfNeedsUpdate: Boolean(item.driveSynced),
          result: {
            ...item.result,
            transcript: data.transcript,
            ownerSpeaker: cleanOwner,
            otherSpeaker: cleanOther,
          },
        };

        const pdfBlob = await generateTranscriptPdfBlob(updatedItem);
        await savePdfBlob(item.id, pdfBlob);
        const audioBlob = await getAudioBlob(item.id);
        const [, driveResult] = await Promise.all([
          audioBlob && !item.localDeleted
            ? writePairedOutput(updatedItem, audioBlob, pdfBlob)
            : Promise.resolve(null),
          getAccessToken() && audioBlob && !item.localDeleted
            ? uploadSingleToDrive(updatedItem, audioBlob, pdfBlob, {
                updatePdfOnly: Boolean(item.driveSynced),
              }).catch(() => null)
            : Promise.resolve(null),
        ]);
        const finalItem = driveResult || updatedItem;
        setItems((prev) => prev.map((it) => (it.id === item.id ? finalItem : it)));
        setActiveTranscript(finalItem);
        flash(`Labeled speakers: ${cleanOwner} & ${cleanOther}`);
      } catch (err) {
        flash(err instanceof Error ? err.message : 'Could not label speakers.', true);
      } finally {
        setIsRelabeling(false);
      }
    },
    [flash, uploadSingleToDrive]
  );

  const handleApplySummaryToItem = useCallback(
    async (
      item: CallRecordingItem,
      summary: GeneratedSummaryPayload,
      speakers?: { ownerName: string; otherName: string }
    ) => {
      if (!item.result) return;
      const finalOwner =
        speakers?.ownerName || item.result.ownerSpeaker || ownerName.trim() || 'Sudhanshu Sahu';
      const preferredOther = speakers?.otherName || item.result.otherSpeaker || '';
      const finalOther =
        preferredOther && preferredOther !== 'Caller'
          ? preferredOther
          : summary.detectedOtherName ||
            preferredOther ||
            resolveDialerCallerName(item.originalName, finalOwner);
      const updatedResult: TranscriptResult = {
        ...item.result,
        headline: summary.headline,
        summary: summary.summary,
        keyPoints: summary.keyPoints,
        decisions: summary.decisions,
        actionItems: summary.actionItems,
        importantDetails: summary.importantDetails,
        tone: summary.tone,
        followUpSuggestion: summary.followUpSuggestion,
        summaryStyle: summary.style,
        summaryGeneratedAt: summary.generatedAt,
        detectedLanguage: summary.detectedLanguage || item.result.detectedLanguage,
        ownerSpeaker: finalOwner,
        otherSpeaker: finalOther,
      };
      const updatedItem: CallRecordingItem = {
        ...item,
        ownerSpeaker: finalOwner,
        otherSpeaker: finalOther,
        result: updatedResult,
        drivePdfNeedsUpdate: Boolean(item.driveSynced),
      };
      const pdfBlob = await generateTranscriptPdfBlob(updatedItem);
      await savePdfBlob(item.id, pdfBlob);

      let savedToDisk = item.savedToDisk;
      let savedPath = item.savedPath;
      const audioBlob = await getAudioBlob(item.id);
      const [wr, driveResult] = await Promise.all([
        audioBlob && !item.localDeleted
          ? writePairedOutput(updatedItem, audioBlob, pdfBlob)
          : Promise.resolve(null),
        getAccessToken() && audioBlob && !item.localDeleted
          ? uploadSingleToDrive(updatedItem, audioBlob, pdfBlob, {
              updatePdfOnly: Boolean(item.driveSynced),
            }).catch((err) => {
              if (err instanceof Error && err.message === 'DRIVE_AUTH_EXPIRED') {
                handleDriveAuthExpired();
              }
              return null;
            })
          : Promise.resolve(null),
      ]);

      if (wr?.wroteDirectly) {
        savedToDisk = true;
        savedPath = wr.savedPath;
        setNeedsOutputReconnect(false);
      }

      const finalItem: CallRecordingItem = {
        ...(driveResult || updatedItem),
        savedToDisk,
        savedPath,
      };
      setItems((prev) => prev.map((it) => (it.id === item.id ? finalItem : it)));
      if (activeTranscript?.id === item.id) setActiveTranscript(finalItem);
      flash('Summary saved into black PDF.');
    },
    [activeTranscript?.id, flash, handleDriveAuthExpired, ownerName, uploadSingleToDrive]
  );

  const runPendingQueue = useCallback(async () => {
    if (processingRef.current || thermalPauseRef.current) return;
    const token = getAccessToken();
    const skippedIds = new Set<string>();
    const hasRunnable = itemsRef.current.some(
      (it) => it.status === 'pending' && !it.localDeleted && (!it.driveSourceFileId || Boolean(token))
    );
    if (!hasRunnable) return;

    processingRef.current = true;
    stopRequestedRef.current = false;
    setIsProcessing(true);
    void acquireWakeLock();

    try {
      while (!stopRequestedRef.current && !thermalPauseRef.current) {
        const nextPending = itemsRef.current.find(
          (it) => it.status === 'pending' && !it.localDeleted && !skippedIds.has(it.id)
        );
        if (!nextPending) break;
        let blob = await getAudioBlob(nextPending.id);
        if (!blob) {
          if (nextPending.driveSourceFileId) {
            const liveToken = getAccessToken();
            if (!liveToken) {
              // Keep queued as pending until the user reconnects Google Drive
              skippedIds.add(nextPending.id);
              continue;
            }
            try {
              blob = await downloadDriveFileBlob(
                liveToken,
                nextPending.driveSourceFileId,
                nextPending.mimeType
              );
              await saveAudioBlob(nextPending.id, blob);
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Drive download failed.';
              if (msg === 'DRIVE_AUTH_EXPIRED') {
                handleDriveAuthExpired();
                skippedIds.add(nextPending.id);
                break;
              }
              setItems((prev) =>
                prev.map((it) =>
                  it.id === nextPending.id
                    ? {
                        ...it,
                        status: 'error',
                        errorMessage: msg,
                        forwardedToReview: true,
                      }
                    : it
                )
              );
              continue;
            }
          } else {
            setItems((prev) =>
              prev.map((it) =>
                it.id === nextPending.id
                  ? {
                      ...it,
                      status: 'error',
                      errorMessage: 'Local audio blob missing.',
                      forwardedToReview: true,
                    }
                  : it
              )
            );
            continue;
          }
        }
        await transcribeStoredItem(nextPending, blob, { openViewer: false });
      }
    } finally {
      releaseWakeLock();
      processingRef.current = false;
      setIsProcessing(false);
    }
  }, [acquireWakeLock, handleDriveAuthExpired, releaseWakeLock, transcribeStoredItem]);

  const processNewFiles = useCallback(
    async (files: File[]) => {
      const fresh = files.filter((f) => {
        if (!isAudioFileName(f.name)) return false;
        return !processedKeysRef.current.has(`${f.name}:${f.size}:${f.lastModified}`);
      });

      if (fresh.length === 0) {
        if (!processingRef.current) {
          await runPendingQueue();
        }
        return;
      }

      // Queue ALL newly detected files into IndexedDB + state first so nothing is ever dropped
      const newlyQueued: Array<{ item: CallRecordingItem; file: File }> = [];
      let hadEmptyFile = false;

      for (const file of fresh) {
        const sourceKey = `${file.name}:${file.size}:${file.lastModified}`;
        processedKeysRef.current.add(sourceKey);

        const ext = getExtension(file.name);
        const baseName = buildAccuratePairName(file.name, file.lastModified);
        const id = `call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        const isEmpty = file.size === 0;
        const newItem: CallRecordingItem = {
          id,
          sourceKey,
          baseName,
          fileName: `${baseName}${ext}`,
          pdfFileName: `${baseName}.pdf`,
          originalName: file.name,
          mimeType: file.type || 'audio/mpeg',
          sizeBytes: file.size,
          lastModified: file.lastModified || Date.now(),
          savedToDisk: false,
          status: isEmpty ? 'no_recording' : 'pending',
          progressText: isEmpty ? undefined : 'Queued…',
        };

        if (isEmpty) {
          hadEmptyFile = true;
          newItem.diagnostics = {
            code: 'EMPTY_AUDIO',
            stage: 'reading',
            detail: 'Audio file is 0 bytes (empty recording).',
            hint: 'Your recorder saved an empty file without any audio data.',
            mimeType: newItem.mimeType,
            occurredAt: new Date().toISOString(),
          };
          newItem.forwardedToReview = true;
        }

        await saveAudioBlob(id, file);
        newlyQueued.push({ item: newItem, file });
      }

      setItems((prev) => [...newlyQueued.map((x) => x.item).reverse(), ...prev]);

      if (hadEmptyFile && newlyQueued.every((x) => x.file.size === 0)) {
        flash('Forwarded empty recording to Summary.', true);
        return;
      }

      if (processingRef.current) return;

      processingRef.current = true;
      stopRequestedRef.current = false;
      setIsProcessing(true);
      void acquireWakeLock();

      try {
        // PHASE 1 (AUDIO-FIRST): Immediately push every new recording to Google Drive BEFORE transcribing
        const nonEmptyBatch = newlyQueued.filter((x) => x.file.size > 0);
        if (getAccessToken() && nonEmptyBatch.length > 0) {
          for (let i = 0; i < nonEmptyBatch.length; i++) {
            if (stopRequestedRef.current) break;
            const entry = nonEmptyBatch[i];
            if (entry.item.driveAudioFileId) continue;
            setItems((prev) =>
              prev.map((it) =>
                it.id === entry.item.id
                  ? {
                      ...it,
                      progressText:
                        nonEmptyBatch.length > 1
                          ? `Uploading audio ${i + 1}/${nonEmptyBatch.length}…`
                          : 'Uploading audio…',
                    }
                  : it
              )
            );
            try {
              const updated = await uploadAudioFirstToDrive(entry.item, entry.file);
              entry.item = updated;
              setItems((prev) =>
                prev.map((it) =>
                  it.id === updated.id
                    ? {
                        ...it,
                        driveFolderId: updated.driveFolderId,
                        driveFolderUrl: updated.driveFolderUrl,
                        driveAudioFileId: updated.driveAudioFileId,
                        driveAudioUrl: updated.driveAudioUrl,
                        progressText: 'Audio saved · Waiting to transcribe…',
                      }
                    : it
                )
              );
            } catch (uploadErr) {
              if (uploadErr instanceof Error && uploadErr.message === 'DRIVE_AUTH_EXPIRED') {
                handleDriveAuthExpired();
                break;
              }
            }
          }
        }

        // PHASE 2 (FAST TRANSCRIBE) + PHASE 3 (BLACK PDF UPLOAD)
        for (const entry of newlyQueued) {
          if (stopRequestedRef.current) break;
          if (entry.file.size === 0) continue;
          await transcribeStoredItem(entry.item, entry.file, { openViewer: false });
        }

        while (!stopRequestedRef.current) {
          const pending = itemsRef.current.find(
            (it) => it.status === 'pending' && !it.localDeleted
          );
          if (!pending) break;
          const blob = await getAudioBlob(pending.id);
          if (blob && blob.size > 0) {
            await transcribeStoredItem(pending, blob, { openViewer: false });
          } else {
            break;
          }
        }
      } finally {
        releaseWakeLock();
        processingRef.current = false;
        setIsProcessing(false);
      }
    },
    [
      acquireWakeLock,
      flash,
      handleDriveAuthExpired,
      releaseWakeLock,
      runPendingQueue,
      transcribeStoredItem,
      uploadAudioFirstToDrive,
    ]
  );

  /**
   * Scans EVERY audio file inside the user's selected Google Drive folder,
   * transcribes each with speaker labels, generates the exact-name black PDF,
   * and stores both audio + PDF inside the dedicated CallScribe_Transcripts folder.
   */
  const syncDriveSourceFolder = useCallback(
    async (
      token: string,
      srcFolderId: string,
      srcFolderName: string,
      opts?: { silent?: boolean }
    ): Promise<{ found: number; added: number; attemptedIds: Set<string> }> => {
      const attemptedIds = new Set<string>();
      const outFolder = await ensureDriveFolder(
        token,
        DRIVE_DEDICATED_OUTPUT_FOLDER,
        driveFolderIdRef.current || undefined
      );
      driveFolderIdRef.current = outFolder.id;
      setDriveFolderId(outFolder.id);
      setDriveFolderUrl(outFolder.webViewLink);
      setOutputFolder(outFolder.name);
      setNewFolderName(outFolder.name);
      safeSetStorage(DRIVE_FOLDER_ID_KEY, outFolder.id);
      safeSetStorage(DRIVE_FOLDER_URL_KEY, outFolder.webViewLink);
      safeSetStorage(OUTPUT_KEY, outFolder.name);

      if (!opts?.silent) {
        flash(`Scanning ${srcFolderName}…`);
      }
      const driveFiles = await listAudioFilesInDriveFolder(
        token,
        srcFolderId,
        new Set([outFolder.id])
      );

      const knownDriveIds = new Set(
        itemsRef.current
          .map((it) => it.driveSourceFileId)
          .filter((v): v is string => Boolean(v))
      );

      const fresh = driveFiles.filter((f) => {
        const key = `gdrive:${f.id}`;
        return !knownDriveIds.has(f.id) && !processedKeysRef.current.has(key);
      });

      if (fresh.length === 0) {
        return { found: driveFiles.length, added: 0, attemptedIds };
      }

      const newlyQueued: Array<{ item: CallRecordingItem; fileId: string; mimeType: string }> = [];
      for (const f of fresh) {
        const isEmpty = f.sizeBytes === 0;
        // Mobile Drive often creates a 0-byte placeholder while still uploading.
        // Skip it WITHOUT marking processed so the next poll catches it once upload completes.
        if (isEmpty && Date.now() - (f.modifiedTime || 0) < 120_000) {
          continue;
        }
        const sourceKey = `gdrive:${f.id}`;
        processedKeysRef.current.add(sourceKey);
        const ext = getExtension(f.name);
        const baseName = buildAccuratePairName(f.name, f.modifiedTime);
        const id = `call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const newItem: CallRecordingItem = {
          id,
          sourceKey,
          driveSourceFileId: f.id,
          baseName,
          fileName: `${baseName}${ext}`,
          pdfFileName: `${baseName}.pdf`,
          originalName: f.name,
          mimeType: f.mimeType || 'audio/mpeg',
          sizeBytes: f.sizeBytes,
          lastModified: f.modifiedTime || Date.now(),
          savedToDisk: false,
          status: isEmpty ? 'no_recording' : 'pending',
          progressText: isEmpty ? undefined : 'Queued from Drive…',
        };
        if (isEmpty) {
          newItem.diagnostics = {
            code: 'EMPTY_AUDIO',
            stage: 'reading',
            detail: 'Audio file in Drive is 0 bytes.',
            hint: 'Your recorder saved an empty file without any audio data.',
            mimeType: newItem.mimeType,
            occurredAt: new Date().toISOString(),
          };
          newItem.forwardedToReview = true;
        }
        newlyQueued.push({ item: newItem, fileId: f.id, mimeType: newItem.mimeType });
      }

      if (newlyQueued.length === 0) {
        return { found: driveFiles.length, added: 0, attemptedIds };
      }

      setItems((prev) => [...newlyQueued.map((x) => x.item).reverse(), ...prev]);
      flash(`Found ${newlyQueued.length} new call(s) in ${srcFolderName}. Syncing…`);

      processingRef.current = true;
      stopRequestedRef.current = false;
      setIsProcessing(true);
      void acquireWakeLock();
      try {
        for (const entry of newlyQueued) {
          if (stopRequestedRef.current || thermalPauseRef.current) break;
          if (entry.item.status === 'no_recording') continue;
          attemptedIds.add(entry.item.id);
          setItems((prev) =>
            prev.map((it) =>
              it.id === entry.item.id
                ? { ...it, status: 'processing', progressText: 'Downloading from Drive…' }
                : it
            )
          );
          try {
            const blob = await downloadDriveFileBlob(token, entry.fileId, entry.mimeType);
            await saveAudioBlob(entry.item.id, blob);
            await transcribeStoredItem(entry.item, blob, { openViewer: false });
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Drive download failed.';
            if (msg === 'DRIVE_AUTH_EXPIRED') {
              handleDriveAuthExpired();
              break;
            }
            setItems((prev) =>
              prev.map((it) =>
                it.id === entry.item.id
                  ? {
                      ...it,
                      status: 'error',
                      progressText: undefined,
                      errorMessage: msg,
                      forwardedToReview: true,
                    }
                  : it
              )
            );
          }
        }
      } finally {
        releaseWakeLock();
        processingRef.current = false;
        setIsProcessing(false);
      }

      return { found: driveFiles.length, added: fresh.length, attemptedIds };
    },
    [acquireWakeLock, flash, handleDriveAuthExpired, releaseWakeLock, transcribeStoredItem]
  );

  const handleOpenDrivePicker = useCallback(async () => {
    let token = getAccessToken();
    if (!token) {
      token = await handleConnectDrive();
    }
    if (!token) return;
    setDrivePickerToken(token);
    setShowDrivePicker(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveEmail, driveFolderId]);

  const handleSelectDriveFolder = useCallback(
    async (folder: DriveFolderInfo) => {
      setShowDrivePicker(false);
      setDriveSourceFolderId(folder.id);
      setDriveSourceFolderName(folder.name);
      safeSetStorage(DRIVE_SRC_ID_KEY, folder.id);
      safeSetStorage(DRIVE_SRC_NAME_KEY, folder.name);
      setActiveLayout('calls');

      let token = getAccessToken() || drivePickerToken;
      if (!token) {
        token = await handleConnectDrive();
      }
      if (!token || processingRef.current || isRunningUnifiedSync) return;

      setIsRunningUnifiedSync(true);
      try {
        const res = await syncDriveSourceFolder(token, folder.id, folder.name);
        if (res.added === 0 && res.found === 0) {
          flash(`No audio files found inside ${folder.name}.`);
        } else if (res.added === 0) {
          flash(`All ${res.found} call(s) in ${folder.name} are already tracked.`);
        }
        await handleSyncAllNow();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not scan Drive folder.';
        if (msg === 'DRIVE_AUTH_EXPIRED') handleDriveAuthExpired();
        else flash(msg, true);
      } finally {
        setIsRunningUnifiedSync(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      drivePickerToken,
      flash,
      handleDriveAuthExpired,
      handleSyncAllNow,
      isRunningUnifiedSync,
      syncDriveSourceFolder,
    ]
  );

  /**
   * ONE unified Sync All button:
   * 1) Connects Google Drive (if token needs refresh) and prompts to pick a folder if none is chosen.
   * 2) Scans EVERY audio file inside that Google Drive folder.
   * 3) Transcribes all new / pending / stopped / errored calls with Sudhanshu Sahu + caller name/number.
   * 4) Generates exact-name black PDFs and puts BOTH audio + PDF in CallScribe_Transcripts on Drive.
   */
  const handleRunNowOneClick = useCallback(async () => {
    if (processingRef.current || isRunningUnifiedSync) return;
    thermalPauseRef.current = false;
    setThermalPausedLabel(null);
    stopRequestedRef.current = false;
    setIsRunningUnifiedSync(true);

    try {
      let token = getAccessToken();
      if (!token) {
        token = await handleConnectDrive();
      }
      if (!token) return;

      let scanRes: { found: number; added: number; attemptedIds: Set<string> } = {
        found: 0,
        added: 0,
        attemptedIds: new Set<string>(),
      };

      // Step 1a: Scan local phone/device folder if active
      if (hasActiveWatchHandle()) {
        const localFiles = await readAudioFilesInWatchedFolder(
          sanitizeFolderName(newFolderName),
          getKnownOutputNames()
        );
        if (localFiles.length > 0) {
          await processNewFiles(localFiles);
        }
      }

      // Step 1b: Scan Google Drive source folder if selected
      if (driveSourceFolderId) {
        scanRes = await syncDriveSourceFolder(
          token,
          driveSourceFolderId,
          driveSourceFolderName || 'Drive folder'
        );
      } else if (!sourceFolder && !hasActiveWatchHandle() && itemsRef.current.length === 0) {
        setDrivePickerToken(token);
        setShowDrivePicker(true);
        return;
      }

      // Step 2: Retry any older pending, stopped, or errored calls not already attempted in Step 1
      const retryQueue = itemsRef.current.filter(
        (it) =>
          !it.localDeleted &&
          !scanRes.attemptedIds.has(it.id) &&
          (it.status === 'pending' || it.status === 'stopped' || it.status === 'error')
      );
      if (retryQueue.length > 0 && !stopRequestedRef.current) {
        processingRef.current = true;
        setIsProcessing(true);
        void acquireWakeLock();
        try {
          for (const it of retryQueue) {
            if (stopRequestedRef.current || thermalPauseRef.current) break;
            let blob = await getAudioBlob(it.id);
            if ((!blob || blob.size === 0) && it.driveSourceFileId) {
              blob = await downloadDriveFileBlob(token, it.driveSourceFileId, it.mimeType);
              await saveAudioBlob(it.id, blob);
            }
            if (!blob || blob.size === 0) continue;
            await transcribeStoredItem(it, blob, { openViewer: false });
          }
        } finally {
          releaseWakeLock();
          processingRef.current = false;
          setIsProcessing(false);
        }
      }

      // Step 3: Push any remaining unsynced done items to CallScribe_Transcripts
      const unsyncedAfter = itemsRef.current.filter(
        (it) =>
          it.status === 'done' &&
          !it.localDeleted &&
          (!it.driveSynced || Boolean(it.drivePdfNeedsUpdate))
      );
      if (unsyncedAfter.length > 0) {
        await handleSyncAllNow();
      } else if (scanRes.added === 0 && retryQueue.length === 0) {
        flash(
          scanRes.found === 0
            ? `No audio files found inside ${driveSourceFolderName || 'Drive folder'}.`
            : 'Everything is synced to Drive.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed.';
      if (msg === 'DRIVE_AUTH_EXPIRED') handleDriveAuthExpired();
      else flash(msg, true);
    } finally {
      setIsRunningUnifiedSync(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    acquireWakeLock,
    driveSourceFolderId,
    driveSourceFolderName,
    flash,
    handleDriveAuthExpired,
    handleSyncAllNow,
    isRunningUnifiedSync,
    releaseWakeLock,
    syncDriveSourceFolder,
    transcribeStoredItem,
  ]);

  const handleRetryItem = async (item: CallRecordingItem) => {
    if (processingRef.current) return;
    let blob = await getAudioBlob(item.id);
    if (!blob && item.driveSourceFileId) {
      let token = getAccessToken();
      if (!token) token = await handleConnectDrive();
      if (!token) return;
      try {
        flash('Downloading from Google Drive…');
        blob = await downloadDriveFileBlob(token, item.driveSourceFileId, item.mimeType);
        await saveAudioBlob(item.id, blob);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Drive download failed.';
        if (msg === 'DRIVE_AUTH_EXPIRED') handleDriveAuthExpired();
        else flash(msg, true);
        return;
      }
    }
    if (!blob) {
      flash('Local audio file not available.', true);
      return;
    }
    processingRef.current = true;
    stopRequestedRef.current = false;
    setIsProcessing(true);
    void acquireWakeLock();
    try {
      await transcribeStoredItem(item, blob, { openViewer: true });
    } finally {
      releaseWakeLock();
      processingRef.current = false;
      setIsProcessing(false);
    }
  };

  const handleRetryAllFailed = useCallback(async () => {
    if (processingRef.current) return;
    const failedTargets = itemsRef.current.filter(
      (it) =>
        !it.localDeleted &&
        (it.status === 'error' || it.status === 'stopped')
    );
    if (failedTargets.length === 0) return;

    const retryIds = new Set(failedTargets.map((it) => it.id));
    for (const id of retryIds) {
      autoRetryCountsRef.current.delete(id);
    }
    stopRequestedRef.current = false;
    thermalPauseRef.current = false;
    setThermalPausedLabel(null);
    setItems((prev) =>
      prev.map((it) =>
        retryIds.has(it.id)
          ? {
              ...it,
              status: 'pending',
              progressText: 'Queued for retry…',
              errorMessage: undefined,
            }
          : it
      )
    );
    flash(`Retrying ${retryIds.size} call(s)…`);
    await runPendingQueue();
  }, [flash, runPendingQueue]);

  /**
   * Deletes ONLY the local device copy (IndexedDB + local output folder).
   * If synced to Google Drive, the Drive audio & PDF remain permanently preserved!
   */
  const executeDeleteFromDevice = async (item: CallRecordingItem) => {
    setConfirmDeleteLocal(null);
    if (item.status === 'processing') {
      handleStopAll();
    }

    chunkCacheRef.current.delete(item.id);
    await deleteRecordingBlobs(item.id);
    await deleteLocalOutputPair(item);

    if (item.driveSynced) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, localDeleted: true, savedToDisk: false } : it
        )
      );
      if (activeTranscript?.id === item.id) {
        setActiveTranscript({ ...item, localDeleted: true, savedToDisk: false });
      }
      flash('Deleted from device. Copy kept safely in Google Drive.');
    } else {
      processedKeysRef.current.delete(item.sourceKey);
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      if (activeTranscript?.id === item.id) setActiveTranscript(null);
      flash('Deleted from device.');
    }
  };

  // Auto-resume queued pending calls on load
  useEffect(() => {
    if (itemsRef.current.some((it) => it.status === 'pending' && !it.localDeleted)) {
      void runPendingQueue();
    }
  }, [runPendingQueue]);

  // Auto-sync any finished calls to Google Drive immediately when signed in
  useEffect(() => {
    if (!driveUser || isSyncingDrive) return;
    const hasUnsynced = itemsRef.current.some(
      (it) =>
        it.status === 'done' &&
        !it.localDeleted &&
        (!it.driveSynced || Boolean(it.drivePdfNeedsUpdate))
    );
    if (hasUnsynced && getAccessToken()) {
      void handleSyncAllNow();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveUser]);

  // Fast background watcher for any already-linked local desktop folder handle
  useEffect(() => {
    if (!isWatching || !hasActiveWatchHandle()) return;
    let scanning = false;
    const scanOnce = async (forceDriveRetry = false) => {
      if (scanning || stopRequestedRef.current) return;
      scanning = true;
      try {
        const knownOut = getKnownOutputNames();
        const [entries, writable, files] = await Promise.all([
          listWatchedFolderEntries(knownOut),
          hasWriteAccessOnWatchFolder(),
          readAudioFilesInWatchedFolder(sanitizeFolderName(newFolderName), knownOut),
        ]);
        setDeviceEntries(entries);
        setLocalFolderWritable(writable);
        if (files.length > 0) await processNewFiles(files);
        await flushDoneItemsToOutput();
        if (getAccessToken() && !isSyncingDrive) {
          const now = Date.now();
          if (forceDriveRetry || now - lastAutoSyncAttemptRef.current > 20_000) {
            const hasUnsynced = itemsRef.current.some(
              (it) =>
                it.status === 'done' &&
                !it.localDeleted &&
                (!it.driveSynced || Boolean(it.drivePdfNeedsUpdate))
            );
            if (hasUnsynced) {
              lastAutoSyncAttemptRef.current = now;
              void handleSyncAllNow();
            }
          }
        }
      } catch {
        // Skip transient read errors
      } finally {
        scanning = false;
      }
    };
    void scanOnce();
    const interval = window.setInterval(() => void scanOnce(), 3000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void scanOnce();
    };
    const onFocus = () => void scanOnce();
    const onOnline = () => void scanOnce(true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [
    flushDoneItemsToOutput,
    getKnownOutputNames,
    handleSyncAllNow,
    isSyncingDrive,
    isWatching,
    newFolderName,
    processNewFiles,
  ]);

  // Continuous frictionless Google Drive folder watcher:
  // Checks every 10s + immediately on tab focus / visibility / online.
  // Also auto-retries transient failed items (max 3 cycles per item) when online.
  useEffect(() => {
    if (!hasLiveDriveToken || !driveSourceFolderId) return;
    let cancelled = false;

    const NON_RETRYABLE_CODES = new Set([
      'AUTH_INVALID',
      'NO_API_KEY',
      'EMPTY_AUDIO',
      'FILE_TOO_LARGE',
      'UNSUPPORTED_OR_CORRUPT',
    ]);

    const autoCheckDrive = async (forceRetrySweep = false) => {
      if (
        cancelled ||
        driveScanInFlightRef.current ||
        processingRef.current ||
        thermalPauseRef.current
      ) {
        return;
      }
      const token = getAccessToken();
      if (!token) return;

      driveScanInFlightRef.current = true;
      try {
        const res = await syncDriveSourceFolder(
          token,
          driveSourceFolderId,
          driveSourceFolderName || 'Drive folder',
          { silent: true }
        );
        if (cancelled) return;

        // Bounded auto-retry for transient errors when online (max 3 times per item, every 45s)
        const now = Date.now();
        if (
          navigator.onLine &&
          !processingRef.current &&
          (forceRetrySweep || now - lastAutoRetrySweepRef.current >= 45_000)
        ) {
          lastAutoRetrySweepRef.current = now;
          const retryable = itemsRef.current.filter((it) => {
            if (it.localDeleted || it.status !== 'error') return false;
            const code = it.diagnostics?.code || '';
            if (NON_RETRYABLE_CODES.has(code)) return false;
            return (autoRetryCountsRef.current.get(it.id) || 0) < 3;
          });
          if (retryable.length > 0) {
            const ids = new Set(retryable.map((it) => it.id));
            for (const it of retryable) {
              autoRetryCountsRef.current.set(
                it.id,
                (autoRetryCountsRef.current.get(it.id) || 0) + 1
              );
            }
            stopRequestedRef.current = false;
            setItems((prev) =>
              prev.map((it) =>
                ids.has(it.id)
                  ? {
                      ...it,
                      status: 'pending',
                      progressText: 'Auto-retrying…',
                      errorMessage: undefined,
                    }
                  : it
              )
            );
          }
        }

        // Also run any pending Drive calls or push unsynced finished calls
        const hasPendingDrive = itemsRef.current.some(
          (it) => it.status === 'pending' && !it.localDeleted
        );
        if (hasPendingDrive && !processingRef.current && !thermalPauseRef.current) {
          await runPendingQueue();
        }
        const hasUnsynced = itemsRef.current.some(
          (it) =>
            it.status === 'done' &&
            !it.localDeleted &&
            (!it.driveSynced || Boolean(it.drivePdfNeedsUpdate))
        );
        if (hasUnsynced && !isSyncingDrive && res.added >= 0) {
          await handleSyncAllNow();
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'DRIVE_AUTH_EXPIRED') {
          handleDriveAuthExpired();
        }
      } finally {
        driveScanInFlightRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => void autoCheckDrive(), 1000);
    const interval = window.setInterval(() => void autoCheckDrive(), 10_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void autoCheckDrive();
    };
    const onFocus = () => void autoCheckDrive();
    const onOnline = () => void autoCheckDrive(true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [
    driveSourceFolderId,
    driveSourceFolderName,
    handleDriveAuthExpired,
    handleSyncAllNow,
    hasLiveDriveToken,
    isSyncingDrive,
    runPendingQueue,
    syncDriveSourceFolder,
  ]);

  const handlePhoneFolderPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const allFiles = Array.from(list);
    const rel = (allFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const folderLabel = rel.split('/')[0] || 'Phone Calls';
    const audioFiles = allFiles.filter(
      (f) => isAudioFileName(f.name) || (f.type && f.type.startsWith('audio/'))
    );
    e.target.value = '';

    setSourceFolder(folderLabel);
    safeSetStorage(SOURCE_KEY, folderLabel);

    if (audioFiles.length === 0) {
      flash(`No audio files found inside ${folderLabel}.`, true);
      return;
    }

    setActiveLayout('calls');
    flash(`Found ${audioFiles.length} call(s) in ${folderLabel}. Transcribing & syncing to Drive…`);
    await processNewFiles(audioFiles);

    if (getAccessToken()) {
      await handleSyncAllNow();
    } else if (driveUser || driveEmail) {
      flash('Done! Tap Resume to sync caller folders to Google Drive.');
    }
  };

  const handlePickPhoneFolder = async () => {
    // On browsers supporting live directory watching (Desktop Chrome/Edge), use it directly.
    // On Android mobile Chrome / iOS Safari, open the native folder picker via webkitdirectory.
    const supportsDirPicker = typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
    if (!supportsDirPicker) {
      phoneFolderInputRef.current?.click();
      return;
    }

    const res = await pickFixedFolder({ hasSeparateOutput: true });
    if (res.ok) {
      stopRequestedRef.current = false;
      setSourceFolder(res.name);
      safeSetStorage(SOURCE_KEY, res.name);
      setNeedsReconnect(false);
      setLocalFolderWritable(res.canWrite);
      setIsWatching(true);
      setActiveLayout('calls');
      void listWatchedFolderEntries(getKnownOutputNames()).then(setDeviceEntries);
      if (res.files.length > 0) {
        flash(`Watching ${res.name} · found ${res.files.length} call(s). Transcribing…`);
        await processNewFiles(res.files);
      } else {
        flash(`Watching ${res.name} — new calls will auto-transcribe & sync to Drive.`);
      }
      return;
    }
    if (res.reason === 'cancelled') return;
    if (res.reason === 'unsupported' || res.reason === 'iframe_blocked') {
      phoneFolderInputRef.current?.click();
      return;
    }
    flash(res.message || 'Could not open folder.', true);
  };

  const handleReconnect = async () => {
    const res = await reconnectSavedSource(getKnownOutputNames());
    if (res.ok) {
      stopRequestedRef.current = false;
      setNeedsReconnect(false);
      setLocalFolderWritable(res.canWrite);
      if (res.canWrite && isUsingSameFolder()) {
        setNeedsOutputReconnect(false);
      }
      setIsWatching(true);
      void listWatchedFolderEntries(getKnownOutputNames()).then(setDeviceEntries);
      if (res.files.length > 0) await processNewFiles(res.files);
      else flash('Folder resumed.');
    } else if (res.message) {
      flash(res.message, true);
    }
  };

  const handleResumeFromThermalPause = useCallback(() => {
    thermalPauseRef.current = false;
    setThermalPausedLabel(null);
    stopRequestedRef.current = false;
    flash('Device ready — resuming transcription.');
    void runPendingQueue();
  }, [flash, runPendingQueue]);

  // Thermal-throttle & heavy-app safeguard: pauses cleanly when hot/busy and auto-resumes when cool
  useEffect(() => {
    return startDeviceGuard({
      isEnabled: () => true,
      isCurrentlyPaused: () => thermalPauseRef.current,
      onPauseForHeat: (_reason, label) => {
        if (!processingRef.current && !itemsRef.current.some((it) => it.status === 'pending')) {
          return;
        }
        thermalPauseRef.current = true;
        setThermalPausedLabel(label);
        if (abortRef.current) {
          abortRef.current.abort();
          abortRef.current = null;
        }
        releaseWakeLock();
        setItems((prev) =>
          prev.map((it) =>
            it.status === 'processing'
              ? {
                  ...it,
                  status: 'pending',
                  progressText: 'Cooling down — auto-resumes when cool',
                }
              : it
          )
        );
        flash(`${label}. Auto-resumes when cool.`);
      },
      onResumeWhenCool: () => {
        thermalPauseRef.current = false;
        setThermalPausedLabel(null);
        if (!stopRequestedRef.current) {
          flash('Device cooled down — resuming transcription.');
          void runPendingQueue();
        }
      },
    });
  }, [flash, releaseWakeLock, runPendingQueue]);

  // Handle direct action URL (/?action=sync|review)
  const handledActionRef = useRef(false);
  useEffect(() => {
    if (handledActionRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    if (!action) return;
    handledActionRef.current = true;
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // Ignore
    }
    if (action === 'review') {
      setActiveLayout('review');
    } else if (action === 'sync' || action === 'resume' || action === 'scan') {
      setActiveLayout('calls');
      window.setTimeout(() => void handleRunNowOneClick(), 450);
    }
  }, [handleRunNowOneClick]);

  const handleDownloadPdf = async (item: CallRecordingItem) => {
    if (item.localDeleted && item.drivePdfUrl) {
      openExternalLink(item.drivePdfUrl);
      return;
    }
    let blob = await getPdfBlob(item.id);
    if (!blob && item.result) {
      blob = await generateTranscriptPdfBlob(item);
      await savePdfBlob(item.id, blob);
    }
    if (blob) triggerDownload(blob, item.pdfFileName);
  };

  const handleDownloadAudio = async (item: CallRecordingItem) => {
    const blob = await getAudioBlob(item.id);
    if (blob) triggerDownload(blob, item.fileName);
  };

  const handleDownloadAllZip = async () => {
    const folderLabel = outputFolder || sanitizeFolderName(newFolderName);
    const count = await downloadAllPairedZip(
      items.filter((i) => !i.localDeleted),
      folderLabel
    );
    if (count > 0) flash(`Downloaded ${folderLabel}.zip (${count} pairs)`);
    else flash('No local transcripts to zip.', true);
  };

  const handleExportLocalBackup = () => {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      ownerName,
      contacts: savedContactsRef.current,
      items: itemsRef.current,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownload(blob, `CallScribe_Backup_${dateStamp}.json`);
    flash(`Exported ${itemsRef.current.length} calls & ${savedContactsRef.current.length} contacts.`);
  };

  const handleImportLocalBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        ownerName?: unknown;
        contacts?: unknown;
        items?: unknown;
      };
      if (!parsed || typeof parsed !== 'object') {
        flash('Invalid backup file.', true);
        return;
      }
      const incomingItems = Array.isArray(parsed.items)
        ? (parsed.items.filter(
            (x): x is CallRecordingItem =>
              Boolean(x) &&
              typeof x === 'object' &&
              typeof (x as CallRecordingItem).sourceKey === 'string' &&
              typeof (x as CallRecordingItem).id === 'string'
          ) as CallRecordingItem[])
        : [];
      const incomingContacts = Array.isArray(parsed.contacts)
        ? (parsed.contacts.filter(
            (x): x is SavedContact =>
              Boolean(x) &&
              typeof x === 'object' &&
              typeof (x as SavedContact).name === 'string' &&
              typeof (x as SavedContact).phone === 'string'
          ) as SavedContact[])
        : [];

      if (incomingItems.length === 0 && incomingContacts.length === 0) {
        flash('Backup file has no calls or contacts.', true);
        return;
      }

      if (typeof parsed.ownerName === 'string' && parsed.ownerName.trim()) {
        setOwnerName(parsed.ownerName.trim());
      }

      let mergedItemsCount = 0;
      if (incomingItems.length > 0) {
        setItems((current) => {
          const byKey = new Map<string, CallRecordingItem>();
          for (const it of current) byKey.set(it.sourceKey, it);
          for (const it of incomingItems) {
            const existing = byKey.get(it.sourceKey);
            if (!existing) {
              byKey.set(it.sourceKey, it);
              mergedItemsCount += 1;
            } else if (
              (it.result?.transcript?.length || 0) > (existing.result?.transcript?.length || 0) ||
              (it.starred && !existing.starred)
            ) {
              byKey.set(it.sourceKey, { ...existing, ...it });
            }
          }
          const merged = Array.from(byKey.values()).sort(
            (a, b) => (b.lastModified || 0) - (a.lastModified || 0)
          );
          void saveAllItemsDb(merged);
          return merged;
        });
      }

      let mergedContactsCount = 0;
      if (incomingContacts.length > 0) {
        setSavedContacts((current) => {
          const keyOf = (c: SavedContact) =>
            normalizePhoneKey(c.phone) || c.name.trim().toLowerCase() || c.id;
          const map = new Map<string, SavedContact>();
          for (const c of current) map.set(keyOf(c), c);
          for (const c of incomingContacts) {
            const k = keyOf(c);
            if (!map.has(k)) mergedContactsCount += 1;
            map.set(k, { ...map.get(k), ...c });
          }
          const merged = Array.from(map.values());
          void saveContactsDb(merged);
          return merged;
        });
      }

      void getLocalStorageStats().then(setLocalStats);
      flash(`Restored ${mergedItemsCount} new calls & ${mergedContactsCount} contacts.`);
    } catch {
      flash('Could not read backup JSON file.', true);
    }
  };

  const handleCopyDriveLink = async () => {
    if (!driveFolderUrl) return;
    const ok = await copyTextReliable(driveFolderUrl);
    if (ok) {
      setCopiedDriveLink(true);
      window.setTimeout(() => setCopiedDriveLink(false), 1800);
    } else {
      flash('Could not copy link.', true);
    }
  };

  const handleRenameContact = useCallback(
    (oldKey: string, itemsToRename: CallRecordingItem[], newName: string) => {
      const cleaned = newName.trim();
      if (!cleaned) return;
      const targetIds = new Set(itemsToRename.map((it) => it.id));
      setItems((prev) =>
        prev.map((it) => {
          if (!targetIds.has(it.id)) return it;
          const updatedResult = it.result
            ? { ...it.result, otherSpeaker: cleaned }
            : it.result;
          return {
            ...it,
            otherSpeaker: cleaned,
            result: updatedResult,
            drivePdfNeedsUpdate: it.driveSynced ? true : it.drivePdfNeedsUpdate,
          };
        })
      );
      if (activeTranscript && targetIds.has(activeTranscript.id)) {
        setViewerOtherName(cleaned);
      }
      flash(`Renamed folder to "${cleaned}" (${oldKey ? itemsToRename.length : 0} call(s)).`);
    },
    [activeTranscript, flash]
  );

  const handleUploadSingleItemToDrive = useCallback(
    async (item: CallRecordingItem) => {
      const token = getAccessToken();
      if (!token) {
        flash('Sign in with Google first to upload to Drive.', true);
        return;
      }
      setIsSyncingDrive(true);
      try {
        const audio = await getAudioBlob(item.id);
        let pdf = await getPdfBlob(item.id);
        if (!audio) {
          flash('Audio copy not found on device.', true);
          return;
        }
        if (!pdf && item.result) {
          pdf = await generateTranscriptPdfBlob(item);
          await savePdfBlob(item.id, pdf);
        }
        if (!pdf) {
          flash('PDF not ready yet.', true);
          return;
        }
        const updated = await uploadSingleToDrive(item, audio, pdf, {
          updatePdfOnly: Boolean(item.driveSynced && item.drivePdfNeedsUpdate),
        });
        if (updated.driveSynced) {
          setItems((prev) => prev.map((row) => (row.id === item.id ? updated : row)));
          flash(`Synced ${item.baseName} to Google Drive.`);
        }
      } catch (err) {
        flash(err instanceof Error ? err.message : 'Drive upload failed.', true);
      } finally {
        setIsSyncingDrive(false);
      }
    },
    [flash, uploadSingleToDrive]
  );

  const handleSyncContactFolder = useCallback(
    async (folderItems: CallRecordingItem[], contactName: string) => {
      const token = getAccessToken();
      if (!token) {
        flash('Sign in with Google first to sync this folder.', true);
        return;
      }
      setIsSyncingDrive(true);
      let uploaded = 0;
      try {
        for (const it of folderItems) {
          const audio = await getAudioBlob(it.id);
          let pdf = await getPdfBlob(it.id);
          if (!audio) continue;
          if (!pdf && it.result) {
            pdf = await generateTranscriptPdfBlob(it);
            await savePdfBlob(it.id, pdf);
          }
          if (!pdf) continue;
          const updated = await uploadSingleToDrive(it, audio, pdf, {
            updatePdfOnly: Boolean(it.driveSynced && it.drivePdfNeedsUpdate),
          });
          if (updated.driveSynced) {
            uploaded++;
            setItems((prev) => prev.map((row) => (row.id === it.id ? updated : row)));
          }
        }
        flash(
          uploaded > 0
            ? `Synced ${uploaded} call(s) in "${contactName}" folder.`
            : 'Nothing new to upload in this folder.'
        );
      } catch (err) {
        flash(err instanceof Error ? err.message : 'Folder sync failed.', true);
      } finally {
        setIsSyncingDrive(false);
      }
    },
    [flash, uploadSingleToDrive]
  );

  const handleScanFolderNow = useCallback(async () => {
    setIsScanningFolder(true);
    try {
      let foundCount = 0;
      if (hasActiveWatchHandle()) {
        const knownOut = getKnownOutputNames();
        const [entries, writable, files] = await Promise.all([
          listWatchedFolderEntries(knownOut),
          hasWriteAccessOnWatchFolder(),
          readAudioFilesInWatchedFolder(sanitizeFolderName(newFolderName), knownOut),
        ]);
        setDeviceEntries(entries);
        setLocalFolderWritable(writable);
        foundCount += files.length;
        if (files.length > 0) await processNewFiles(files);
      }
      const token = getAccessToken();
      if (token && driveSourceFolderId) {
        const res = await syncDriveSourceFolder(token, driveSourceFolderId, driveSourceFolderName);
        foundCount += res.found;
      }
      flash(
        foundCount > 0
          ? `Found ${foundCount} new recording(s). Transcribing…`
          : 'Folder is up to date.'
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Scan failed.', true);
    } finally {
      setIsScanningFolder(false);
    }
  }, [
    driveSourceFolderId,
    driveSourceFolderName,
    flash,
    getKnownOutputNames,
    newFolderName,
    processNewFiles,
    syncDriveSourceFolder,
  ]);

  const handleDeleteRawDeviceFile = useCallback(
    async (entry: DeviceFolderEntry) => {
      const res = await removeFileFromWatchedFolder(entry.relativePath);
      if (!res.ok) {
        flash(res.error || 'Could not delete file.', true);
        return;
      }
      setDeviceEntries((prev) => prev.filter((e) => e.relativePath !== entry.relativePath));
      flash(`Removed ${entry.name} from device folder.`);
    },
    [flash]
  );

  const handleToggleStar = useCallback(
    (target: CallRecordingItem) => {
      const nextStarred = !target.starred;
      setItems((prev) =>
        prev.map((it) => (it.id === target.id ? { ...it, starred: nextStarred } : it))
      );
      setActiveTranscript((prev) =>
        prev && prev.id === target.id ? { ...prev, starred: nextStarred } : prev
      );
      flash(nextStarred ? 'Starred call.' : 'Removed star.');
    },
    [flash]
  );

  const handleSaveEditedTranscript = useCallback(
    async (target: CallRecordingItem, newTranscript: string) => {
      const updated: CallRecordingItem = {
        ...target,
        result: {
          transcript: newTranscript,
          summary: target.result?.summary || '',
          keyPoints: target.result?.keyPoints || [],
          decisions: target.result?.decisions,
          actionItems: target.result?.actionItems,
          importantDetails: target.result?.importantDetails,
          headline: target.result?.headline,
          tone: target.result?.tone,
          followUpSuggestion: target.result?.followUpSuggestion,
          summaryStyle: target.result?.summaryStyle,
          summaryGeneratedAt: target.result?.summaryGeneratedAt,
          detectedLanguage: target.result?.detectedLanguage || 'Auto',
          transcribedAt: target.result?.transcribedAt || new Date().toISOString(),
          sourceEngine: target.result?.sourceEngine || 'manual',
          ownerSpeaker: ownerName.trim() || target.ownerSpeaker || 'Sudhanshu Sahu',
          otherSpeaker: viewerOtherName.trim() || target.otherSpeaker || 'Caller',
        },
        drivePdfNeedsUpdate: target.driveSynced ? true : target.drivePdfNeedsUpdate,
      };
      const pdfBlob = await generateTranscriptPdfBlob(updated);
      await savePdfBlob(updated.id, pdfBlob);
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setActiveTranscript(updated);
      flash('Saved transcript & updated PDF.');
    },
    [flash, ownerName, viewerOtherName]
  );

  const activeCallItems = items.filter(
    (i) => i.status === 'pending' || i.status === 'processing' || i.status === 'done'
  );
  const pendingCount = activeCallItems.filter((i) => i.status === 'pending').length;
  const issueItemsCount = items.filter(
    (i) => i.status === 'error' || i.status === 'no_recording' || i.status === 'stopped'
  ).length;
  const localCompletedCount = activeCallItems.filter(
    (i) => i.status === 'done' && !i.localDeleted
  ).length;
  const unsyncedCount = activeCallItems.filter(
    (i) =>
      i.status === 'done' &&
      !i.localDeleted &&
      (!i.driveSynced || Boolean(i.drivePdfNeedsUpdate))
  ).length;

  const hasLinkedDriveAccount = Boolean(driveUser || driveEmail);
  const hasVerifiedDrive = Boolean(hasLinkedDriveAccount && driveFolderUrl);
  const hasVerifiedDriveFolder = Boolean(hasLinkedDriveAccount && driveSourceFolderId);
  const hasVerifiedPhoneFolder = Boolean(sourceFolder) && !needsReconnect;
  const hasVerifiedFolder = hasVerifiedDriveFolder || hasVerifiedPhoneFolder;
  const activeFolderLabel = driveSourceFolderName || sourceFolder || '';
  const setupCompleteCount =
    (hasVerifiedDrive ? 1 : 0) + (hasVerifiedFolder ? 1 : 0);
  const handleSaveContact = useCallback(
    (name: string, phone: string, existingId?: string) => {
      const cleanName = name.trim();
      const cleanPhone = phone.trim();
      if (!cleanName) return;
      const pKey = normalizePhoneKey(cleanPhone);

      setSavedContacts((prev) => {
        if (existingId) {
          return prev.map((c) =>
            c.id === existingId
              ? { ...c, name: cleanName, phone: cleanPhone, updatedAt: Date.now() }
              : c
          );
        }
        const matchIdx = pKey
          ? prev.findIndex((c) => normalizePhoneKey(c.phone) === pKey)
          : -1;
        if (matchIdx >= 0) {
          const next = [...prev];
          next[matchIdx] = {
            ...next[matchIdx],
            name: cleanName,
            phone: cleanPhone,
            updatedAt: Date.now(),
          };
          return next;
        }
        return [
          ...prev,
          {
            id: `ct_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: cleanName,
            phone: cleanPhone,
            updatedAt: Date.now(),
          },
        ];
      });

      // Automatically link matching call recordings so speaker labels stay consistent!
      if (pKey) {
        setItems((prev) =>
          prev.map((it) => {
            const itPh =
              extractPhoneNumber(it.originalName) ||
              extractPhoneNumber(it.otherSpeaker || '');
            if (normalizePhoneKey(itPh) !== pKey) return it;
            return {
              ...it,
              otherSpeaker: cleanName,
              result: it.result ? { ...it.result, otherSpeaker: cleanName } : it.result,
              drivePdfNeedsUpdate: it.driveSynced ? true : it.drivePdfNeedsUpdate,
            };
          })
        );
      }
    },
    []
  );

  const handleDeleteContact = useCallback(
    (id: string) => {
      setSavedContacts((prev) => prev.filter((c) => c.id !== id));
      flash('Contact removed.');
    },
    [flash]
  );

  const sectionTitle =
    activeLayout === 'setup'
      ? 'Setup'
      : activeLayout === 'review'
        ? 'Summary'
        : activeLayout === 'ask'
          ? 'Ask'
          : activeLayout === 'dial'
            ? 'Phone'
            : activeLayout === 'contacts'
              ? 'Contacts'
              : 'Recordings';
  const isBusySync = isProcessing || isSyncingDrive || isRunningUnifiedSync;
  const actionCount = pendingCount + unsyncedCount + issueItemsCount;

  return (
    <div
      className="min-h-screen flex flex-col bg-black text-[#F4F4F5]"
      onClick={() => {
        if (openRowMenuId) setOpenRowMenuId(null);
      }}
    >
      {/* Mobile / device folder picker (reads every audio inside the selected folder) */}
      <input
        ref={phoneFolderInputRef}
        type="file"
        multiple
        accept="audio/*,.m4a,.mp3,.wav,.ogg,.amr,.awb,.aac,.3gp,.flac,.webm"
        className="hidden"
        onChange={(e) => void handlePhoneFolderPicked(e)}
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
      />
      <input
        ref={backupInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => void handleImportLocalBackup(e)}
      />

      {/* Header — ultra-minimal 3-line menu + logo + essential action */}
      <header className="sticky top-0 z-20 bg-black/90 backdrop-blur-md border-b border-[#1D1D21]">
        <div className="max-w-xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 whitespace-nowrap min-w-0">
            <button
              type="button"
              onClick={() => setShowMenuDrawer(true)}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-[#D4D4D8] hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" strokeWidth={1.7} />
            </button>
            <LogoMark className="w-6 h-6 shrink-0" />
            <span className="text-[15px] font-medium tracking-tight text-white truncate">
              {activeLayout === 'dial' ? 'CallScribe' : sectionTitle}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isBusySync ? (
              <button
                type="button"
                onClick={handleStopAll}
                className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg bg-[#2A1010] border border-[#5C1D1D] text-xs font-medium text-[#FCA5A5] hover:bg-[#3A1414] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>Stop</span>
              </button>
            ) : activeLayout === 'dial' || activeLayout === 'contacts' ? (
              actionCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleRunNowOneClick()}
                  className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg border border-[#222226] bg-[#0D0D0F] text-[11px] text-[#2DD4BF] hover:bg-[#141418] whitespace-nowrap shrink-0 cursor-pointer"
                  aria-label="Sync recordings"
                >
                  <RefreshCw className="w-3 h-3" strokeWidth={1.8} />
                  <span>{actionCount}</span>
                </button>
              ) : null
            ) : (
              <button
                type="button"
                onClick={() => void handleRunNowOneClick()}
                className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" strokeWidth={1.8} />
                <span>{actionCount > 0 ? `Sync (${actionCount})` : 'Sync'}</span>
              </button>
            )}
            <PWAInstallButton />
          </div>
        </div>
      </header>

      <MenuDrawer
        open={showMenuDrawer}
        activeLayout={activeLayout}
        callsCount={activeCallItems.length}
        contactsCount={savedContacts.length}
        issueCount={issueItemsCount}
        setupCompleteCount={setupCompleteCount}
        setupTotalCount={2}
        onSelect={(next) => setActiveLayout(next)}
        onClose={() => setShowMenuDrawer(false)}
      />

      {/* Main */}
      <main className="flex-1 w-full max-w-xl mx-auto px-4 pt-4 pb-24 space-y-4">

        {activeLayout === 'dial' ? (
          <DialerView
            items={items}
            contacts={savedContacts}
            ownerName={ownerName}
            onSaveContact={(name, phone) => handleSaveContact(name, phone)}
            onOpenContacts={() => setActiveLayout('contacts')}
            onOpenCallByName={() => setActiveLayout('calls')}
            onFlash={flash}
          />
        ) : activeLayout === 'contacts' ? (
          <ContactsView
            items={items}
            contacts={savedContacts}
            ownerName={ownerName}
            onSaveContact={handleSaveContact}
            onDeleteContact={handleDeleteContact}
            onOpenTranscript={(it) => setActiveTranscript(it)}
            onAskAboutContact={(name) => {
              setAskContactScope(name);
              setActiveLayout('ask');
            }}
            onFlash={flash}
          />
        ) : activeLayout === 'ask' ? (
          <AskCallsView
            items={items}
            ownerName={ownerName}
            initialContactFilter={askContactScope}
            onClearInitialContact={() => setAskContactScope('')}
            onOpenTranscript={(it) => setActiveTranscript(it)}
          />
        ) : activeLayout === 'review' ? (
          <IssuesAndSummaryView
            items={items}
            isProcessing={isProcessing}
            defaultOwnerName={ownerName}
            onChangeOwnerName={setOwnerName}
            onRetryItem={handleRetryItem}
            onAiFallback={handleAiFallback}
            onRemoveItem={(it) => void executeDeleteFromDevice(it)}
            onSaveManualTranscript={handleSaveManualTranscript}
            onApplySummaryToItem={handleApplySummaryToItem}
            onGenerateSummary={handleGenerateSummary}
            onOpenTranscript={(it) => setActiveTranscript(it)}
            fallbackBusyId={fallbackBusyId}
            focusedItemId={focusedSummaryId}
            onClearFocus={() => setFocusedSummaryId(null)}
          />
        ) : activeLayout === 'setup' ? (
          <div className="space-y-3">
            {/* 1. Source Folder — pick from Mobile Phone OR Google Drive */}
            <section
              className={`rounded-2xl border p-4 space-y-3 transition-opacity ${
                hasVerifiedFolder
                  ? 'bg-[#09090B] border-[#1A2A28] opacity-90'
                  : 'bg-[#0D0D0F] border-[#222226]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                {hasVerifiedFolder ? (
                  <CheckCircle2 className="w-4 h-4 text-[#2DD4BF] shrink-0" strokeWidth={1.8} />
                ) : (
                  <Folder className="w-4 h-4 text-[#71717A] shrink-0" strokeWidth={1.6} />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                    <span>Call Recording Folder</span>
                    {hasVerifiedFolder && (
                      <span className="text-[#2DD4BF]">· Verified</span>
                    )}
                  </div>
                  <div className="text-sm font-medium text-white truncate">
                    {activeFolderLabel || 'Not selected'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handlePickPhoneFolder()}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  <Smartphone className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
                  <span>Phone Folder</span>
                </button>
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void handleOpenDrivePicker()}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl border border-[#2C2C32] bg-black text-xs font-medium text-[#E4E4E7] hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <Cloud className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
                  <span>Drive Folder</span>
                </button>
              </div>

              <p className="text-[11px] text-[#71717A]">
                Local folders, playback & PDFs.
              </p>
            </section>

            {/* 2. Local Memory & Offline Backup */}
            <section className="rounded-2xl border bg-[#0D0D0F] border-[#222226] p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <HardDrive className="w-4 h-4 text-[#2DD4BF] shrink-0" strokeWidth={1.7} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                      <span>Local Memory</span>
                      {localStats?.persisted && (
                        <span className="inline-flex items-center gap-1 text-[#2DD4BF]">
                          <ShieldCheck className="w-3 h-3" strokeWidth={1.8} />
                          <span>Protected</span>
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-medium text-white truncate">
                      {localStats
                        ? `${formatBytes(localStats.usedBytes)} · ${items.length} calls · ${localStats.pdfCount} PDFs`
                        : `${items.length} calls stored locally`}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleExportLocalBackup}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2 rounded-xl border border-[#26262B] bg-black text-[11px] font-medium text-[#E4E4E7] hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => backupInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2 rounded-xl border border-[#26262B] bg-black text-[11px] font-medium text-[#E4E4E7] hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                  <span>Restore</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadAllZip()}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2 rounded-xl border border-[#26262B] bg-black text-[11px] font-medium text-[#E4E4E7] hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                  <span>ZIP</span>
                </button>
              </div>
            </section>

            {/* 3. Optional Google Drive Backup */}
            <section
              className={`rounded-2xl border p-4 space-y-3 transition-opacity ${
                hasVerifiedDrive
                  ? 'bg-[#09090B] border-[#1A2A28] opacity-75'
                  : 'bg-[#09090B] border-[#1E1E22]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {hasVerifiedDrive ? (
                    <CheckCircle2 className="w-4 h-4 text-[#2DD4BF] shrink-0" strokeWidth={1.8} />
                  ) : (
                    <Cloud className="w-4 h-4 text-[#71717A] shrink-0" strokeWidth={1.6} />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                      <span>Google Drive</span>
                      <span className={hasVerifiedDrive ? 'text-[#2DD4BF]' : 'text-[#52525B]'}>
                        {hasVerifiedDrive ? '· Verified' : '· Optional'}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-white truncate">
                      {isCheckingAuth && !driveEmail
                        ? 'Checking…'
                        : hasLinkedDriveAccount
                          ? driveUser?.email || driveEmail || 'Linked'
                          : 'Not linked'}
                    </div>
                  </div>
                </div>

                {!hasLinkedDriveAccount && !isCheckingAuth ? (
                  <GoogleSignInButton onClick={() => void handleConnectDrive()} disabled={isSigningIn} />
                ) : hasLinkedDriveAccount ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!hasLiveDriveToken && (
                      <button
                        type="button"
                        disabled={isSigningIn}
                        onClick={() => void handleConnectDrive()}
                        className="min-h-[30px] px-2.5 rounded-lg border border-[#14B8A6]/35 bg-[#0D211F] text-[11px] text-[#2DD4BF] cursor-pointer"
                      >
                        Reconnect
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDisconnectDrive()}
                      className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg border border-[#26262B] text-[11px] text-[#A1A1AA] hover:text-white cursor-pointer"
                    >
                      <LogOut className="w-3 h-3" strokeWidth={1.6} />
                      <span>Sign out</span>
                    </button>
                  </div>
                ) : null}
              </div>

              {hasLinkedDriveAccount && driveFolderUrl && (
                <div className="pt-2 border-t border-[#1D1D21] space-y-1.5">
                  <div className="text-[11px] text-[#71717A]">
                    Backup folder
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-black border border-[#1D1D21]">
                    <a
                      href={driveFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#2DD4BF] hover:underline truncate"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{DRIVE_DEDICATED_OUTPUT_FOLDER}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyDriveLink()}
                      className="p-1 text-[#71717A] hover:text-white cursor-pointer shrink-0"
                      aria-label="Copy Drive link"
                    >
                      {copiedDriveLink ? (
                        <Check className="w-3.5 h-3.5 text-[#2DD4BF]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* Quiet compact utility row */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  void copyTextReliable(window.location.origin).then((ok) => {
                    if (ok) {
                      setCopiedAppUrl(true);
                      window.setTimeout(() => setCopiedAppUrl(false), 1600);
                    }
                  });
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2 rounded-xl bg-[#0D0D0F] border border-[#222226] text-[11px] text-[#A1A1AA] hover:text-white cursor-pointer whitespace-nowrap"
              >
                {copiedAppUrl ? (
                  <Check className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                )}
                <span>{copiedAppUrl ? 'Copied' : 'App link'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadMinimalAndroidZip(driveSourceFolderName || 'Recordings/Call').then(() =>
                    flash('APK Project ZIP downloaded.')
                  );
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2 rounded-xl bg-[#0D0D0F] border border-[#222226] text-[11px] text-[#A1A1AA] hover:text-white cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                <span>APK (.zip)</span>
              </button>
            </div>
          </div>
        ) : (
        <>
        {thermalPausedLabel && (
          <div className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[#1A1408] border border-[#594114]">
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-[#FCD34D] shrink-0" strokeWidth={1.6} />
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#FDE68A] truncate">
                  {thermalPausedLabel}
                </div>
                <div className="text-[11px] text-[#A1A1AA]">
                  Resumes automatically when cool.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleResumeFromThermalPause}
              className="min-h-[30px] px-2.5 rounded-lg border border-[#594114] bg-[#261D0B] text-[11px] font-medium text-[#FDE68A] cursor-pointer shrink-0"
            >
              Resume
            </button>
          </div>
        )}

        {/* Compact 1-line verified status strip on Calls screen */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-[#0D0D0F] border border-[#222226]">
          <button
            type="button"
            onClick={() => setActiveLayout('setup')}
            className="flex items-center gap-3 min-w-0 text-[11px] text-[#A1A1AA] hover:text-white cursor-pointer"
          >
            <span className="inline-flex items-center gap-1 truncate">
              {hasVerifiedFolder ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
              )}
              <span className="truncate">{activeFolderLabel || 'Pick folder'}</span>
            </span>
            <span className="inline-flex items-center gap-1 shrink-0">
              {hasVerifiedDrive ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF]" />
              ) : (
                <HardDrive className="w-3.5 h-3.5 text-[#2DD4BF]" />
              )}
              <span className="text-[#71717A]">
                {hasVerifiedDrive
                  ? DRIVE_DEDICATED_OUTPUT_FOLDER
                  : localStats?.persisted
                    ? 'Local · Safe'
                    : 'Local'}
              </span>
            </span>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {needsReconnect ? (
              <button
                type="button"
                onClick={() => void handleReconnect()}
                className="min-h-[28px] px-2.5 rounded-lg border border-[#14B8A6]/35 bg-[#0D211F] text-[11px] font-medium text-[#2DD4BF] cursor-pointer"
              >
                Resume
              </button>
            ) : !activeFolderLabel ? (
              <button
                type="button"
                onClick={() => void handlePickPhoneFolder()}
                className="inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-[11px] font-medium cursor-pointer"
              >
                <Smartphone className="w-3 h-3" strokeWidth={1.8} />
                <span>Phone Folder</span>
              </button>
            ) : driveSourceFolderId && !hasLiveDriveToken ? (
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleConnectDrive()}
                className="min-h-[28px] px-2.5 rounded-lg border border-[#14B8A6]/35 bg-[#0D211F] text-[11px] font-medium text-[#2DD4BF] cursor-pointer"
              >
                Resume
              </button>
            ) : (hasVerifiedDriveFolder && hasLiveDriveToken) || isWatching ? (
              <span className="inline-flex items-center gap-1.5 px-2 text-[11px] text-[#2DD4BF]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2DD4BF] animate-pulse" />
                <span>Auto</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void handlePickPhoneFolder()}
                className="min-h-[28px] px-2.5 rounded-lg border border-[#26262B] text-[11px] text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                Change
              </button>
            )}
          </div>
        </div>

        {/* Forwarded Issues Quick Link */}
        {issueItemsCount > 0 && (
          <button
            type="button"
            onClick={() => setActiveLayout('review')}
            className="w-full flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-[#161009] border border-[#4A3615] text-left hover:bg-[#1E160C] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 text-xs text-[#FDE68A] truncate">
              <AlertTriangle className="w-3.5 h-3.5 text-[#FCD34D] shrink-0" strokeWidth={1.6} />
              <span>{issueItemsCount} in Summary</span>
            </span>
            <span className="text-[11px] text-[#2DD4BF] shrink-0">Open →</span>
          </button>
        )}

        <CallsFolderView
          items={items}
          deviceEntries={deviceEntries}
          hasLiveLocalHandle={hasActiveWatchHandle()}
          localFolderWritable={localFolderWritable}
          activeFolderLabel={activeFolderLabel}
          driveSourceFolderId={driveSourceFolderId}
          hasLiveDriveToken={hasLiveDriveToken}
          isScanningFolder={isScanningFolder}
          isBusySync={isBusySync}
          ownerName={ownerName}
          openRowMenuId={openRowMenuId}
          onToggleRowMenu={setOpenRowMenuId}
          onOpenTranscript={(item) => setActiveTranscript(item)}
          onSummarizeItem={(item) => {
            setFocusedSummaryId(item.id);
            setActiveLayout('review');
          }}
          onRetryItem={(item) => void handleRetryItem(item)}
          onRetryAllFailed={() => void handleRetryAllFailed()}
          onUploadItemToDrive={(item) => void handleUploadSingleItemToDrive(item)}
          onSyncContactFolder={(folderItems, contactName) =>
            void handleSyncContactFolder(folderItems, contactName)
          }
          onDownloadPdf={(item) => void handleDownloadPdf(item)}
          onDownloadAllZip={() => void handleDownloadAllZip()}
          onToggleStar={handleToggleStar}
          onConfirmDeleteLocal={(item) => setConfirmDeleteLocal(item)}
          onDeleteRawDeviceFile={(entry) => void handleDeleteRawDeviceFile(entry)}
          onStopAll={handleStopAll}
          onScanFolderNow={() => void handleScanFolderNow()}
          onPickPhoneFolder={() => void handlePickPhoneFolder()}
          onOpenDrivePicker={() => void handleOpenDrivePicker()}
          onRenameContact={handleRenameContact}
          onAskAboutContact={(contactName) => {
            setAskContactScope(contactName);
            setActiveLayout('ask');
          }}
          onOpenReview={() => setActiveLayout('review')}
          onFlash={flash}
        />
        </>
        )}
      </main>

      {/* Delete from device confirmation dialog (keeps Google Drive safe) */}
      {confirmDeleteLocal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4"
          onClick={() => setConfirmDeleteLocal(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#0D0D0F] border border-[#26262B] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h3 className="text-sm font-medium text-white">Delete from device?</h3>
              <p className="text-xs leading-relaxed text-[#A1A1AA]">
                {confirmDeleteLocal.driveSynced ? (
                  <>
                    This removes <span className="font-mono text-white">{confirmDeleteLocal.baseName}</span> from your device. Both the audio and PDF remain saved in Google Drive.
                  </>
                ) : (
                  <>
                    This recording is not synced to Google Drive yet. Deleting it will remove it from your device permanently.
                  </>
                )}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteLocal(null)}
                className="min-h-[36px] px-3.5 rounded-lg border border-[#2C2C32] bg-[#141418] text-xs font-medium text-[#D4D4D8] hover:bg-[#1E1E24] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeDeleteFromDevice(confirmDeleteLocal)}
                className="min-h-[36px] px-3.5 rounded-lg bg-[#7F1D1D] text-white text-xs font-medium hover:bg-[#991B1B] cursor-pointer"
              >
                Delete from device
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Finalized pure-black in-app transcript viewer & editor */}
      {activeTranscript && (() => {
        const doneOrdered = items
          .filter((it) => it.status === 'done')
          .sort((a, b) => b.lastModified - a.lastModified);
        const curIdx = doneOrdered.findIndex((it) => it.id === activeTranscript.id);
        const prevItem = curIdx > 0 ? doneOrdered[curIdx - 1] : null;
        const nextItem =
          curIdx >= 0 && curIdx < doneOrdered.length - 1 ? doneOrdered[curIdx + 1] : null;

        return (
          <TranscriptViewerModal
            item={activeTranscript}
            audioUrl={activeAudioUrl}
            ownerName={ownerName}
            otherName={viewerOtherName}
            isRelabeling={isRelabeling}
            canGoPrev={Boolean(prevItem)}
            canGoNext={Boolean(nextItem)}
            onPrev={() => {
              if (prevItem) setActiveTranscript(prevItem);
            }}
            onNext={() => {
              if (nextItem) setActiveTranscript(nextItem);
            }}
            onClose={() => setActiveTranscript(null)}
            onChangeOwnerName={setOwnerName}
            onChangeOtherName={setViewerOtherName}
            onRelabelSpeakers={() =>
              void handleRelabelSpeakers(activeTranscript, ownerName, viewerOtherName)
            }
            onToggleStar={() => handleToggleStar(activeTranscript)}
            onSaveEditedTranscript={(txt) =>
              handleSaveEditedTranscript(activeTranscript, txt)
            }
            onOpenSummary={() => {
              const id = activeTranscript.id;
              setActiveTranscript(null);
              setFocusedSummaryId(id);
              setActiveLayout('review');
            }}
            onDownloadAudio={() => void handleDownloadAudio(activeTranscript)}
            onDownloadPdf={() => void handleDownloadPdf(activeTranscript)}
            onRequestDeleteLocal={() => setConfirmDeleteLocal(activeTranscript)}
            onFlash={flash}
          />
        );
      })()}

      <DriveFolderPickerModal
        open={showDrivePicker}
        accessToken={drivePickerToken || getAccessToken()}
        selectedFolderId={driveSourceFolderId}
        onSelect={(folder) => void handleSelectDriveFolder(folder)}
        onAuthExpired={handleDriveAuthExpired}
        onClose={() => setShowDrivePicker(false)}
      />

      {/* Phone-style bottom navigation bar */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 inset-x-0 z-30 bg-black/95 backdrop-blur-md border-t border-[#1A1A1E]"
      >
        <div className="max-w-xl mx-auto grid grid-cols-4 h-[60px]">
          {(
            [
              { id: 'dial', label: 'Keypad', icon: Phone },
              { id: 'contacts', label: 'Contacts', icon: Users },
              { id: 'calls', label: 'Recordings', icon: FileAudio },
              { id: 'ask', label: 'Ask', icon: MessageSquareText },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeLayout === tab.id;
            const showDot = tab.id === 'calls' && issueItemsCount > 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveLayout(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors cursor-pointer ${
                  active ? 'text-[#2DD4BF]' : 'text-[#71717A] hover:text-[#D4D4D8]'
                }`}
              >
                <span className="relative">
                  <Icon className="w-5 h-5" strokeWidth={active ? 2 : 1.6} />
                  {showDot && (
                    <span className="absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full bg-[#FCD34D]" />
                  )}
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Brief dark notice */}
      {notice && (
        <div
          role="status"
          className={`fixed bottom-[72px] left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-xs font-medium border max-w-[92vw] truncate ${
            notice.isError
              ? 'bg-[#2A1010] border-[#5C1D1D] text-[#FCA5A5]'
              : 'bg-[#141418] border-[#2C2C32] text-white'
          }`}
        >
          {notice.text}
        </div>
      )}
    </div>
  );
}
