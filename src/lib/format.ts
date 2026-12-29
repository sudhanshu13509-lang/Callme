const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.m4a',
  '.mp4',
  '.wav',
  '.wave',
  '.ogg',
  '.oga',
  '.opus',
  '.aac',
  '.flac',
  '.webm',
  '.amr',
  '.awb',
  '.3gp',
  '.3gpp',
]);

export function isAudioFileName(fileName: string): boolean {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return false;
  return AUDIO_EXTENSIONS.has(fileName.slice(dot).toLowerCase());
}

export function getExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot).toLowerCase() : '.m4a';
}

export function getBaseName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/**
 * Keeps the paired audio & PDF base name as identical as possible to the original
 * call recording filename so both files sit right beside each other in File Manager
 * and Google Drive with matching names.
 */
export function buildAccuratePairName(fileName: string, _lastModified: number): string {
  const cleaned = getBaseName(fileName)
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/[\u0000-\u001f]+/g, '')
    .trim()
    .replace(/\.+$/, '');

  return cleaned && cleaned.length >= 1 ? cleaned.slice(0, 110) : 'Call_Recording';
}

export const DEFAULT_OWNER_NAME = 'Sudhanshu Sahu';

/**
 * Checks whether a speaker label refers to the device owner (Sudhanshu Sahu).
 */
export function isOwnerSpeakerLabel(speaker: string, ownerName = DEFAULT_OWNER_NAME): boolean {
  const s = speaker.trim().toLowerCase();
  const configured = ownerName.trim().toLowerCase() || DEFAULT_OWNER_NAME.toLowerCase();
  return (
    s === configured ||
    s === 'sudhanshu sahu' ||
    s === 'sudhanshu' ||
    s === 'सुधांशु साहू' ||
    s === 'सुधांशु'
  );
}

/**
 * Extracts the other participant's name OR mobile number from a call recording filename.
 * Priority:
 *  1. Contact name in the filename (Hindi/Devanagari or English/Latin), if present.
 *  2. Mobile number in the filename (e.g. +919876543210 or 9876543210), if no name exists.
 *  3. 'Caller' only if neither a name nor a mobile number is found.
 */
export function extractOtherCallerName(
  fileName: string,
  ownerName = DEFAULT_OWNER_NAME
): string {
  const withoutJunk = getBaseName(fileName)
    .replace(
      /\b(call[\s_-]*recording|call[\s_-]*rec|recording|record|recorded|voice|audio|aud|phone|incoming|outgoing|unknown|private|number|contact|sim[\s_-]*\d?|in|out|from|to|with|am|pm|amr|m4a|mp3|wav|ogg|opus|aac|flac|3gp|mp4|wa\d+)\b/gi,
      ' | '
    )
    // Remove compact 14-digit YYYYMMDDHHMMSS timestamps first (e.g. 20261228143005)
    .replace(/(?<!\d)(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[-_ ]?(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?!\d)/g, ' | ')
    // Remove full dates YYYY-MM-DD, DD-MM-YYYY, YYYY_MM_DD, DD.MM.YYYY
    .replace(/(?<!\d)(?:19|20)\d{2}[-_.](?:0[1-9]|1[0-2])[-_.](?:0[1-9]|[12]\d|3[01])(?!\d)/g, ' | ')
    .replace(/(?<!\d)(?:0[1-9]|[12]\d|3[01])[-_.](?:0[1-9]|1[0-2])[-_.](?:19|20)\d{2}(?!\d)/g, ' | ')
    // Remove compact 8-digit YYYYMMDD date stamps only when bounded (not inside a phone number)
    .replace(/(?<!\d)(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)/g, ' | ')
    // Remove clock times like 14:30:05, 14-30-05, 14_30_05, 14:30, 14-30 (only when bounded, not inside +91-98765-43210)
    .replace(/(?<![\d+-])(?:[01]\d|2[0-3])[-_:][0-5]\d[-_:][0-5]\d(?![\d-])/g, ' | ')
    .replace(/(?<![\d+-])(?:[01]\d|2[0-3])[:_-][0-5]\d(?![\d-])/g, ' | ')
    // Remove standalone trailing 6-digit HHMMSS time tokens
    .replace(/(?<![\d+-])(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?![\d+-])/g, ' | ')
    // Remove standalone short 6-digit YYMMDD date tokens like 261228
    .replace(/(?<![\d+-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?![\d+-])/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!withoutJunk) return 'Caller';

  // 1) Look for a real contact name (keep \p{M} so Hindi/Devanagari matras stay intact!)
  const textOnly = withoutJunk
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const ownerLower = ownerName.trim().toLowerCase();
  const nameWords = textOnly
    .split(' ')
    .filter((w) => /\p{L}/u.test(w) && !/^(rec|aud|wa|id|call)\d*$/i.test(w));

  if (nameWords.length > 0) {
    const candidate = nameWords.slice(0, 4).join(' ').trim();
    const candLower = candidate.toLowerCase();
    if (
      candLower !== ownerLower &&
      candLower !== 'sudhanshu' &&
      candLower !== 'sudhanshu sahu' &&
      candLower !== 'सुधांशु' &&
      candLower !== 'सुधांशु साहू'
    ) {
      return candidate
        .split(' ')
        .map((w) => (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
        .join(' ');
    }
  }

  // 2) No contact name found -> extract just the mobile number
  // Split by pipe separators first so a number never merges across removed dates/times
  const segments = withoutJunk.split('|').map((s) => s.trim()).filter(Boolean);
  for (const seg of segments) {
    const phoneMatches = seg.match(/\+?\d[\d\s()-]{6,18}\d/g) || [];
    for (const rawMatch of phoneMatches) {
      const hasPlus = rawMatch.trim().startsWith('+');
      const digits = rawMatch.replace(/\D/g, '');
      if (digits.length >= 7 && digits.length <= 15) {
        if (hasPlus) return `+${digits}`;
        if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
        if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
        return digits;
      }
      // Handle duplicated number like 9876543210(9876543210)
      if (digits.length > 15) {
        const firstHalf = rawMatch.split(/[(_\s]/)[0]?.replace(/\D/g, '') || '';
        if (firstHalf.length >= 7 && firstHalf.length <= 15) {
          return firstHalf;
        }
        return digits.slice(-10);
      }
    }
  }

  // Fallback: raw remaining digits if at least 7 digits long
  const fallbackDigits = withoutJunk.replace(/\D/g, '');
  if (fallbackDigits.length >= 7) {
    return fallbackDigits.length > 12 ? fallbackDigits.slice(-10) : fallbackDigits;
  }

  return 'Caller';
}

/**
 * Extracts a dialable mobile/phone number from a filename or label if present.
 */
export function extractPhoneNumber(text: string): string {
  const cleaned = getBaseName(text || '')
    .replace(/(?<!\d)(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[-_ ]?(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?!\d)/g, ' | ')
    .replace(/(?<!\d)(?:19|20)\d{2}[-_.](?:0[1-9]|1[0-2])[-_.](?:0[1-9]|[12]\d|3[01])(?!\d)/g, ' | ')
    .replace(/(?<!\d)(?:0[1-9]|[12]\d|3[01])[-_.](?:0[1-9]|1[0-2])[-_.](?:19|20)\d{2}(?!\d)/g, ' | ')
    .replace(/(?<!\d)(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)/g, ' | ')
    .replace(/[-_ ](?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?(?=$|[-_ .])/g, ' | ')
    .replace(/(?<![\d+-])(?:[01]\d|2[0-3])[:_-][0-5]\d(?![\d-])/g, ' | ');
  const segments = cleaned.split('|');
  for (const seg of segments) {
    const matches = seg.match(/\+?\d[\d\s()-]{6,18}\d/g) || [];
    for (const raw of matches) {
      const hasPlus = raw.trim().startsWith('+');
      const digits = raw.replace(/\D/g, '');
      if (digits.length >= 7 && digits.length <= 15) {
        if (hasPlus) return `+${digits}`;
        if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
        if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
        return digits;
      }
    }
  }
  return '';
}

/**
 * Returns a normalized key (last 10 digits) so +919876543210, 09876543210, and 9876543210 match cleanly.
 */
export function normalizePhoneKey(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

/**
 * Builds a clean, readable Google Drive subfolder name matching the caller name,
 * mobile number, or recording base name (preserves Hindi/Devanagari matras).
 */
export function buildCallerFolderName(
  originalFileName: string,
  otherSpeaker?: string,
  ownerName = DEFAULT_OWNER_NAME,
  fallbackBaseName?: string
): string {
  const explicit = (otherSpeaker || '').trim();
  const raw =
    explicit && explicit.toLowerCase() !== 'caller'
      ? explicit
      : extractOtherCallerName(originalFileName, ownerName);

  const chosen =
    raw && raw.toLowerCase() !== 'caller'
      ? raw
      : fallbackBaseName || buildAccuratePairName(originalFileName, Date.now());

  const cleaned = chosen
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/[\u0000-\u001f]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');

  return cleaned ? cleaned.slice(0, 80) : 'Call_Recordings';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateShort(ts: number): string {
  return new Date(ts).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function readAudioDuration(file: Blob): Promise<number | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    const done = (val?: number) => {
      URL.revokeObjectURL(url);
      resolve(val);
    };
    const timer = window.setTimeout(() => done(undefined), 3000);
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      done(Number.isFinite(audio.duration) ? audio.duration : undefined);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      done(undefined);
    };
    audio.src = url;
  });
}

/**
 * Copies text reliably across desktop browsers, Android Chrome, and embedded iframes
 * by falling back to a hidden textarea + execCommand('copy') if Clipboard API is blocked.
 */
export async function copyTextReliable(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Opens an external URL in a new tab via an anchor click instead of window.open
 * so iframes and mobile browsers do not block it as a pop-up.
 */
export interface SpeakerTurn {
  speaker?: string;
  text: string;
  isOwner: boolean;
}

/**
 * Parses a speaker-labeled transcript into clean conversational turns where
 * each speaker's name sits above what they said (finalized CallScribe layout).
 */
export function parseSpeakerTurns(
  transcript: string,
  ownerName = DEFAULT_OWNER_NAME
): SpeakerTurn[] {
  const lines = (transcript || '').replace(/\r\n/g, '\n').split('\n');
  const turns: SpeakerTurn[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const match = trimmed.match(/^([^\n:]{1,50}):\s*(.+)$/);
    if (match) {
      const speaker = match[1].trim();
      const body = match[2].trim();
      const isOwner = isOwnerSpeakerLabel(speaker, ownerName);
      const prev = turns[turns.length - 1];
      if (prev && prev.speaker && prev.speaker.toLowerCase() === speaker.toLowerCase()) {
        prev.text = `${prev.text}\n${body}`;
      } else {
        turns.push({ speaker, text: body, isOwner });
      }
      continue;
    }

    const prev = turns[turns.length - 1];
    if (prev) {
      prev.text = `${prev.text}\n${trimmed}`;
    } else {
      turns.push({ text: trimmed, isOwner: false });
    }
  }

  return turns;
}

/**
 * Formats transcript text into the finalized CallScribe reading layout:
 * Speaker Name
 * What they said
 *
 * Next Speaker Name
 * What they said
 */
export function formatSpeakerTurnsForCopy(
  transcript: string,
  ownerName = DEFAULT_OWNER_NAME
): string {
  const turns = parseSpeakerTurns(transcript, ownerName);
  if (turns.length === 0) return '';
  return turns
    .map((t) => (t.speaker ? `${t.speaker}\n${t.text}` : t.text))
    .join('\n\n');
}

export function openExternalLink(url: string): void {
  if (!url) return;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
