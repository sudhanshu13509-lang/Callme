import { jsPDF } from 'jspdf';
import type { CallRecordingItem } from '../types';
import { formatBytes, parseSpeakerTurns } from './format';

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = '';
          for (const ch of Array.from(word)) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines;
}

interface DrawBlock {
  text: string;
  font: string;
  color: string;
  lineHeight: number;
  spaceAfter?: number;
  isDivider?: boolean;
  isHeading?: boolean;
  speakerPrefix?: string;
  speakerColor?: string;
}

/**
 * Generates a high-contrast black-background (#000000) A4 PDF transcript
 * using the browser's native Devanagari/Latin font shaper so Hindi and English
 * render cleanly right after each call, including optional smart summary sections.
 */
export async function generateTranscriptPdfBlob(item: CallRecordingItem): Promise<Blob> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  const PAGE_W = 1240;
  const PAGE_H = 1754;
  const MARGIN_X = 88;
  const MARGIN_TOP = 92;
  const MARGIN_BOTTOM = 100;
  const CONTENT_W = PAGE_W - MARGIN_X * 2;

  const fontStack = '"Noto Sans Devanagari", "Plus Jakarta Sans", sans-serif';
  const monoStack = '"JetBrains Mono", monospace';
  const result = item.result;

  const recordedDate = new Date(item.lastModified).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const blocks: DrawBlock[] = [
    {
      text: result?.headline ? 'CALL SUMMARY & TRANSCRIPT' : 'CALL TRANSCRIPT',
      font: `500 20px ${monoStack}`,
      color: '#2DD4BF',
      lineHeight: 30,
      spaceAfter: 10,
    },
    {
      text: result?.headline || item.baseName,
      font: `600 34px ${fontStack}`,
      color: '#FFFFFF',
      lineHeight: 48,
      spaceAfter: 12,
    },
    {
      text: `${item.fileName}  ·  ${formatBytes(item.sizeBytes)}  ·  ${recordedDate}${
        result?.tone ? `  ·  ${result.tone}` : ''
      }`,
      font: `400 19px ${monoStack}`,
      color: '#9CA3AF',
      lineHeight: 30,
      spaceAfter: 8,
    },
    ...(result?.ownerSpeaker || item.ownerSpeaker
      ? [
          {
            text: `Speakers: ${result?.ownerSpeaker || item.ownerSpeaker || 'Sudhanshu Sahu'}  ·  ${
              result?.otherSpeaker || item.otherSpeaker || 'Caller'
            }`,
            font: `500 18px ${monoStack}`,
            color: '#2DD4BF',
            lineHeight: 28,
            spaceAfter: 14,
          },
        ]
      : []),
    {
      text: '',
      font: `400 20px ${fontStack}`,
      color: '#27272A',
      lineHeight: 2,
      spaceAfter: 28,
      isDivider: true,
    },
  ];

  const hasSummarySection = Boolean(
    result?.summary ||
      (result?.keyPoints && result.keyPoints.length > 0) ||
      (result?.decisions && result.decisions.length > 0) ||
      (result?.actionItems && result.actionItems.length > 0) ||
      (result?.importantDetails && result.importantDetails.length > 0) ||
      result?.followUpSuggestion
  );

  if (result?.summary) {
    blocks.push({
      text: 'Summary',
      font: `600 22px ${fontStack}`,
      color: '#2DD4BF',
      lineHeight: 34,
      spaceAfter: 6,
      isHeading: true,
    });
    blocks.push({
      text: result.summary,
      font: `400 23px ${fontStack}`,
      color: '#F3F4F6',
      lineHeight: 38,
      spaceAfter: 22,
    });
  }

  if (result?.keyPoints && result.keyPoints.length > 0) {
    blocks.push({
      text: 'Key Points',
      font: `600 21px ${fontStack}`,
      color: '#2DD4BF',
      lineHeight: 34,
      spaceAfter: 6,
      isHeading: true,
    });
    for (const pt of result.keyPoints) {
      blocks.push({
        text: `• ${pt}`,
        font: `400 22px ${fontStack}`,
        color: '#E5E7EB',
        lineHeight: 36,
        spaceAfter: 8,
      });
    }
    blocks.push({ text: '', font: `400 10px ${fontStack}`, color: '#000000', lineHeight: 10 });
  }

  if (result?.decisions && result.decisions.length > 0) {
    blocks.push({
      text: 'Decisions',
      font: `600 21px ${fontStack}`,
      color: '#2DD4BF',
      lineHeight: 34,
      spaceAfter: 6,
      isHeading: true,
    });
    for (const dec of result.decisions) {
      blocks.push({
        text: `• ${dec}`,
        font: `400 22px ${fontStack}`,
        color: '#E5E7EB',
        lineHeight: 36,
        spaceAfter: 8,
      });
    }
    blocks.push({ text: '', font: `400 10px ${fontStack}`, color: '#000000', lineHeight: 10 });
  }

  if (result?.actionItems && result.actionItems.length > 0) {
    blocks.push({
      text: 'Action Items',
      font: `600 21px ${fontStack}`,
      color: '#2DD4BF',
      lineHeight: 34,
      spaceAfter: 6,
      isHeading: true,
    });
    for (const ai of result.actionItems) {
      const meta = [ai.owner, ai.due].filter(Boolean).join(' · ');
      blocks.push({
        text: `□ ${ai.task}${meta ? ` (${meta})` : ''}`,
        font: `400 22px ${fontStack}`,
        color: '#E5E7EB',
        lineHeight: 36,
        spaceAfter: 8,
      });
    }
    blocks.push({ text: '', font: `400 10px ${fontStack}`, color: '#000000', lineHeight: 10 });
  }

  if (result?.importantDetails && result.importantDetails.length > 0) {
    blocks.push({
      text: 'Key Details (Names, Dates, Amounts)',
      font: `600 21px ${fontStack}`,
      color: '#2DD4BF',
      lineHeight: 34,
      spaceAfter: 6,
      isHeading: true,
    });
    for (const d of result.importantDetails) {
      blocks.push({
        text: `• ${d}`,
        font: `400 21px ${fontStack}`,
        color: '#D4D4D8',
        lineHeight: 34,
        spaceAfter: 6,
      });
    }
    blocks.push({ text: '', font: `400 10px ${fontStack}`, color: '#000000', lineHeight: 10 });
  }

  if (result?.followUpSuggestion) {
    blocks.push({
      text: 'Next Step',
      font: `600 20px ${fontStack}`,
      color: '#2DD4BF',
      lineHeight: 32,
      spaceAfter: 4,
      isHeading: true,
    });
    blocks.push({
      text: result.followUpSuggestion,
      font: `400 22px ${fontStack}`,
      color: '#E5E7EB',
      lineHeight: 36,
      spaceAfter: 20,
    });
  }

  if (hasSummarySection) {
    blocks.push({
      text: '',
      font: `400 20px ${fontStack}`,
      color: '#27272A',
      lineHeight: 2,
      spaceAfter: 26,
      isDivider: true,
    });
    blocks.push({
      text: 'Full Transcript',
      font: `600 21px ${fontStack}`,
      color: '#2DD4BF',
      lineHeight: 34,
      spaceAfter: 10,
      isHeading: true,
    });
  }

  const ownerLabel = result?.ownerSpeaker || item.ownerSpeaker || 'Sudhanshu Sahu';
  const turns = parseSpeakerTurns(
    result?.transcript || 'No transcript available.',
    ownerLabel
  );

  for (const turn of turns) {
    if (turn.speaker) {
      blocks.push({
        text: turn.text,
        speakerPrefix: turn.speaker,
        speakerColor: turn.isOwner ? '#2DD4BF' : '#FDE68A',
        font: `400 24px ${fontStack}`,
        color: '#F9FAFB',
        lineHeight: 40,
        spaceAfter: 20,
      });
    } else {
      blocks.push({
        text: turn.text,
        font: `400 24px ${fontStack}`,
        color: '#F9FAFB',
        lineHeight: 40,
        spaceAfter: 16,
      });
    }
  }

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = PAGE_W;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d')!;

  const pages: HTMLCanvasElement[] = [];

  const createBlackPage = () => {
    const c = document.createElement('canvas');
    c.width = PAGE_W;
    c.height = PAGE_H;
    const ctx = c.getContext('2d')!;
    // Solid pure black background as requested
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    return { canvas: c, ctx };
  };

  let current = createBlackPage();
  let y = MARGIN_TOP;

  const nextPage = () => {
    pages.push(current.canvas);
    current = createBlackPage();
    y = MARGIN_TOP;
  };

  for (const block of blocks) {
    if (block.isDivider) {
      if (y + 20 > PAGE_H - MARGIN_BOTTOM) nextPage();
      current.ctx.fillStyle = block.color;
      current.ctx.fillRect(MARGIN_X, y, CONTENT_W, 1.5);
      y += block.spaceAfter || 20;
      continue;
    }

    if (!block.text) {
      y += block.lineHeight;
      continue;
    }

    const hasAccentRail = Boolean(block.speakerPrefix);
    const railPad = hasAccentRail ? 22 : 0;
    const drawX = MARGIN_X + railPad;
    const drawW = CONTENT_W - railPad;

    if (block.speakerPrefix) {
      const labelFont = `600 20px ${fontStack}`;
      if (y + block.lineHeight + 36 > PAGE_H - MARGIN_BOTTOM) {
        nextPage();
      }
      const accentColor = block.speakerColor || '#2DD4BF';
      current.ctx.fillStyle = accentColor;
      current.ctx.fillRect(MARGIN_X, y + 4, 4, 24);
      current.ctx.font = labelFont;
      current.ctx.fillStyle = accentColor;
      current.ctx.textBaseline = 'top';
      current.ctx.fillText(block.speakerPrefix, drawX, y);
      y += 32;
    }

    mctx.font = block.font;
    const lines = wrapTextLines(mctx, block.text, drawW);

    current.ctx.font = block.font;
    current.ctx.fillStyle = block.color;
    current.ctx.textBaseline = 'top';

    if (block.isHeading && y + block.lineHeight * 3 > PAGE_H - MARGIN_BOTTOM) {
      nextPage();
    }

    for (const line of lines) {
      if (y + block.lineHeight > PAGE_H - MARGIN_BOTTOM) {
        nextPage();
        current.ctx.font = block.font;
        current.ctx.fillStyle = block.color;
        current.ctx.textBaseline = 'top';
      }
      if (hasAccentRail) {
        current.ctx.fillStyle = block.speakerColor === '#FDE68A' ? 'rgba(253,230,138,0.28)' : 'rgba(45,212,191,0.32)';
        current.ctx.fillRect(MARGIN_X, y + 4, 4, block.lineHeight - 4);
        current.ctx.fillStyle = block.color;
      }
      if (line.trim()) {
        current.ctx.fillText(line, drawX, y);
      }
      y += block.lineHeight;
    }

    y += block.spaceAfter || 0;
  }

  pages.push(current.canvas);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pages.forEach((canvas, idx) => {
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#27272A';
    ctx.fillRect(MARGIN_X, PAGE_H - 68, CONTENT_W, 1);
    ctx.font = `400 18px ${monoStack}`;
    ctx.fillStyle = '#71717A';
    ctx.textBaseline = 'top';
    ctx.fillText(item.pdfFileName, MARGIN_X, PAGE_H - 52);
    const pageLabel = `${idx + 1} / ${pages.length}`;
    const labelW = ctx.measureText(pageLabel).width;
    ctx.fillText(pageLabel, PAGE_W - MARGIN_X - labelW, PAGE_H - 52);

    if (idx > 0) doc.addPage();
    doc.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  });

  return doc.output('blob');
}
