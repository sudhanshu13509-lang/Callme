import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB max upload per file/chunk

// Dedicated v1beta client for gemini-3.5-transcribe audio transcription
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Shared client for gemini-helium summarization and AI audio fallback
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Store uploads temporarily on disk so large recordings never exhaust RAM
const tempUploadDir = path.join(os.tmpdir(), 'callscribe_uploads');
fs.mkdirSync(tempUploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, tempUploadDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.bin';
      cb(null, `${Date.now()}_${Math.random().toString(36).slice(2, 10)}${ext}`);
    },
  }),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
  },
});

const EXT_MIME_MAP: Record<string, string> = {
  '.mp3': 'audio/mp3',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.wav': 'audio/wav',
  '.wave': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
  '.amr': 'audio/amr',
  '.awb': 'audio/amr-wb',
  '.3gp': 'audio/3gpp',
  '.3gpp': 'audio/3gpp',
};

const MIME_NORMALIZE: Record<string, string> = {
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mpeg': 'audio/mp3',
  'audio/x-mp3': 'audio/mp3',
  'audio/mp3': 'audio/mp3',
  'audio/x-flac': 'audio/flac',
  'audio/x-aac': 'audio/aac',
};

function resolveAudioMime(originalName: string, reportedMime: string): string {
  const ext = path.extname(originalName).toLowerCase();
  if (EXT_MIME_MAP[ext]) return EXT_MIME_MAP[ext];
  const clean = (reportedMime || '').split(';')[0].trim().toLowerCase();
  if (MIME_NORMALIZE[clean]) return MIME_NORMALIZE[clean];
  if (clean.startsWith('audio/')) return clean;
  return 'audio/mp3';
}

function isRetryableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('resource_exhausted') ||
    msg.includes('unavailable') ||
    msg.includes('deadline') ||
    msg.includes('timeout') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  );
}

interface StructuredError {
  status: number;
  code: string;
  message: string;
  hint: string;
}

function getStructuredError(err: unknown): StructuredError {
  const raw = err instanceof Error ? err.message : String(err);
  const low = raw.toLowerCase();

  if (raw.includes('LIMIT_FILE_SIZE')) {
    return {
      status: 413,
      code: 'FILE_TOO_LARGE',
      message: 'Audio file exceeds 100 MB limit.',
      hint: 'Trim or split the recording before retrying.',
    };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      code: 'AUTH_INVALID',
      message: 'API key missing or invalid. Check Settings > Secrets.',
      hint: 'Verify the API key in Settings > Secrets and retry.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      code: 'RATE_LIMIT',
      message: 'Rate limit reached. Please retry shortly.',
      hint: 'Wait 30–60 seconds and tap Retry or AI Fallback.',
    };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      status: 404,
      code: 'MODEL_UNAVAILABLE',
      message: 'Transcription model is temporarily unavailable.',
      hint: 'Try AI Fallback in Issues & Summary, or retry shortly.',
    };
  }
  if (
    low.includes('invalid argument') ||
    low.includes('unsupported') ||
    low.includes('codec') ||
    low.includes('corrupt') ||
    low.includes('decode') ||
    low.includes('mime')
  ) {
    return {
      status: 422,
      code: 'UNSUPPORTED_OR_CORRUPT',
      message: 'Audio format could not be decoded by the transcription engine.',
      hint: 'Try playing the audio below. If playable, tap AI Fallback or convert to M4A/MP3/WAV.',
    };
  }
  if (low.includes('timeout') || low.includes('deadline') || low.includes('etimedout')) {
    return {
      status: 504,
      code: 'TIMEOUT',
      message: 'Request timed out while processing audio.',
      hint: 'Check internet speed and retry. Very long calls process more reliably on Wi-Fi.',
    };
  }
  if (low.includes('fetch failed') || low.includes('econnreset') || low.includes('network')) {
    return {
      status: 502,
      code: 'NETWORK_ERROR',
      message: 'Connection interrupted during transcription.',
      hint: 'Confirm your internet connection and tap Retry.',
    };
  }
  if (low.includes('abort') || low.includes('cancelled')) {
    return {
      status: 499,
      code: 'STOPPED_BY_USER',
      message: 'Stopped by user.',
      hint: 'Tap Retry whenever you want to resume transcribing this call.',
    };
  }
  return {
    status: 500,
    code: 'TRANSCRIPTION_ERROR',
    message: raw || 'Transcription failed.',
    hint: 'Try AI Fallback or Retry. If it still fails, listen below and paste notes to summarize.',
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sleepCancellable(ms: number, isCancelled: () => boolean): Promise<void> {
  const step = 250;
  let waited = 0;
  while (waited < ms) {
    if (isCancelled()) throw new Error('Cancelled');
    await sleep(Math.min(step, ms - waited));
    waited += step;
  }
}

async function safeUnlink(filePath?: string): Promise<void> {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // Ignore cleanup errors
  }
}

const TRANSCRIBE_TIMEOUT_MS = 45_000;
const FALLBACK_TIMEOUT_MS = 45_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timeout after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function transcribeFastWithHeliumFallback(
  base64Audio: string,
  mimeType: string,
  prompt: string,
  ownerName: string,
  otherName: string,
  isCancelled: () => boolean
): Promise<{ text: string; attempts: number; engine: 'transcribe' | 'ai_fallback' }> {
  const maxPrimaryAttempts = 2;
  let lastError: unknown;
  let totalAttempts = 0;

  for (let attempt = 1; attempt <= maxPrimaryAttempts; attempt++) {
    if (isCancelled()) throw new Error('Cancelled');
    totalAttempts += 1;
    try {
      const interaction = await withTimeout(
        audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            { type: 'audio', data: base64Audio, mime_type: mimeType },
            { type: 'text', text: prompt },
          ],
          store: false,
        }),
        TRANSCRIBE_TIMEOUT_MS,
        'Primary transcription'
      );

      const text = interaction.output_text?.trim() || '';
      if (text) {
        return { text, attempts: totalAttempts, engine: 'transcribe' };
      }
      // Empty response -> immediately try fast gemini-helium fallback
      break;
    } catch (err) {
      lastError = err;
      if (isCancelled()) throw new Error('Cancelled');
      const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
      // Auth errors cannot be fixed by fallback
      if (raw.includes('permission_denied') || raw.includes('api_key_invalid') || raw.includes('403')) {
        throw err;
      }
      if (attempt < maxPrimaryAttempts && isRetryableError(err)) {
        await sleepCancellable(1500, isCancelled);
        continue;
      }
      break;
    }
  }

  if (isCancelled()) throw new Error('Cancelled');

  // Automatic fast fallback using gemini-helium with minimal thinking for low latency
  try {
    totalAttempts += 1;
    const isGenericOther = otherName.toLowerCase() === 'caller';
    const otherRule = isGenericOther
      ? 'the other caller by their real name if spoken, otherwise "Caller:"'
      : `the other caller strictly as "${otherName}:"`;

    const fallback = await withTimeout(
      ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: `Transcribe this phone call accurately and quickly in the spoken language (Devanagari for Hindi, Latin for English). Label the owner strictly as "${ownerName}:" and ${otherRule}. Put each speaker turn on a new line. Do not add commentary or fabricate speech. If truly silent/no speech, output an empty string.`,
        input: [
          { type: 'audio', data: base64Audio, mime_type: mimeType },
          {
            type: 'text',
            text: `Transcribe strictly with speaker labels "${ownerName}:" and "${otherName}:".`,
          },
        ],
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      FALLBACK_TIMEOUT_MS,
      'Fast fallback transcription'
    );

    const fbText = fallback.output_text?.trim() || '';
    return { text: fbText, attempts: totalAttempts, engine: 'ai_fallback' };
  } catch (fbErr) {
    if (isCancelled()) throw new Error('Cancelled');
    throw lastError || fbErr;
  }
}

const SUMMARY_STYLE_INSTRUCTIONS: Record<string, string> = {
  executive:
    'Style: Executive Brief. Give a crisp 2-3 sentence overview of why the call happened and its outcome, followed by high-signal key points, decisions, action items, key details (names/numbers/dates/amounts), tone, and one practical follow-up step.',
  actions:
    'Style: Action-Focused. Prioritize concrete commitments, pending tasks, who owns what, deadlines, amounts/prices, and unanswered questions. Keep the summary tight so nothing actionable is missed.',
  timeline:
    'Style: Chronological Timeline. Order key points in the exact sequence topics were discussed on the call, highlighting shifts, agreements, numbers, and the final conclusion.',
  bilingual:
    'Style: Bilingual (Hindi + English). Write the headline and summary concisely in clear English first followed by a short Hindi (Devanagari) summary line. Mix Hindi/English clarity in key points and action items so either reader understands immediately.',
};

const SUMMARY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string', description: 'Short 4-8 word title describing the call.' },
    summary: { type: 'string', description: 'Clear, concise summary paragraph of the call.' },
    keyPoints: {
      type: 'array',
      items: { type: 'string' },
      description: '3 to 6 crisp, non-repetitive bullet takeaways.',
    },
    decisions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Agreements or conclusions reached on the call (empty array if none).',
    },
    actionItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'Specific follow-up task or commitment.' },
          owner: { type: 'string', description: 'Who is responsible, if stated.' },
          due: { type: 'string', description: 'Deadline or timeframe, if stated.' },
        },
        required: ['task'],
      },
      description: 'Next steps or commitments from the call.',
    },
    importantDetails: {
      type: 'array',
      items: { type: 'string' },
      description: 'Important names, phone numbers, dates, times, amounts, or addresses mentioned.',
    },
    tone: {
      type: 'string',
      description: 'One or two word call tone (e.g., Neutral, Friendly, Urgent, Business, Personal).',
    },
    followUpSuggestion: {
      type: 'string',
      description: 'One brief, practical recommended next step.',
    },
    detectedLanguage: {
      type: 'string',
      description: 'Primary spoken/written language (e.g., Hindi, English, Hinglish).',
    },
    detectedOtherName: {
      type: 'string',
      description: 'Name of the other caller if clearly addressed/introduced in the conversation, else empty string.',
    },
  },
  required: ['headline', 'summary', 'keyPoints', 'decisions', 'actionItems', 'importantDetails', 'tone', 'followUpSuggestion', 'detectedLanguage'],
};

const app = express();
app.use(express.json({ limit: '8mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    maxUploadBytes: MAX_UPLOAD_BYTES,
    supportsFallback: true,
    supportsSummarize: true,
    supportsAskCalls: true,
  });
});

app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
  const filePath = req.file?.path;
  let clientClosed = false;
  req.on('aborted', () => {
    clientClosed = true;
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        code: 'NO_API_KEY',
        error: 'GEMINI_API_KEY is not configured in Secrets.',
        hint: 'Add GEMINI_API_KEY in Settings > Secrets and try again.',
      });
      return;
    }

    const file = req.file;
    if (!file || !filePath) {
      res.status(400).json({
        code: 'NO_FILE',
        error: 'No audio file received.',
        hint: 'Select a valid audio file from your folder and retry.',
      });
      return;
    }

    const fileStat = await fs.promises.stat(filePath);
    if (fileStat.size === 0) {
      res.status(400).json({
        code: 'EMPTY_AUDIO',
        error: 'Audio file is empty (0 bytes).',
        hint: 'The recorder created an empty file with no voice data.',
      });
      return;
    }

    const mimeType = resolveAudioMime(file.originalname, file.mimetype);
    const buffer = await fs.promises.readFile(filePath);
    const base64Audio = buffer.toString('base64');

    const ownerName =
      typeof req.body?.ownerName === 'string' && req.body.ownerName.trim()
        ? req.body.ownerName.trim().slice(0, 40)
        : 'Sudhanshu Sahu';
    const otherName =
      typeof req.body?.otherName === 'string' && req.body.otherName.trim()
        ? req.body.otherName.trim().slice(0, 60)
        : 'Caller';

    const otherRule =
      otherName.toLowerCase() === 'caller'
        ? `label the other person by their real name if clearly spoken in the call, otherwise use "Caller:".`
        : `label the other person strictly as "${otherName}:" on every turn (do not add extra words like "Caller", "Phone", "Number", or "Speaker").`;

    const prompt = [
      'Transcribe this phone call accurately in the spoken language (use Devanagari for Hindi, Latin for English).',
      `There are two speakers: label the device owner/primary user (me) strictly as "${ownerName}:" and ${otherRule}`,
      `Start each speaker turn on a new line prefixed with their exact label and a colon (e.g. "${ownerName}: ..." and "${otherName}: ...").`,
      'Listen carefully to voice tone, pitch, and context so every line is attributed to the right speaker.',
      'Output only the speaker-labeled transcript.',
    ].join(' ');

    const { text: transcriptText, attempts, engine } = await transcribeFastWithHeliumFallback(
      base64Audio,
      mimeType,
      prompt,
      ownerName,
      otherName,
      () => clientClosed
    );

    if (clientClosed) return;

    res.json({
      fileName: file.originalname,
      mimeType,
      sizeBytes: fileStat.size,
      transcript: transcriptText,
      attempts,
      engine,
      ownerSpeaker: ownerName,
      otherSpeaker: otherName,
      detectedLanguage: 'Auto',
      transcribedAt: new Date().toISOString(),
    });
  } catch (err) {
    if (clientClosed || res.headersSent) return;
    const mapped = getStructuredError(err);
    res.status(mapped.status).json({
      code: mapped.code,
      error: mapped.message,
      hint: mapped.hint,
    });
  } finally {
    await safeUnlink(filePath);
  }
});

/**
 * Secondary AI fallback transcription using gemini-helium multimodal audio input.
 * Used from Layout 2 (Issues & Summary) when primary transcription fails or finds no speech
 * (e.g., faint audio, heavy background noise, mixed Hindi/English, or unsupported nuance).
 */
app.post('/api/transcribe-fallback', upload.single('audio'), async (req, res) => {
  const filePath = req.file?.path;
  let clientClosed = false;
  req.on('aborted', () => {
    clientClosed = true;
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        code: 'NO_API_KEY',
        error: 'GEMINI_API_KEY is not configured in Secrets.',
        hint: 'Add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const file = req.file;
    if (!file || !filePath) {
      res.status(400).json({
        code: 'NO_FILE',
        error: 'No audio file received.',
        hint: 'Ensure the recording is still stored on your device.',
      });
      return;
    }

    const fileStat = await fs.promises.stat(filePath);
    if (fileStat.size === 0) {
      res.status(400).json({
        code: 'EMPTY_AUDIO',
        error: 'Audio file is empty (0 bytes).',
        hint: 'No audio exists in this file to analyze.',
      });
      return;
    }

    const mimeType = resolveAudioMime(file.originalname, file.mimetype);
    const buffer = await fs.promises.readFile(filePath);
    const base64Audio = buffer.toString('base64');

    const ownerName =
      typeof req.body?.ownerName === 'string' && req.body.ownerName.trim()
        ? req.body.ownerName.trim().slice(0, 40)
        : 'Sudhanshu Sahu';
    const otherName =
      typeof req.body?.otherName === 'string' && req.body.otherName.trim()
        ? req.body.otherName.trim().slice(0, 60)
        : 'Caller';
    const isGenericOther = otherName.toLowerCase() === 'caller';
    const fallbackOtherInstruction = isGenericOther
      ? 'the other person as their real spoken name if clearly heard, else "Caller:"'
      : `the other person strictly as "${otherName}:" (use only this exact name or mobile number, without extra words)`;

    const maxFallbackAttempts = 6;
    let interaction: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
    let lastFallbackErr: unknown;
    for (let attempt = 1; attempt <= maxFallbackAttempts; attempt++) {
      if (clientClosed) return;
      try {
        interaction = await ai.interactions.create({
          model: 'gemini-helium',
          system_instruction:
            `You are a careful phone-call audio analyst. Listen closely for quiet, muffled, noisy, or mixed Hindi/English speech and distinguish the two voices. Label the device owner strictly as "${ownerName}:" and ${fallbackOtherInstruction}. Never fabricate words. If the audio truly has no intelligible speech (only silence, ringtone, beep, or noise), set hasSpeech to false and explain clearly in reason what is heard.`,
          input: [
            {
              type: 'audio',
              data: base64Audio,
              mime_type: mimeType,
            },
            {
              type: 'text',
              text: `Analyze this phone call recording. Extract any intelligible speech faithfully (Devanagari for Hindi, Latin for English), labeling each speaker turn on a new line strictly as "${ownerName}:" or "${otherName}:". Also report the audio quality and why transcription may have been difficult.`,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                hasSpeech: { type: 'boolean', description: 'True only if real intelligible speech is heard.' },
                transcript: { type: 'string', description: 'Faithful speaker-labeled transcript of any intelligible speech; empty if none.' },
                reason: { type: 'string', description: 'Short explanation of what was heard (e.g., quiet voices, ringtone only, background traffic, silence).' },
                detectedLanguage: { type: 'string', description: 'Spoken language or None.' },
                detectedOtherName: { type: 'string', description: 'Real name of the other caller if heard in the audio, else empty string.' },
                audioQuality: { type: 'string', description: 'Clear, Faint, Noisy, Silent, or Unreadable.' },
              },
              required: ['hasSpeech', 'transcript', 'reason', 'detectedLanguage', 'audioQuality'],
            },
          },
          generation_config: { thinking_level: 'low' },
          store: false,
        });
        break;
      } catch (err) {
        lastFallbackErr = err;
        if (clientClosed) return;
        if (attempt < maxFallbackAttempts && isRetryableError(err)) {
          const delayMs = Math.min(20_000, 1500 * Math.pow(1.6, attempt - 1));
          await sleepCancellable(delayMs, () => clientClosed);
          continue;
        }
        throw err;
      }
    }
    if (!interaction) throw lastFallbackErr;

    if (clientClosed) return;

    const rawJson = interaction.output_text?.trim() || '{}';
    let parsed: {
      hasSpeech?: boolean;
      transcript?: string;
      reason?: string;
      detectedLanguage?: string;
      detectedOtherName?: string;
      audioQuality?: string;
    } = {};
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      parsed = {
        hasSpeech: false,
        transcript: '',
        reason: 'Could not parse AI fallback response.',
        detectedLanguage: 'Unknown',
        audioQuality: 'Unknown',
      };
    }

    res.json({
      hasSpeech: Boolean(parsed.hasSpeech && parsed.transcript?.trim()),
      transcript: (parsed.transcript || '').trim(),
      reason: parsed.reason || '',
      detectedLanguage: parsed.detectedLanguage || 'Auto',
      detectedOtherName: (parsed.detectedOtherName || '').trim(),
      ownerSpeaker: ownerName,
      otherSpeaker: isGenericOther
        ? (parsed.detectedOtherName || '').trim() || otherName
        : otherName,
      audioQuality: parsed.audioQuality || 'Unknown',
      mimeType,
      sizeBytes: fileStat.size,
      engine: 'ai_fallback',
      transcribedAt: new Date().toISOString(),
    });
  } catch (err) {
    if (clientClosed || res.headersSent) return;
    const mapped = getStructuredError(err);
    res.status(mapped.status).json({
      code: mapped.code,
      error: mapped.message,
      hint: mapped.hint,
    });
  } finally {
    await safeUnlink(filePath);
  }
});

/**
 * Best-practice structured call summarization using gemini-helium.
 */
app.post('/api/summarize', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        code: 'NO_API_KEY',
        error: 'GEMINI_API_KEY is not configured in Secrets.',
      });
      return;
    }

    const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
    const styleRaw = typeof req.body?.style === 'string' ? req.body.style : 'executive';
    const style = styleRaw in SUMMARY_STYLE_INSTRUCTIONS ? styleRaw : 'executive';
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.slice(0, 120) : '';
    const ownerName =
      typeof req.body?.ownerName === 'string' && req.body.ownerName.trim()
        ? req.body.ownerName.trim().slice(0, 40)
        : 'Sudhanshu Sahu';
    const otherName =
      typeof req.body?.otherName === 'string' && req.body.otherName.trim()
        ? req.body.otherName.trim().slice(0, 60)
        : 'Caller';

    if (!transcript || transcript.length < 10) {
      res.status(400).json({
        code: 'TEXT_TOO_SHORT',
        error: 'Add at least a few words of transcript or notes to summarize.',
      });
      return;
    }

    // Keep prompt within a generous safe size (~60k chars)
    const clippedTranscript = transcript.slice(0, 60000);
    const styleInstruction = SUMMARY_STYLE_INSTRUCTIONS[style];

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: [
        'You are an expert call-summarization specialist for phone recordings (Hindi, English, and Hinglish).',
        `Refer to the participants naturally by name: "${ownerName}" for the device owner and "${otherName}" for the other person (unless a clearer real name is spoken in the call — if so, report it in detectedOtherName).`,
        'Use exact speaker names in the summary, decisions, and actionItems.owner whenever attribution is clear.',
        'Never invent facts, names, dates, or commitments that are not present in the transcript.',
        'Prefer crisp, scannable language over filler phrases. Omit empty fluff.',
        styleInstruction,
      ].join('\n'),
      input: [
        fileName ? `Call file: ${fileName}` : '',
        `Participants: ${ownerName} & ${otherName}`,
        'Transcript / call notes:',
        clippedTranscript,
      ]
        .filter(Boolean)
        .join('\n\n'),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: SUMMARY_JSON_SCHEMA,
      },
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const rawJson = interaction.output_text?.trim() || '{}';
    const data = JSON.parse(rawJson) as {
      headline?: string;
      summary?: string;
      keyPoints?: string[];
      decisions?: string[];
      actionItems?: Array<{ task: string; owner?: string; due?: string }>;
      importantDetails?: string[];
      tone?: string;
      followUpSuggestion?: string;
      detectedLanguage?: string;
      detectedOtherName?: string;
    };

    res.json({
      headline: (data.headline || '').trim(),
      summary: (data.summary || '').trim(),
      keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints.filter(Boolean) : [],
      decisions: Array.isArray(data.decisions) ? data.decisions.filter(Boolean) : [],
      actionItems: Array.isArray(data.actionItems)
        ? data.actionItems.filter((a) => a && typeof a.task === 'string' && a.task.trim())
        : [],
      importantDetails: Array.isArray(data.importantDetails)
        ? data.importantDetails.filter(Boolean)
        : [],
      tone: (data.tone || '').trim(),
      followUpSuggestion: (data.followUpSuggestion || '').trim(),
      detectedLanguage: (data.detectedLanguage || 'Auto').trim(),
      detectedOtherName: (data.detectedOtherName || '').trim(),
      style,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    const mapped = getStructuredError(err);
    res.status(mapped.status).json({
      code: mapped.code,
      error: mapped.message,
      hint: mapped.hint,
    });
  }
});

/**
 * Relabels speaker turns on an existing transcript using Sudhanshu + the other person's name.
 */
app.post('/api/label-speakers', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured in Secrets.' });
      return;
    }
    const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
    const ownerName =
      typeof req.body?.ownerName === 'string' && req.body.ownerName.trim()
        ? req.body.ownerName.trim().slice(0, 40)
        : 'Sudhanshu Sahu';
    const otherName =
      typeof req.body?.otherName === 'string' && req.body.otherName.trim()
        ? req.body.otherName.trim().slice(0, 60)
        : 'Caller';

    if (!transcript) {
      res.status(400).json({ error: 'No transcript text to relabel.' });
      return;
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: [
        'You rewrite phone call transcripts strictly to label WHO said each line.',
        `Use ONLY "${ownerName}:" and "${otherName}:" as speaker prefixes at the start of each turn (keep every original word and language untouched — do NOT translate, omit, or summarize).`,
        'Use context clues (greetings, who answers, who asks, pronouns, names spoken) to assign turns accurately.',
        'Output only the labeled transcript.',
      ].join('\n'),
      input: transcript.slice(0, 60000),
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const labeled = interaction.output_text?.trim() || transcript;
    res.json({ transcript: labeled, ownerSpeaker: ownerName, otherSpeaker: otherName });
  } catch (err) {
    const mapped = getStructuredError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

const ASK_CALLS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    answer: {
      type: 'string',
      description:
        'Clear, accurate, helpful answer strictly grounded in the provided call recordings. Reply in the same language the user asked (Hindi Devanagari if asked in Hindi, Hinglish if Hinglish, English if English). Use bullet points only when listing multiple calls or action items.',
    },
    matchedCallIds: {
      type: 'array',
      items: { type: 'string' },
      description: 'Exact id values of the calls referenced in the answer (empty if none matched).',
    },
    matchedContacts: {
      type: 'array',
      items: { type: 'string' },
      description: 'Exact contact names/numbers referenced in the answer.',
    },
  },
  required: ['answer', 'matchedCallIds', 'matchedContacts'],
};

interface AskCallRecordInput {
  id?: unknown;
  contact?: unknown;
  fileName?: unknown;
  date?: unknown;
  durationSec?: unknown;
  driveSynced?: unknown;
  headline?: unknown;
  summary?: unknown;
  decisions?: unknown;
  actionItems?: unknown;
  importantDetails?: unknown;
  transcript?: unknown;
}

interface AskTurnInput {
  role?: unknown;
  text?: unknown;
}

/**
 * Call-memory assistant powered by gemini-helium.
 * Answers questions like "राहुल से क्या बात हुई थी?" or "9876543210 के साथ क्या तय हुआ?"
 * strictly from the user's real call transcripts and summaries.
 */
app.post('/api/ask-calls', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        code: 'NO_API_KEY',
        error: 'GEMINI_API_KEY is not configured in Secrets.',
      });
      return;
    }

    const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1000) : '';
    if (!question) {
      res.status(400).json({ error: 'Please type a question about your calls.' });
      return;
    }

    const ownerName =
      typeof req.body?.ownerName === 'string' && req.body.ownerName.trim()
        ? req.body.ownerName.trim().slice(0, 50)
        : 'Sudhanshu Sahu';
    const contactFilter =
      typeof req.body?.contactFilter === 'string' ? req.body.contactFilter.trim().slice(0, 80) : '';

    const rawCalls = Array.isArray(req.body?.calls) ? (req.body.calls as AskCallRecordInput[]) : [];
    const rawHistory = Array.isArray(req.body?.history) ? (req.body.history as AskTurnInput[]) : [];

    if (rawCalls.length === 0) {
      res.json({
        answer:
          'अभी कोई ट्रांसक्रिप्ट उपलब्ध नहीं है। पहले कॉल रिकॉर्डिंग वाला फ़ोल्डर चुनें और ट्रांसक्रिप्शन पूरा होने दें।',
        matchedCallIds: [],
        matchedContacts: [],
      });
      return;
    }

    // Build compact, budgeted context (~85k chars max) across up to 80 calls
    const maxTotalChars = 85_000;
    let usedChars = 0;
    const formattedCalls: string[] = [];

    for (const c of rawCalls.slice(0, 80)) {
      if (usedChars >= maxTotalChars) break;
      const id = typeof c?.id === 'string' ? c.id.slice(0, 80) : '';
      if (!id) continue;
      const contact = typeof c.contact === 'string' ? c.contact.slice(0, 80) : 'Caller';
      const fileName = typeof c.fileName === 'string' ? c.fileName.slice(0, 120) : '';
      const date = typeof c.date === 'string' ? c.date.slice(0, 40) : '';
      const headline = typeof c.headline === 'string' ? c.headline.slice(0, 160) : '';
      const summary = typeof c.summary === 'string' ? c.summary.slice(0, 800) : '';
      const decisions = Array.isArray(c.decisions)
        ? c.decisions.filter((x): x is string => typeof x === 'string').slice(0, 8).join(' | ')
        : '';
      const actions = Array.isArray(c.actionItems)
        ? c.actionItems
            .filter((x): x is string => typeof x === 'string')
            .slice(0, 10)
            .join(' | ')
        : '';
      const details = Array.isArray(c.importantDetails)
        ? c.importantDetails.filter((x): x is string => typeof x === 'string').slice(0, 10).join(' | ')
        : '';
      const remaining = Math.max(0, maxTotalChars - usedChars - 400);
      const perCallTranscriptCap = Math.min(2800, remaining);
      const transcript =
        typeof c.transcript === 'string' ? c.transcript.trim().slice(0, perCallTranscriptCap) : '';

      const block = [
        `[CALL id="${id}" contact="${contact}" date="${date}" drive="${Boolean(c.driveSynced)}"]`,
        fileName ? `File: ${fileName}` : '',
        headline ? `Headline: ${headline}` : '',
        summary ? `Summary: ${summary}` : '',
        decisions ? `Decisions: ${decisions}` : '',
        actions ? `ActionItems: ${actions}` : '',
        details ? `Details: ${details}` : '',
        transcript ? `Transcript:\n${transcript}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      formattedCalls.push(block);
      usedChars += block.length;
    }

    const recentTurns = rawHistory
      .slice(-6)
      .filter((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string' && t.text.trim())
      .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${String(t.text).trim().slice(0, 600)}`)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: [
        `You are CallScribe's private call-history assistant for ${ownerName}.`,
        'Answer the user strictly using ONLY the call records provided below.',
        'Match names, Hindi/Devanagari spellings, partial names, and phone numbers carefully (for example "राहुल" matches "Rahul Sharma" and vice versa).',
        'Whenever you mention what was discussed, mention the caller name/number and date briefly so it is easy to verify.',
        'Include exact id values in matchedCallIds for every call you used.',
        'If no matching call exists in the provided records, clearly say you could not find a call with that name/number or detail — NEVER invent or guess conversations.',
        'Reply in the SAME language the user used (Hindi Devanagari if they ask in Hindi, Hinglish if Hinglish, English if English). Keep answers clear, direct, and easy to scan on a phone screen.',
      ].join('\n'),
      input: [
        contactFilter ? `Focused contact folder: ${contactFilter}` : '',
        recentTurns ? `Recent conversation:\n${recentTurns}` : '',
        `CALL RECORDS (${formattedCalls.length}):\n\n${formattedCalls.join('\n\n---\n\n')}`,
        `User question: ${question}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: ASK_CALLS_JSON_SCHEMA,
      },
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const rawJson = interaction.output_text?.trim() || '{}';
    let parsed: { answer?: string; matchedCallIds?: string[]; matchedContacts?: string[] } = {};
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      parsed = { answer: interaction.output_text?.trim() || 'Could not generate an answer.' };
    }

    const validIds = new Set(rawCalls.map((c) => (typeof c?.id === 'string' ? c.id : '')).filter(Boolean));
    const matchedCallIds = Array.isArray(parsed.matchedCallIds)
      ? parsed.matchedCallIds.filter((id): id is string => typeof id === 'string' && validIds.has(id))
      : [];
    const matchedContacts = Array.isArray(parsed.matchedContacts)
      ? parsed.matchedContacts.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];

    res.json({
      answer: (parsed.answer || '').trim() || 'No matching details found in your calls.',
      matchedCallIds,
      matchedContacts,
    });
  } catch (err) {
    const mapped = getStructuredError(err);
    res.status(mapped.status).json({
      code: mapped.code,
      error: mapped.message,
      hint: mapped.hint,
    });
  }
});

// JSON error handler for multer/body errors so client never receives HTML error pages
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err) {
    const mapped = getStructuredError(err);
    res.status(mapped.status).json({
      code: mapped.code,
      error: mapped.message,
      hint: mapped.hint,
    });
    return;
  }
  next();
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`CallScribe server listening on http://localhost:${PORT}`);
  });

  // No artificial time limit on long call recordings — transcription takes top priority
  server.requestTimeout = 0;
  server.timeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 120_000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
