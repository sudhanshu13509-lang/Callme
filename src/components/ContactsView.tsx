import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  FileText,
  MessageSquareText,
  Pause,
  Pencil,
  Phone,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { CallRecordingItem, SavedContact } from '../types';
import { getAudioBlob } from '../lib/audioStore';
import {
  buildCallerFolderName,
  extractPhoneNumber,
  formatDateShort,
  normalizePhoneKey,
} from '../lib/format';

interface ContactEntry {
  key: string;
  name: string;
  phone: string;
  savedId?: string;
  items: CallRecordingItem[];
  latestTs: number;
}

interface ContactsViewProps {
  items: CallRecordingItem[];
  contacts: SavedContact[];
  ownerName: string;
  onSaveContact: (name: string, phone: string, existingId?: string) => void;
  onDeleteContact: (id: string) => void;
  onOpenTranscript: (item: CallRecordingItem) => void;
  onAskAboutContact: (contactName: string) => void;
  onFlash: (msg: string, isError?: boolean) => void;
}

function contactInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '#';
  const ch = Array.from(trimmed)[0] || '#';
  return /^[a-z]/i.test(ch) ? ch.toUpperCase() : ch;
}

function dialTel(phone: string) {
  const clean = phone.replace(/[^\d+*#]/g, '').trim();
  if (!clean) return;
  const a = document.createElement('a');
  a.href = `tel:${clean}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  items,
  contacts,
  ownerName,
  onSaveContact,
  onDeleteContact,
  onOpenTranscript,
  onAskAboutContact,
  onFlash,
}) => {
  const [search, setSearch] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftPhone, setDraftPhone] = useState('');
  const [editing, setEditing] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playingUrl, setPlayingUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (playingUrl) URL.revokeObjectURL(playingUrl);
    };
  }, [playingUrl]);

  const entries = useMemo<ContactEntry[]>(() => {
    const byKey = new Map<string, ContactEntry>();

    // 1. Seed with saved contacts (dialer book)
    for (const c of contacts) {
      const pKey = normalizePhoneKey(c.phone);
      const key = pKey || c.name.toLowerCase().trim();
      byKey.set(key, {
        key,
        name: c.name,
        phone: c.phone,
        savedId: c.id,
        items: [],
        latestTs: c.updatedAt,
      });
    }

    // 2. Merge every call recording into its matching contact
    for (const it of items) {
      const extractedPhone =
        extractPhoneNumber(it.originalName) ||
        extractPhoneNumber(it.otherSpeaker || '') ||
        '';
      const pKey = normalizePhoneKey(extractedPhone);

      const fallbackName = buildCallerFolderName(
        it.originalName,
        it.result?.otherSpeaker || it.otherSpeaker,
        ownerName,
        it.baseName
      );

      let entry = pKey ? byKey.get(pKey) : undefined;
      if (!entry) {
        const nameKey = fallbackName.toLowerCase().trim();
        entry = Array.from(byKey.values()).find(
          (e) => e.name.toLowerCase().trim() === nameKey
        );
      }

      if (!entry) {
        const newKey = pKey || fallbackName.toLowerCase().trim();
        entry = {
          key: newKey,
          name: fallbackName,
          phone: extractedPhone,
          items: [],
          latestTs: 0,
        };
        byKey.set(newKey, entry);
      }

      entry.items.push(it);
      if (!entry.phone && extractedPhone) entry.phone = extractedPhone;
      if (it.lastModified > entry.latestTs) entry.latestTs = it.lastModified;
    }

    const list = Array.from(byKey.values());
    for (const e of list) {
      e.items.sort((a, b) => b.lastModified - a.lastModified);
    }
    return list.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  }, [contacts, items, ownerName]);

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = !q
      ? entries
      : entries.filter(
          (e) =>
            e.name.toLowerCase().includes(q) ||
            e.phone.toLowerCase().includes(q)
        );
    const map = new Map<string, ContactEntry[]>();
    for (const e of filtered) {
      const ch = contactInitial(e.name);
      const letter = /^[A-Z]$/i.test(ch) ? ch.toUpperCase() : '#';
      const bucket = map.get(letter) || [];
      bucket.push(e);
      map.set(letter, bucket);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === '#') return 1;
      if (b === '#') return -1;
      return a.localeCompare(b);
    });
  }, [entries, search]);

  const selected = useMemo(
    () => (selectedKey ? entries.find((e) => e.key === selectedKey) || null : null),
    [entries, selectedKey]
  );

  const handleTogglePlay = async (item: CallRecordingItem) => {
    if (playingId === item.id) {
      if (playingUrl) URL.revokeObjectURL(playingUrl);
      setPlayingId(null);
      setPlayingUrl(null);
      return;
    }
    const blob = await getAudioBlob(item.id);
    if (!blob || blob.size === 0) {
      onFlash('Audio not stored locally.', true);
      return;
    }
    if (playingUrl) URL.revokeObjectURL(playingUrl);
    setPlayingId(item.id);
    setPlayingUrl(URL.createObjectURL(blob));
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = draftName.trim();
    const p = draftPhone.trim();
    if (!n) return;
    onSaveContact(n, p);
    setDraftName('');
    setDraftPhone('');
    setShowAdd(false);
    onFlash(`Added "${n}" to Contacts.`);
  };

  // Contact Detail Sheet
  if (selected) {
    return (
      <section className="space-y-3">
        <div className="rounded-2xl bg-[#0D0D0F] border border-[#222226] p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedKey(null);
                setEditing(false);
              }}
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/10 cursor-pointer -ml-1"
              aria-label="Back to contacts"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.8} />
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setDraftName(selected.name);
                  setDraftPhone(selected.phone);
                  setEditing((v) => !v);
                }}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#2DD4BF] hover:bg-white/5 cursor-pointer"
                aria-label="Edit contact"
              >
                <Pencil className="w-3.5 h-3.5" strokeWidth={1.6} />
              </button>
              {selected.savedId && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteContact(selected.savedId!);
                    setSelectedKey(null);
                  }}
                  className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FCA5A5] hover:bg-[#2A1010] cursor-pointer"
                  aria-label="Delete contact"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col items-center text-center gap-2">
            <div className="w-14 h-14 rounded-full bg-[#0D211F] border border-[#14B8A6]/35 flex items-center justify-center text-xl font-medium text-[#2DD4BF]">
              {contactInitial(selected.name)}
            </div>
            <div>
              <h2 className="text-base font-medium text-white">{selected.name}</h2>
              <div className="text-xs font-mono text-[#71717A] mt-0.5">
                {selected.phone || `${selected.items.length} call${selected.items.length === 1 ? '' : 's'}`}
              </div>
            </div>
          </div>

          {editing && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!draftName.trim()) return;
                onSaveContact(draftName.trim(), draftPhone.trim(), selected.savedId);
                setEditing(false);
                onFlash('Contact updated.');
              }}
              className="space-y-2 pt-2 border-t border-[#1D1D21]"
            >
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Name"
                className="w-full min-h-[34px] px-3 rounded-lg bg-black border border-[#26262B] text-xs text-white focus:outline-none focus:border-[#14B8A6]"
              />
              <div className="flex items-center gap-2">
                <input
                  type="tel"
                  value={draftPhone}
                  onChange={(e) => setDraftPhone(e.target.value)}
                  placeholder="Phone"
                  className="flex-1 min-w-0 min-h-[34px] px-3 rounded-lg bg-black border border-[#26262B] text-xs font-mono text-white focus:outline-none focus:border-[#14B8A6]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 min-h-[34px] px-3.5 rounded-lg bg-[#0F766E] text-white text-xs font-medium cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#1D1D21]">
            <button
              type="button"
              disabled={!selected.phone}
              onClick={() => dialTel(selected.phone)}
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-35 text-xs font-medium text-white cursor-pointer"
            >
              <Phone className="w-3.5 h-3.5" strokeWidth={1.7} />
              <span>Call</span>
            </button>
            <button
              type="button"
              onClick={() => onAskAboutContact(selected.name)}
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-xl bg-black border border-[#26262B] text-xs text-[#2DD4BF] hover:border-[#14B8A6]/45 cursor-pointer"
            >
              <MessageSquareText className="w-3.5 h-3.5" strokeWidth={1.7} />
              <span>Ask AI</span>
            </button>
          </div>
        </div>

        {/* Call History for this contact */}
        {selected.items.length > 0 && (
          <div className="space-y-1.5">
            <div className="px-1 text-[11px] text-[#52525B]">
              Calls ({selected.items.length})
            </div>
            <div className="rounded-2xl bg-[#0D0D0F] border border-[#222226] divide-y divide-[#1D1D21]">
              {selected.items.map((it) => {
                const isPlaying = playingId === it.id && Boolean(playingUrl);
                return (
                  <div key={it.id} className="px-4 py-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (it.status === 'done') onOpenTranscript(it);
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 text-xs text-white truncate">
                          <FileText
                            className={`w-3.5 h-3.5 shrink-0 ${
                              it.status === 'done' ? 'text-[#2DD4BF]' : 'text-[#52525B]'
                            }`}
                            strokeWidth={1.6}
                          />
                          <span className="truncate font-mono">{it.baseName}</span>
                        </div>
                        <div className="text-[11px] text-[#71717A] pl-5 tabular-nums">
                          {formatDateShort(it.lastModified)}
                          {it.result?.headline ? ` · ${it.result.headline}` : ''}
                        </div>
                      </button>

                      {!it.localDeleted && (
                        <button
                          type="button"
                          onClick={() => void handleTogglePlay(it)}
                          className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg border border-[#26262B] bg-black text-[#D4D4D8] hover:text-[#2DD4BF] cursor-pointer shrink-0"
                          aria-label={isPlaying ? 'Pause' : 'Play'}
                        >
                          {isPlaying ? (
                            <Pause className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                    {isPlaying && playingUrl && (
                      <audio controls autoPlay src={playingUrl} className="w-full h-9" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="space-y-3">
      {/* Search + Add Contact */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contacts…"
            className="w-full min-h-[36px] pl-9 pr-8 rounded-xl bg-[#0D0D0F] border border-[#222226] text-xs text-white placeholder-[#52525B] focus:outline-none focus:border-[#14B8A6]/60"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#71717A] hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-medium cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          <span>Add</span>
        </button>
      </div>

      {/* Add new contact (links dialer number -> real speaker name automatically!) */}
      {showAdd && (
        <form
          onSubmit={handleAddSubmit}
          className="rounded-2xl bg-[#0D0D0F] border border-[#222226] p-3 space-y-2"
        >
          <input
            type="text"
            autoFocus
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="Name"
            className="w-full min-h-[34px] px-3 rounded-lg bg-black border border-[#26262B] text-xs text-white focus:outline-none focus:border-[#14B8A6]"
          />
          <div className="flex items-center gap-2">
            <input
              type="tel"
              value={draftPhone}
              onChange={(e) => setDraftPhone(e.target.value)}
              placeholder="Phone"
              className="flex-1 min-w-0 min-h-[34px] px-3 rounded-lg bg-black border border-[#26262B] text-xs font-mono text-white focus:outline-none focus:border-[#14B8A6]"
            />
            <button
              type="submit"
              className="min-h-[34px] px-3.5 rounded-lg bg-[#0F766E] text-white text-xs font-medium cursor-pointer"
            >
              Save
            </button>
          </div>
        </form>
      )}

      {/* A–Z Contacts List */}
      {grouped.length === 0 ? (
        <div className="py-12 text-center text-xs text-[#71717A]">
          No contacts yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {grouped.map(([letter, list]) => (
            <div key={letter} className="space-y-1">
              <div className="px-2 text-[10px] font-mono text-[#52525B]">{letter}</div>
              <div className="rounded-2xl bg-[#0D0D0F] border border-[#1E1E22] divide-y divide-[#18181C]">
                {list.map((c) => (
                  <div
                    key={c.key}
                    className="px-3.5 py-2 flex items-center justify-between gap-2.5 hover:bg-[#141418] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedKey(c.key)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-full bg-[#141418] border border-[#222226] flex items-center justify-center text-xs font-medium text-[#2DD4BF] shrink-0">
                        {contactInitial(c.name)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-white truncate">
                          {c.name}
                        </div>
                        <div className="text-[11px] text-[#52525B] truncate tabular-nums">
                          {c.phone || `${c.items.length} call${c.items.length === 1 ? '' : 's'}`}
                        </div>
                      </div>
                    </button>

                    {c.phone && (
                      <button
                        type="button"
                        onClick={() => dialTel(c.phone)}
                        className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full text-[#2DD4BF] hover:bg-[#0D211F] cursor-pointer shrink-0"
                        aria-label={`Call ${c.name}`}
                      >
                        <Phone className="w-4 h-4" strokeWidth={1.7} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
