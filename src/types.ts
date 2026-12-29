export type RecordingStatus =
  | 'pending'
  | 'processing'
  | 'done'
  | 'no_recording'
  | 'error'
  | 'stopped';

export type SyncMode = 'auto' | 'schedule' | 'manual';

export type AppLayout = 'calls' | 'dial' | 'contacts' | 'ask' | 'setup' | 'review';

export interface SavedContact {
  id: string;
  name: string;
  phone: string;
  updatedAt: number;
}

export interface DeviceFolderEntry {
  name: string;
  relativePath: string;
  sizeBytes: number;
  lastModified: number;
  mimeType: string;
  isWriting?: boolean;
}

export type SummaryStyle = 'executive' | 'actions' | 'timeline' | 'bilingual';

export type DiagnosticStage =
  | 'reading'
  | 'chunking'
  | 'uploading'
  | 'transcribing'
  | 'parsing'
  | 'fallback'
  | 'saving';

export interface DiagnosticInfo {
  code: string;
  stage: DiagnosticStage;
  detail: string;
  hint: string;
  httpStatus?: number;
  attempts?: number;
  mimeType?: string;
  durationSec?: number;
  occurredAt: string;
}

export interface ActionItem {
  task: string;
  owner?: string;
  due?: string;
}

export interface TranscriptResult {
  transcript: string;
  headline?: string;
  summary: string;
  keyPoints: string[];
  decisions?: string[];
  actionItems?: ActionItem[];
  importantDetails?: string[];
  tone?: string;
  followUpSuggestion?: string;
  summaryStyle?: SummaryStyle;
  summaryGeneratedAt?: string;
  detectedLanguage: string;
  transcribedAt: string;
  sourceEngine?: 'transcribe' | 'ai_fallback' | 'manual';
  ownerSpeaker?: string;
  otherSpeaker?: string;
}

export interface CallRecordingItem {
  id: string;
  sourceKey: string;
  baseName: string;
  fileName: string;
  pdfFileName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  lastModified: number;
  savedToDisk: boolean;
  savedPath?: string;
  /** True when user deleted the local device copy while keeping Google Drive copy intact */
  localDeleted?: boolean;
  /** Google Drive backup metadata */
  driveSynced?: boolean;
  /** True when PDF was regenerated (e.g. summary added) and Drive copy should update in place */
  drivePdfNeedsUpdate?: boolean;
  driveFolderId?: string;
  driveFolderUrl?: string;
  driveSourceFileId?: string;
  driveAudioFileId?: string;
  drivePdfFileId?: string;
  driveAudioUrl?: string;
  drivePdfUrl?: string;
  status: RecordingStatus;
  progressText?: string;
  errorMessage?: string;
  /** Populated when forwarded to the second layout (error, no speech, or stopped) */
  diagnostics?: DiagnosticInfo;
  forwardedToReview?: boolean;
  starred?: boolean;
  ownerSpeaker?: string;
  otherSpeaker?: string;
  result?: TranscriptResult;
}
