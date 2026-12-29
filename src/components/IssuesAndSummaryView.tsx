import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  FileAudio,
  FileText,
  Headphones,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  VolumeX,
} from 'lucide-react';
import type { CallRecordingItem, SummaryStyle, TranscriptResult } from '../types';
import { getAudioBlob } from '../lib/audioStore';
import {
  copyTextReliable,
  extractOtherCallerName,
  formatBytes,
  formatDateShort,
} from '../lib/format';

export interface SummaryStrategy {
  id: SummaryStyle;
  label: string;
  bestFor: string;
  includes: string;
}

export const SUMMARY_STRATEGIES: SummaryStrategy[] = [
  {
    id: 'executive',
    label: 'Executive Brief',
    bestFor: 'Best overall for most calls',
    includes: '2–3 line gist, key points, decisions, actions & details',
  },
  {
    id: 'actions',
    label: 'Action Items',
    bestFor: 'Work, clients & follow-ups',
    includes: 'Who does what, deadlines, commitments & amounts',
  },
  {
    id: 'timeline',
    label: 'Timeline',
    bestFor: 'Long or multi-topic calls',
    includes: 'Chronological topic flow, key turns & final outcome',
  },
  {
    id: 'bilingual',
    label: 'Hindi + English',
    bestFor: 'Mixed-language phone calls',
    includes: 'Clear English gist with Hindi (Devanagari) summary',
  },
];

export interface GeneratedSummaryPayload {
  headline: string;
  summary: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: Array<{ task: string; owner?: string; due?: string }>;
  importantDetails: string[];
  tone: string;
  followUpSuggestion: string;
  detectedLanguage: string;
  detectedOtherName?: string;
  style: SummaryStyle;
  generatedAt: string;
}

interface IssuesAndSummaryViewProps {
  items: CallRecordingItem[];
  isProcessing: boolean;
  defaultOwnerName: string;
  onChangeOwnerName: (name: string) => void;
  onRetryItem: (item: CallRecordingItem) => Promise<void>;
  onAiFallback: (item: CallRecordingItem) => Promise<void>;
  onRemoveItem: (item: CallRecordingItem) => void;
  onSaveManualTranscript: (item: CallRecordingItem, text: string) => Promise<void>;
  onApplySummaryToItem: (
    item: CallRecordingItem,
    summary: GeneratedSummaryPayload,
    speakers?: { ownerName: string; otherName: string }
  ) => Promise<void>;
  onGenerateSummary: (
    transcript: string,
    style: SummaryStyle,
    fileName?: string,
    speakers?: { ownerName: string; otherName: string }
  ) => Promise<GeneratedSummaryPayload>;
  onOpenTranscript: (item: CallRecordingItem) => void;
  fallbackBusyId: string | null;
  focusedItemId?: string | null;
  onClearFocus?: () => void;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '—';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getIssueMeta(item: CallRecordingItem): {
  label: string;
  accent: string;
  border: string;
  bg: string;
  Icon: typeof AlertTriangle;
} {
  if (item.status === 'no_recording') {
    return {
      label: 'No recording / No speech',
      accent: 'text-[#FCD34D]',
      border: 'border-[#523B13]',
      bg: 'bg-[#1D1507]',
      Icon: VolumeX,
    };
  }
  if (item.status === 'stopped') {
    return {
      label: 'Stopped',
      accent: 'text-[#D4D4D8]',
      border: 'border-[#2C2C32]',
      bg: 'bg-[#141418]',
      Icon: AlertTriangle,
    };
  }
  return {
    label: item.diagnostics?.code || 'Transcription error',
    accent: 'text-[#FCA5A5]',
    border: 'border-[#5C1D1D]',
    bg: 'bg-[#2A1010]',
    Icon: AlertTriangle,
  };
}

function formatSummaryAsText(s: GeneratedSummaryPayload): string {
  const lines: string[] = [];
  if (s.headline) lines.push(s.headline, '');
  if (s.summary) lines.push('SUMMARY', s.summary, '');
  if (s.keyPoints.length > 0) {
    lines.push('KEY POINTS', ...s.keyPoints.map((p) => `- ${p}`), '');
  }
  if (s.decisions.length > 0) {
    lines.push('DECISIONS', ...s.decisions.map((d) => `- ${d}`), '');
  }
  if (s.actionItems.length > 0) {
    lines.push(
      'ACTION ITEMS',
      ...s.actionItems.map((a) => {
        const meta = [a.owner, a.due].filter(Boolean).join(' · ');
        return `[ ] ${a.task}${meta ? ` (${meta})` : ''}`;
      }),
      ''
    );
  }
  if (s.importantDetails.length > 0) {
    lines.push('KEY DETAILS', ...s.importantDetails.map((d) => `- ${d}`), '');
  }
  if (s.followUpSuggestion) {
    lines.push('NEXT STEP', s.followUpSuggestion);
  }
  return lines.join('\n').trim();
}

function SummaryOutputCard({
  data,
  onCopy,
  copied,
  onSaveToPdf,
  savingPdf,
  canSaveToPdf,
}: {
  data: GeneratedSummaryPayload;
  onCopy: () => void;
  copied: boolean;
  onSaveToPdf?: () => void;
  savingPdf?: boolean;
  canSaveToPdf?: boolean;
}) {
  return (
    <div className="rounded-xl bg-black border border-[#26262B] p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="text-sm font-semibold text-white">
            {data.headline || 'Call Summary'}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#71717A]">
            {data.tone && <span className="text-[#2DD4BF]">{data.tone}</span>}
            {data.detectedLanguage && (
              <>
                <span aria-hidden="true">·</span>
                <span>{data.detectedLanguage}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="capitalize">{data.style}</span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-[#2C2C32] bg-[#141418] text-[11px] text-[#D4D4D8] hover:text-white cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-[#2DD4BF]" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          {canSaveToPdf && onSaveToPdf && (
            <button
              type="button"
              onClick={onSaveToPdf}
              disabled={savingPdf}
              className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-[#0F766E] text-white text-[11px] font-medium hover:bg-[#115E59] disabled:opacity-45 cursor-pointer"
            >
              {savingPdf ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <FileText className="w-3 h-3" />
              )}
              <span>Save to PDF</span>
            </button>
          )}
        </div>
      </div>

      {data.summary && (
        <p className="text-xs leading-relaxed text-[#E4E4E7] whitespace-pre-wrap">{data.summary}</p>
      )}

      {data.keyPoints.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-[#2DD4BF]">Key points</div>
          <ul className="space-y-1 text-xs text-[#D4D4D8]">
            {data.keyPoints.map((pt, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-[#52525B] shrink-0">•</span>
                <span>{pt}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.decisions.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-[#2DD4BF]">Decisions</div>
          <ul className="space-y-1 text-xs text-[#D4D4D8]">
            {data.decisions.map((d, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-[#2DD4BF] shrink-0">•</span>
                <span>{d}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.actionItems.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-[#2DD4BF]">Action items</div>
          <ul className="space-y-1.5 text-xs text-[#E4E4E7]">
            {data.actionItems.map((a, i) => {
              const meta = [a.owner, a.due].filter(Boolean).join(' · ');
              return (
                <li key={i} className="flex items-start gap-2">
                  <CheckSquare className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0 mt-0.5" />
                  <span>
                    {a.task}
                    {meta ? <span className="text-[#71717A]"> ({meta})</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {data.importantDetails.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-[#2DD4BF]">Names, dates &amp; numbers</div>
          <div className="flex flex-wrap gap-1.5">
            {data.importantDetails.map((det, i) => (
              <span
                key={i}
                className="text-[11px] font-mono px-2 py-1 rounded-md bg-[#141418] border border-[#26262B] text-[#D4D4D8]"
              >
                {det}
              </span>
            ))}
          </div>
        </div>
      )}

      {data.followUpSuggestion && (
        <div className="pt-2 border-t border-[#1D1D21] text-xs text-[#A1A1AA]">
          <span className="text-[#2DD4BF] font-medium">Next step: </span>
          {data.followUpSuggestion}
        </div>
      )}
    </div>
  );
}

function fromExistingResult(item: CallRecordingItem): GeneratedSummaryPayload | null {
  const r: TranscriptResult | undefined = item.result;
  if (!r || !r.summary) return null;
  return {
    headline: r.headline || item.baseName,
    summary: r.summary,
    keyPoints: r.keyPoints || [],
    decisions: r.decisions || [],
    actionItems: r.actionItems || [],
    importantDetails: r.importantDetails || [],
    tone: r.tone || '',
    followUpSuggestion: r.followUpSuggestion || '',
    detectedLanguage: r.detectedLanguage || 'Auto',
    style: r.summaryStyle || 'executive',
    generatedAt: r.summaryGeneratedAt || r.transcribedAt,
  };
}

export const IssuesAndSummaryView: React.FC<IssuesAndSummaryViewProps> = ({
  items,
  isProcessing,
  defaultOwnerName,
  onChangeOwnerName,
  onRetryItem,
  onAiFallback,
  onRemoveItem,
  onSaveManualTranscript,
  onApplySummaryToItem,
  onGenerateSummary,
  onOpenTranscript,
  fallbackBusyId,
  focusedItemId,
  onClearFocus,
}) => {
  const issueItems = useMemo(
    () =>
      items.filter(
        (it) => it.status === 'error' || it.status === 'no_recording' || it.status === 'stopped'
      ),
    [items]
  );
  const doneItems = useMemo(
    () => items.filter((it) => it.status === 'done' && Boolean(it.result?.transcript)),
    [items]
  );

  // Inline audio player per issue card
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playingUrl, setPlayingUrl] = useState<string | null>(null);
  const [expandedIssueId, setExpandedIssueId] = useState<string | null>(null);

  // Inline manual transcript editor per issue card
  const [manualOpenId, setManualOpenId] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [savingManualId, setSavingManualId] = useState<string | null>(null);

  // Smart Summary Studio state
  const [selectedCallId, setSelectedCallId] = useState<string>('custom');
  const [style, setStyle] = useState<SummaryStyle>('executive');
  const [customText, setCustomText] = useState('');
  const [otherSpeakerInput, setOtherSpeakerInput] = useState('');
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryOutput, setSummaryOutput] = useState<GeneratedSummaryPayload | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  // Sync default selected call for summarization
  useEffect(() => {
    if (focusedItemId) {
      const target = doneItems.find((d) => d.id === focusedItemId);
      if (target) {
        setSelectedCallId(target.id);
        setSummaryOutput(fromExistingResult(target));
        onClearFocus?.();
        return;
      }
    }
    if (selectedCallId !== 'custom' && !doneItems.some((d) => d.id === selectedCallId)) {
      setSelectedCallId(doneItems[0]?.id || 'custom');
    } else if (selectedCallId === 'custom' && !customText && doneItems.length > 0) {
      setSelectedCallId(doneItems[0].id);
      setSummaryOutput(fromExistingResult(doneItems[0]));
    }
  }, [customText, doneItems, focusedItemId, onClearFocus, selectedCallId]);

  useEffect(() => {
    return () => {
      if (playingUrl) URL.revokeObjectURL(playingUrl);
    };
  }, [playingUrl]);

  const handleTogglePlay = async (item: CallRecordingItem) => {
    if (playingId === item.id) {
      if (playingUrl) URL.revokeObjectURL(playingUrl);
      setPlayingId(null);
      setPlayingUrl(null);
      return;
    }
    const blob = await getAudioBlob(item.id);
    if (!blob || blob.size === 0) return;
    if (playingUrl) URL.revokeObjectURL(playingUrl);
    const nextUrl = URL.createObjectURL(blob);
    setPlayingId(item.id);
    setPlayingUrl(nextUrl);
  };

  const handleSaveManual = async (item: CallRecordingItem) => {
    const cleaned = manualText.trim();
    if (!cleaned) return;
    setSavingManualId(item.id);
    try {
      await onSaveManualTranscript(item, cleaned);
      setManualOpenId(null);
      setManualText('');
      setSelectedCallId(item.id);
    } finally {
      setSavingManualId(null);
    }
  };

  const selectedCall = useMemo(
    () => doneItems.find((d) => d.id === selectedCallId) || null,
    [doneItems, selectedCallId]
  );

  // Auto-populate the other person's name from the selected call's metadata or filename
  useEffect(() => {
    if (selectedCall) {
      setOtherSpeakerInput(
        selectedCall.result?.otherSpeaker ||
          selectedCall.otherSpeaker ||
          extractOtherCallerName(selectedCall.originalName, defaultOwnerName)
      );
    } else if (!otherSpeakerInput) {
      setOtherSpeakerInput('Caller');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCall?.id, defaultOwnerName]);

  const handleRunSummary = async () => {
    const sourceText = selectedCall ? selectedCall.result?.transcript || '' : customText.trim();
    if (!sourceText || sourceText.length < 10) {
      setSummaryError('Select a transcribed call or paste at least a short note to summarize.');
      return;
    }

    const ownerName = defaultOwnerName.trim() || 'Sudhanshu Sahu';
    const otherName =
      otherSpeakerInput.trim() ||
      (selectedCall ? extractOtherCallerName(selectedCall.originalName, ownerName) : 'Caller');

    setSummaryError(null);
    setIsSummarizing(true);
    try {
      const payload = await onGenerateSummary(
        sourceText,
        style,
        selectedCall?.fileName || undefined,
        { ownerName, otherName }
      );
      if (payload.detectedOtherName && (otherName === 'Caller' || !otherSpeakerInput.trim())) {
        setOtherSpeakerInput(payload.detectedOtherName);
      }
      setSummaryOutput(payload);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Could not generate summary.');
    } finally {
      setIsSummarizing(false);
    }
  };

  const handleCopySummary = async () => {
    if (!summaryOutput) return;
    const ok = await copyTextReliable(formatSummaryAsText(summaryOutput));
    if (ok) {
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 1800);
    }
  };

  const handleSaveSummaryToPdf = async () => {
    if (!selectedCall || !summaryOutput) return;
    setSavingPdf(true);
    try {
      const ownerName = defaultOwnerName.trim() || 'Sudhanshu Sahu';
      const otherName =
        otherSpeakerInput.trim() && otherSpeakerInput.trim() !== 'Caller'
          ? otherSpeakerInput.trim()
          : summaryOutput.detectedOtherName ||
            otherSpeakerInput.trim() ||
            extractOtherCallerName(selectedCall.originalName, ownerName);
      await onApplySummaryToItem(selectedCall, summaryOutput, { ownerName, otherName });
    } finally {
      setSavingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Minimal Issues list (details shown only when clicked) */}
      <section className="space-y-2">
        <div className="px-1 flex items-center justify-between gap-2 text-[11px] font-medium text-[#A1A1AA] tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-[#FCD34D]" strokeWidth={1.6} />
            <span>Issues · {issueItems.length}</span>
          </span>
        </div>

        <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl overflow-hidden">
          {issueItems.length === 0 ? (
            <div className="px-4 py-3.5 text-xs text-[#71717A]">No issues right now.</div>
          ) : (
            <div className="divide-y divide-[#1D1D21]">
              {issueItems.map((item) => {
                const meta = getIssueMeta(item);
                const shortStatus =
                  item.status === 'no_recording'
                    ? 'Silent'
                    : item.status === 'stopped'
                      ? 'Stopped'
                      : 'Failed';
                const diag = item.diagnostics;
                const isBusyFallback = fallbackBusyId === item.id;
                const isPlaying = playingId === item.id && Boolean(playingUrl);
                const isManualOpen = manualOpenId === item.id;
                const isExpanded = expandedIssueId === item.id;

                return (
                  <div key={item.id}>
                    {/* Ultra-minimal collapsed row */}
                    <button
                      type="button"
                      onClick={() => setExpandedIssueId(isExpanded ? null : item.id)}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#141418] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <FileAudio className="w-3.5 h-3.5 text-[#52525B] shrink-0" />
                        <span className="text-xs font-mono text-white truncate">
                          {item.baseName || item.originalName}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`text-[11px] font-medium ${meta.accent}`}>
                          {shortStatus}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-[#52525B]" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-[#52525B]" />
                        )}
                      </div>
                    </button>

                    {/* Full details & controls revealed only after clicking */}
                    {isExpanded && (
                      <div className="px-4 pb-4 pt-1 space-y-3 border-t border-[#1D1D21]/70">
                        <div className="text-[11px] text-[#71717A] tabular-nums">
                          {formatBytes(item.sizeBytes)} · {formatDuration(diag?.durationSec ?? item.durationSec)} ·{' '}
                          {formatDateShort(diag ? Date.parse(diag.occurredAt) : item.lastModified)}
                        </div>

                        <div className="rounded-xl bg-black border border-[#222226] px-3 py-2 text-xs text-[#D4D4D8] space-y-1">
                          <div>
                            {diag?.detail ||
                              item.errorMessage ||
                              (item.status === 'no_recording'
                                ? 'No speech detected in this recording.'
                                : 'Stopped before finishing.')}
                          </div>
                          {diag?.hint && (
                            <div className="text-[11px] text-[#71717A]">{diag.hint}</div>
                          )}
                        </div>

                        {isPlaying && playingUrl && (
                          <audio controls autoPlay src={playingUrl} className="w-full h-9" preload="metadata" />
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          {item.sizeBytes > 0 && !item.localDeleted && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleTogglePlay(item)}
                                className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg border border-[#2C2C32] bg-[#141418] text-xs text-[#D4D4D8] hover:text-white cursor-pointer"
                              >
                                <Headphones className="w-3.5 h-3.5" strokeWidth={1.6} />
                                <span>{isPlaying ? 'Hide' : 'Play'}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => void onRetryItem(item)}
                                disabled={isProcessing || isBusyFallback}
                                className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg border border-[#2C2C32] bg-[#141418] text-xs text-[#D4D4D8] hover:text-white disabled:opacity-40 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
                                <span>Retry</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => void onAiFallback(item)}
                                disabled={isProcessing || isBusyFallback}
                                className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg border border-[#14B8A6]/35 bg-[#0D211F] text-xs font-medium text-[#2DD4BF] hover:bg-[#133330] disabled:opacity-40 cursor-pointer"
                              >
                                {isBusyFallback ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3.5 h-3.5" strokeWidth={1.6} />
                                )}
                                <span>{isBusyFallback ? 'Checking…' : 'AI Try'}</span>
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              if (isManualOpen) {
                                setManualOpenId(null);
                                setManualText('');
                              } else {
                                setManualOpenId(item.id);
                                setManualText(item.result?.transcript || '');
                              }
                            }}
                            className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg border border-[#2C2C32] bg-[#141418] text-xs text-[#D4D4D8] hover:text-white cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" strokeWidth={1.6} />
                            <span>{isManualOpen ? 'Cancel' : 'Notes'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onRemoveItem(item)}
                            className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] rounded-lg text-[#71717A] hover:text-[#FCA5A5] hover:bg-[#2A1010] ml-auto cursor-pointer"
                            aria-label="Remove"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                          </button>
                        </div>

                        {isManualOpen && (
                          <div className="space-y-2 pt-1">
                            <textarea
                              value={manualText}
                              onChange={(e) => setManualText(e.target.value)}
                              rows={4}
                              placeholder="Type call notes…"
                              className="w-full rounded-xl border border-[#26262B] bg-black px-3 py-2 text-xs text-white placeholder:text-[#52525B] focus:outline-none focus:border-[#14B8A6]"
                            />
                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={!manualText.trim() || savingManualId === item.id}
                                onClick={() => void handleSaveManual(item)}
                                className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg bg-[#0F766E] text-white text-xs font-medium disabled:opacity-45 cursor-pointer"
                              >
                                {savingManualId === item.id && (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                )}
                                <span>Save PDF</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Section 2: Smart Summary Studio */}
      <section className="space-y-2.5">
        <div className="px-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA]">
            <Sparkles className="w-3.5 h-3.5 text-[#2DD4BF]" strokeWidth={1.6} />
            <span>Smart Summary</span>
          </div>
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] text-[#71717A] hover:text-[#2DD4BF] cursor-pointer"
          >
            <span>Best methods</span>
            {showGuide ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>

        {/* Concise researched best-practice guide */}
        {showGuide && (
          <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {SUMMARY_STRATEGIES.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStyle(st.id)}
                className={`text-left rounded-xl p-3 border transition-colors cursor-pointer ${
                  style === st.id
                    ? 'bg-[#0D211F] border-[#14B8A6]/45'
                    : 'bg-black border-[#222226] hover:border-[#32323A]'
                }`}
              >
                <div className="text-xs font-medium text-white">{st.label}</div>
                <div className="text-[11px] text-[#2DD4BF] mt-0.5">{st.bestFor}</div>
                <div className="text-[11px] text-[#71717A] mt-1">{st.includes}</div>
              </button>
            ))}
          </div>
        )}

        <div className="bg-[#0D0D0F] border border-[#222226] rounded-2xl p-4 space-y-4">
          {/* Source picker */}
          <div className="space-y-1.5">
            <label className="text-[11px] text-[#71717A] block">Call to summarize</label>
            <select
              value={selectedCallId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedCallId(nextId);
                setSummaryError(null);
                const match = doneItems.find((d) => d.id === nextId);
                setSummaryOutput(match ? fromExistingResult(match) : null);
              }}
              className="w-full min-h-[38px] px-3 rounded-lg border border-[#26262B] bg-black text-xs text-white focus:outline-none focus:border-[#14B8A6]"
            >
              {doneItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.baseName} ({formatBytes(it.sizeBytes)})
                </option>
              ))}
              <option value="custom">Paste custom transcript / notes</option>
            </select>
          </div>

          {selectedCallId === 'custom' && (
            <textarea
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              rows={5}
              placeholder="Paste any call transcript or rough notes here (Hindi, English, or Hinglish)…"
              className="w-full rounded-xl border border-[#26262B] bg-black px-3 py-2.5 text-xs text-white placeholder:text-[#52525B] focus:outline-none focus:border-[#14B8A6]"
            />
          )}

          {/* Speaker names (Sudhanshu + other person from call filename/audio) */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] text-[#71717A] block">Your name</label>
              <input
                type="text"
                value={defaultOwnerName}
                onChange={(e) => onChangeOwnerName(e.target.value)}
                placeholder="Sudhanshu Sahu"
                className="w-full min-h-[34px] px-2.5 rounded-lg border border-[#26262B] bg-black text-xs text-[#2DD4BF] placeholder:text-[#52525B] focus:outline-none focus:border-[#14B8A6]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[#71717A] block">Other person</label>
              <input
                type="text"
                value={otherSpeakerInput}
                onChange={(e) => setOtherSpeakerInput(e.target.value)}
                placeholder="Name or number"
                className="w-full min-h-[34px] px-2.5 rounded-lg border border-[#26262B] bg-black text-xs text-[#FDE68A] placeholder:text-[#52525B] focus:outline-none focus:border-[#14B8A6]"
              />
            </div>
          </div>

          {/* Strategy selector */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-[#71717A]">Summary format</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {SUMMARY_STRATEGIES.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStyle(st.id)}
                  className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    style === st.id
                      ? 'bg-[#0D211F] border-[#14B8A6]/50 text-[#2DD4BF]'
                      : 'bg-black border-[#26262B] text-[#A1A1AA] hover:text-white'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            {selectedCall ? (
              <button
                type="button"
                onClick={() => onOpenTranscript(selectedCall)}
                className="text-[11px] text-[#71717A] hover:text-white underline-offset-2 hover:underline cursor-pointer"
              >
                Open transcript
              </button>
            ) : (
              <span className="text-[11px] text-[#52525B]">Supports Hindi, English &amp; Hinglish</span>
            )}

            <button
              type="button"
              onClick={() => void handleRunSummary()}
              disabled={isSummarizing}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-[#0F766E] text-white text-xs font-medium hover:bg-[#115E59] disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              {isSummarizing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" strokeWidth={1.6} />
              )}
              <span>{isSummarizing ? 'Summarizing…' : 'Generate summary'}</span>
            </button>
          </div>

          {summaryError && (
            <div className="rounded-lg bg-[#2A1010] border border-[#5C1D1D] px-3 py-2 text-xs text-[#FCA5A5]">
              {summaryError}
            </div>
          )}

          {summaryOutput && (
            <SummaryOutputCard
              data={summaryOutput}
              copied={copiedSummary}
              onCopy={() => void handleCopySummary()}
              canSaveToPdf={Boolean(selectedCall)}
              savingPdf={savingPdf}
              onSaveToPdf={() => void handleSaveSummaryToPdf()}
            />
          )}
        </div>
      </section>
    </div>
  );
};
