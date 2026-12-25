import {
  Download,
  Eye,
  Home,
  PenTool,
  Printer,
  Scissors,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import type { AppTab } from '../core/types';

interface TopBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onSliceNow: () => void;
  onSendToPrinter: () => void;
  onExportGcode: () => void;
  isSlicing: boolean;
  hasGcode: boolean;
  projectName: string;
}

const TABS: Array<{ id: AppTab; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Дом', icon: Home },
  { id: 'prepare', label: 'Подготовка', icon: PenTool },
  { id: 'preview', label: 'Предпросмотр', icon: Eye },
  { id: 'device', label: 'Устройство', icon: Printer },
  { id: 'calibration', label: 'Калибровка', icon: SlidersHorizontal },
];

export function TopBar({
  activeTab,
  onSelectTab,
  onSliceNow,
  onSendToPrinter,
  onExportGcode,
  isSlicing,
  hasGcode,
  projectName,
}: TopBarProps) {
  return (
    <header className="h-12 shrink-0 bg-[#2b2d30] text-[#e5e7eb] border-b border-[#1f2124] flex items-center justify-between gap-2 px-2.5 select-none z-30 overflow-hidden">
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="flex items-center gap-2 pr-1.5 shrink-0 hover:opacity-90 transition-opacity cursor-pointer"
          title="BambuPlot Studio"
        >
          <span className="w-7 h-7 rounded bg-[#00ae42] flex items-center justify-center shadow-sm">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19l7-7 3 3-7 7-3-3z" />
              <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
              <path d="M2 2l7.586 7.586" />
            </svg>
          </span>
          <div className="hidden md:flex flex-col leading-none text-left">
            <span className="text-[13px] font-bold tracking-tight text-white">BambuPlot</span>
            <span className="text-[10px] text-[#9ca3af] font-medium">Studio A1</span>
          </div>
        </button>

        <nav className="flex items-center h-12 min-w-0 overflow-x-auto" aria-label="Разделы рабочего пространства">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`h-12 px-2.5 lg:px-3 flex items-center gap-1.5 text-[12px] lg:text-[13px] font-medium transition-colors cursor-pointer relative shrink-0 ${
                  active
                    ? 'bg-[#36393d] text-white'
                    : 'text-[#b5bcc4] hover:text-white hover:bg-[#33363a]'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-[#00ae42]' : ''}`} />
                <span className="whitespace-nowrap">{tab.label}</span>
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#00ae42]" />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <span
          className="hidden 2xl:inline-block max-w-[160px] truncate text-[12px] text-[#9ca3af] mr-1.5"
          title={projectName}
        >
          {projectName}
        </span>

        <button
          type="button"
          onClick={onExportGcode}
          disabled={!hasGcode}
          className="h-8 px-2 rounded bg-[#3a3d42] hover:bg-[#464a50] disabled:opacity-40 text-[12px] font-medium text-[#e5e7eb] flex items-center gap-1 transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
          title="Скачать объединённый .gcode"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">.gcode</span>
        </button>

        <button
          type="button"
          onClick={onSliceNow}
          disabled={isSlicing}
          className="h-8 px-2.5 rounded bg-[#3a3d42] hover:bg-[#464a50] text-[12px] font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
        >
          <Scissors className="w-3.5 h-3.5 text-[#00ae42]" />
          <span className="whitespace-nowrap">{isSlicing ? 'Расчёт…' : 'Нарезать'}</span>
        </button>

        <button
          type="button"
          onClick={onSendToPrinter}
          className="h-8 px-3 rounded bg-[#00ae42] hover:bg-[#009638] text-[12px] font-semibold text-white flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          <span className="whitespace-nowrap">На A1</span>
        </button>
      </div>
    </header>
  );
}
