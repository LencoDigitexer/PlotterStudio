import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ftpsDeleteFile,
  ftpsListFiles,
  ftpsUploadRawGcode,
  mqttFetchStatus,
  mqttSendCommand,
  sanitizeJogGcode,
  validatePrinterHost,
} from './server/bambuProtocol.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '25mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'bambuplot-studio' });
});

// Explicit Yandex Webmaster verification file (prevents SPA fallback interception)
app.get('/yandex_9bd8536754c995b7.html', (_req, res) => {
  res
    .status(200)
    .type('text/html; charset=utf-8')
    .send(`<html>\n    <head>\n        <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">\n    </head>\n    <body>Verification: 9bd8536754c995b7</body>\n</html>\n`);
});

// Test FTPS:990 + MQTT:8883 connection and fetch SD files + status
app.post('/api/printer/test', async (req, res) => {
  try {
    const host = validatePrinterHost(req.body?.ip);
    const accessCode = String(req.body?.accessCode ?? '').trim();
    const serial = req.body?.serial ? String(req.body.serial).trim() : undefined;
    if (!accessCode) {
      res.status(400).json({ error: 'Укажите 8-значный Access Code с экрана Bambu Lab A1.' });
      return;
    }

    const files = await ftpsListFiles(host, accessCode);
    const status = await mqttFetchStatus(host, accessCode, serial);
    res.json({ ok: true, files, status });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Ошибка подключения к принтеру.',
    });
  }
});

// Fetch live MQTT status
app.post('/api/printer/status', async (req, res) => {
  try {
    const host = validatePrinterHost(req.body?.ip);
    const accessCode = String(req.body?.accessCode ?? '').trim();
    const serial = req.body?.serial ? String(req.body.serial).trim() : undefined;
    if (!accessCode) {
      res.status(400).json({ error: 'Укажите Access Code.' });
      return;
    }
    const status = await mqttFetchStatus(host, accessCode, serial);
    res.json({ ok: true, status });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Ошибка чтения статуса MQTT.',
    });
  }
});

// List files on SD card via FTPS:990
app.post('/api/printer/sd/list', async (req, res) => {
  try {
    const host = validatePrinterHost(req.body?.ip);
    const accessCode = String(req.body?.accessCode ?? '').trim();
    if (!accessCode) {
      res.status(400).json({ error: 'Укажите Access Code.' });
      return;
    }
    const files = await ftpsListFiles(host, accessCode);
    res.json({ ok: true, files });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Ошибка чтения SD-карты.',
    });
  }
});

// Upload RAW .gcode ONLY (no 3MF wrapper!) via Implicit FTPS:990
app.post('/api/printer/upload', async (req, res) => {
  try {
    const host = validatePrinterHost(req.body?.ip);
    const accessCode = String(req.body?.accessCode ?? '').trim();
    const fileName = String(req.body?.fileName ?? 'bambu_plot.gcode');
    const gcode = String(req.body?.gcode ?? '');
    const verifySize = Boolean(req.body?.verifySize ?? true);

    if (!accessCode) {
      res.status(400).json({ error: 'Укажите Access Code.' });
      return;
    }
    if (!gcode.trim()) {
      res.status(400).json({ error: 'Пустой G-code файл.' });
      return;
    }

    const result = await ftpsUploadRawGcode(host, accessCode, fileName, gcode, verifySize);
    const files = await ftpsListFiles(host, accessCode).catch(() => []);
    res.json({ ok: true, ...result, files });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Ошибка загрузки .gcode по FTPS.',
    });
  }
});

// Delete file from SD card via FTPS:990
app.post('/api/printer/sd/delete', async (req, res) => {
  try {
    const host = validatePrinterHost(req.body?.ip);
    const accessCode = String(req.body?.accessCode ?? '').trim();
    const fileName = String(req.body?.fileName ?? '');
    if (!accessCode || !fileName) {
      res.status(400).json({ error: 'Укажите Access Code и имя файла.' });
      return;
    }
    await ftpsDeleteFile(host, accessCode, fileName);
    const files = await ftpsListFiles(host, accessCode).catch(() => []);
    res.json({ ok: true, files });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Ошибка удаления файла с SD.',
    });
  }
});

// Send pause / resume / stop MQTT command
app.post('/api/printer/command', async (req, res) => {
  try {
    const host = validatePrinterHost(req.body?.ip);
    const accessCode = String(req.body?.accessCode ?? '').trim();
    const serial = req.body?.serial ? String(req.body.serial).trim() : undefined;
    const command = String(req.body?.command ?? '').trim();
    if (!['pause', 'resume', 'stop'].includes(command)) {
      res.status(400).json({ error: 'Недопустимая команда.' });
      return;
    }
    if (!accessCode) {
      res.status(400).json({ error: 'Укажите Access Code.' });
      return;
    }
    const usedSerial = await mqttSendCommand(host, accessCode, serial, {
      print: { sequence_id: '0', command },
    });
    res.json({ ok: true, serial: usedSerial, command });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Ошибка отправки команды MQTT.',
    });
  }
});

// Send safe live jog G-code line for 4-corner calibration
app.post('/api/printer/jog', async (req, res) => {
  try {
    const host = validatePrinterHost(req.body?.ip);
    const accessCode = String(req.body?.accessCode ?? '').trim();
    const serial = req.body?.serial ? String(req.body.serial).trim() : undefined;
    const gcode = sanitizeJogGcode(req.body?.gcode ?? '');
    if (!accessCode) {
      res.status(400).json({ error: 'Укажите Access Code.' });
      return;
    }
    const usedSerial = await mqttSendCommand(host, accessCode, serial, {
      print: { sequence_id: '0', command: 'gcode_line', param: gcode },
    });
    res.json({ ok: true, serial: usedSerial });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Ошибка отправки команды перемещения.',
    });
  }
});

async function start() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`BambuPlot Studio server running on http://localhost:${port}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
