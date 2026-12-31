"""Record a real browser screencast of the deployed PrivacyGate site into a demo MP4.

Uses headless Chrome via the DevTools protocol (no extra pip deps beyond websocket-client)
and ffmpeg to assemble timestamped PNG frames.
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

import websocket

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
FFMPEG = r"D:\Tools\ffmpeg\ffmpeg.exe"
URL = "https://bpdmt.github.io/privacy-gate/"
PORT = 9341
W, H = 1280, 720


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "demo")
    out_dir = os.path.abspath(out_dir)
    os.makedirs(out_dir, exist_ok=True)
    frames_dir = tempfile.mkdtemp(prefix="pg_frames_")
    profile = tempfile.mkdtemp(prefix="pg_profile_")
    proc = subprocess.Popen(
        [
            CHROME,
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--no-first-run",
            "--no-default-browser-check",
            f"--remote-debugging-port={PORT}",
            f"--user-data-dir={profile}",
            f"--window-size={W},{H}",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        targets = None
        for _ in range(60):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=2) as r:
                    targets = json.load(r)
                if any(t.get("type") == "page" for t in targets or []):
                    break
            except Exception:
                pass
            time.sleep(0.25)
        page = next(t for t in targets if t.get("type") == "page")
        ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=30, max_size=64 * 1024 * 1024)
        msg_id = 0

        def send(method, params=None):
            nonlocal msg_id
            msg_id += 1
            mid = msg_id
            ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
            while True:
                data = json.loads(ws.recv())
                if data.get("id") == mid:
                    if "error" in data:
                        raise RuntimeError(f"{method}: {data['error']}")
                    return data.get("result", {})

        def js(expr, await_promise=False):
            r = send("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": await_promise})
            return r.get("result", {}).get("value")

        send("Page.enable")
        send("Runtime.enable")
        send("Emulation.setDeviceMetricsOverride", {"width": W, "height": H, "deviceScaleFactor": 1, "mobile": False})
        send("Page.navigate", {"url": URL})
        # wait document ready
        for _ in range(80):
            if js("document.readyState") == "complete":
                break
            time.sleep(0.25)
        time.sleep(1.5)

        frames: list[tuple[str, float]] = []
        idx = 0

        def snap(duration: float, interval: float = 0.12):
            nonlocal idx
            end = time.time() + duration
            while True:
                r = send("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False})
                path = os.path.join(frames_dir, f"f{idx:04d}.png")
                with open(path, "wb") as f:
                    f.write(base64.b64decode(r["data"]))
                frames.append((path, interval))
                idx += 1
                if time.time() >= end:
                    break
                time.sleep(max(0.0, min(interval, end - time.time())))

        def smooth_scroll_to(y: float, duration: float = 1.6, interval: float = 0.12):
            nonlocal idx
            start_y = js("window.scrollY") or 0
            steps = max(1, int(duration / interval))
            for i in range(1, steps + 1):
                t = i / steps
                e = t * t * (3 - 2 * t)
                yy = start_y + (y - start_y) * e
                js(f"window.scrollTo(0, {yy})")
                time.sleep(interval)
                r = send("Page.captureScreenshot", {"format": "png", "captureBeyondViewport": False})
                path = os.path.join(frames_dir, f"f{idx:04d}.png")
                with open(path, "wb") as f:
                    f.write(base64.b64decode(r["data"]))
                frames.append((path, interval))
                idx += 1

        # 1. Hero
        snap(5.0, 0.2)
        # 2. Scroll to scanner
        y_scan = js("document.querySelector('#scanner').getBoundingClientRect().top + window.scrollY - 56")
        smooth_scroll_to(y_scan, 2.0)
        snap(2.0)
        # 3. Contract sample -> result
        js("document.querySelector('.chip[data-sample=\"contract-review.docx\"]').click()")
        for _ in range(60):
            if js("!document.querySelector('#result').hidden"):
                break
            time.sleep(0.2)
        time.sleep(0.6)
        snap(4.0)
        y_res = js("document.querySelector('#result').getBoundingClientRect().top + window.scrollY - 70")
        smooth_scroll_to(y_res, 1.6)
        snap(4.0)
        y_res_bottom = js("(function(){var r=document.querySelector('#result');return r.getBoundingClientRect().bottom + window.scrollY - 600;})()")
        smooth_scroll_to(y_res_bottom, 2.4)
        snap(4.0)
        # 4. Other samples
        y_scan2 = js("document.querySelector('#scanner').getBoundingClientRect().top + window.scrollY - 56")
        smooth_scroll_to(y_scan2, 1.2, 0.1)
        js("document.querySelector('.chip[data-sample=\"budget-salary.xlsx\"]').click()")
        time.sleep(0.5)
        for _ in range(60):
            if js("!document.querySelector('#result').hidden && document.querySelector('#result').innerText.includes('预算') || true"):
                break
            time.sleep(0.2)
        time.sleep(0.8)
        snap(3.5)
        js("document.querySelector('.chip[data-sample=\"roadshow-bp.pptx\"]').click()")
        time.sleep(1.0)
        snap(3.5)
        # 5. For Agents
        y_agents = js("document.querySelector('#agents').getBoundingClientRect().top + window.scrollY - 56")
        smooth_scroll_to(y_agents, 2.2)
        snap(4.0)
        # scroll inside agents to code card
        y_agents2 = js("document.querySelector('.code-card').getBoundingClientRect().top + window.scrollY - 150")
        smooth_scroll_to(y_agents2, 1.6)
        snap(3.5)
        # 6. How it works
        y_how = js("document.querySelector('#how').getBoundingClientRect().top + window.scrollY - 56")
        smooth_scroll_to(y_how, 2.0)
        snap(3.5)
        # 7. Bottom / footer
        y_bottom = js("document.documentElement.scrollHeight")
        smooth_scroll_to(y_bottom, 1.8)
        snap(3.0)

        # assemble with concat demuxer (per-frame durations)
        list_path = os.path.join(frames_dir, "frames.txt")
        with open(list_path, "w", encoding="utf-8") as f:
            for path, dur in frames:
                f.write(f"file '{path.replace(chr(92), '/')}'\nduration {dur:.3f}\n")
            f.write(f"file '{frames[-1][0].replace(chr(92), '/')}'\n")
        out_mp4 = os.path.join(out_dir, "privacygate-demo.mp4")
        cmd = [
            FFMPEG,
            "-y",
            "-loglevel",
            "error",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            list_path,
            "-vf",
            "fps=12,scale=1280:720,format=yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "20",
            "-movflags",
            "+faststart",
            out_mp4,
        ]
        subprocess.run(cmd, check=True)
        # poster
        shutil.copyfile(frames[0][0], os.path.join(out_dir, "poster.png"))
        print(json.dumps({"ok": True, "frames": len(frames), "mp4": out_mp4, "bytes": os.path.getsize(out_mp4)}))
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        shutil.rmtree(frames_dir, ignore_errors=True)
        shutil.rmtree(profile, ignore_errors=True)


if __name__ == "__main__":
    main()
