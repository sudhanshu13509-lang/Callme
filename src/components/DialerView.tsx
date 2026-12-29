import React, { useMemo, useState } from 'react';
import {
  Check,
  Delete,
  Phone,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { CallRecordingItem, SavedContact } from '../types';
import {
  buildCallerFolderName,
  extractPhoneNumber,
  formatDateShort,
  normalizePhoneKey,
} from '../lib/format';

interface DialerViewProps {
  items: CallRecordingItem[];
  contacts: SavedContact[];
  ownerName: string;
  onSaveContact: (name: string, phone: string) => void;
  onOpenContacts: () => void;
  onOpenCallByName: (name: string) => void;
  onFlash: (msg: string, isError?: boolean) => void;
}

const KEYS: Array<{ d: string; sub: string }> = [
  { d: '1', sub: '' },
  { d: '2', sub: 'ABC' },
  { d: '3', sub: 'DEF' },
  { d: '4', sub: 'GHI' },
  { d: '5', sub: 'JKL' },
  { d: '6', sub: 'MNO' },
  { d: '7', sub: 'PQRS' },
  { d: '8', sub: 'TUV' },
  { d: '9', sub: 'WXYZ' },
  { d: '*', sub: '' },
  { d: '0', sub: '+' },
  { d: '#', sub: '' },
];

export const DialerView: React.FC<DialerViewProps> = ({
  items,
  contacts,
  ownerName,
  onSaveContact,
  onOpenContacts,
  onOpenCallByName,
  onFlash,
}) => {
  const [number, setNumber] = useState('');
  const [showSave, setShowSave] = useState(false);
  const [saveName, setSaveName] = useState('');

  const matchedContact = useMemo(() => {
    const key = normalizePhoneKey(number);
    if (!key || key.length < 4) return null;
    const saved = contacts.find((c) => {
      const ck = normalizePhoneKey(c?.phone || '');
      return ck.length > 0 && (ck.endsWith(key) || ck === key);
    });
    if (saved) return saved;
    // Also match from recent call filenames
    for (const it of items) {
      if (!it) continue;
      const ph = extractPhoneNumber(it.originalName || '') || extractPhoneNumber(it.otherSpeaker || '');
      if (ph && normalizePhoneKey(ph).includes(key)) {
        const label = buildCallerFolderName(
          it.originalName || '',
          it.result?.otherSpeaker || it.otherSpeaker,
          ownerName,
          it.baseName
        );
        return { id: `h_${ph}`, name: label, phone: ph, updatedAt: it.lastModified || 0 };
      }
    }
    return null;
  }, [contacts, items, number, ownerName]);

  const recents = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ name: string; phone: string; latestTs: number; count: number }> = [];
    const sorted = items
      .filter((it): it is CallRecordingItem => Boolean(it && typeof it === 'object'))
      .sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));
    for (const it of sorted) {
      const phone =
        extractPhoneNumber(it.originalName || '') ||
        extractPhoneNumber(it.otherSpeaker || '') ||
        '';
      const phoneKey = normalizePhoneKey(phone);
      const savedMatch = phoneKey
        ? contacts.find((c) => normalizePhoneKey(c?.phone || '') === phoneKey)
        : undefined;
      const name =
        savedMatch?.name ||
        buildCallerFolderName(
          it.originalName || '',
          it.result?.otherSpeaker || it.otherSpeaker,
          ownerName,
          it.baseName
        ) ||
        'Caller';
      const groupKey = phoneKey || name.toLowerCase();
      if (seen.has(groupKey)) {
        const existing = list.find((r) => (normalizePhoneKey(r.phone) || r.name.toLowerCase()) === groupKey);
        if (existing) existing.count++;
        continue;
      }
      seen.add(groupKey);
      list.push({ name, phone: savedMatch?.phone || phone, latestTs: it.lastModified || 0, count: 1 });
    }
    return list.slice(0, 6);
  }, [contacts, items, ownerName]);

  const handleDial = (target?: string) => {
    const clean = (target ?? number).replace(/[^\d+*#]/g, '').trim();
    if (!clean) {
      onFlash('Enter a number to call.', true);
      return;
    }
    const a = document.createElement('a');
    a.href = `tel:${clean}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const n = saveName.trim();
    const p = number.trim();
    if (!n || !p) return;
    onSaveContact(n, p);
    setSaveName('');
    setShowSave(false);
    onFlash(`Saved ${n}`);
  };

  return (
    <section className="max-w-xs mx-auto w-full flex flex-col gap-4 pt-1 pb-2">
      {/* Clean phone number display */}
      <div className="min-h-[76px] flex flex-col items-center justify-center gap-1 text-center px-1">
        <input
          type="tel"
          value={number}
          onChange={(e) => setNumber(e.target.value.replace(/[^\d+*#\s-]/g, ''))}
          placeholder="Phone number"
          className="w-full text-center bg-transparent text-[30px] font-medium tracking-wider text-white placeholder-[#3F3F46] focus:outline-none tabular-nums"
        />
        {matchedContact ? (
          <div className="text-xs font-medium text-[#2DD4BF] truncate max-w-full">
            {matchedContact.name}
          </div>
        ) : number.replace(/\D/g, '').length >= 7 ? (
          <button
            type="button"
            onClick={() => setShowSave((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] text-[#A1A1AA] hover:text-[#2DD4BF] cursor-pointer"
          >
            <UserPlus className="w-3 h-3" strokeWidth={1.7} />
            <span>Add contact</span>
          </button>
        ) : (
          <div className="h-4" />
        )}
      </div>

      {/* Inline save-contact prompt */}
      {showSave && (
        <form
          onSubmit={handleSave}
          className="rounded-xl bg-[#0D0D0F] border border-[#222226] p-2 flex items-center gap-1.5"
        >
          <input
            type="text"
            autoFocus
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            placeholder="Name"
            className="flex-1 min-w-0 bg-black border border-[#26262B] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#14B8A6]"
          />
          <button
            type="submit"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg bg-[#0F766E] text-white cursor-pointer"
            aria-label="Save contact"
          >
            <Check className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowSave(false)}
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-white cursor-pointer"
            aria-label="Cancel"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* Minimal OLED numeric keypad */}
      <div className="grid grid-cols-3 gap-y-3 gap-x-5 px-2">
        {KEYS.map((k) => (
          <button
            key={k.d}
            type="button"
            onClick={() => setNumber((prev) => prev + k.d)}
            onContextMenu={(e) => {
              if (k.d === '0') {
                e.preventDefault();
                setNumber((prev) => prev + '+');
              }
            }}
            className="h-[64px] rounded-full bg-[#0D0D0F] hover:bg-[#17171B] active:bg-[#222228] border border-[#1B1B1F] flex flex-col items-center justify-center transition-colors cursor-pointer select-none"
          >
            <span className="text-[24px] font-normal text-white leading-none">{k.d}</span>
            {k.sub && (
              <span className="text-[9px] tracking-[0.18em] text-[#52525B] mt-0.5">
                {k.sub}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Primary dial row */}
      <div className="grid grid-cols-3 items-center justify-items-center px-2 pt-1">
        <button
          type="button"
          onClick={onOpenContacts}
          className="w-12 h-12 rounded-full flex items-center justify-center text-[#71717A] hover:text-white hover:bg-[#141418] cursor-pointer"
          aria-label="Contacts"
        >
          <Users className="w-5 h-5" strokeWidth={1.6} />
        </button>

        <button
          type="button"
          onClick={() => handleDial()}
          className="w-[64px] h-[64px] rounded-full bg-[#0F766E] hover:bg-[#115E59] active:scale-95 flex items-center justify-center text-white transition-all cursor-pointer"
          aria-label="Call"
        >
          <Phone className="w-6 h-6" strokeWidth={1.9} />
        </button>

        <button
          type="button"
          disabled={!number}
          onClick={() => setNumber((prev) => prev.slice(0, -1))}
          onDoubleClick={() => setNumber('')}
          className="w-12 h-12 rounded-full flex items-center justify-center text-[#71717A] hover:text-white hover:bg-[#141418] disabled:opacity-20 cursor-pointer"
          aria-label="Delete digit"
        >
          <Delete className="w-5 h-5" strokeWidth={1.6} />
        </button>
      </div>

      {/* Compact Recent Calls */}
      {recents.length > 0 && (
        <div className="pt-2 space-y-1">
          <div className="px-1 text-[11px] text-[#52525B]">Recent</div>
          <div className="rounded-2xl bg-[#0D0D0F] border border-[#1E1E22] divide-y divide-[#18181C]">
            {recents.slice(0, 4).map((r, i) => (
              <div
                key={`${r.name}_${i}`}
                className="px-3.5 py-2 flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => onOpenCallByName(r.name)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="text-[13px] font-medium text-white truncate">{r.name}</div>
                  <div className="text-[11px] text-[#52525B] truncate tabular-nums">
                    {formatDateShort(r.latestTs)}
                    {r.count > 1 ? ` · ${r.count}` : ''}
                  </div>
                </button>
                {r.phone && (
                  <button
                    type="button"
                    onClick={() => handleDial(r.phone)}
                    className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full text-[#2DD4BF] hover:bg-[#0D211F] cursor-pointer shrink-0"
                    aria-label={`Call ${r.name}`}
                  >
                    <Phone className="w-3.5 h-3.5" strokeWidth={1.8} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
