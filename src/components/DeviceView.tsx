import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FolderSync,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import { inspectGcodeText } from '../core/gcode';
import type { PrinterStatus, SliceResult } from '../core/types';

interface DeviceViewProps {
  slice: SliceResult | null;
  printerIp: string;
  onChangeIp: (ip: string) => void;
  accessCode: string;
  onChangeAccessCode: (code: string) => void;
  serial: string;
  onChangeSerial: (sn: string) => void;
  onDownloadText: (fileName: string, content: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function DeviceView({
  slice,
  printerIp,
  onChangeIp,
  accessCode,
  onChangeAccessCode,
  serial,
  onChangeSerial,
  onDownloadText,
  onNotify,
}: DeviceViewProps) {
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [verifySize, setVerifySize] = useState(true);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [files, setFiles] = useState<string[]>([]);
  const [status, setStatus] = useState<PrinterStatus | null>(null);
  const [logs, setLogs] = useState<string[]>([
    'Готово. Загрузка выполняется напрямую по Implicit FTPS:990 (только сырой .gcode, без упаковки в .3mf).',
  ]);

  const [sourceMode, setSourceMode] = useState<'slice' | 'local'>('slice');
  const [localFileName, setLocalFileName] = useState('');
  const [localGcode, setLocalGcode] = useState('');
  const [remoteNameOverride, setRemoteNameOverride] = useState('');

  const appendLog = (line: string) => {
    const ts = new Date().toLocaleTimeString('ru-RU', { hour12: false });
    setLogs((prev) => [`[${ts}] ${line}`, ...prev].slice(0, 80));
  };

  const activeGcode = sourceMode === 'slice' ? (slice?.gcode ?? '') : localGcode;
  const effectiveName = (
    remoteNameOverride.trim() ||
    (sourceMode === 'slice' ? slice?.suggestedFileName : localFileName) ||
    'bambuplot_job.gcode'
  ).replace(/\s+/g, '_');

  const inspect = useMemo(() => (activeGcode ? inspectGcodeText(activeGcode) : null), [activeGcode]);

  const postJson = async (url: string, body: Record<string, unknown>) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
      throw new Error(
        'Прямая отправка FTPS:990 / MQTT:8883 недоступна в статическом режиме GitHub Pages. Скачайте .gcode и перенесите на SD-карту, либо запустите проект локально (npm run dev).',
      );
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  };

  const requireCreds = () => {
    if (!printerIp.trim() || !accessCode.trim()) {
      onNotify('Укажите IP-адрес и Access Code принтера.', 'error');
      return false;
    }
    return true;
  };

  const handleTestConnection = async () => {
    if (!requireCreds()) return;
    setBusy(true);
    try {
      appendLog(`Проверка FTPS:990 и MQTT:8883 на ${printerIp.trim()}…`);
      const data = await postJson('/api/printer/test', {
        ip: printerIp.trim(),
        accessCode: accessCode.trim(),
        serial: serial.trim() || undefined,
      });
      setFiles(Array.isArray(data.files) ? data.files : []);
      if (data.status) {
        setStatus(data.status);
        if (data.status.serial && !serial.trim()) onChangeSerial(data.status.serial);
      }
      appendLog(`Подключено. На SD-карте файлов: ${data.files?.length ?? 0}.`);
      onNotify('Подключение к принтеру установлено.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка подключения.';
      appendLog(`ОШИБКА: ${msg}`);
      onNotify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshStatus = async () => {
    if (!requireCreds()) return;
    setBusy(true);
    try {
      const data = await postJson('/api/printer/status', {
        ip: printerIp.trim(),
        accessCode: accessCode.trim(),
        serial: serial.trim() || undefined,
      });
      if (data.status) {
        setStatus(data.status);
        if (data.status.serial && !serial.trim()) onChangeSerial(data.status.serial);
      }
      appendLog(`Статус MQTT обновлён: ${data.status?.state ?? 'ok'}.`);
    } catch (err) {
      appendLog(`ОШИБКА MQTT: ${err instanceof Error ? err.message : 'сбой'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshSd = async () => {
    if (!requireCreds()) return;
    setBusy(true);
    try {
      const data = await postJson('/api/printer/sd/list', {
        ip: printerIp.trim(),
        accessCode: accessCode.trim(),
      });
      setFiles(Array.isArray(data.files) ? data.files : []);
      appendLog(`Список SD-карты обновлён (${data.files?.length ?? 0} файлов).`);
    } catch (err) {
      appendLog(`ОШИБКА FTPS: ${err instanceof Error ? err.message : 'сбой'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async () => {
    if (!requireCreds()) return;
    if (!activeGcode.trim()) {
      onNotify('Сначала нарежьте проект или выберите локальный .gcode.', 'error');
      return;
    }
    if (inspect?.hasHeating) {
      appendLog('ВНИМАНИЕ: в файле найдены команды нагрева > 0°C! Отмена до проверки.');
      onNotify('Обнаружен нагрев сопла/стола! Проверьте G-code перед отправкой.', 'error');
      return;
    }
    setBusy(true);
    setUploadProgress(20);
    try {
      appendLog(`Загрузка ${effectiveName} (${inspect?.sizeKb ?? 0} КБ) по FTPS:990…`);
      setUploadProgress(55);
      const data = await postJson('/api/printer/upload', {
        ip: printerIp.trim(),
        accessCode: accessCode.trim(),
        fileName: effectiveName,
        gcode: activeGcode,
        verifySize,
      });
      setUploadProgress(100);
      setFiles(Array.isArray(data.files) ? data.files : files);
      appendLog(
        `Успешно загружен «${data.fileName}» (${Math.round((data.size || 0) / 1024)} КБ, проверка SIZE: ${data.verified ? 'OK' : 'пропущена'}). Запустите файл на экране A1.`,
      );
      onNotify(`Файл ${data.fileName} загружен на SD-карту A1.`, 'success');
    } catch (err) {
      setUploadProgress(0);
      const msg = err instanceof Error ? err.message : 'Ошибка загрузки FTPS.';
      appendLog(`ОШИБКА загрузки: ${msg}`);
      onNotify(msg, 'error');
    } finally {
      setBusy(false);
      window.setTimeout(() => setUploadProgress(0), 1800);
    }
  };

  const handleDeleteSdFile = async (fileName: string) => {
    if (!requireCreds()) return;
    setBusy(true);
    try {
      const data = await postJson('/api/printer/sd/delete', {
        ip: printerIp.trim(),
        accessCode: accessCode.trim(),
        fileName,
      });
      setFiles(Array.isArray(data.files) ? data.files : []);
      appendLog(`Удалён с SD: ${fileName}`);
      onNotify(`Удалён файл ${fileName}`, 'info');
    } catch (err) {
      appendLog(`ОШИБКА удаления: ${err instanceof Error ? err.message : 'сбой'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCommand = async (command: 'pause' | 'resume' | 'stop') => {
    if (!requireCreds()) return;
    setBusy(true);
    try {
      await postJson('/api/printer/command', {
        ip: printerIp.trim(),
        accessCode: accessCode.trim(),
        serial: serial.trim() || undefined,
        command,
      });
      appendLog(`Команда MQTT отправлена: ${command.toUpperCase()}`);
      onNotify(`Команда ${command.toUpperCase()} отправлена.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка команды MQTT.';
      appendLog(`ОШИБКА команды: ${msg}`);
      onNotify(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLocalFilePick = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setLocalFileName(file.name);
      setLocalGcode(String(reader.result ?? ''));
      setSourceMode('local');
      setRemoteNameOverride(file.name);
      appendLog(`Открыт локальный файл: ${file.name}`);
    };
    reader.readAsText(file);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#eceef2] p-5">
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left column: Connection & Live Control */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-lg border border-[#d6dae0] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-bold text-[#1f2937] flex items-center gap-2">
                <Wifi className="w-4 h-4 text-[#00ae42]" />
                Подключение Bambu Lab A1 (LAN Only)
              </h2>
            </div>

            <div className="space-y-2.5">
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-[#4b5563]">IP-адрес принтера</span>
                <input
                  type="text"
                  value={printerIp}
                  onChange={(e) => onChangeIp(e.target.value)}
                  placeholder="192.168.1.45"
                  className="h-8 px-2.5 rounded border border-[#cbd5e1] text-[13px] font-mono text-[#111827] focus:outline-none focus:border-[#00ae42]"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-[#4b5563]">
                  Access Code (не сохраняется в браузере)
                </span>
                <div className="relative">
                  <input
                    type={showCode ? 'text' : 'password'}
                    value={accessCode}
                    onChange={(e) => onChangeAccessCode(e.target.value)}
                    placeholder="8-значный код с экрана принтера"
                    className="w-full h-8 pl-2.5 pr-9 rounded border border-[#cbd5e1] text-[13px] font-mono text-[#111827] focus:outline-none focus:border-[#00ae42]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCode((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6b7280] hover:text-[#111827] cursor-pointer"
                  >
                    {showCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-[#4b5563]">
                  Серийный номер (автоопределение из TLS-сертификата)
                </span>
                <input
                  type="text"
                  value={serial}
                  onChange={(e) => onChangeSerial(e.target.value)}
                  placeholder="03919A..."
                  className="h-8 px-2.5 rounded border border-[#cbd5e1] text-[13px] font-mono text-[#111827] focus:outline-none focus:border-[#00ae42]"
                />
              </label>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={handleTestConnection}
                className="flex-1 h-8 rounded bg-[#00ae42] hover:bg-[#009638] disabled:opacity-50 text-white text-[12px] font-semibold cursor-pointer"
              >
                Проверить FTPS + MQTT
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleRefreshStatus}
                className="h-8 px-3 rounded border border-[#cbd5e1] bg-white hover:bg-[#f3f4f6] text-[12px] font-medium text-[#374151] flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Статус
              </button>
            </div>
          </div>

          {/* Live Status & Control */}
          <div className="bg-white rounded-lg border border-[#d6dae0] p-4 space-y-3">
            <h3 className="text-[14px] font-bold text-[#1f2937]">Состояние и управление MQTT:8883</h3>
            <div className="grid grid-cols-2 gap-2 text-[12px] font-mono tabular-nums">
              <div className="p-2.5 rounded bg-[#f4f5f7] border border-[#e5e7eb]">
                <div className="text-[10px] font-sans uppercase text-[#6b7280]">Режим</div>
                <div className="text-[13px] font-bold text-[#111827] mt-0.5">
                  {status?.state ?? 'Нет данных'}
                </div>
              </div>
              <div className="p-2.5 rounded bg-[#f4f5f7] border border-[#e5e7eb]">
                <div className="text-[10px] font-sans uppercase text-[#6b7280]">Прогресс</div>
                <div className="text-[13px] font-bold text-[#00ae42] mt-0.5">
                  {status?.percent ?? 0}%
                </div>
              </div>
              <div className="p-2.5 rounded bg-[#f4f5f7] border border-[#e5e7eb]">
                <div className="text-[10px] font-sans uppercase text-[#6b7280]">Сопло</div>
                <div className="text-[13px] font-bold text-[#111827] mt-0.5">
                  {status?.nozzleTemp ?? '—'}°C / {status?.nozzleTarget ?? 0}°C
                </div>
              </div>
              <div className="p-2.5 rounded bg-[#f4f5f7] border border-[#e5e7eb]">
                <div className="text-[10px] font-sans uppercase text-[#6b7280]">Стол</div>
                <div className="text-[13px] font-bold text-[#111827] mt-0.5">
                  {status?.bedTemp ?? '—'}°C / {status?.bedTarget ?? 0}°C
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCommand('pause')}
                className="h-8 rounded border border-[#f59e0b] bg-[#fffbeb] hover:bg-[#fef3c7] text-[#92400e] text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
                Пауза
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCommand('resume')}
                className="h-8 rounded border border-[#00ae42] bg-[#f0fdf4] hover:bg-[#dcfce7] text-[#166534] text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Продолжить
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCommand('stop')}
                className="h-8 rounded border border-[#dc2626] bg-[#fef2f2] hover:bg-[#fee2e2] text-[#991b1b] text-[12px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Стоп
              </button>
            </div>
          </div>

          {/* Operation Console */}
          <div className="bg-[#1e2024] rounded-lg border border-[#2f3237] p-3">
            <div className="text-[11px] font-semibold text-[#9ca3af] mb-2">Журнал операций</div>
            <div className="h-44 overflow-y-auto font-mono text-[11px] leading-relaxed text-[#d1d5db] space-y-1">
              {logs.map((line, i) => (
                <div key={i} className="break-words">
                  {line}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right column: Upload raw .gcode + Inspector + SD Files */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white rounded-lg border border-[#d6dae0] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-[#1f2937] flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#00ae42]" />
                Отправка сырого .gcode на SD-карту (без .3mf)
              </h2>
              <div className="flex items-center gap-1 bg-[#e5e7eb] p-0.5 rounded text-[12px]">
                <button
                  type="button"
                  onClick={() => setSourceMode('slice')}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    sourceMode === 'slice' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6b7280]'
                  }`}
                >
                  Текущий проект
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('local')}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    sourceMode === 'local' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6b7280]'
                  }`}
                >
                  Локальный файл
                </button>
              </div>
            </div>

            {sourceMode === 'local' && (
              <label className="w-full h-16 rounded-md border-2 border-dashed border-[#cbd5e1] hover:border-[#00ae42] bg-[#f8fafc] flex items-center justify-center gap-2 text-[13px] text-[#374151] cursor-pointer">
                <FileCode2 className="w-4 h-4 text-[#00ae42]" />
                <span>{localFileName ? `Выбран: ${localFileName}` : 'Нажмите, чтобы выбрать .gcode / .nc'}</span>
                <input
                  type="file"
                  accept=".gcode,.nc,.txt"
                  className="hidden"
                  onChange={(e) => handleLocalFilePick(e.target.files?.[0])}
                />
              </label>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-[#4b5563]">Имя файла на SD-карте</span>
                <input
                  type="text"
                  value={remoteNameOverride}
                  onChange={(e) => setRemoteNameOverride(e.target.value)}
                  placeholder={effectiveName}
                  className="h-8 px-2.5 rounded border border-[#cbd5e1] text-[12px] font-mono text-[#111827] focus:outline-none focus:border-[#00ae42]"
                />
              </label>
              <label className="flex items-end pb-1.5 gap-2 text-[12px] text-[#374151] cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifySize}
                  onChange={(e) => setVerifySize(e.target.checked)}
                  className="accent-[#00ae42]"
                />
                Проверять размер файла через FTP SIZE
              </label>
            </div>

            {/* Safety & Heating Inspector */}
            {inspect ? (
              <div
                className={`rounded-md border p-3 text-[12px] space-y-1.5 ${
                  inspect.hasHeating
                    ? 'bg-[#fef2f2] border-[#dc2626] text-[#991b1b]'
                    : 'bg-[#f8fafc] border-[#e2e8f0] text-[#334155]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                  <span>Размер: {inspect.sizeKb} КБ</span>
                  <span>Строк: {inspect.lines}</span>
                  <span>Пауз M400 U1: {inspect.pauses}</span>
                  <span>
                    Z: {inspect.zMin !== null ? inspect.zMin.toFixed(2) : '—'}..{inspect.zMax !== null ? inspect.zMax.toFixed(2) : '—'} мм
                  </span>
                </div>
                {inspect.hasHeating ? (
                  <div className="flex items-start gap-2 font-semibold text-[#b91c1c] pt-1">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      Обнаружен нагрев сопла/стола! Отправка заблокирована: {inspect.heatingLines.join(' | ')}
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-[#166534] font-medium">
                    Безопасный режим плоттера: команды нагрева сопла и стола не обнаружены.
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-md border border-[#e5e7eb] bg-[#f8fafc] p-3 text-[12px] text-[#6b7280]">
                Нет активного G-code. Нарежьте проект или загрузите локальный файл.
              </div>
            )}

            {uploadProgress > 0 && (
              <div className="w-full h-2 rounded bg-[#e5e7eb] overflow-hidden">
                <div
                  className="h-full bg-[#00ae42] transition-all duration-200"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy || !activeGcode}
                onClick={handleUpload}
                className="h-9 px-4 rounded bg-[#00ae42] hover:bg-[#009638] disabled:opacity-45 text-white text-[13px] font-semibold flex items-center gap-2 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Отправить {effectiveName} на A1
              </button>

              <button
                type="button"
                disabled={!activeGcode}
                onClick={() => onDownloadText(effectiveName, activeGcode)}
                className="h-9 px-3 rounded border border-[#cbd5e1] bg-white hover:bg-[#f3f4f6] disabled:opacity-45 text-[#1f2937] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Скачать .gcode
              </button>
            </div>

            <p className="text-[11px] text-[#6b7280]">
              После загрузки запустите файл прямо на сенсорном экране Bambu Lab A1 (протокол MQTT не поддерживает автозапуск сырых <span className="font-mono">.gcode</span>).
            </p>

            {/* Split per-page downloads */}
            {slice && slice.perPageGcodes.length > 1 && (
              <div className="pt-2 border-t border-[#eef0f3] space-y-1.5">
                <div className="text-[11px] font-semibold text-[#4b5563]">
                  Отдельные файлы по страницам ({slice.perPageGcodes.length}):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {slice.perPageGcodes.map((pg) => (
                    <button
                      key={pg.pageNumber}
                      type="button"
                      onClick={() => onDownloadText(pg.fileName, pg.gcode)}
                      className="h-7 px-2.5 rounded border border-[#cbd5e1] bg-[#f8fafc] hover:border-[#00ae42] text-[11px] font-mono text-[#1f2937] flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3 text-[#00ae42]" />
                      {pg.fileName}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* SD Card file browser */}
          <div className="bg-white rounded-lg border border-[#d6dae0] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-[#1f2937] flex items-center gap-2">
                <FolderSync className="w-4 h-4 text-[#00ae42]" />
                Файлы на SD-карте ({files.length})
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={handleRefreshSd}
                className="h-7 px-2.5 rounded border border-[#cbd5e1] bg-white hover:bg-[#f3f4f6] text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Обновить
              </button>
            </div>

            {files.length === 0 ? (
              <div className="text-[12px] text-[#6b7280] py-4 text-center border border-dashed border-[#e5e7eb] rounded">
                Нажмите «Проверить FTPS + MQTT» или «Обновить», чтобы получить список файлов на карте.
              </div>
            ) : (
              <div className="divide-y divide-[#eef0f3] max-h-64 overflow-y-auto border border-[#e5e7eb] rounded">
                {files.map((fname) => (
                  <div
                    key={fname}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-[12px] hover:bg-[#f8fafc]"
                  >
                    <span className="font-mono text-[#1f2937] truncate">{fname}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteSdFile(fname)}
                      className="text-[#9ca3af] hover:text-[#dc2626] p-1 cursor-pointer shrink-0"
                      title="Удалить с SD-карты"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
