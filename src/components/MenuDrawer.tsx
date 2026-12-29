import React from 'react';
import {
  CheckCircle2,
  FileAudio,
  MessageSquareText,
  Phone,
  Settings,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { AppLayout } from '../types';
import { LogoMark } from './LogoMark';

interface MenuDrawerProps {
  open: boolean;
  activeLayout: AppLayout;
  callsCount: number;
  contactsCount: number;
  issueCount: number;
  setupCompleteCount: number;
  setupTotalCount: number;
  onSelect: (layout: AppLayout) => void;
  onClose: () => void;
}

export const MenuDrawer: React.FC<MenuDrawerProps> = ({
  open,
  activeLayout,
  callsCount,
  contactsCount,
  issueCount,
  setupCompleteCount,
  setupTotalCount,
  onSelect,
  onClose,
}) => {
  if (!open) return null;

  const navItems: Array<{
    id: AppLayout;
    label: string;
    icon: React.ReactNode;
    meta?: React.ReactNode;
  }> = [
    {
      id: 'dial',
      label: 'Keypad',
      icon: <Phone className="w-4 h-4" strokeWidth={1.6} />,
    },
    {
      id: 'contacts',
      label: 'Contacts',
      icon: <Users className="w-4 h-4" strokeWidth={1.6} />,
      meta: contactsCount > 0 ? (
        <span className="text-[11px] font-mono text-[#71717A] tabular-nums">{contactsCount}</span>
      ) : null,
    },
    {
      id: 'calls',
      label: 'Recordings',
      icon: <FileAudio className="w-4 h-4" strokeWidth={1.6} />,
      meta: callsCount > 0 ? (
        <span className="text-[11px] font-mono text-[#71717A] tabular-nums">{callsCount}</span>
      ) : null,
    },
    {
      id: 'ask',
      label: 'Ask',
      icon: <MessageSquareText className="w-4 h-4" strokeWidth={1.6} />,
    },
    {
      id: 'review',
      label: 'Summary',
      icon: <Sparkles className="w-4 h-4" strokeWidth={1.6} />,
      meta: issueCount > 0 ? (
        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#2A1010] border border-[#5C1D1D] text-[#FCA5A5] tabular-nums">
          {issueCount}
        </span>
      ) : null,
    },
    {
      id: 'setup',
      label: 'Setup',
      icon: <Settings className="w-4 h-4" strokeWidth={1.6} />,
      meta:
        setupCompleteCount === setupTotalCount ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-[#2DD4BF]" strokeWidth={1.8} />
        ) : (
          <span className="text-[11px] font-mono text-[#71717A] tabular-nums">
            {setupCompleteCount}/{setupTotalCount}
          </span>
        ),
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex bg-black/75 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-label="Navigation menu"
    >
      <aside
        className="w-64 max-w-[80vw] h-full bg-[#0A0A0C] border-r border-[#1D1D21] p-4 flex flex-col gap-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5">
            <LogoMark className="w-7 h-7" />
            <span className="text-[15px] font-medium tracking-tight text-white">CallScribe</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Close menu"
          >
            <X className="w-4 h-4" strokeWidth={1.7} />
          </button>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const active = activeLayout === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelect(item.id);
                  onClose();
                }}
                className={`w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between gap-3 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0D211F] text-[#2DD4BF] border border-[#14B8A6]/35'
                    : 'text-[#D4D4D8] hover:bg-[#141418] border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className={active ? 'text-[#2DD4BF]' : 'text-[#71717A]'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.meta}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto pt-4 border-t border-[#1D1D21] px-2 text-[11px] text-[#52525B]">
          Call recording only
        </div>
      </aside>
    </div>
  );
};
