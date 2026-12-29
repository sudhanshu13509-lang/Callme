import React, { useEffect, useState } from 'react';
import { Folder, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { listDriveFolders, type DriveFolderInfo } from '../lib/googleDrive';

interface DriveFolderPickerModalProps {
  open: boolean;
  accessToken: string | null;
  selectedFolderId: string;
  onSelect: (folder: DriveFolderInfo) => void;
  onAuthExpired: () => void;
  onClose: () => void;
}

export const DriveFolderPickerModal: React.FC<DriveFolderPickerModalProps> = ({
  open,
  accessToken,
  selectedFolderId,
  onSelect,
  onAuthExpired,
  onClose,
}) => {
  const [folders, setFolders] = useState<DriveFolderInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const fetchFolders = async (q: string) => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const list = await listDriveFolders(accessToken, q);
      setFolders(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load folders.';
      if (msg === 'DRIVE_AUTH_EXPIRED') {
        onAuthExpired();
        onClose();
        return;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !accessToken) return;
    const timer = window.setTimeout(() => {
      void fetchFolders(query);
    }, query ? 260 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, accessToken, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs p-4"
      onClick={onClose}
      role="dialog"
      aria-label="Pick Google Drive folder"
    >
      <div
        className="w-full max-w-md max-h-[82vh] flex flex-col rounded-2xl bg-[#0D0D0F] border border-[#26262B] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[#1D1D21] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Folder className="w-4 h-4 text-[#2DD4BF]" strokeWidth={1.7} />
            <h2 className="text-sm font-medium text-white">Select Drive Folder</h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void fetchFolders(query)}
              className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Refresh folders"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-[#1D1D21]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Google Drive folders…"
              className="w-full min-h-[36px] pl-9 pr-3 rounded-lg bg-black border border-[#222226] text-xs text-white placeholder:text-[#52525B] focus:outline-none focus:border-[#14B8A6]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#1D1D21]">
          {loading && folders.length === 0 ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#71717A]">
              <Loader2 className="w-4 h-4 animate-spin text-[#2DD4BF]" />
              <span>Loading Drive folders…</span>
            </div>
          ) : error ? (
            <div className="p-5 text-center space-y-2">
              <p className="text-xs text-[#FCA5A5]">{error}</p>
              <button
                type="button"
                onClick={() => void fetchFolders(query)}
                className="min-h-[32px] px-3 rounded-lg border border-[#2C2C32] bg-[#141418] text-xs text-white cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : folders.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#71717A]">
              No matching folders found in Google Drive.
            </div>
          ) : (
            folders.map((folder) => {
              const selected = folder.id === selectedFolderId;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => onSelect(folder)}
                  className={`w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    selected ? 'bg-[#0D211F]' : 'hover:bg-[#141418]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Folder
                      className={`w-4 h-4 shrink-0 ${selected ? 'text-[#2DD4BF]' : 'text-[#71717A]'}`}
                      strokeWidth={1.6}
                    />
                    <span className="text-sm text-white truncate">{folder.name}</span>
                  </div>
                  {selected && (
                    <span className="text-[11px] font-medium text-[#2DD4BF] shrink-0">
                      Selected
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
