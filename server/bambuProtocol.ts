import net from 'net';
import tls from 'tls';

const DEFAULT_TIMEOUT_MS = 12000;

export function validatePrinterHost(host: string): string {
  const clean = String(host ?? '').trim();
  if (!clean) throw new Error('Укажите IP-адрес принтера.');
  if (clean.length > 253) throw new Error('Некорректный адрес принтера.');
  // Block localhost / metadata endpoints
  const lower = clean.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.startsWith('169.254.')
  ) {
    throw new Error('Укажите локальный IP-адрес принтера в вашей Wi-Fi сети (например, 192.168.1.50).');
  }
  const ipv4Ok = /^(\d{1,3}\.){3}\d{1,3}$/.test(clean);
  const hostOk = /^[a-zA-Z0-9.-]+$/.test(clean);
  if (!ipv4Ok && !hostOk) throw new Error('Некорректный формат IP-адреса или имени хоста.');
  if (ipv4Ok) {
    const octets = clean.split('.').map(Number);
    if (octets.some((o) => o < 0 || o > 255)) throw new Error('Некорректный IPv4-адрес.');
  }
  return clean;
}

export function sanitizeRemoteFilename(raw: string): string {
  const base = String(raw ?? '')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .pop() ?? '';
  const cleaned = base.replace(/[^0-9A-Za-zА-Яа-яЁё._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Некорректное имя файла.');
  }
  return cleaned.endsWith('.gcode') || cleaned.endsWith('.3mf')
    ? cleaned
    : `${cleaned}.gcode`;
}

export function sanitizeJogGcode(raw: string): string {
  const lines = String(raw ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 20) {
    throw new Error('Некорректная команда позиционирования.');
  }
  for (const ln of lines) {
    const up = ln.toUpperCase();
    // Explicitly forbid any heating or arbitrary commands during pen jog
    if (/^(M104|M109|M140|M190|M106|M107|M302|M500|M999)/.test(up)) {
      throw new Error(`Команда нагрева/сервиса запрещена в режиме ручки: ${ln}`);
    }
    if (!/^(G0|G1|G4|G21|G28|G90|G91|M400)(\s|$)/.test(up)) {
      throw new Error(`Недопустимая команда калибровки: ${ln}`);
    }
  }
  return lines.join('\n') + '\n';
}

// ================= IMPLICIT FTPS (PORT 990) =================
interface PasvEndpoint {
  host: string;
  port: number;
}

class BambuFtpsClient {
  private ctrl: tls.TLSSocket | null = null;
  private buffer = '';
  private host: string;
  private waiters: Array<{ resolve: (s: string) => void; reject: (e: Error) => void }> = [];

  constructor(host: string) {
    this.host = host;
  }

  private onData(chunk: Buffer) {
    this.buffer += chunk.toString('utf8');
    // Match complete FTP response (either single line `NNN ...` or multiline ending `NNN ...`)
    const lines = this.buffer.split(/\r?\n/);
    if (lines.length < 2) return;
    const completeLines: string[] = [];
    for (let i = 0; i < lines.length - 1; i++) {
      completeLines.push(lines[i]);
      if (/^\d{3} /.test(lines[i])) {
        const resp = completeLines.join('\n');
        this.buffer = lines.slice(i + 1).join('\n');
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(resp);
        return;
      }
    }
  }

  private readResp(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === wrappedResolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('Таймаут ответа FTPS от принтера.'));
      }, timeoutMs);

      const wrappedResolve = (s: string) => {
        clearTimeout(timer);
        resolve(s);
      };
      const wrappedReject = (e: Error) => {
        clearTimeout(timer);
        reject(e);
      };
      this.waiters.push({ resolve: wrappedResolve, reject: wrappedReject });
      this.onData(Buffer.alloc(0));
    });
  }

  async connect(accessCode: string): Promise<void> {
    this.ctrl = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const sock = tls.connect(
        {
          host: this.host,
          port: 990,
          rejectUnauthorized: false,
          servername: this.host,
        },
        () => resolve(sock),
      );
      sock.setTimeout(DEFAULT_TIMEOUT_MS, () => {
        sock.destroy(new Error(`Не удалось подключиться к FTPS ${this.host}:990 (таймаут).`));
      });
      sock.on('error', reject);
      sock.on('data', (c) => this.onData(c));
      sock.on('close', () => {
        while (this.waiters.length) {
          this.waiters.shift()!.reject(new Error('FTPS-соединение закрыто принтером.'));
        }
      });
    });

    const welcome = await this.readResp();
    if (!welcome.startsWith('220')) throw new Error(`Неожиданное приветствие FTPS: ${welcome}`);

    const rUser = await this.cmd('USER bblp');
    if (!rUser.startsWith('331') && !rUser.startsWith('230')) {
      throw new Error(`FTPS USER отклонён: ${rUser}`);
    }
    if (rUser.startsWith('331')) {
      const rPass = await this.cmd(`PASS ${accessCode}`);
      if (!rPass.startsWith('230')) {
        throw new Error('Неверный Access Code для FTPS (код ' + rPass.slice(0, 3) + ').');
      }
    }
    await this.cmd('PBSZ 0');
    await this.cmd('PROT P');
  }

  async cmd(line: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
    if (!this.ctrl) throw new Error('FTPS не подключён.');
    const p = this.readResp(timeoutMs);
    this.ctrl.write(`${line}\r\n`);
    return p;
  }

  private async openPasv(): Promise<PasvEndpoint> {
    const resp = await this.cmd('PASV');
    const m = resp.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/);
    if (!m) throw new Error(`Не удалось разобрать PASV ответ: ${resp}`);
    const port = parseInt(m[5], 10) * 256 + parseInt(m[6], 10);
    // Use printer host directly (LAN NAT/ESP32 safety)
    return { host: this.host, port };
  }

  private connectDataSocket(ep: PasvEndpoint): Promise<tls.TLSSocket> {
    const session = this.ctrl?.getSession();
    return new Promise((resolve, reject) => {
      const raw = net.connect({ host: ep.host, port: ep.port }, () => {
        const tsock = tls.connect(
          {
            socket: raw,
            rejectUnauthorized: false,
            servername: this.host,
            session, // Critical TLS session reuse for Bambu Lab A1!
          },
          () => resolve(tsock),
        );
        tsock.setTimeout(DEFAULT_TIMEOUT_MS, () => tsock.destroy(new Error('Таймаут канала данных FTPS.')));
        tsock.on('error', reject);
      });
      raw.setTimeout(DEFAULT_TIMEOUT_MS, () => raw.destroy(new Error('Таймаут PASV-подключения.')));
      raw.on('error', reject);
    });
  }

  async listFiles(): Promise<string[]> {
    const ep = await this.openPasv();
    const dataProm = this.connectDataSocket(ep);
    const resp = await this.cmd('NLST /');
    if (!resp.startsWith('150') && !resp.startsWith('125')) {
      throw new Error(`NLST отклонён: ${resp}`);
    }
    const ds = await dataProm;
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      ds.on('data', (c) => chunks.push(c));
      ds.on('end', () => resolve());
      ds.on('error', reject);
    });
    try {
      await this.readResp(5000);
    } catch {
      // ignore trailing close quirk on ESP32
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    const items = raw
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^\/+/, ''))
      .filter((s) => s && s !== '.' && s !== '..');
    items.sort((a, b) => {
      const pa = /\.(gcode|3mf)$/i.test(a) ? 0 : 1;
      const pb = /\.(gcode|3mf)$/i.test(b) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return a.toLowerCase().localeCompare(b.toLowerCase());
    });
    return items;
  }

  async uploadGcode(remoteName: string, data: Buffer, verifySize = true): Promise<{ size: number; verified: boolean }> {
    await this.cmd('TYPE I');
    const ep = await this.openPasv();
    const dataProm = this.connectDataSocket(ep);
    const resp = await this.cmd(`STOR /${remoteName}`);
    if (!resp.startsWith('150') && !resp.startsWith('125')) {
      throw new Error(`STOR /${remoteName} отклонён: ${resp}`);
    }
    const ds = await dataProm;
    const chunkSize = 16384;
    for (let offset = 0; offset < data.length; offset += chunkSize) {
      const slice = data.subarray(offset, Math.min(offset + chunkSize, data.length));
      await new Promise<void>((resolve, reject) => {
        ds.write(slice, (err) => (err ? reject(err) : resolve()));
      });
    }
    // Graceful TLS close_notify so ESP32 A1 flushes the tail of the .gcode file
    await new Promise<void>((resolve) => {
      ds.end(() => resolve());
      setTimeout(resolve, 1500);
    });
    try {
      await this.readResp(6000);
    } catch {
      // ignore ESP32 post-STOR close quirk
    }

    let verified = false;
    if (verifySize) {
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise((r) => setTimeout(r, attempt === 0 ? 600 : 400));
        try {
          const szResp = await this.cmd(`SIZE /${remoteName}`, 5000);
          const m = szResp.match(/^213\s+(\d+)/);
          if (m) {
            const remoteSz = parseInt(m[1], 10);
            if (remoteSz === data.length) {
              verified = true;
              break;
            }
            if (attempt === 2) {
              throw new Error(`Размер на SD (${remoteSz} Б) не совпал с исходным (${data.length} Б)!`);
            }
          }
        } catch (err) {
          if (attempt === 2 && err instanceof Error && err.message.includes('не совпал')) throw err;
        }
      }
    }
    return { size: data.length, verified };
  }

  async deleteFile(remoteName: string): Promise<void> {
    const resp = await this.cmd(`DELE /${remoteName}`);
    if (!resp.startsWith('250') && !resp.startsWith('200')) {
      throw new Error(`Не удалось удалить /${remoteName}: ${resp}`);
    }
  }

  close() {
    if (this.ctrl) {
      try {
        this.ctrl.write('QUIT\r\n');
      } catch {
        // ignore
      }
      try {
        this.ctrl.destroy();
      } catch {
        // ignore
      }
      this.ctrl = null;
    }
  }
}

export async function ftpsListFiles(host: string, accessCode: string): Promise<string[]> {
  const client = new BambuFtpsClient(host);
  try {
    await client.connect(accessCode);
    return await client.listFiles();
  } finally {
    client.close();
  }
}

export async function ftpsUploadRawGcode(
  host: string,
  accessCode: string,
  remoteName: string,
  gcodeText: string,
  verifySize = true,
) {
  const safeName = sanitizeRemoteFilename(remoteName);
  const client = new BambuFtpsClient(host);
  try {
    await client.connect(accessCode);
    const buf = Buffer.from(gcodeText, 'utf8');
    const res = await client.uploadGcode(safeName, buf, verifySize);
    return { fileName: safeName, ...res };
  } finally {
    client.close();
  }
}

export async function ftpsDeleteFile(host: string, accessCode: string, remoteName: string): Promise<void> {
  const safeName = sanitizeRemoteFilename(remoteName);
  const client = new BambuFtpsClient(host);
  try {
    await client.connect(accessCode);
    await client.deleteFile(safeName);
  } finally {
    client.close();
  }
}

// ================= NATIVE MQTT 3.1.1 OVER TLS (PORT 8883) =================
function mqttVarLen(x: number): Buffer {
  const out: number[] = [];
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 0x80;
    out.push(b);
  } while (x > 0);
  return Buffer.from(out);
}

function mqttStr(s: string): Buffer {
  const b = Buffer.from(s, 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(b.length, 0);
  return Buffer.concat([len, b]);
}

function detectSerialFromPeerCert(sock: tls.TLSSocket): string | null {
  try {
    const cert = sock.getPeerCertificate(false);
    if (cert?.raw) {
      const text = cert.raw.toString('latin1');
      const matches = text.match(/[0-9][0-9A-Z]{14}/g);
      if (matches && matches.length) return matches[matches.length - 1];
    }
  } catch {
    // ignore
  }
  return null;
}

class MqttReader {
  private buf: Buffer = Buffer.alloc(0);
  private resolvers: Array<() => void> = [];
  private closed = false;

  constructor(private sock: tls.TLSSocket) {
    sock.on('data', (c) => {
      this.buf = Buffer.concat([this.buf, c]);
      const rs = this.resolvers.splice(0);
      rs.forEach((fn) => fn());
    });
    sock.on('close', () => {
      this.closed = true;
      const rs = this.resolvers.splice(0);
      rs.forEach((fn) => fn());
    });
  }

  private waitData(deadlineMs: number): Promise<void> {
    if (this.closed) return Promise.reject(new Error('MQTT соединение закрыто.'));
    const rem = deadlineMs - Date.now();
    if (rem <= 0) return Promise.reject(new Error('MQTT таймаут.'));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('MQTT таймаут.')), rem);
      this.resolvers.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  async readExact(n: number, deadlineMs: number): Promise<Buffer> {
    while (this.buf.length < n) {
      await this.waitData(deadlineMs);
      if (this.closed && this.buf.length < n) {
        throw new Error('MQTT соединение разорвано принтером.');
      }
    }
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }

  async readPacket(timeoutMs = 3500): Promise<{ hdr: number; body: Buffer }> {
    const deadline = Date.now() + timeoutMs;
    const hdr = (await this.readExact(1, deadline))[0];
    let mult = 1;
    let remLen = 0;
    while (true) {
      const b = (await this.readExact(1, deadline))[0];
      remLen += (b & 0x7f) * mult;
      if ((b & 0x80) === 0) break;
      mult *= 128;
    }
    const body = remLen > 0 ? await this.readExact(remLen, deadline) : Buffer.alloc(0);
    return { hdr, body };
  }
}

async function mqttConnect(host: string, accessCode: string, serial?: string) {
  const sock = await new Promise<tls.TLSSocket>((resolve, reject) => {
    const s = tls.connect(
      {
        host,
        port: 8883,
        rejectUnauthorized: false,
        servername: host,
      },
      () => resolve(s),
    );
    s.setTimeout(9000, () => s.destroy(new Error(`Не удалось подключиться к MQTT ${host}:8883.`)));
    s.on('error', reject);
  });

  const usedSerial = (serial || '').trim() || detectSerialFromPeerCert(sock);
  if (!usedSerial) {
    sock.destroy();
    throw new Error('Не удалось автоопределить Serial Number из сертификата. Введите его вручную (15 символов).');
  }

  const reader = new MqttReader(sock);
  const clientId = `bambuplot_${Math.floor(1000 + Math.random() * 9000)}`;
  const varHdr = Buffer.from([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0xc2, 0x00, 0x3c]);
  const payload = Buffer.concat([mqttStr(clientId), mqttStr('bblp'), mqttStr(accessCode)]);
  const pkt = Buffer.concat([Buffer.from([0x10]), mqttVarLen(varHdr.length + payload.length), varHdr, payload]);
  sock.write(pkt);

  const { hdr, body } = await reader.readPacket(5000);
  if ((hdr & 0xf0) !== 0x20 || body.length < 2 || body[1] !== 0x00) {
    const code = body.length >= 2 ? body[1] : -1;
    sock.destroy();
    throw new Error(`MQTT отказал в доступе (код ${code}). Проверьте Access Code и режим LAN Only / Developer.`);
  }
  return { sock, reader, serial: usedSerial };
}

export async function mqttFetchStatus(host: string, accessCode: string, serial?: string) {
  const { sock, reader, serial: usedSerial } = await mqttConnect(host, accessCode, serial);
  try {
    // Subscribe to device/{serial}/report
    const subVar = Buffer.from([0x00, 0x01]);
    const subPay = Buffer.concat([mqttStr(`device/${usedSerial}/report`), Buffer.from([0x00])]);
    sock.write(Buffer.concat([Buffer.from([0x82]), mqttVarLen(subVar.length + subPay.length), subVar, subPay]));

    // Request pushall
    const reqTopic = mqttStr(`device/${usedSerial}/request`);
    const reqJson = Buffer.from(JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall' } }), 'utf8');
    sock.write(Buffer.concat([Buffer.from([0x30]), mqttVarLen(reqTopic.length + reqJson.length), reqTopic, reqJson]));

    const merged: Record<string, unknown> = {};
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      try {
        const { hdr, body } = await reader.readPacket(Math.max(400, deadline - Date.now()));
        if ((hdr & 0xf0) === 0x30 && body.length >= 2) {
          const tLen = body.readUInt16BE(0);
          const off = 2 + tLen + ((hdr & 0x06) !== 0 ? 2 : 0);
          if (off < body.length) {
            const msg = JSON.parse(body.subarray(off).toString('utf8'));
            if (msg && typeof msg === 'object' && msg.print && typeof msg.print === 'object') {
              Object.assign(merged, msg.print);
              if ('gcode_state' in merged) break;
            }
          }
        }
      } catch {
        break;
      }
    }
    try {
      sock.write(Buffer.from([0xe0, 0x00]));
    } catch {
      // ignore
    }
    return {
      serial: usedSerial,
      state: String(merged.gcode_state ?? 'ONLINE'),
      percent: Number(merged.mc_percent ?? 0),
      nozzleTemp: typeof merged.nozzle_temper === 'number' ? merged.nozzle_temper : null,
      nozzleTarget: Number(merged.nozzle_target_temper ?? 0),
      bedTemp: typeof merged.bed_temper === 'number' ? merged.bed_temper : null,
      bedTarget: Number(merged.bed_target_temper ?? 0),
      jobName: String(merged.subtask_name ?? merged.gcode_file ?? '—'),
    };
  } finally {
    sock.destroy();
  }
}

export async function mqttSendCommand(
  host: string,
  accessCode: string,
  serial: string | undefined,
  cmdDict: Record<string, unknown>,
): Promise<string> {
  const { sock, serial: usedSerial } = await mqttConnect(host, accessCode, serial);
  try {
    const topic = mqttStr(`device/${usedSerial}/request`);
    const data = Buffer.from(JSON.stringify(cmdDict), 'utf8');
    sock.write(Buffer.concat([Buffer.from([0x30]), mqttVarLen(topic.length + data.length), topic, data]));
    await new Promise((r) => setTimeout(r, 350));
    try {
      sock.write(Buffer.from([0xe0, 0x00]));
    } catch {
      // ignore
    }
    return usedSerial;
  } finally {
    sock.destroy();
  }
}
