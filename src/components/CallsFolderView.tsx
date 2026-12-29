import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Loader2,
  MessageSquareText,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Smartphone,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { CallRecordingItem, DeviceFolderEntry } from '../types';
import { getFileBlobFromWatchedFolder } from '../lib/fileSystem';
import {
  buildCallerFolderName,
  copyTextReliable,
  formatBytes,
  formatDateShort,
  formatSpeakerTurnsForCopy,
  openExternalLink,
} from '../lib/format';

export interface ContactFolderGroup {
  key: string;
  displayName: string;
  items: CallRecordingItem[];
  doneCount: number;
  syncedCount: number;
  pendingCount: number;
  processingCount: number;
  issueCount: number;
  totalDurationSec: number;
  latestTs: number;
  driveFolderUrl?: string;
}

type CallsSubView = 'folders' | 'done' | 'active' | 'failed' | 'device';

interface CallsFolderViewProps {
  items: CallRecordingItem[];
  deviceEntries: DeviceFolderEntry[];
  hasLiveLocalHandle: boolean;
  localFolderWritable: boolean;
  activeFolderLabel: string;
  driveSourceFolderId: string;
  hasLiveDriveToken: boolean;
  isScanningFolder: boolean;
  isBusySync: boolean;
  ownerName: string;
  openRowMenuId: string | null;
  onToggleRowMenu: (id: string | null) => void;
  onOpenTranscript: (item: CallRecordingItem) => void;
  onSummarizeItem: (item: CallRecordingItem) => void;
  onRetryItem: (item: CallRecordingItem) => void;
  onRetryAllFailed?: () => void;
  onUploadItemToDrive: (item: CallRecordingItem) => void;
  onSyncContactFolder: (items: CallRecordingItem[], contactName: string) => void;
  onDownloadPdf: (item: CallRecordingItem) => void;
  onDownloadAllZip: () => void;
  onToggleStar: (item: CallRecordingItem) => void;
  onConfirmDeleteLocal: (item: CallRecordingItem) => void;
  onDeleteRawDeviceFile: (entry: DeviceFolderEntry) => void;
  onStopAll: () => void;
  onScanFolderNow: () => void;
  onPickPhoneFolder: () => void;
  onOpenDrivePicker: () => void;
  onRenameContact: (oldKey: string, itemsToRename: CallRecordingItem[], newName: string) => void;
  onAskAboutContact: (contactName: string) => void;
  onOpenReview: () => void;
  onFlash: (msg: string, isError?: boolean) => void;
}

export function normalizeContactGroupKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+]+/gu, '')
    .trim() || 'call';
}

function formatTotalDuration(totalSec: number): string {
  if (!totalSec || totalSec <= 0) return '';
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  if (mins > 0) return `${mins}m`;
  return `${secs}s`;
}

export const CallsFolderView: React.FC<CallsFolderViewProps> = ({
  items,
  deviceEntries,
  hasLiveLocalHandle,
  localFolderWritable,
  activeFolderLabel,
  driveSourceFolderId,
  hasLiveDriveToken,
  isScanningFolder,
  isBusySync,
  ownerName,
  openRowMenuId,
  onToggleRowMenu,
  onOpenTranscript,
  onSummarizeItem,
  onRetryItem,
  onRetryAllFailed,
  onUploadItemToDrive,
  onSyncContactFolder,
  onDownloadPdf,
  onDownloadAllZip,
  onToggleStar,
  onConfirmDeleteLocal,
  onDeleteRawDeviceFile,
  onStopAll,
  onScanFolderNow,
  onPickPhoneFolder,
  onOpenDrivePicker,
  onRenameContact,
  onAskAboutContact,
  onOpenReview,
  onFlash,
}) => {
  const [subView, setSubView] = useState<CallsSubView>('folders');
  const [selectedFolderKey, setSelectedFolderKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [copiedFolderHistory, setCopiedFolderHistory] = useState(false);
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [inlinePlayingKey, setInlinePlayingKey] = useState<string | null>(null);
  const [inlineAudioUrl, setInlineAudioUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (inlineAudioUrl) URL.revokeObjectURL(inlineAudioUrl);
    };
  }, [inlineAudioUrl]);

  const handleTogglePlayDeviceFile = async (entry: DeviceFolderEntry) => {
    if (inlinePlayingKey === entry.relativePath) {
      if (inlineAudioUrl) URL.revokeObjectURL(inlineAudioUrl);
      setInlinePlayingKey(null);
      setInlineAudioUrl(null);
      return;
    }
    const blob = await getFileBlobFromWatchedFolder(entry.relativePath);
    if (!blob || blob.size === 0) {
      onFlash('Could not read audio file from folder.', true);
      return;
    }
    if (inlineAudioUrl) URL.revokeObjectURL(inlineAudioUrl);
    setInlinePlayingKey(entry.relativePath);
    setInlineAudioUrl(URL.createObjectURL(blob));
  };

  const contactNameOf = (item: CallRecordingItem) =>
    buildCallerFolderName(
      item.originalName,
      item.result?.otherSpeaker || item.otherSpeaker,
      item.result?.ownerSpeaker || item.ownerSpeaker || ownerName,
      item.baseName
    );

  // Build dedicated per-person folders (every person/number appears once!)
  const folders = useMemo<ContactFolderGroup[]>(() => {
    const map = new Map<string, ContactFolderGroup>();
    for (const item of items) {
      const displayName = contactNameOf(item);
      const key = normalizeContactGroupKey(displayName);
      let grp = map.get(key);
      if (!grp) {
        grp = {
          key,
          displayName,
          items: [],
          doneCount: 0,
          syncedCount: 0,
          pendingCount: 0,
          processingCount: 0,
          issueCount: 0,
          totalDurationSec: 0,
          latestTs: 0,
          driveFolderUrl: undefined,
        };
        map.set(key, grp);
      }
      // Prefer a real name over plain base name if multiple items merge
      if (
        grp.displayName === item.baseName &&
        displayName !== item.baseName
      ) {
        grp.displayName = displayName;
      }
      grp.items.push(item);
      if (item.status === 'done') grp.doneCount++;
      if (item.driveSynced && !item.drivePdfNeedsUpdate) grp.syncedCount++;
      if (item.status === 'pending') grp.pendingCount++;
      if (item.status === 'processing') grp.processingCount++;
      if (item.status === 'error' || item.status === 'no_recording' || item.status === 'stopped') {
        grp.issueCount++;
      }
      if (item.durationSec) grp.totalDurationSec += item.durationSec;
      if (item.lastModified > grp.latestTs) grp.latestTs = item.lastModified;
      if (item.driveFolderUrl && !grp.driveFolderUrl) {
        grp.driveFolderUrl = item.driveFolderUrl;
      }
    }

    const sorted = Array.from(map.values());
    for (const g of sorted) {
      g.items.sort((a, b) => b.lastModified - a.lastModified);
    }
    return sorted.sort((a, b) => b.latestTs - a.latestTs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, ownerName]);

  const selectedFolder = useMemo(
    () => (selectedFolderKey ? folders.find((f) => f.key === selectedFolderKey) || null : null),
    [folders, selectedFolderKey]
  );

  const q = searchQuery.trim().toLowerCase();
  const starredCount = useMemo(() => items.filter((i) => i.starred).length, [items]);

  const filteredFolders = useMemo(() => {
    return folders.filter((f) => {
      if (onlyStarred && !f.items.some((it) => it.starred)) return false;
      if (!q) return true;
      if (f.displayName.toLowerCase().includes(q)) return true;
      return f.items.some(
        (it) =>
          it.baseName.toLowerCase().includes(q) ||
          it.originalName.toLowerCase().includes(q) ||
          (it.result?.headline || '').toLowerCase().includes(q) ||
          (it.result?.summary || '').toLowerCase().includes(q) ||
          (it.result?.transcript || '').toLowerCase().includes(q)
      );
    });
  }, [folders, onlyStarred, q]);

  const activeItems = useMemo(
    () =>
      items
        .filter((i) => i.status === 'pending' || i.status === 'processing' || i.status === 'done')
        .sort((a, b) => b.lastModified - a.lastModified),
    [items]
  );

  const doneItems = useMemo(
    () =>
      items
        .filter((i) => i.status === 'done')
        .sort((a, b) => b.lastModified - a.lastModified),
    [items]
  );

  const processingItems = useMemo(
    () =>
      items
        .filter((i) => i.status === 'processing' || i.status === 'pending')
        .sort((a, b) => {
          if (a.status === 'processing' && b.status !== 'processing') return -1;
          if (b.status === 'processing' && a.status !== 'processing') return 1;
          return b.lastModified - a.lastModified;
        }),
    [items]
  );

  const failedItems = useMemo(
    () =>
      items
        .filter((i) => i.status === 'error' || i.status === 'stopped' || i.status === 'no_recording')
        .sort((a, b) => b.lastModified - a.lastModified),
    [items]
  );

  const matchesSearch = (it: CallRecordingItem) => {
    if (onlyStarred && !it.starred) return false;
    if (!q) return true;
    return (
      contactNameOf(it).toLowerCase().includes(q) ||
      it.baseName.toLowerCase().includes(q) ||
      it.originalName.toLowerCase().includes(q) ||
      (it.result?.headline || '').toLowerCase().includes(q) ||
      (it.result?.summary || '').toLowerCase().includes(q) ||
      (it.result?.transcript || '').toLowerCase().includes(q)
    );
  };

  const filteredDoneItems = useMemo(
    () => doneItems.filter(matchesSearch),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doneItems, onlyStarred, q, ownerName]
  );

  const filteredProcessingItems = useMemo(
    () => processingItems.filter(matchesSearch),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [processingItems, onlyStarred, q, ownerName]
  );

  const filteredFailedItems = useMemo(
    () => failedItems.filter(matchesSearch),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [failedItems, onlyStarred, q, ownerName]
  );

  const localCompletedCount = doneItems.filter((i) => !i.localDeleted).length;

  // Match raw files in the picked device folder against tracked items so users clearly see
  // what is on device vs queued vs transcribing vs uploaded to Drive
  const itemBySourceOrName = useMemo(() => {
    const map = new Map<string, CallRecordingItem>();
    for (const it of items) {
      map.set(it.originalName, it);
      map.set(it.fileName, it);
    }
    return map;
  }, [items]);

  // Device rows: live directory entries + any tracked local item not yet synced (or still pending)
  const deviceStats = useMemo(() => {
    let onDevicePending = 0;
    let readyNotUploaded = 0;
    let synced = 0;
    let issues = 0;
    for (const it of items) {
      if (it.status === 'pending' || it.status === 'processing') onDevicePending++;
      else if (it.status === 'done' && !it.localDeleted && (!it.driveSynced || it.drivePdfNeedsUpdate)) {
        readyNotUploaded++;
      } else if (it.status === 'done' && it.driveSynced) {
        synced++;
      } else if (it.status === 'error' || it.status === 'no_recording' || it.status === 'stopped') {
        issues++;
      }
    }
    const untrackedRaw = deviceEntries.filter((e) => !itemBySourceOrName.has(e.name)).length;
    onDevicePending += untrackedRaw;
    return {
      totalOnDevice: Math.max(deviceEntries.length, items.filter((i) => !i.localDeleted).length),
      onDevicePending,
      readyNotUploaded,
      synced,
      issues,
    };
  }, [deviceEntries, itemBySourceOrName, items]);

  const renderCallRow = (item: CallRecordingItem, showContact = false) => {
    const contact = showContact ? contactNameOf(item) : '';
    const isIssue =
      item.status === 'error' || item.status === 'no_recording' || item.status === 'stopped';
    const isNeedsUpload =
      item.status === 'done' &&
      !item.localDeleted &&
      (!item.driveSynced || Boolean(item.drivePdfNeedsUpdate));

    return (
      <div
        key={item.id}
        onClick={() => {
          if (item.status === 'done') onOpenTranscript(item);
          else if (isIssue) onOpenReview();
        }}
        className={`relative px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
          item.status === 'done' || isIssue ? 'hover:bg-[#141418] cursor-pointer' : ''
        }`}
      >
        <div className="min-w-0 space-y-0.5 flex-1">
          <div className="flex items-center gap-2 text-xs text-[#F4F4F5] min-w-0">
            <FileText
              className={`w-3.5 h-3.5 shrink-0 ${
                item.status === 'done'
                  ? item.driveSynced
                    ? 'text-[#2DD4BF]'
                    : 'text-[#FCD34D]'
                  : isIssue
                    ? 'text-[#FCA5A5]'
                    : 'text-[#71717A]'
              }`}
              strokeWidth={1.6}
            />
            <span className="truncate font-mono">{item.baseName}</span>
            {item.starred && (
              <Star className="w-3 h-3 text-[#FCD34D] shrink-0" fill="currentColor" strokeWidth={1.6} />
            )}
          </div>

          {item.result?.headline && (
            <div className="text-[11px] text-[#A1A1AA] truncate pl-5">
              {item.result.headline}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#71717A] pl-5">
            {showContact && contact && (
              <>
                <span className="text-[#D4D4D8] truncate max-w-[140px]">{contact}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="tabular-nums">{formatDateShort(item.lastModified)}</span>
            {item.durationSec ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{formatTotalDuration(item.durationSec)}</span>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            {item.status === 'processing' && (
              <span className="text-[#2DD4BF]">{item.progressText || 'Transcribing…'}</span>
            )}
            {item.status === 'pending' && (
              <span className="text-[#FCD34D]">
                {item.progressText || 'On device · queued'}
              </span>
            )}
            {isIssue && (
              <span className="text-[#FCA5A5]">
                {item.status === 'no_recording'
                  ? 'No speech'
                  : item.status === 'stopped'
                    ? 'Stopped'
                    : 'Needs retry'}
              </span>
            )}
            {item.status === 'done' && (
              <>
                {item.driveSynced && !item.drivePdfNeedsUpdate ? (
                  <span className="inline-flex items-center gap-1 text-[#2DD4BF]">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>{item.localDeleted ? 'Drive only' : 'Synced'}</span>
                  </span>
                ) : (
                  <span className="text-[#FCD34D]">
                    {item.drivePdfNeedsUpdate ? 'PDF update pending' : 'Not uploaded yet'}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        <div
          className="flex items-center gap-1 shrink-0 relative"
          onClick={(e) => e.stopPropagation()}
        >
          {item.status === 'processing' && (
            <Loader2 className="w-4 h-4 text-[#2DD4BF] animate-spin mr-1" />
          )}
          <button
            type="button"
            onClick={() => onToggleRowMenu(openRowMenuId === item.id ? null : item.id)}
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="More options"
          >
            <MoreVertical className="w-4 h-4" strokeWidth={1.7} />
          </button>

          {openRowMenuId === item.id && (
            <div className="absolute right-0 top-9 z-30 w-44 rounded-xl bg-[#111114] border border-[#2C2C32] shadow-2xl p-1 text-xs">
              {item.status === 'processing' && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleRowMenu(null);
                    onStopAll();
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left text-[#FCA5A5] hover:bg-[#2A1010] cursor-pointer"
                >
                  Stop
                </button>
              )}
              {(item.status === 'pending' || isIssue) && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleRowMenu(null);
                    onRetryItem(item);
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left text-[#2DD4BF] hover:bg-[#0D211F] cursor-pointer"
                >
                  {item.status === 'pending' ? 'Transcribe now' : 'Retry'}
                </button>
              )}
              {item.status === 'done' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleRowMenu(null);
                      onOpenTranscript(item);
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-white hover:bg-white/10 cursor-pointer"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleRowMenu(null);
                      onToggleStar(item);
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-[#FCD34D] hover:bg-[#261D0B] cursor-pointer"
                  >
                    {item.starred ? 'Unstar' : 'Star important'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleRowMenu(null);
                      onSummarizeItem(item);
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-[#2DD4BF] hover:bg-[#0D211F] cursor-pointer"
                  >
                    Summarize
                  </button>
                  {isNeedsUpload && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleRowMenu(null);
                        onUploadItemToDrive(item);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-[#FCD34D] hover:bg-[#261D0B] cursor-pointer"
                    >
                      Upload to Drive
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onToggleRowMenu(null);
                      onDownloadPdf(item);
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-[#D4D4D8] hover:bg-white/10 cursor-pointer"
                  >
                    {item.localDeleted ? 'Open PDF' : 'Download PDF'}
                  </button>
                </>
              )}
              {item.driveFolderUrl && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleRowMenu(null);
                    openExternalLink(item.driveFolderUrl!);
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left text-[#D4D4D8] hover:bg-white/10 cursor-pointer"
                >
                  Open Drive folder
                </button>
              )}
              {!item.localDeleted && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleRowMenu(null);
                    onConfirmDeleteLocal(item);
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left text-[#FCA5A5] hover:bg-[#2A1010] cursor-pointer"
                >
                  Delete local
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  // Dedicated Contact Folder detail view (all history for one person in one place!)
  if (selectedFolder) {
    const unsyncedInFolder = selectedFolder.items.filter(
      (it) =>
        it.status === 'done' &&
        !it.localDeleted &&
        (!it.driveSynced || Boolean(it.drivePdfNeedsUpdate))
    );
    const durLabel = formatTotalDuration(selectedFolder.totalDurationSec);

    const handleCopyFolderHistory = async () => {
      const lines: string[] = [
        `${selectedFolder.displayName} — ${selectedFolder.items.length} call(s)`,
        '',
      ];
      for (const it of selectedFolder.items) {
        lines.push(`${it.result?.headline || it.baseName} · ${formatDateShort(it.lastModified)}`);
        if (it.result?.summary) lines.push(`Summary: ${it.result.summary}`);
        if (it.result?.transcript) {
          lines.push(formatSpeakerTurnsForCopy(it.result.transcript, ownerName));
        }
        lines.push('');
        lines.push('---');
        lines.push('');
      }
      const ok = await copyTextReliable(lines.join('\n').trim());
      if (ok) {
        setCopiedFolderHistory(true);
        window.setTimeout(() => setCopiedFolderHistory(false), 1800);
      } else {
        onFlash('Could not copy history.', true);
      }
    };

    return (
      <section className="space-y-3">
        <div className="rounded-2xl bg-[#0D0D0F] border border-[#222226] p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedFolderKey(null);
                  setEditingName(false);
                }}
                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/10 cursor-pointer shrink-0 -ml-1"
                aria-label="Back to folders"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.8} />
              </button>

              <div className="min-w-0 flex-1">
                {editingName ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = draftName.trim();
                      if (trimmed && trimmed !== selectedFolder.displayName) {
                        onRenameContact(selectedFolder.key, selectedFolder.items, trimmed);
                        setSelectedFolderKey(normalizeContactGroupKey(trimmed));
                      }
                      setEditingName(false);
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder="Person name or number"
                      className="flex-1 min-w-0 min-h-[32px] px-2.5 rounded-lg bg-black border border-[#14B8A6] text-xs text-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg bg-[#0F766E] text-white cursor-pointer shrink-0"
                      aria-label="Save name"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingName(false)}
                      className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg border border-[#26262B] text-[#A1A1AA] cursor-pointer shrink-0"
                      aria-label="Cancel rename"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <FolderOpen className="w-4 h-4 text-[#2DD4BF] shrink-0" strokeWidth={1.7} />
                    <h2 className="text-sm font-medium text-white truncate">
                      {selectedFolder.displayName}
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftName(selectedFolder.displayName);
                        setEditingName(true);
                      }}
                      className="p-1 rounded-md text-[#71717A] hover:text-[#2DD4BF] hover:bg-white/5 cursor-pointer shrink-0"
                      aria-label="Rename contact folder"
                    >
                      <Pencil className="w-3 h-3" strokeWidth={1.6} />
                    </button>
                  </div>
                )}

                <div className="text-[11px] text-[#71717A] mt-0.5 tabular-nums">
                  {selectedFolder.items.length} call{selectedFolder.items.length === 1 ? '' : 's'}
                  {durLabel ? ` · ${durLabel}` : ''}
                  {` · ${selectedFolder.syncedCount}/${selectedFolder.doneCount || selectedFolder.items.length} Drive`}
                  {selectedFolder.pendingCount > 0 ? ` · ${selectedFolder.pendingCount} queued` : ''}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#1D1D21]">
            <button
              type="button"
              onClick={() => onAskAboutContact(selectedFolder.displayName)}
              className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg bg-[#0D211F] border border-[#14B8A6]/35 text-[11px] font-medium text-[#2DD4BF] hover:bg-[#133330] cursor-pointer"
            >
              <MessageSquareText className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>Ask AI</span>
            </button>

            {unsyncedInFolder.length > 0 && (
              <button
                type="button"
                disabled={isBusySync}
                onClick={() =>
                  onSyncContactFolder(unsyncedInFolder, selectedFolder.displayName)
                }
                className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-45 text-[11px] font-medium text-white cursor-pointer"
              >
                <CloudUpload className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span>Sync ({unsyncedInFolder.length})</span>
              </button>
            )}

            {selectedFolder.driveFolderUrl && (
              <button
                type="button"
                onClick={() => openExternalLink(selectedFolder.driveFolderUrl!)}
                className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg border border-[#26262B] bg-black text-[11px] text-[#D4D4D8] hover:text-white cursor-pointer"
              >
                <ExternalLink className="w-3 h-3 text-[#2DD4BF]" strokeWidth={1.6} />
                <span>Drive</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleCopyFolderHistory()}
              className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg border border-[#26262B] bg-black text-[11px] text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              {copiedFolderHistory ? (
                <Check className="w-3 h-3 text-[#2DD4BF]" />
              ) : (
                <Copy className="w-3 h-3" strokeWidth={1.6} />
              )}
              <span>{copiedFolderHistory ? 'Copied' : 'Copy all'}</span>
            </button>
          </div>
        </div>

        <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl divide-y divide-[#1D1D21]">
          {selectedFolder.items.map((item) => renderCallRow(item, false))}
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-3">
      {/* Compact section switcher: Folders | Done | Active | Failed | Device */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
        <div className="inline-flex items-center p-0.5 rounded-xl bg-[#0D0D0F] border border-[#222226] shrink-0">
          {(
            [
              { id: 'folders', label: 'Folders', count: folders.length, tone: 'teal' },
              { id: 'done', label: 'Done', count: doneItems.length, tone: 'teal' },
              { id: 'active', label: 'Active', count: processingItems.length, tone: 'amber' },
              { id: 'failed', label: 'Failed', count: failedItems.length, tone: 'red' },
              { id: 'device', label: 'Device', count: deviceStats.onDevicePending + deviceStats.readyNotUploaded, tone: 'amber' },
            ] as const
          ).map((tab) => {
            const active = subView === tab.id;
            const countColor = active
              ? tab.tone === 'red'
                ? 'text-[#FCA5A5]'
                : tab.tone === 'amber'
                  ? 'text-[#FCD34D]'
                  : 'text-[#2DD4BF]'
              : tab.tone === 'red' && tab.count > 0
                ? 'text-[#FCA5A5]'
                : tab.tone === 'amber' && tab.count > 0
                  ? 'text-[#FCD34D]'
                  : 'text-[#52525B]';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubView(tab.id)}
                className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                  active
                    ? 'bg-[#17171B] text-white'
                    : 'text-[#71717A] hover:text-[#D4D4D8]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className={`font-mono text-[10px] tabular-nums ${countColor}`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {subView === 'device' ? (
            <button
              type="button"
              disabled={isScanningFolder}
              onClick={onScanFolderNow}
              className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg border border-[#26262B] bg-[#0D0D0F] text-[11px] text-[#D4D4D8] hover:text-white cursor-pointer"
            >
              <RefreshCw
                className={`w-3 h-3 ${isScanningFolder ? 'animate-spin text-[#2DD4BF]' : ''}`}
                strokeWidth={1.7}
              />
              <span>Scan</span>
            </button>
          ) : (
            localCompletedCount > 0 && (
              <button
                type="button"
                onClick={onDownloadAllZip}
                className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg border border-[#26262B] bg-[#0D0D0F] text-[11px] text-[#A1A1AA] hover:text-[#2DD4BF] cursor-pointer"
              >
                <Download className="w-3 h-3" strokeWidth={1.6} />
                <span>ZIP</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Search bar + Starred filter for Folders / All views */}
      {subView !== 'device' && items.length > 0 && (
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              className="w-3.5 h-3.5 text-[#52525B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.7}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search calls…"
              className="w-full min-h-[36px] pl-9 pr-8 rounded-xl bg-[#0D0D0F] border border-[#222226] text-xs text-white placeholder-[#52525B] focus:outline-none focus:border-[#14B8A6]/60"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#71717A] hover:text-white cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {starredCount > 0 && (
            <button
              type="button"
              onClick={() => setOnlyStarred((prev) => !prev)}
              className={`min-h-[36px] px-2.5 rounded-xl border inline-flex items-center gap-1 text-xs cursor-pointer shrink-0 ${
                onlyStarred
                  ? 'bg-[#261D0B] border-[#594114] text-[#FCD34D]'
                  : 'bg-[#0D0D0F] border-[#222226] text-[#71717A] hover:text-[#FCD34D]'
              }`}
              aria-label="Filter starred calls"
            >
              <Star className="w-3.5 h-3.5" fill={onlyStarred ? 'currentColor' : 'none'} strokeWidth={1.7} />
              <span className="font-mono text-[11px] tabular-nums">{starredCount}</span>
            </button>
          )}
        </div>
      )}

      {/* VIEW 1: Dedicated Per-Person Folders */}
      {subView === 'folders' && (
        <>
          {folders.length === 0 ? (
            <div className="py-14 flex flex-col items-center justify-center gap-3 text-center">
              <FileAudio className="w-7 h-7 text-[#3F3F46]" strokeWidth={1.4} />
              <p className="text-xs text-[#71717A] max-w-[240px]">
                Pick a folder to load recordings.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onPickPhoneFolder}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg bg-[#0F766E] text-white text-xs font-medium cursor-pointer"
                >
                  <Smartphone className="w-3.5 h-3.5" strokeWidth={1.8} />
                  <span>Phone Folder</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenDrivePicker}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg border border-[#2C2C32] bg-[#141418] text-xs text-[#D4D4D8] cursor-pointer"
                >
                  <Cloud className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>Drive Folder</span>
                </button>
              </div>
            </div>
          ) : filteredFolders.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#71717A]">
              No matching person or call found.
            </div>
          ) : (
            <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl divide-y divide-[#1D1D21]">
              {filteredFolders.map((folder) => {
                const durLabel = formatTotalDuration(folder.totalDurationSec);
                const allSynced =
                  folder.doneCount > 0 &&
                  folder.syncedCount === folder.doneCount &&
                  folder.pendingCount === 0 &&
                  folder.processingCount === 0;
                const latestSnippet = folder.items[0]?.result?.headline;

                return (
                  <button
                    key={folder.key}
                    type="button"
                    onClick={() => setSelectedFolderKey(folder.key)}
                    className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#141418] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                          allSynced
                            ? 'bg-[#0D211F] border-[#14B8A6]/30 text-[#2DD4BF]'
                            : folder.pendingCount > 0 || folder.processingCount > 0
                              ? 'bg-[#1A1408] border-[#594114] text-[#FCD34D]'
                              : 'bg-[#141418] border-[#26262B] text-[#A1A1AA]'
                        }`}
                      >
                        <Folder className="w-4 h-4" strokeWidth={1.7} />
                      </div>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[13px] font-medium text-white truncate">
                            {folder.displayName}
                          </span>
                          {allSynced && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                          )}
                          {folder.issueCount > 0 && (
                            <AlertTriangle className="w-3.5 h-3.5 text-[#FCA5A5] shrink-0" />
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#71717A] tabular-nums">
                          <span>
                            {folder.items.length} call{folder.items.length === 1 ? '' : 's'}
                          </span>
                          {durLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{durLabel}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              allSynced
                                ? 'text-[#2DD4BF]'
                                : folder.pendingCount > 0 || folder.processingCount > 0
                                  ? 'text-[#FCD34D]'
                                  : 'text-[#A1A1AA]'
                            }
                          >
                            {folder.processingCount > 0
                              ? 'Transcribing…'
                              : folder.pendingCount > 0
                                ? `${folder.pendingCount} on device`
                                : `${folder.syncedCount}/${folder.doneCount || folder.items.length} Drive`}
                          </span>
                        </div>

                        {latestSnippet && (
                          <div className="text-[11px] text-[#52525B] truncate">
                            {latestSnippet}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="text-[10px] text-[#52525B] tabular-nums">
                        {formatDateShort(folder.latestTs)}
                      </span>
                      <ChevronRight className="w-4 h-4 text-[#3F3F46]" strokeWidth={1.7} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* VIEW 2: Transcribed (Done) */}
      {subView === 'done' && (
        <>
          {filteredDoneItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#71717A]">
              No transcribed calls yet.
            </div>
          ) : (
            <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl divide-y divide-[#1D1D21]">
              {filteredDoneItems.map((item) => renderCallRow(item, true))}
            </div>
          )}
        </>
      )}

      {/* VIEW 3: Processing / Queued (Active) */}
      {subView === 'active' && (
        <>
          {filteredProcessingItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#71717A]">
              Nothing processing right now.
            </div>
          ) : (
            <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl divide-y divide-[#1D1D21]">
              {filteredProcessingItems.map((item) => renderCallRow(item, true))}
            </div>
          )}
        </>
      )}

      {/* VIEW 4: Failed / Stopped / No Speech */}
      {subView === 'failed' && (
        <div className="space-y-2.5">
          {failedItems.length > 0 && onRetryAllFailed && (
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="text-[11px] text-[#71717A]">
                {failedItems.length} need retry
              </span>
              <button
                type="button"
                onClick={onRetryAllFailed}
                className="inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-[11px] font-medium cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" strokeWidth={1.8} />
                <span>Retry All</span>
              </button>
            </div>
          )}
          {filteredFailedItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#71717A]">
              No failed calls.
            </div>
          ) : (
            <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl divide-y divide-[#1D1D21]">
              {filteredFailedItems.map((item) => renderCallRow(item, true))}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: Live Device Folder Manager */}
      {subView === 'device' && (
        <div className="space-y-3">
          {/* Compact Folder Status Card */}
          <div className="rounded-2xl bg-[#0D0D0F] border border-[#222226] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <HardDrive className="w-4 h-4 text-[#2DD4BF] shrink-0" strokeWidth={1.6} />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white truncate">
                    {activeFolderLabel || 'No folder selected'}
                  </div>
                  <div className="text-[11px] text-[#71717A]">
                    {hasLiveLocalHandle
                      ? localFolderWritable
                        ? 'Live folder · Read & Write access'
                        : 'Live folder · Read only'
                      : driveSourceFolderId
                        ? hasLiveDriveToken
                          ? 'Google Drive folder · Auto-watching'
                          : 'Google Drive folder · Tap Resume'
                        : 'Select Phone Folder to view & manage files'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onPickPhoneFolder}
                className="min-h-[28px] px-2.5 rounded-lg border border-[#26262B] bg-black text-[11px] text-[#D4D4D8] hover:text-white cursor-pointer shrink-0"
              >
                {activeFolderLabel ? 'Change' : 'Pick'}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#1D1D21] text-center">
              <div className="rounded-xl bg-black border border-[#1D1D21] py-2">
                <div className="text-sm font-mono text-[#FCD34D] tabular-nums">
                  {deviceStats.onDevicePending}
                </div>
                <div className="text-[10px] text-[#71717A]">Queued</div>
              </div>
              <div className="rounded-xl bg-black border border-[#1D1D21] py-2">
                <div className="text-sm font-mono text-white tabular-nums">
                  {deviceStats.readyNotUploaded}
                </div>
                <div className="text-[10px] text-[#71717A]">Not uploaded</div>
              </div>
              <div className="rounded-xl bg-black border border-[#1D1D21] py-2">
                <div className="text-sm font-mono text-[#2DD4BF] tabular-nums">
                  {deviceStats.synced}
                </div>
                <div className="text-[10px] text-[#71717A]">Synced</div>
              </div>
            </div>
          </div>

          {/* Raw files detected directly in the watched local device folder */}
          {deviceEntries.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-1 text-[11px] text-[#71717A]">
                In device folder ({deviceEntries.length})
              </div>
              <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl divide-y divide-[#1D1D21]">
                {deviceEntries.map((entry) => {
                  const matched = itemBySourceOrName.get(entry.name);
                  const stateLabel = entry.isWriting
                    ? 'Saving on device…'
                    : !matched
                      ? 'Detected · auto-queueing'
                      : matched.status === 'processing'
                        ? matched.progressText || 'Transcribing…'
                        : matched.status === 'pending'
                          ? 'On device · waiting'
                          : matched.status === 'done'
                            ? matched.driveSynced
                              ? 'Synced to Drive'
                              : 'Ready · not uploaded'
                            : 'Needs retry';

                  const stateColor = !matched || entry.isWriting || matched.status === 'pending'
                    ? 'text-[#FCD34D]'
                    : matched.status === 'processing'
                      ? 'text-[#2DD4BF]'
                      : matched.status === 'done'
                        ? matched.driveSynced
                          ? 'text-[#2DD4BF]'
                          : 'text-[#FCD34D]'
                        : 'text-[#FCA5A5]';

                  const isPlayingRaw =
                    inlinePlayingKey === entry.relativePath && Boolean(inlineAudioUrl);

                  return (
                    <div
                      key={entry.relativePath}
                      className="px-4 py-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-xs font-mono text-[#F4F4F5] truncate">
                            {entry.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#71717A] tabular-nums">
                            <span>{formatBytes(entry.sizeBytes)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatDateShort(entry.lastModified)}</span>
                            <span aria-hidden="true">·</span>
                            <span className={stateColor}>{stateLabel}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleTogglePlayDeviceFile(entry)}
                            className={`min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg border cursor-pointer ${
                              isPlayingRaw
                                ? 'border-[#14B8A6]/45 bg-[#0D211F] text-[#2DD4BF]'
                                : 'border-[#26262B] bg-black text-[#D4D4D8] hover:text-[#2DD4BF]'
                            }`}
                            aria-label={isPlayingRaw ? 'Pause recording' : 'Play recording'}
                          >
                            {isPlayingRaw ? (
                              <Pause className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {matched?.status === 'done' && (
                            <button
                              type="button"
                              onClick={() => onOpenTranscript(matched)}
                              className="min-h-[28px] px-2 rounded-lg border border-[#26262B] text-[11px] text-[#D4D4D8] hover:text-white cursor-pointer"
                            >
                              Open
                            </button>
                          )}
                          {matched && matched.status === 'done' && !matched.driveSynced && (
                            <button
                              type="button"
                              onClick={() => onUploadItemToDrive(matched)}
                              className="min-h-[28px] px-2 rounded-lg bg-[#0F766E] text-[11px] text-white cursor-pointer"
                            >
                              Upload
                            </button>
                          )}
                          {localFolderWritable && (
                            <button
                              type="button"
                              onClick={() => onDeleteRawDeviceFile(entry)}
                              className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FCA5A5] hover:bg-[#2A1010] cursor-pointer"
                              aria-label="Delete file from device folder"
                            >
                              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                            </button>
                          )}
                        </div>
                      </div>
                      {isPlayingRaw && inlineAudioUrl && (
                        <audio controls autoPlay src={inlineAudioUrl} className="w-full h-9" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Local queue items not yet uploaded to Google Drive (works even when mobile webkitdirectory is used!) */}
          <div className="space-y-1.5">
            <div className="px-1 text-[11px] text-[#71717A]">
              Pending & local files
            </div>
            {items.filter((it) => !it.localDeleted && (!it.driveSynced || it.status !== 'done')).length === 0 ? (
              <div className="rounded-2xl bg-[#0D0D0F] border border-[#222226] py-8 text-center text-xs text-[#71717A]">
                All device files are transcribed and synced to Drive.
              </div>
            ) : (
              <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl divide-y divide-[#1D1D21]">
                {items
                  .filter((it) => !it.localDeleted && (!it.driveSynced || it.status !== 'done'))
                  .sort((a, b) => b.lastModified - a.lastModified)
                  .map((item) => renderCallRow(item, true))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
