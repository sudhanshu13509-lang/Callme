import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  Loader2,
  Pencil,
  Search,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { CallRecordingItem } from '../types';
import {
  copyTextReliable,
  formatBytes,
  formatDateShort,
  formatSpeakerTurnsForCopy,
  openExternalLink,
  parseSpeakerTurns,
} from '../lib/format';

interface TranscriptViewerModalProps {
  item: CallRecordingItem;
  audioUrl: string | null;
  ownerName: string;
  otherName: string;
  isRelabeling: boolean;
  canGoPrev: boolean;
  canGoNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onChangeOwnerName: (name: string) => void;
  onChangeOtherName: (name: string) => void;
  onRelabelSpeakers: () => void;
  onToggleStar: () => void;
  onSaveEditedTranscript: (newTranscript: string) => Promise<void>;
  onOpenSummary: () => void;
  onDownloadAudio: () => void;
  onDownloadPdf: () => void;
  onRequestDeleteLocal: () => void;
  onFlash: (msg: string, isError?: boolean) => void;
}

function highlightQuery(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, i) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark
        key={i}
        className="bg-[#0F766E]/60 text-white rounded px-0.5"
      >
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export const TranscriptViewerModal: React.FC<TranscriptViewerModalProps> = ({
  item,
  audioUrl,
  ownerName,
  otherName,
  isRelabeling,
  canGoPrev,
  canGoNext,
  onPrev,
  onNext,
  onClose,
  onChangeOwnerName,
  onChangeOtherName,
  onRelabelSpeakers,
  onToggleStar,
  onSaveEditedTranscript,
  onOpenSummary,
  onDownloadAudio,
  onDownloadPdf,
  onRequestDeleteLocal,
  onFlash,
}) => {
  const [showSearch, setShowSearch] = useState(false);
  const [findText, setFindText] = useState('');
  const [showSpeakersPanel, setShowSpeakersPanel] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedTurnIdx, setCopiedTurnIdx] = useState<number | null>(null);

  const turns = useMemo(
    () => parseSpeakerTurns(item.result?.transcript || '', ownerName),
    [item.result?.transcript, ownerName]
  );

  const matchCount = useMemo(() => {
    const q = findText.trim().toLowerCase();
    if (!q) return 0;
    const hay = (item.result?.transcript || '').toLowerCase();
    let count = 0;
    let idx = hay.indexOf(q);
    while (idx !== -1) {
      count++;
      idx = hay.indexOf(q, idx + q.length);
    }
    return count;
  }, [findText, item.result?.transcript]);

  const buildShareText = () => {
    const header = [
      item.result?.headline || item.baseName,
      formatDateShort(item.lastModified),
    ].join(' · ');
    const summaryBlock = item.result?.summary
      ? `\n\nSummary\n${item.result.summary}`
      : '';
    const formatted = formatSpeakerTurnsForCopy(
      item.result?.transcript || '',
      ownerName
    );
    return `${header}${summaryBlock}\n\n${formatted}`.trim();
  };

  const handleCopyAll = async () => {
    const ok = await copyTextReliable(buildShareText());
    if (ok) {
      setCopiedAll(true);
      onFlash('Transcript copied.');
      window.setTimeout(() => setCopiedAll(false), 1800);
    } else {
      onFlash('Could not copy transcript.', true);
    }
  };

  const handleShare = async () => {
    const text = buildShareText();
    if (navigator.share) {
      try {
        await navigator.share({
          title: item.result?.headline || item.baseName,
          text,
        });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
      }
    }
    await handleCopyAll();
  };

  const handleSaveEdit = async () => {
    const cleaned = editDraft.trim();
    if (!cleaned) {
      onFlash('Transcript cannot be empty.', true);
      return;
    }
    setIsSavingEdit(true);
    try {
      await onSaveEditedTranscript(cleaned);
      setIsEditing(false);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const startEdit = () => {
    setEditDraft(item.result?.transcript || '');
    setIsEditing(true);
  };

  const displayOther = otherName || item.result?.otherSpeaker || item.otherSpeaker || item.baseName;

  return (
    <div className="fixed inset-0 z-50 bg-black text-white flex flex-col">
      {/* Clean top bar with in-app controls so user never needs to open Drive */}
      <header className="border-b border-[#1D1D21] shrink-0 bg-black/95">
        <div className="max-w-xl w-full mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-white truncate">
              {item.result?.headline || displayOther}
            </div>
            <div className="text-[11px] text-[#71717A] truncate tabular-nums">
              {displayOther !== (item.result?.headline || displayOther) ? `${displayOther} · ` : ''}
              {formatDateShort(item.lastModified)} · {formatBytes(item.sizeBytes)}
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={onToggleStar}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer ${
                item.starred ? 'text-[#FCD34D]' : 'text-[#71717A] hover:text-white'
              }`}
              aria-label={item.starred ? 'Unstar call' : 'Star important call'}
            >
              <Star
                className="w-4 h-4"
                strokeWidth={1.7}
                fill={item.starred ? 'currentColor' : 'none'}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSearch((prev) => !prev);
                if (showSearch) setFindText('');
              }}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer ${
                showSearch ? 'text-[#2DD4BF] bg-[#0D211F]' : 'text-[#71717A] hover:text-white'
              }`}
              aria-label="Search inside transcript"
            >
              <Search className="w-4 h-4" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              onClick={() => setShowSpeakersPanel((prev) => !prev)}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer ${
                showSpeakersPanel ? 'text-[#2DD4BF] bg-[#0D211F]' : 'text-[#71717A] hover:text-white'
              }`}
              aria-label="Edit speaker names"
            >
              <Users className="w-4 h-4" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              onClick={() => (isEditing ? setIsEditing(false) : startEdit())}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer ${
                isEditing ? 'text-[#2DD4BF] bg-[#0D211F]' : 'text-[#71717A] hover:text-white'
              }`}
              aria-label="Edit transcript"
            >
              <Pencil className="w-4 h-4" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" strokeWidth={1.7} />
            </button>
          </div>
        </div>

        {/* Inline search bar inside the transcript */}
        {showSearch && (
          <div className="max-w-xl w-full mx-auto px-4 pb-3 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={findText}
                onChange={(e) => setFindText(e.target.value)}
                placeholder="Find any word or number in this call…"
                className="w-full min-h-[34px] pl-8 pr-16 rounded-lg bg-[#0D0D0F] border border-[#26262B] text-xs text-white placeholder-[#52525B] focus:outline-none focus:border-[#14B8A6]"
              />
              {findText.trim() && (
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-[#2DD4BF] tabular-nums">
                  {matchCount} found
                </span>
              )}
            </div>
            {findText && (
              <button
                type="button"
                onClick={() => setFindText('')}
                className="min-h-[32px] px-2 text-xs text-[#71717A] hover:text-white cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </header>

      {/* Main reading & editing canvas */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-xl w-full mx-auto px-5 py-5 space-y-5">
          {/* In-app Audio Player */}
          {audioUrl ? (
            <div className="rounded-xl bg-[#0D0D0F] border border-[#222226] px-3 py-2.5">
              <audio controls src={audioUrl} className="w-full h-9" preload="metadata" />
            </div>
          ) : item.driveAudioUrl ? (
            <div className="rounded-xl bg-[#0D0D0F] border border-[#222226] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-[#A1A1AA] truncate">
                {item.localDeleted ? 'Audio stored in Drive backup' : 'Audio unavailable locally'}
              </span>
              <button
                type="button"
                onClick={() => openExternalLink(item.driveAudioUrl!)}
                className="inline-flex items-center gap-1 text-[#2DD4BF] hover:underline shrink-0 cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Play in Drive</span>
              </button>
            </div>
          ) : null}

          {/* Collapsible speaker label editor */}
          {showSpeakersPanel && (
            <div className="rounded-xl bg-[#0D0D0F] border border-[#222226] p-3 flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[100px] space-y-1">
                <label className="text-[10px] text-[#71717A] block">You</label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => onChangeOwnerName(e.target.value)}
                  placeholder="Sudhanshu Sahu"
                  className="w-full min-h-[32px] px-2.5 rounded-lg border border-[#26262B] bg-black text-xs text-[#2DD4BF] focus:outline-none focus:border-[#14B8A6]"
                />
              </div>
              <div className="flex-1 min-w-[100px] space-y-1">
                <label className="text-[10px] text-[#71717A] block">Other person</label>
                <input
                  type="text"
                  value={otherName}
                  onChange={(e) => onChangeOtherName(e.target.value)}
                  placeholder="Name or number"
                  className="w-full min-h-[32px] px-2.5 rounded-lg border border-[#26262B] bg-black text-xs text-[#FDE68A] focus:outline-none focus:border-[#14B8A6]"
                />
              </div>
              <button
                type="button"
                disabled={isRelabeling}
                onClick={onRelabelSpeakers}
                className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg border border-[#14B8A6]/35 bg-[#0D211F] text-xs font-medium text-[#2DD4BF] hover:bg-[#133330] disabled:opacity-45 cursor-pointer whitespace-nowrap"
              >
                {isRelabeling && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Label voices</span>
              </button>
            </div>
          )}

          {/* Crisp summary & key takeaways card right inside the reader */}
          {(item.result?.summary ||
            (item.result?.decisions && item.result.decisions.length > 0) ||
            (item.result?.actionItems && item.result.actionItems.length > 0)) && (
            <div className="rounded-2xl bg-[#0D0D0F] border border-[#222226] p-4 space-y-3">
              {item.result?.summary && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-[#2DD4BF]">
                    Summary
                  </div>
                  <p className="text-xs leading-relaxed text-[#E4E4E7]">
                    {item.result.summary}
                  </p>
                </div>
              )}

              {item.result?.decisions && item.result.decisions.length > 0 && (
                <div className="pt-2 border-t border-[#1D1D21] space-y-1">
                  <div className="text-[11px] font-medium text-[#A1A1AA]">Decisions</div>
                  <ul className="space-y-1 text-xs text-[#D4D4D8]">
                    {item.result.decisions.map((d, idx) => (
                      <li key={idx} className="leading-relaxed">• {d}</li>
                    ))}
                  </ul>
                </div>
              )}

              {item.result?.actionItems && item.result.actionItems.length > 0 && (
                <div className="pt-2 border-t border-[#1D1D21] space-y-1">
                  <div className="text-[11px] font-medium text-[#FCD34D]">Action Items</div>
                  <ul className="space-y-1 text-xs text-[#E4E4E7]">
                    {item.result.actionItems.map((a, idx) => (
                      <li key={idx} className="leading-relaxed">
                        □ {a.task}
                        {(a.owner || a.due) && (
                          <span className="text-[#71717A]">
                            {' '}
                            ({[a.owner, a.due].filter(Boolean).join(' · ')})
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Direct in-app transcript editor OR finalized speaker-above-text layout */}
          {isEditing ? (
            <div className="space-y-3">
              <div className="text-[11px] text-[#71717A]">
                Format: <span className="font-mono text-[#A1A1AA]">Name: text</span> on each line. Saving updates your in-app PDF automatically.
              </div>
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={14}
                className="w-full rounded-2xl bg-[#0D0D0F] border border-[#2C2C32] focus:border-[#14B8A6] p-4 text-[14px] leading-7 text-white focus:outline-none resize-y"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="min-h-[34px] px-3.5 rounded-lg border border-[#2C2C32] text-xs text-[#A1A1AA] hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={() => void handleSaveEdit()}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-4 rounded-lg bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-45 text-xs font-medium text-white cursor-pointer"
                >
                  {isSavingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save changes</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4 pb-4">
              {turns.length === 0 ? (
                <div className="text-sm text-[#71717A] py-8 text-center">
                  No transcript text available yet.
                </div>
              ) : (
                turns.map((turn, idx) => (
                  <div
                    key={idx}
                    onClick={() => {
                      const snippet = turn.speaker
                        ? `${turn.speaker}\n${turn.text}`
                        : turn.text;
                      void copyTextReliable(snippet).then((ok) => {
                        if (ok) {
                          setCopiedTurnIdx(idx);
                          window.setTimeout(() => setCopiedTurnIdx(null), 1200);
                        }
                      });
                    }}
                    title="Tap to copy this message"
                    className={`group pl-3.5 border-l-2 space-y-1 cursor-pointer transition-opacity ${
                      turn.speaker
                        ? turn.isOwner
                          ? 'border-[#2DD4BF]/70'
                          : 'border-[#FDE68A]/65'
                        : 'border-[#27272A]'
                    }`}
                  >
                    {turn.speaker && (
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className={`text-xs font-semibold tracking-tight ${
                            turn.isOwner ? 'text-[#2DD4BF]' : 'text-[#FDE68A]'
                          }`}
                        >
                          {highlightQuery(turn.speaker, findText)}
                        </div>
                        {copiedTurnIdx === idx && (
                          <span className="text-[10px] text-[#2DD4BF]">Copied</span>
                        )}
                      </div>
                    )}
                    <div className="text-[15px] leading-7 text-[#F4F4F5] whitespace-pre-wrap">
                      {highlightQuery(turn.text, findText)}
                    </div>
                  </div>
                ))
              )}

              {/* Subtle quiet footer with filename + optional Drive backup link */}
              <div className="pt-4 border-t border-[#1D1D21] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#52525B]">
                <span className="font-mono truncate max-w-[65%]">{item.pdfFileName}</span>
                <div className="flex items-center gap-3 shrink-0">
                  {item.driveFolderUrl && (
                    <button
                      type="button"
                      onClick={() => openExternalLink(item.driveFolderUrl!)}
                      className="inline-flex items-center gap-1 text-[#71717A] hover:text-[#2DD4BF] cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Drive backup</span>
                    </button>
                  )}
                  {!item.localDeleted && (
                    <button
                      type="button"
                      onClick={onRequestDeleteLocal}
                      className="inline-flex items-center gap-1 text-[#71717A] hover:text-[#FCA5A5] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Complete in-app bottom bar: Prev/Next + Copy + Share + Summarize + Audio + PDF */}
      <footer className="border-t border-[#1D1D21] shrink-0 bg-black/95">
        <div className="max-w-xl w-full mx-auto px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 shrink-0">
            {(canGoPrev || canGoNext) && (
              <>
                <button
                  type="button"
                  disabled={!canGoPrev}
                  onClick={onPrev}
                  className="min-w-[32px] min-h-[36px] flex items-center justify-center rounded-lg border border-[#222226] text-[#A1A1AA] hover:text-white disabled:opacity-30 cursor-pointer"
                  aria-label="Previous call"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={!canGoNext}
                  onClick={onNext}
                  className="min-w-[32px] min-h-[36px] flex items-center justify-center rounded-lg border border-[#222226] text-[#A1A1AA] hover:text-white disabled:opacity-30 cursor-pointer"
                  aria-label="Next call"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleCopyAll()}
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg border border-[#222226] bg-[#0D0D0F] text-xs text-[#D4D4D8] hover:text-white cursor-pointer"
              aria-label="Copy transcript"
            >
              {copiedAll ? (
                <Check className="w-3.5 h-3.5 text-[#2DD4BF]" />
              ) : (
                <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />
              )}
              <span className="hidden sm:inline">{copiedAll ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg border border-[#222226] bg-[#0D0D0F] text-xs text-[#D4D4D8] hover:text-white cursor-pointer"
              aria-label="Share transcript"
            >
              <Share2 className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span className="hidden sm:inline">Share</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenSummary}
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg border border-[#14B8A6]/35 bg-[#0D211F] text-xs text-[#2DD4BF] hover:bg-[#133330] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>Summary</span>
            </button>
            {!item.localDeleted && (
              <button
                type="button"
                onClick={onDownloadAudio}
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg border border-[#2C2C32] bg-[#141418] text-xs text-white hover:bg-[#1E1E24] cursor-pointer"
                aria-label="Save audio"
              >
                <FileAudio className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>
            )}
            <button
              type="button"
              onClick={onDownloadPdf}
              className="inline-flex items-center gap-1 min-h-[36px] px-3.5 rounded-lg bg-[#0F766E] text-white text-xs font-medium hover:bg-[#115E59] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>PDF</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
