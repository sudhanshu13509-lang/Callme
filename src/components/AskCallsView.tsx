import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Folder,
  Loader2,
  MessageSquareText,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { CallRecordingItem } from '../types';
import { buildCallerFolderName, formatDateShort } from '../lib/format';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  matchedCallIds?: string[];
  createdAt: number;
  isError?: boolean;
}

interface AskCallsViewProps {
  items: CallRecordingItem[];
  ownerName: string;
  initialContactFilter?: string;
  onClearInitialContact?: () => void;
  onOpenTranscript: (item: CallRecordingItem) => void;
}

const CHAT_STORAGE_KEY = 'callscribe_ask_history_v1';

function loadChatHistory(): ChatMessage[] {
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatMessage[];
    return Array.isArray(parsed) ? parsed.slice(-40) : [];
  } catch {
    return [];
  }
}

export const AskCallsView: React.FC<AskCallsViewProps> = ({
  items,
  ownerName,
  initialContactFilter = '',
  onClearInitialContact,
  onOpenTranscript,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(loadChatHistory);
  const [input, setInput] = useState('');
  const [contactFilter, setContactFilter] = useState<string>(initialContactFilter);
  const [isAsking, setIsAsking] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialContactFilter) {
      setContactFilter(initialContactFilter);
      onClearInitialContact?.();
    }
  }, [initialContactFilter, onClearInitialContact]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-40)));
    } catch {
      // Ignore quota issues
    }
  }, [messages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isAsking]);

  const doneCalls = useMemo(
    () =>
      items
        .filter((i) => i.status === 'done' && (i.result?.transcript || i.result?.summary))
        .sort((a, b) => b.lastModified - a.lastModified),
    [items]
  );

  const contactNameOf = (item: CallRecordingItem) =>
    buildCallerFolderName(
      item.originalName,
      item.result?.otherSpeaker || item.otherSpeaker,
      item.result?.ownerSpeaker || item.ownerSpeaker || ownerName,
      item.baseName
    );

  const contactOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const c of doneCalls) {
      const name = contactNameOf(c);
      const key = name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(name);
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneCalls, ownerName]);

  const callMap = useMemo(() => {
    const m = new Map<string, CallRecordingItem>();
    for (const it of items) m.set(it.id, it);
    return m;
  }, [items]);

  const suggestedPrompts = useMemo(() => {
    if (contactFilter) {
      return [
        `${contactFilter} के साथ मेरी क्या बात हुई थी?`,
        `${contactFilter} से कोई काम या पेमेंट तय हुआ था?`,
        `${contactFilter} की आखिरी कॉल का summary बताओ`,
      ];
    }
    const first = contactOptions[0];
    return [
      first
        ? `${first} के साथ मेरी क्या बात हुई थी?`
        : 'मेरी आखिरी कॉल किससे हुई और क्या बात हुई?',
      'कौन-कौन से ज़रूरी काम (action items) बाकी हैं?',
      'पिछली कॉल्स में कोई तारीख या पैसों की बात हुई थी?',
    ];
  }, [contactFilter, contactOptions]);

  const handleAsk = async (questionText?: string) => {
    const q = (questionText ?? input).trim();
    if (!q || isAsking) return;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q,
      createdAt: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    if (!questionText) setInput('');
    setIsAsking(true);

    try {
      // Score calls so matching names/numbers/keywords are always prioritized inside the server budget
      const tokens = q
        .toLowerCase()
        .split(/[\s,?.!।]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2);
      const filterLower = contactFilter.trim().toLowerCase();

      const candidates = doneCalls
        .filter((c) => {
          if (!filterLower) return true;
          return contactNameOf(c).toLowerCase() === filterLower;
        })
        .map((c) => {
          const contact = contactNameOf(c);
          const hay = [
            contact,
            c.baseName,
            c.result?.headline || '',
            c.result?.summary || '',
            (c.result?.decisions || []).join(' '),
            (c.result?.importantDetails || []).join(' '),
            c.result?.transcript || '',
          ]
            .join(' ')
            .toLowerCase();
          let score = 0;
          for (const tk of tokens) {
            if (contact.toLowerCase().includes(tk)) score += 10;
            else if (hay.includes(tk)) score += 2;
          }
          return { c, contact, score };
        })
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return b.c.lastModified - a.c.lastModified;
        })
        .slice(0, 60)
        .map(({ c, contact }) => ({
          id: c.id,
          contact,
          fileName: c.baseName,
          date: formatDateShort(c.lastModified),
          durationSec: c.durationSec,
          driveSynced: Boolean(c.driveSynced),
          headline: c.result?.headline || '',
          summary: c.result?.summary || '',
          decisions: c.result?.decisions || [],
          actionItems: (c.result?.actionItems || []).map(
            (a) => `${a.task}${a.owner ? ` (${a.owner})` : ''}${a.due ? ` - ${a.due}` : ''}`
          ),
          importantDetails: c.result?.importantDetails || [],
          transcript: c.result?.transcript || '',
        }));

      const resp = await fetch('/api/ask-calls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          ownerName,
          contactFilter,
          calls: candidates,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        }),
      });

      const payload = (await resp.json().catch(() => ({}))) as {
        answer?: string;
        matchedCallIds?: string[];
        error?: string;
      };

      if (!resp.ok) {
        throw new Error(payload.error || 'Could not search your calls right now.');
      }

      const aiMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: payload.answer || 'No matching details found in your calls.',
        matchedCallIds: payload.matchedCallIds || [],
        createdAt: Date.now(),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      const errMsg: ChatMessage = {
        id: `e_${Date.now()}`,
        role: 'assistant',
        text: err instanceof Error ? err.message : 'Connection error. Please try again.',
        createdAt: Date.now(),
        isError: true,
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsAsking(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 min-h-[calc(100vh-120px)]">
      {/* Scope bar: All contacts or a specific person folder */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-[#0D0D0F] border border-[#222226]">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Folder className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" strokeWidth={1.7} />
          <select
            value={contactFilter}
            onChange={(e) => setContactFilter(e.target.value)}
            aria-label="Filter by contact folder"
            className="bg-transparent text-xs text-white focus:outline-none truncate flex-1 min-w-0 cursor-pointer"
          >
            <option value="" className="bg-[#0D0D0F] text-white">
              All contacts ({doneCalls.length} calls)
            </option>
            {contactOptions.map((name) => (
              <option key={name} value={name} className="bg-[#0D0D0F] text-white">
                {name}
              </option>
            ))}
          </select>
          {contactFilter && (
            <button
              type="button"
              onClick={() => setContactFilter('')}
              className="p-1 text-[#71717A] hover:text-white cursor-pointer shrink-0"
              aria-label="Clear contact filter"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => setMessages([])}
            className="inline-flex items-center gap-1 min-h-[26px] px-2 rounded-lg text-[11px] text-[#71717A] hover:text-[#FCA5A5] cursor-pointer shrink-0"
          >
            <Trash2 className="w-3 h-3" strokeWidth={1.6} />
            <span>Clear</span>
          </button>
        )}
      </div>

      {/* Chat Thread */}
      <div className="flex-1 space-y-3 overflow-y-auto pb-2">
        {messages.length === 0 ? (
          <div className="py-10 flex flex-col items-center justify-center gap-4 text-center">
            <div className="w-11 h-11 rounded-2xl bg-[#0D211F] border border-[#14B8A6]/30 flex items-center justify-center text-[#2DD4BF]">
              <MessageSquareText className="w-5 h-5" strokeWidth={1.6} />
            </div>
            <div className="space-y-1 max-w-[280px]">
              <h2 className="text-sm font-medium text-white">Ask about any call</h2>
              <p className="text-xs text-[#71717A] leading-relaxed">
                नाम या मोबाइल नंबर लिखकर पूछें — किसी भी व्यक्ति से हुई पूरी बातचीत तुरंत जानें।
              </p>
            </div>

            {doneCalls.length === 0 ? (
              <p className="text-[11px] text-[#FCD34D]">
                पहले Calls सेक्शन में फ़ोल्डर चुनकर रिकॉर्डिंग ट्रांसक्रिप्ट करें।
              </p>
            ) : (
              <div className="w-full max-w-sm space-y-1.5">
                {suggestedPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleAsk(prompt)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0D0D0F] border border-[#222226] hover:border-[#14B8A6]/45 text-left text-xs text-[#D4D4D8] hover:text-white transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-1.5 ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-[#0F766E] text-white'
                    : msg.isError
                      ? 'bg-[#2A1010] border border-[#5C1D1D] text-[#FCA5A5]'
                      : 'bg-[#0D0D0F] border border-[#222226] text-[#F4F4F5]'
                }`}
              >
                {msg.text}
              </div>

              {msg.matchedCallIds && msg.matchedCallIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 max-w-[92%]">
                  {msg.matchedCallIds.map((cid) => {
                    const cited = callMap.get(cid);
                    if (!cited) return null;
                    return (
                      <button
                        key={cid}
                        type="button"
                        onClick={() => onOpenTranscript(cited)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0D0D0F] border border-[#26262B] hover:border-[#14B8A6]/45 text-[11px] text-[#2DD4BF] cursor-pointer max-w-full"
                      >
                        <FileText className="w-3 h-3 shrink-0" strokeWidth={1.6} />
                        <span className="truncate max-w-[160px] font-mono">
                          {cited.baseName}
                        </span>
                        <span className="text-[#52525B] shrink-0">
                          {formatDateShort(cited.lastModified)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))
        )}

        {isAsking && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-[#0D0D0F] border border-[#222226] w-fit text-xs text-[#A1A1AA]">
            <Loader2 className="w-3.5 h-3.5 text-[#2DD4BF] animate-spin" />
            <span>Searching your calls…</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Input composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleAsk();
        }}
        className="sticky bottom-2 flex items-center gap-2 p-1.5 rounded-2xl bg-[#0D0D0F] border border-[#26262B] focus-within:border-[#14B8A6]/60"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            contactFilter
              ? `Ask about ${contactFilter}…`
              : 'नाम लिखकर पूछें — e.g. राहुल से क्या बात हुई?'
          }
          className="flex-1 min-w-0 bg-transparent px-2.5 py-2 text-xs text-white placeholder-[#52525B] focus:outline-none"
        />
        <button
          type="submit"
          disabled={!input.trim() || isAsking}
          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-40 text-white cursor-pointer shrink-0"
          aria-label="Send question"
        >
          <Send className="w-4 h-4" strokeWidth={1.7} />
        </button>
      </form>
    </section>
  );
};
