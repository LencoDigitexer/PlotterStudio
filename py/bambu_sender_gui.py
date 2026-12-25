#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bambu Lab A1 — Wi-Fi G-code Sender GUI
Отдельный графический клиент для отправки .gcode / .gcode.3mf на Bambu Lab A1
по Wi-Fi (FTPS:990 + MQTT:8883), просмотра SD-карты и управления печатью.
Зависимости: только стандартная библиотека Python 3.8+.
"""

from __future__ import annotations

import ctypes
import ftplib
import hashlib
import io
import json
import random
import re
import socket
import ssl
import sys
import threading
import time
import tkinter as tk
import zipfile
from datetime import datetime
from pathlib import Path
from tkinter import filedialog, messagebox, ttk
from typing import Callable, Dict, List, Optional, Tuple

CONFIG_PATH = Path.home() / ".bambu_a1_sender.json"


# ================= ПРОТОКОЛ BAMBU LAB A1 (FTPS + MQTT + 3MF) =================
def make_bambu_ssl_context() -> ssl.SSLContext:
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


class BambuImplicitFTPS(ftplib.FTP_TLS):
    """FTPS с Implicit TLS (порт 990) и переиспользованием TLS-сессии для канала данных."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._sock = None

    @property
    def sock(self):
        return self._sock

    @sock.setter
    def sock(self, value):
        if value is not None and not isinstance(value, ssl.SSLSocket):
            value = self.context.wrap_socket(value, server_hostname=self.host)
        self._sock = value

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            session = self.sock.session if isinstance(self.sock, ssl.SSLSocket) else None
            conn = self.context.wrap_socket(conn, server_hostname=self.host, session=session)
        return conn, size


def pack_gcode_to_3mf_bytes(gcode_path: Path) -> bytes:
    """Упаковка сырого .gcode в минимальный .gcode.3mf (без филаментов и нагрева)."""
    gcode_bytes = gcode_path.read_bytes()
    # Bambu A1 ожидает MD5 в верхнем регистре
    md5_hex = hashlib.md5(gcode_bytes).hexdigest().upper().encode("ascii")

    content_types = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
        '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n'
        '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n'
        '  <Default Extension="gcode" ContentType="text/x.gcode"/>\n'
        '  <Default Extension="md5" ContentType="text/plain"/>\n'
        '  <Default Extension="config" ContentType="text/xml"/>\n'
        '</Types>\n'
    ).encode("utf-8")

    rels = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
        '  <Relationship Target="/3D/3dmodel.model" Id="rel-1" '
        'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n'
        '</Relationships>\n'
    ).encode("utf-8")

    model_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<model unit="millimeter" xml:lang="en-US" '
        'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n'
        '  <metadata name="Application">BambuPlotSender</metadata>\n'
        '  <resources/>\n'
        '  <build/>\n'
        '</model>\n'
    ).encode("utf-8")

    slice_info = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<config>\n'
        '  <header>\n'
        '    <header_item key="X-BBL-Client-Type" value="slicer"/>\n'
        '    <header_item key="X-BBL-Client-Version" value="01.09.00.00"/>\n'
        '  </header>\n'
        '  <plate>\n'
        '    <metadata key="index" value="1"/>\n'
        '    <metadata key="printer_model_id" value="N2S"/>\n'
        '    <metadata key="nozzle_diameters" value="0.4"/>\n'
        '    <metadata key="timelapse_type" value="0"/>\n'
        '    <metadata key="prediction" value="60"/>\n'
        '    <metadata key="weight" value="0.0"/>\n'
        '  </plate>\n'
        '</config>\n'
    ).encode("utf-8")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("3D/3dmodel.model", model_xml)
        zf.writestr("Metadata/slice_info.config", slice_info)
        zf.writestr("Metadata/plate_1.gcode", gcode_bytes)
        zf.writestr("Metadata/plate_1.gcode.md5", md5_hex)
    return buf.getvalue()


def ftps_connect(host: str, access_code: str) -> BambuImplicitFTPS:
    ctx = make_bambu_ssl_context()
    ftps = BambuImplicitFTPS(context=ctx, timeout=20)
    ftps.connect(host, 990)
    ftps.login("bblp", access_code)
    ftps.prot_p()
    ftps.set_pasv(True)
    return ftps


def ftps_upload_bytes(
    host: str,
    access_code: str,
    remote_name: str,
    data: bytes,
    verify_size: bool = True,
    progress_cb: Optional[Callable[[int, int], None]] = None,
) -> None:
    ftps = ftps_connect(host, access_code)
    total = len(data)
    sent = 0
    try:
        ftps.voidcmd("TYPE I")
        with ftps.transfercmd(f"STOR /{remote_name}") as conn:
            chunk_size = 16384
            mv = memoryview(data)
            while sent < total:
                end = min(sent + chunk_size, total)
                conn.sendall(mv[sent:end])
                sent = end
                if progress_cb:
                    progress_cb(sent, total)
            # Корректный TLS close_notify, чтобы не потерять хвост файла на ESP32 A1
            if isinstance(conn, ssl.SSLSocket):
                try:
                    conn.unwrap()
                except Exception:
                    pass
        try:
            ftps.voidresp()
        except (ssl.SSLError, TimeoutError, EOFError):
            pass

        if verify_size:
            time.sleep(0.6)
            remote_sz = None
            for _ in range(3):
                try:
                    remote_sz = ftps.size(f"/{remote_name}")
                    if remote_sz == total:
                        break
                except Exception:
                    pass
                time.sleep(0.4)
            if remote_sz is not None and remote_sz != total:
                raise RuntimeError(f"Размер на SD ({remote_sz} Б) не совпал с исходным ({total} Б)!")
    finally:
        try:
            ftps.quit()
        except Exception:
            pass


def ftps_list_files(host: str, access_code: str) -> List[str]:
    ftps = ftps_connect(host, access_code)
    try:
        names = ftps.nlst("/")
        clean = []
        for n in names:
            item = n.strip().lstrip("/")
            if item and item not in (".", ".."):
                clean.append(item)
        # Показываем в первую очередь файлы печати
        clean.sort(key=lambda s: (0 if s.endswith((".gcode", ".3mf")) else 1, s.lower()))
        return clean
    finally:
        try:
            ftps.quit()
        except Exception:
            pass


def ftps_delete_file(host: str, access_code: str, remote_name: str) -> None:
    ftps = ftps_connect(host, access_code)
    try:
        ftps.delete(f"/{remote_name}")
    finally:
        try:
            ftps.quit()
        except Exception:
            pass


# --- МИНИМАЛЬНЫЙ ВСТРОЕННЫЙ MQTT 3.1.1 CLIENT ---
def _mqtt_var_len(x: int) -> bytes:
    out = bytearray()
    while True:
        b = x % 128
        x //= 128
        if x > 0:
            b |= 0x80
        out.append(b)
        if x == 0:
            break
    return bytes(out)


def _mqtt_str(s: str) -> bytes:
    b = s.encode("utf-8")
    return len(b).to_bytes(2, "big") + b


def _recv_exact(sock: ssl.SSLSocket, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("Соединение разорвано принтером")
        buf.extend(chunk)
    return bytes(buf)


def _mqtt_read_packet(sock: ssl.SSLSocket) -> Tuple[int, bytes]:
    hdr = _recv_exact(sock, 1)[0]
    mult = 1
    rem_len = 0
    while True:
        b = _recv_exact(sock, 1)[0]
        rem_len += (b & 0x7F) * mult
        if (b & 0x80) == 0:
            break
        mult *= 128
    body = _recv_exact(sock, rem_len) if rem_len > 0 else b""
    return hdr, body


def detect_serial_from_cert(tls_sock: ssl.SSLSocket) -> Optional[str]:
    der = tls_sock.getpeercert(binary_form=True)
    if not der:
        return None
    matches = re.findall(rb"[0-9][0-9A-Z]{14}", der)
    return matches[-1].decode("ascii") if matches else None


def mqtt_connect_and_auth(host: str, access_code: str, serial: Optional[str]) -> Tuple[ssl.SSLSocket, str]:
    ctx = make_bambu_ssl_context()
    raw = socket.create_connection((host, 8883), timeout=10)
    sock = ctx.wrap_socket(raw, server_hostname=host)

    if not serial:
        serial = detect_serial_from_cert(sock)
    if not serial:
        sock.close()
        raise RuntimeError("Не удалось автоопределить Serial Number. Введите его вручную (15 символов).")

    client_id = f"bambugui_{random.randint(1000, 9999)}"
    var_hdr = b"\x00\x04MQTT\x04\xC2\x00\x3C"
    payload = _mqtt_str(client_id) + _mqtt_str("bblp") + _mqtt_str(access_code)
    pkt = b"\x10" + _mqtt_var_len(len(var_hdr) + len(payload)) + var_hdr + payload
    sock.sendall(pkt)

    hdr, body = _mqtt_read_packet(sock)
    if (hdr & 0xF0) != 0x20 or len(body) < 2 or body[1] != 0x00:
        code = body[1] if len(body) >= 2 else -1
        sock.close()
        raise RuntimeError(f"MQTT отказал в доступе (код {code}). Проверьте Access Code и режим LAN+Developer.")
    return sock, serial


def mqtt_send_command(host: str, access_code: str, serial: Optional[str], cmd_dict: dict) -> str:
    sock, used_serial = mqtt_connect_and_auth(host, access_code, serial)
    try:
        topic = f"device/{used_serial}/request"
        data = json.dumps(cmd_dict, ensure_ascii=False).encode("utf-8")
        var_hdr = _mqtt_str(topic)
        pkt = b"\x30" + _mqtt_var_len(len(var_hdr) + len(data)) + var_hdr + data
        sock.sendall(pkt)
        sock.settimeout(1.2)
        try:
            _mqtt_read_packet(sock)
        except Exception:
            pass
        sock.sendall(b"\xE0\x00")
        return used_serial
    finally:
        sock.close()


def mqtt_fetch_status(host: str, access_code: str, serial: Optional[str]) -> Tuple[str, dict]:
    sock, used_serial = mqtt_connect_and_auth(host, access_code, serial)
    try:
        # Подписываемся на report
        report_topic = f"device/{used_serial}/report"
        sub_var = b"\x00\x01"  # packet id = 1
        sub_pay = _mqtt_str(report_topic) + b"\x00"
        sock.sendall(b"\x82" + _mqtt_var_len(len(sub_var) + len(sub_pay)) + sub_var + sub_pay)

        # Запрашиваем pushall
        req_topic = f"device/{used_serial}/request"
        req_data = json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}).encode("utf-8")
        pub_var = _mqtt_str(req_topic)
        sock.sendall(b"\x30" + _mqtt_var_len(len(pub_var) + len(req_data)) + pub_var + req_data)

        sock.settimeout(3.0)
        deadline = time.time() + 3.0
        merged_print: dict = {}
        while time.time() < deadline:
            try:
                hdr, body = _mqtt_read_packet(sock)
            except (TimeoutError, socket.timeout):
                break
            pkt_type = hdr & 0xF0
            if pkt_type == 0x30 and len(body) >= 2:
                tlen = int.from_bytes(body[:2], "big")
                offset = 2 + tlen + (2 if (hdr & 0x06) != 0 else 0)
                if offset < len(body):
                    try:
                        msg = json.loads(body[offset:].decode("utf-8", errors="ignore"))
                        if isinstance(msg, dict) and "print" in msg and isinstance(msg["print"], dict):
                            merged_print.update(msg["print"])
                            if "gcode_state" in merged_print:
                                break
                    except Exception:
                        pass
        sock.sendall(b"\xE0\x00")
        return used_serial, merged_print
    finally:
        sock.close()


def inspect_gcode_file(path: Path) -> Dict[str, object]:
    info: Dict[str, object] = {
        "size_kb": round(path.stat().st_size / 1024.0, 1),
        "lines": 0,
        "pauses": 0,
        "has_heating": False,
        "z_min": None,
        "z_max": None,
        "is_3mf": path.name.lower().endswith(".3mf"),
    }
    if info["is_3mf"]:
        return info

    text = path.read_text(encoding="utf-8", errors="ignore")
    lines = text.splitlines()
    info["lines"] = len(lines)
    z_vals: List[float] = []
    for ln in lines:
        up = ln.strip().upper()
        if not up or up.startswith(";"):
            continue
        if "M400 U1" in up:
            info["pauses"] = int(info["pauses"]) + 1
        if up.startswith(("M104", "M109", "M140", "M190")):
            # Проверяем, не нулевой ли нагрев
            if "S0" not in up:
                info["has_heating"] = True
        m = re.search(r"\bZ(-?\d+(?:\.\d+)?)", up)
        if m:
            z_vals.append(float(m.group(1)))

    if z_vals:
        info["z_min"] = min(z_vals)
        info["z_max"] = max(z_vals)
    return info


# ================= ГРАФИЧЕСКИЙ ИНТЕРФЕЙС (GUI) =================
class BambuSenderApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title("Bambu Lab A1 — Wi-Fi G-code Sender")
        self.root.geometry("980x740")
        self.root.minsize(820, 620)
        self.root.configure(bg="#EEF2F7")

        self._busy = False
        self._show_code = False

        self._setup_styles()
        self._build_vars()
        self._load_config()
        self._build_ui()
        self._log("Готово. Введите IP и Access Code принтера или выберите .gcode файл.")

    def _setup_styles(self) -> None:
        st = ttk.Style()
        try:
            st.theme_use("clam")
        except Exception:
            pass
        st.configure("TFrame", background="#EEF2F7")
        st.configure("Card.TFrame", background="#FFFFFF")
        st.configure("CardTitle.TLabel", background="#FFFFFF", foreground="#0F172A", font=("Segoe UI", 10, "bold"))
        st.configure("TLabel", background="#FFFFFF", foreground="#334155", font=("Segoe UI", 9))
        st.configure("Muted.TLabel", background="#FFFFFF", foreground="#64748B", font=("Segoe UI", 8))
        st.configure("TCheckbutton", background="#FFFFFF", foreground="#334155", font=("Segoe UI", 9))
        st.configure("Primary.TButton", font=("Segoe UI", 9, "bold"), padding=(12, 6))
        st.configure("TButton", font=("Segoe UI", 9), padding=(8, 4))

    def _build_vars(self) -> None:
        self.var_ip = tk.StringVar(value="192.168.1.50")
        self.var_code = tk.StringVar(value="")
        self.var_serial = tk.StringVar(value="")
        self.var_file = tk.StringVar(value="")
        self.var_verify = tk.BooleanVar(value=True)
        self.var_progress = tk.DoubleVar(value=0.0)
        self.var_state = tk.StringVar(value="Не подключено")
        self.var_temps = tk.StringVar(value="Сопло: — °C  |  Стол: — °C")
        self.var_job = tk.StringVar(value="Задача: —")

    def _load_config(self) -> None:
        if CONFIG_PATH.exists():
            try:
                cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
                self.var_ip.set(cfg.get("ip", "192.168.1.50"))
                self.var_code.set(cfg.get("code", ""))
                self.var_serial.set(cfg.get("serial", ""))
                self.var_file.set(cfg.get("last_file", ""))
            except Exception:
                pass

    def _save_config(self) -> None:
        try:
            CONFIG_PATH.write_text(
                json.dumps({
                    "ip": self.var_ip.get().strip(),
                    "code": self.var_code.get().strip(),
                    "serial": self.var_serial.get().strip(),
                    "last_file": self.var_file.get().strip(),
                }, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass

    def _build_ui(self) -> None:
        root_pad = ttk.Frame(self.root, padding=12)
        root_pad.pack(fill=tk.BOTH, expand=True)
        root_pad.columnconfigure(0, weight=3)
        root_pad.columnconfigure(1, weight=2)
        root_pad.rowconfigure(2, weight=1)

        # --- КАРТОЧКА 1: ПОДКЛЮЧЕНИЕ ---
        c_conn = ttk.Frame(root_pad, style="Card.TFrame", padding=12)
        c_conn.grid(row=0, column=0, columnspan=2, sticky="ew", pady=(0, 10))
        c_conn.columnconfigure(1, weight=1)
        c_conn.columnconfigure(3, weight=1)
        c_conn.columnconfigure(5, weight=1)

        ttk.Label(c_conn, text="1. Подключение к Bambu Lab A1 (Wi-Fi)", style="CardTitle.TLabel").grid(
            row=0, column=0, columnspan=7, sticky="w", pady=(0, 8)
        )

        ttk.Label(c_conn, text="IP-адрес:").grid(row=1, column=0, sticky="w", padx=(0, 6))
        ttk.Entry(c_conn, textvariable=self.var_ip, width=16).grid(row=1, column=1, sticky="ew", padx=(0, 12))

        ttk.Label(c_conn, text="Access Code:").grid(row=1, column=2, sticky="w", padx=(0, 6))
        code_wrap = ttk.Frame(c_conn, style="Card.TFrame")
        code_wrap.grid(row=1, column=3, sticky="ew", padx=(0, 12))
        self.ent_code = ttk.Entry(code_wrap, textvariable=self.var_code, show="•", width=12)
        self.ent_code.pack(side=tk.LEFT, fill=tk.X, expand=True)
        ttk.Button(code_wrap, text="👁", width=3, command=self._toggle_code).pack(side=tk.LEFT, padx=(3, 0))

        ttk.Label(c_conn, text="Serial (опц.):").grid(row=1, column=4, sticky="w", padx=(0, 6))
        ttk.Entry(c_conn, textvariable=self.var_serial, width=18).grid(row=1, column=5, sticky="ew", padx=(0, 8))

        ttk.Button(c_conn, text="🔍 Проверить связь", command=self.on_test_connection).grid(row=1, column=6, sticky="e")

        # --- КАРТОЧКА 2 (ЛЕВО): ВЫБОР ФАЙЛА И ОТПРАВКА ---
        c_send = ttk.Frame(root_pad, style="Card.TFrame", padding=12)
        c_send.grid(row=1, column=0, sticky="nsew", padx=(0, 10), pady=(0, 10))
        c_send.columnconfigure(0, weight=1)

        ttk.Label(c_send, text="2. Файл G-code и отправка на принтер", style="CardTitle.TLabel").grid(
            row=0, column=0, columnspan=2, sticky="w", pady=(0, 8)
        )

        f_row = ttk.Frame(c_send, style="Card.TFrame")
        f_row.grid(row=1, column=0, columnspan=2, sticky="ew")
        f_row.columnconfigure(0, weight=1)
        ttk.Entry(f_row, textvariable=self.var_file).grid(row=0, column=0, sticky="ew", padx=(0, 6))
        ttk.Button(f_row, text="Обзор...", command=self.on_browse_file).grid(row=0, column=1)

        self.lbl_file_info = ttk.Label(c_send, text="Выберите .gcode или .gcode.3mf файл", style="Muted.TLabel")
        self.lbl_file_info.grid(row=2, column=0, columnspan=2, sticky="w", pady=(6, 8))

        ttk.Checkbutton(
            c_send, text="Проверять размер файла на SD после загрузки (SIZE)", variable=self.var_verify
        ).grid(row=3, column=0, columnspan=2, sticky="w", pady=(0, 10))

        btn_row = ttk.Frame(c_send, style="Card.TFrame")
        btn_row.grid(row=4, column=0, columnspan=2, sticky="ew")
        btn_row.columnconfigure(0, weight=1)
        btn_row.columnconfigure(1, weight=1)

        self.btn_upload_only = ttk.Button(
            btn_row, text="📤 Только загрузить на SD (FTPS)", command=self.on_upload_only
        )
        self.btn_upload_only.grid(row=0, column=0, sticky="ew", padx=(0, 6))

        self.btn_upload_start = ttk.Button(
            btn_row, text="🚀 Загрузить и ПЕЧАТАТЬ (FTPS+MQTT)", style="Primary.TButton", command=self.on_upload_and_start
        )
        self.btn_upload_start.grid(row=0, column=1, sticky="ew")

        self.pbar = ttk.Progressbar(c_send, variable=self.var_progress, maximum=100)
        self.pbar.grid(row=5, column=0, columnspan=2, sticky="ew", pady=(10, 0))

        # --- КАРТОЧКА 3 (ПРАВО): СТАТУС И УПРАВЛЕНИЕ ПЕЧАТЬЮ ---
        c_ctrl = ttk.Frame(root_pad, style="Card.TFrame", padding=12)
        c_ctrl.grid(row=1, column=1, sticky="nsew", pady=(0, 10))
        c_ctrl.columnconfigure(0, weight=1)

        ttk.Label(c_ctrl, text="3. Состояние A1 и управление", style="CardTitle.TLabel").grid(
            row=0, column=0, sticky="w", pady=(0, 8)
        )
        ttk.Label(c_ctrl, textvariable=self.var_state, font=("Segoe UI", 10, "bold")).grid(row=1, column=0, sticky="w")
        ttk.Label(c_ctrl, textvariable=self.var_temps).grid(row=2, column=0, sticky="w", pady=(2, 2))
        ttk.Label(c_ctrl, textvariable=self.var_job, style="Muted.TLabel").grid(row=3, column=0, sticky="w", pady=(0, 10))

        ctrl_btns = ttk.Frame(c_ctrl, style="Card.TFrame")
        ctrl_btns.grid(row=4, column=0, sticky="ew")
        ctrl_btns.columnconfigure((0, 1), weight=1)

        ttk.Button(ctrl_btns, text="🔄 Обновить статус", command=self.on_refresh_status).grid(row=0, column=0, sticky="ew", padx=(0, 4), pady=2)
        ttk.Button(ctrl_btns, text="⏸ Пауза", command=lambda: self.on_mqtt_cmd("pause", "Пауза")).grid(row=0, column=1, sticky="ew", pady=2)
        ttk.Button(ctrl_btns, text="▶ Продолжить (Resume)", command=lambda: self.on_mqtt_cmd("resume", "Продолжение")).grid(row=1, column=0, sticky="ew", padx=(0, 4), pady=2)
        ttk.Button(ctrl_btns, text="⏹ СТОП печать", command=self.on_stop_print).grid(row=1, column=1, sticky="ew", pady=2)

        # --- НИЖНЯЯ ЧАСТЬ: SD-КАРТА + ЛОГ ---
        c_sd = ttk.Frame(root_pad, style="Card.TFrame", padding=12)
        c_sd.grid(row=2, column=0, sticky="nsew", padx=(0, 10))
        c_sd.rowconfigure(1, weight=1)
        c_sd.columnconfigure(0, weight=1)

        sd_hdr = ttk.Frame(c_sd, style="Card.TFrame")
        sd_hdr.grid(row=0, column=0, sticky="ew", pady=(0, 6))
        ttk.Label(sd_hdr, text="4. Файлы на SD-карте принтера", style="CardTitle.TLabel").pack(side=tk.LEFT)
        ttk.Button(sd_hdr, text="🔄 Список SD", command=self.on_list_sd).pack(side=tk.RIGHT)

        sd_list_wrap = ttk.Frame(c_sd, style="Card.TFrame")
        sd_list_wrap.grid(row=1, column=0, sticky="nsew")
        sd_list_wrap.rowconfigure(0, weight=1)
        sd_list_wrap.columnconfigure(0, weight=1)

        self.lst_sd = tk.Listbox(sd_list_wrap, font=("Consolas", 9), bg="#F8FAFC", fg="#0F172A", relief="solid", bd=1)
        self.lst_sd.grid(row=0, column=0, sticky="nsew")
        sd_sb = ttk.Scrollbar(sd_list_wrap, orient="vertical", command=self.lst_sd.yview)
        sd_sb.grid(row=0, column=1, sticky="ns")
        self.lst_sd.configure(yscrollcommand=sd_sb.set)

        sd_actions = ttk.Frame(c_sd, style="Card.TFrame")
        sd_actions.grid(row=2, column=0, sticky="ew", pady=(8, 0))
        ttk.Button(sd_actions, text="▶ Запустить выбранный (.3mf)", command=self.on_run_sd_file).pack(side=tk.LEFT)
        ttk.Button(sd_actions, text="🗑 Удалить с SD", command=self.on_delete_sd_file).pack(side=tk.RIGHT)

        # Лог-консоль
        c_log = ttk.Frame(root_pad, style="Card.TFrame", padding=12)
        c_log.grid(row=2, column=1, sticky="nsew")
        c_log.rowconfigure(1, weight=1)
        c_log.columnconfigure(0, weight=1)

        log_hdr = ttk.Frame(c_log, style="Card.TFrame")
        log_hdr.grid(row=0, column=0, sticky="ew", pady=(0, 6))
        ttk.Label(log_hdr, text="Журнал операций", style="CardTitle.TLabel").pack(side=tk.LEFT)
        ttk.Button(log_hdr, text="Очистить", command=lambda: self.txt_log.delete("1.0", tk.END)).pack(side=tk.RIGHT)

        self.txt_log = tk.Text(
            c_log, font=("Consolas", 8), bg="#0F172A", fg="#E2E8F0",
            relief="flat", wrap="word", padx=8, pady=8
        )
        self.txt_log.grid(row=1, column=0, sticky="nsew")

        if self.var_file.get():
            self._update_file_inspector(Path(self.var_file.get()))

    def _toggle_code(self) -> None:
        self._show_code = not self._show_code
        self.ent_code.configure(show="" if self._show_code else "•")

    def _log(self, msg: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        def _append():
            self.txt_log.insert(tk.END, f"[{ts}] {msg}\n")
            self.txt_log.see(tk.END)
        self.root.after(0, _append)

    def _set_progress(self, pct: float) -> None:
        self.root.after(0, lambda: self.var_progress.set(pct))

    def _get_conn_params(self) -> Optional[Tuple[str, str, Optional[str]]]:
        ip = self.var_ip.get().strip()
        code = self.var_code.get().strip()
        serial = self.var_serial.get().strip() or None
        if not ip:
            messagebox.showwarning("Нет IP", "Укажите IP-адрес принтера Bambu Lab A1.")
            return None
        if not code:
            messagebox.showwarning("Нет Access Code", "Укажите 8-значный Access Code с экрана A1.")
            return None
        self._save_config()
        return ip, code, serial

    def _run_bg(self, fn: Callable[[], None]) -> None:
        if self._busy:
            self._log("Подождите, выполняется предыдущая операция...")
            return
        self._busy = True

        def wrapper():
            try:
                fn()
            except Exception as ex:
                self._log(f"[ОШИБКА] {ex}")
                self.root.after(0, lambda e=str(ex): messagebox.showerror("Ошибка", e))
            finally:
                self._busy = False
                self._set_progress(0.0)

        threading.Thread(target=wrapper, daemon=True).start()

    def on_browse_file(self) -> None:
        path = filedialog.askopenfilename(
            filetypes=[("G-code / 3MF", "*.gcode *.3mf"), ("G-code", "*.gcode"), ("All files", "*.*")]
        )
        if path:
            self.var_file.set(path)
            self._save_config()
            self._update_file_inspector(Path(path))

    def _update_file_inspector(self, path: Path) -> None:
        if not path.exists():
            self.lbl_file_info.configure(text="Файл не найден на диске", foreground="#DC2626")
            return
        info = inspect_gcode_file(path)
        if info["is_3mf"]:
            self.lbl_file_info.configure(text=f"Готовый 3MF контейнер ({info['size_kb']} КБ)", foreground="#334155")
            return
        warn = " | ⚠ ВНИМАНИЕ: найден нагрев!" if info["has_heating"] else " | Без нагрева ✓"
        z_txt = f" | Z: {info['z_min']}..{info['z_max']} мм" if info["z_min"] is not None else ""
        pause_txt = f" | Пауз смены листа: {info['pauses']}" if info["pauses"] else ""
        self.lbl_file_info.configure(
            text=f"{info['size_kb']} КБ | Строк: {info['lines']}{z_txt}{pause_txt}{warn}",
            foreground="#DC2626" if info["has_heating"] else "#15803D",
        )

    def on_test_connection(self) -> None:
        params = self._get_conn_params()
        if not params:
            return
        ip, code, serial = params

        def task():
            self._log(f"Проверка FTPS ({ip}:990)...")
            files = ftps_list_files(ip, code)
            self.root.after(0, lambda: self._populate_sd(files))
            self._log(f"FTPS OK! Найдено объектов на SD: {len(files)}")

            self._log(f"Проверка MQTT ({ip}:8883) и чтение статуса...")
            used_ser, st = mqtt_fetch_status(ip, code, serial)
            if not self.var_serial.get().strip():
                self.root.after(0, lambda s=used_ser: (self.var_serial.set(s), self._save_config()))
            self._apply_status(used_ser, st)
            self._log(f"MQTT OK! Serial: {used_ser}, статус: {st.get('gcode_state', 'OK')}")

        self._run_bg(task)

    def on_refresh_status(self) -> None:
        params = self._get_conn_params()
        if not params:
            return
        ip, code, serial = params

        def task():
            used_ser, st = mqtt_fetch_status(ip, code, serial)
            if not self.var_serial.get().strip():
                self.root.after(0, lambda s=used_ser: (self.var_serial.set(s), self._save_config()))
            self._apply_status(used_ser, st)
            self._log(f"Статус обновлён: {st.get('gcode_state', 'UNKNOWN')}")

        self._run_bg(task)

    def _apply_status(self, serial: str, st: dict) -> None:
        state = st.get("gcode_state", "ONLINE")
        pct = st.get("mc_percent", 0)
        noz = st.get("nozzle_temper", "—")
        noz_t = st.get("nozzle_target_temper", 0)
        bed = st.get("bed_temper", "—")
        bed_t = st.get("bed_target_temper", 0)
        job = st.get("subtask_name") or st.get("gcode_file") or "—"

        def _ui():
            self.var_state.set(f"{state} ({pct}%)  [{serial}]")
            self.var_temps.set(f"Сопло: {noz}°C (цель {noz_t})  |  Стол: {bed}°C (цель {bed_t})")
            self.var_job.set(f"Задача: {job}")
        self.root.after(0, _ui)

    def on_upload_only(self) -> None:
        params = self._get_conn_params()
        if not params:
            return
        fpath = Path(self.var_file.get().strip())
        if not fpath.exists():
            messagebox.showwarning("Нет файла", "Выберите существующий .gcode файл.")
            return
        ip, code, _ = params
        verify = self.var_verify.get()

        def task():
            data = fpath.read_bytes()
            self._log(f"Загрузка {fpath.name} ({len(data)} Б) на {ip}:990...")
            ftps_upload_bytes(
                ip, code, fpath.name, data, verify_size=verify,
                progress_cb=lambda s, t: self._set_progress(100.0 * s / max(1, t)),
            )
            self._log(f"[OK] Файл /{fpath.name} загружен на SD-карту!")
            files = ftps_list_files(ip, code)
            self.root.after(0, lambda: self._populate_sd(files))
            self.root.after(0, lambda: messagebox.showinfo("Готово", f"Загружено на SD: /{fpath.name}\nМожно запускать с экрана A1."))

        self._run_bg(task)

    def on_upload_and_start(self) -> None:
        params = self._get_conn_params()
        if not params:
            return
        fpath = Path(self.var_file.get().strip())
        if not fpath.exists():
            messagebox.showwarning("Нет файла", "Выберите существующий .gcode или .gcode.3mf файл.")
            return

        if not messagebox.askyesno(
            "Подтверждение запуска",
            f"Загрузить и СРАЗУ ЗАПУСТИТЬ на A1:\n{fpath.name}?\n\n"
            "Убедитесь, что бумага закреплена, а ручка выставлена по высоте!",
        ):
            return

        ip, code, serial = params
        verify = self.var_verify.get()

        def task():
            if fpath.name.lower().endswith(".3mf"):
                remote_3mf = fpath.name
                pkg_bytes = fpath.read_bytes()
            else:
                remote_3mf = f"{fpath.stem}.gcode.3mf"
                self._log(f"Упаковка {fpath.name} -> {remote_3mf}...")
                pkg_bytes = pack_gcode_to_3mf_bytes(fpath)

            self._log(f"Загрузка {remote_3mf} ({len(pkg_bytes)} Б) по FTPS...")
            ftps_upload_bytes(
                ip, code, remote_3mf, pkg_bytes, verify_size=verify,
                progress_cb=lambda s, t: self._set_progress(100.0 * s / max(1, t)),
            )

            self._log(f"Отправка команды старта (project_file) по MQTT ({ip}:8883)...")
            used_ser = self._start_3mf_mqtt(ip, code, serial, remote_3mf)
            if not self.var_serial.get().strip():
                self.root.after(0, lambda s=used_ser: (self.var_serial.set(s), self._save_config()))
            self._log(f"[OK] Печать запущена! ({remote_3mf})")

            files = ftps_list_files(ip, code)
            self.root.after(0, lambda: self._populate_sd(files))

        self._run_bg(task)

    def _start_3mf_mqtt(self, ip: str, code: str, serial: Optional[str], remote_3mf: str) -> str:
        cmd = {
            "print": {
                "sequence_id": "0",
                "command": "project_file",
                "param": "Metadata/plate_1.gcode",
                "subtask_name": Path(remote_3mf).stem,
                "url": f"file:///sdcard/{remote_3mf}",
                "bed_leveling": False,
                "flow_cali": False,
                "vibration_cali": False,
                "layer_inspect": False,
                "timelapse": False,
                "use_ams": False,
            }
        }
        return mqtt_send_command(ip, code, serial, cmd)

    def on_mqtt_cmd(self, command: str, title: str) -> None:
        params = self._get_conn_params()
        if not params:
            return
        ip, code, serial = params

        def task():
            self._log(f"Отправка команды '{command}'...")
            used_ser = mqtt_send_command(ip, code, serial, {"print": {"sequence_id": "0", "command": command}})
            self._log(f"[OK] Команда '{title}' принята ({used_ser}).")
            time.sleep(0.5)
            _, st = mqtt_fetch_status(ip, code, used_ser)
            self._apply_status(used_ser, st)

        self._run_bg(task)

    def on_stop_print(self) -> None:
        if messagebox.askyesno("Остановка", "Остановить текущее выполнение на Bambu Lab A1?"):
            self.on_mqtt_cmd("stop", "СТОП")

    def _populate_sd(self, files: List[str]) -> None:
        self.lst_sd.delete(0, tk.END)
        for f in files:
            self.lst_sd.insert(tk.END, f)

    def on_list_sd(self) -> None:
        params = self._get_conn_params()
        if not params:
            return
        ip, code, _ = params

        def task():
            self._log("Чтение списка файлов с SD-карты...")
            files = ftps_list_files(ip, code)
            self.root.after(0, lambda: self._populate_sd(files))
            self._log(f"Получено файлов с SD: {len(files)}")

        self._run_bg(task)

    def on_run_sd_file(self) -> None:
        sel = self.lst_sd.curselection()
        if not sel:
            messagebox.showinfo("Выбор", "Выберите файл в списке SD-карты.")
            return
        fname = self.lst_sd.get(sel[0])
        if not fname.lower().endswith(".3mf"):
            messagebox.showwarning(
                "Ограничение MQTT",
                "По MQTT можно запускать только .3mf / .gcode.3mf файлы.\n"
                "Обычный .gcode запускается кнопкой 'Загрузить и ПЕЧАТАТЬ' или с экрана A1.",
            )
            return
        params = self._get_conn_params()
        if not params:
            return
        ip, code, serial = params

        if not messagebox.askyesno("Запуск с SD", f"Запустить файл с SD-карты:\n{fname}?"):
            return

        def task():
            used_ser = self._start_3mf_mqtt(ip, code, serial, fname)
            self._log(f"[OK] Запущен файл с SD: {fname} ({used_ser})")

        self._run_bg(task)

    def on_delete_sd_file(self) -> None:
        sel = self.lst_sd.curselection()
        if not sel:
            return
        fname = self.lst_sd.get(sel[0])
        if not messagebox.askyesno("Удаление с SD", f"Удалить файл с SD-карты принтера:\n{fname}?"):
            return
        params = self._get_conn_params()
        if not params:
            return
        ip, code, _ = params

        def task():
            self._log(f"Удаление /{fname}...")
            ftps_delete_file(ip, code, fname)
            files = ftps_list_files(ip, code)
            self.root.after(0, lambda: self._populate_sd(files))
            self._log(f"[OK] Удалён: {fname}")

        self._run_bg(task)


def main() -> None:
    if sys.platform.startswith("win"):
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            pass
    root = tk.Tk()
    BambuSenderApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
