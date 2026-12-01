import React from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  CalendarRange,
  FileOutput,
  FolderTree,
  MessageSquarePlus,
  Tags,
  Terminal,
} from 'lucide-react';
import { ActiveSection } from '../types/finance';
import { PRODUCT_CONFIG } from '../config/product';
import { isTauriDesktop } from '../utils/desktopBridge';

interface SidebarProps {
  activeSection: ActiveSection;
  onNavigate: (section: ActiveSection) => void;
  totalTransactions: number;
  unknownCount: number;
  selectedYear: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onNavigate,
  totalTransactions,
  unknownCount,
  selectedYear,
}) => {
  const isDesktop = isTauriDesktop();
  const navItems: Array<{
    id: ActiveSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    detail?: string;
  }> = [
    { id: 'overview', label: 'Spending Overview', icon: BarChart3 },
    {
      id: 'year',
      label: 'Year Breakdown',
      icon: CalendarRange,
      detail: totalTransactions > 0 ? String(selectedYear) : undefined,
    },
    {
      id: 'mapping',
      label: 'Transactions & Mapping',
      icon: Tags,
      detail: unknownCount > 0 ? `${unknownCount} unk` : totalTransactions > 0 ? totalTransactions.toLocaleString() : undefined,
    },
    { id: 'data', label: 'Import & Export', icon: ArrowLeftRight },
    { id: 'categories', label: 'Categories', icon: FolderTree },
    { id: 'python-extractor', label: 'Python PDF Extractor', icon: Terminal },
    { id: 'report', label: 'Output Report', icon: FileOutput },
  ];

  return (
    <aside className="no-print w-full md:w-64 shrink-0 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col justify-between">
      <div className="p-5">
        <div className="pb-5 mb-5 border-b border-slate-200">
          <div className="text-lg font-bold tracking-tight text-slate-900">
            {PRODUCT_CONFIG.appName}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {isDesktop ? `Desktop v${PRODUCT_CONFIG.version}` : 'Local Spending Analyzer'}
          </div>
        </div>

        <nav className="flex md:flex-col gap-1 overflow-x-auto md:overflow-visible">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.detail && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {item.detail}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="hidden md:block p-5 border-t border-slate-200 text-xs text-slate-500 space-y-1.5">
        <div className="flex items-center justify-between">
          <span>Loaded Tx</span>
          <span className="font-mono text-slate-900 tabular-nums">
            {totalTransactions.toLocaleString()}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span>Unmapped</span>
          <span
            className={`font-mono tabular-nums ${
              unknownCount > 0 ? 'text-amber-700 font-semibold' : 'text-slate-900'
            }`}
          >
            {unknownCount.toLocaleString()}
          </span>
        </div>
        {PRODUCT_CONFIG.feedbackIssuesUrl && (
          <a
            href={PRODUCT_CONFIG.feedbackIssuesUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 pt-2 border-t border-slate-100 flex items-center gap-1.5 text-[11px] text-teal-700 hover:text-teal-800 hover:underline"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
            <span>Request Feature / Report Bug</span>
          </a>
        )}
      </div>
    </aside>
  );
};
