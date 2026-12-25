import { useEffect, useState } from 'react';
import { Download, Plus, Trash2, Upload, X } from 'lucide-react';
import { validatePrinterProfileJson } from '../core/printers';
import type { PrinterProfile } from '../core/types';

interface PrinterProfileModalProps {
  open: boolean;
  onClose: () => void;
  profiles: PrinterProfile[];
  activePrinterId: string;
  onSelectPrinter: (id: string) => void;
  onSaveProfile: (profile: PrinterProfile) => void;
  onDeleteProfile: (id: string) => void;
  builtinIds: Set<string>;
}

export function PrinterProfileModal({
  open,
  onClose,
  profiles,
  activePrinterId,
  onSelectPrinter,
  onSaveProfile,
  onDeleteProfile,
  builtinIds,
}: PrinterProfileModalProps) {
  const active = profiles.find((p) => p.id === activePrinterId) ?? profiles[0];
  const [selectedId, setSelectedId] = useState(active?.id ?? '');
  const [jsonText, setJsonText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const target = profiles.find((p) => p.id === activePrinterId) ?? profiles[0];
    if (target) {
      setSelectedId(target.id);
      setJsonText(JSON.stringify(target, null, 2));
      setError(null);
      setSavedMsg(null);
    }
  }, [open, activePrinterId, profiles]);

  if (!open) return null;

  const handlePick = (p: PrinterProfile) => {
    setSelectedId(p.id);
    setJsonText(JSON.stringify(p, null, 2));
    setError(null);
    setSavedMsg(null);
  };

  const handleApply = () => {
    try {
      const parsed = JSON.parse(jsonText);
      const valid = validatePrinterProfileJson(parsed);
      onSaveProfile(valid);
      onSelectPrinter(valid.id);
      setSelectedId(valid.id);
      setError(null);
      setSavedMsg('Профиль сохранён и выбран.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка разбора JSON.');
      setSavedMsg(null);
    }
  };

  const handleDuplicateNew = () => {
    const base = profiles.find((p) => p.id === selectedId) ?? profiles[0];
    const next: PrinterProfile = {
      ...base,
      id: `custom-${Date.now()}`,
      name: `${base.name} (копия)`,
      manufacturer: 'Custom',
    };
    setSelectedId(next.id);
    setJsonText(JSON.stringify(next, null, 2));
    setError(null);
    setSavedMsg('Отредактируйте параметры и нажмите «Сохранить JSON».');
  };

  const handleImportFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result ?? ''));
        const valid = validatePrinterProfileJson(raw);
        onSaveProfile(valid);
        onSelectPrinter(valid.id);
        setSelectedId(valid.id);
        setJsonText(JSON.stringify(valid, null, 2));
        setError(null);
        setSavedMsg(`Импортирован профиль «${valid.name}».`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Неверный JSON-файл.');
      }
    };
    reader.readAsText(file);
  };

  const handleExport = () => {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedId || 'printer_profile'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isBuiltin = builtinIds.has(selectedId);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-2xl border border-[#d6dae0] w-full max-w-4xl max-h-[86vh] flex flex-col overflow-hidden">
        <div className="h-12 px-4 bg-[#2b2d30] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold">Профили принтеров и ЧПУ-плоттеров (JSON)</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded hover:bg-white/10 flex items-center justify-center cursor-pointer"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          <div className="w-full md:w-64 shrink-0 bg-[#f4f5f7] border-b md:border-b-0 md:border-r border-[#d6dae0] p-3 flex flex-col gap-2 overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280]">
                Доступные профили
              </span>
              <button
                type="button"
                onClick={handleDuplicateNew}
                className="text-[11px] text-[#00ae42] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Новый
              </button>
            </div>

            <div className="space-y-1">
              {profiles.map((p) => {
                const selected = p.id === selectedId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handlePick(p)}
                    className={`w-full text-left px-2.5 py-2 rounded border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-white border-[#00ae42] shadow-xs'
                        : 'bg-transparent border-transparent hover:bg-white/70'
                    }`}
                  >
                    <div className="text-[12px] font-semibold text-[#1f2937] truncate">{p.name}</div>
                    <div className="text-[11px] text-[#6b7280] font-mono tabular-nums mt-0.5">
                      {p.bedWidthMm}×{p.bedHeightMm} мм · offset ({p.penOffset.x}, {p.penOffset.y})
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-auto pt-3 border-t border-[#d6dae0] space-y-1.5">
              <label className="w-full h-8 px-2.5 rounded border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[12px] font-medium text-[#374151] flex items-center justify-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Импорт JSON
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => handleImportFile(e.target.files?.[0])}
                />
              </label>
              <button
                type="button"
                onClick={handleExport}
                className="w-full h-8 px-2.5 rounded border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[12px] font-medium text-[#374151] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Экспорт JSON
              </button>
            </div>
          </div>

          <div className="flex-1 min-w-0 flex flex-col p-4 gap-3 overflow-hidden">
            <p className="text-[12px] text-[#4b5563]">
              Ядро слайсера читает размеры стола, ускорения, команду паузы и смещение ручки относительно сопла{' '}
              <span className="font-mono text-[#111827]">penOffset: &#123; x, y, z &#125;</span> прямо из JSON.
            </p>

            <textarea
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              spellCheck={false}
              className="flex-1 min-h-[260px] w-full rounded border border-[#cbd5e1] bg-[#1e2024] text-[#e5e7eb] p-3 font-mono text-[12px] leading-relaxed focus:outline-none focus:border-[#00ae42] resize-none"
            />

            {error && (
              <div className="px-3 py-2 rounded bg-[#fef2f2] border border-[#fecaca] text-[#991b1b] text-[12px]">
                {error}
              </div>
            )}
            {savedMsg && (
              <div className="px-3 py-2 rounded bg-[#f0fdf4] border border-[#bbf7d0] text-[#166534] text-[12px]">
                {savedMsg}
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <div>
                {!isBuiltin && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteProfile(selectedId);
                      setSavedMsg('Пользовательский профиль удалён.');
                    }}
                    className="h-8 px-3 rounded border border-[#fecaca] text-[#dc2626] hover:bg-[#fef2f2] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Удалить
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 px-3 rounded border border-[#cbd5e1] bg-white hover:bg-[#f3f4f6] text-[12px] font-medium text-[#374151] cursor-pointer"
                >
                  Закрыть
                </button>
                <button
                  type="button"
                  onClick={handleApply}
                  className="h-8 px-4 rounded bg-[#00ae42] hover:bg-[#009638] text-[12px] font-semibold text-white cursor-pointer"
                >
                  Сохранить JSON
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
