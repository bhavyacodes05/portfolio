"""Serve a local browser interface for the two portfolio engines."""

import argparse
import csv
import json
import math
import re
import subprocess
import sys
import tempfile
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

ROOT = Path(__file__).resolve().parent
BOOK = ROOT / "limit-order-book"
ETF = ROOT / "etf-trend-backtest"
DATA = ETF / "data" / "daily_adjclose.csv"
DATA_LOCK = Lock()
MARKET_DEMO = """ADD 1 B 99 12
ADD 2 B 98 24
ADD 3 B 97 16
ADD 4 B 96 31
ADD 5 S 101 10
ADD 6 S 102 16
ADD 7 S 103 22
ADD 8 S 104 26
ADD 9 B 101 4
ADD 10 S 99 3"""
COMMANDS = re.compile(
    r"(?:ADD [0-9]{1,15} [BS] [0-9]{1,10} [0-9]{1,10}|CANCEL [0-9]{1,15})"
)
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
}


def run(command: list, directory: Path, timeout: int = 90) -> str:
    result = subprocess.run(
        command, cwd=directory, capture_output=True, text=True, timeout=timeout, check=False
    )
    if result.returncode:
        message = result.stderr.strip() or result.stdout.strip() or "Process failed."
        raise RuntimeError(message.splitlines()[-1])
    return result.stdout


def binary_path() -> Path:
    binary = BOOK / "build" / "replay"
    if binary.exists():
        return binary
    executable = binary.with_suffix(".exe")
    return executable if executable.exists() else binary


def replay(text: str) -> dict:
    if not isinstance(text, str):
        raise ValueError("Enter a sequence of ADD or CANCEL commands.")
    lines = [" ".join(line.split()) for line in text.splitlines() if line.strip()]
    if len(lines) > 500:
        raise ValueError("Use up to 500 commands per replay.")
    for index, line in enumerate(lines, 1):
        if not COMMANDS.fullmatch(line):
            raise ValueError(f"Invalid command on line {index}. Use ADD id B|S price quantity or CANCEL id.")
    binary = binary_path()
    if not binary.exists():
        raise RuntimeError("Build the C++ replay engine with make -C limit-order-book.")
    with tempfile.TemporaryDirectory() as temporary:
        commands = Path(temporary) / "commands.txt"
        commands.write_text("\n".join(lines), encoding="utf-8")
        output = run([str(binary), str(commands), "--depth"], BOOK, 15)
    state = {"bids": [], "asks": [], "trades": [], "rejected": [], "live": 0}
    for line in output.splitlines():
        kind, *parts = line.split()
        if kind == "LEVEL":
            side, price, volume = parts
            state["bids" if side == "B" else "asks"].append([int(price), int(volume)])
        elif kind == "TRADE":
            state["trades"].append([int(part) for part in parts])
        elif kind == "REJECT":
            state["rejected"].append(" ".join(parts))
        elif kind == "LIVE":
            state["live"] = int(parts[0])
    return state


def study(payload: dict) -> dict:
    try:
        split = date.fromisoformat(payload["split"])
        end = date.fromisoformat(payload["end"])
        cost = float(payload["cost"])
    except (KeyError, ValueError, TypeError, OverflowError) as exc:
        raise ValueError("Enter a valid holdout date, end date and cost.") from exc
    if not (
        date(2006, 1, 1) <= split < end <= date(2024, 12, 31)
        and math.isfinite(cost)
        and 0 <= cost <= 100
    ):
        raise ValueError("Use dates from 2006–2024 and a cost from 0–100 bps.")
    with DATA_LOCK:
        if not DATA.exists():
            run([sys.executable, "download_data.py"], ETF, 45)
    with tempfile.TemporaryDirectory() as temporary:
        out = Path(temporary)
        run([sys.executable, "backtest.py", "--split", str(split), "--end", str(end),
             "--cost-bps", str(cost), "--out", str(out)], ETF)
        with (out / "holdout_metrics.csv").open(encoding="utf-8", newline="") as file:
            rows = list(csv.DictReader(file))
        metrics = [row for row in rows if math.isclose(float(row["cost_bps"]), cost, abs_tol=1e-8)]
        with (out / "equity.csv").open(encoding="utf-8", newline="") as file:
            curve = [[r["date"], float(r["trend"]), float(r["benchmark"])] for r in csv.DictReader(file)]
        notes = (out / "run.txt").read_text(encoding="utf-8").splitlines()
    return {"metrics": metrics, "curve": curve, "notes": notes, "cost": cost}


class Handler(BaseHTTPRequestHandler):
    def send_body(self, status: int, body: bytes, media: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status: int, data: dict) -> None:
        self.send_body(status, json.dumps(data, allow_nan=False).encode("utf-8"),
                       "application/json; charset=utf-8")

    def do_GET(self) -> None:
        if self.path == "/api/demo":
            self.send_json(200, {"commands": MARKET_DEMO})
        elif self.path in ASSETS:
            file, media = ASSETS[self.path]
            self.send_body(200, (ROOT / "web" / file).read_bytes(), media)
        else:
            self.send_error(404)

    def do_POST(self) -> None:
        if self.path not in ("/api/replay", "/api/backtest"):
            self.send_error(404)
            return
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 40_000:
                raise ValueError("Invalid request size.")
            if self.headers.get_content_type() != "application/json":
                self.send_json(415, {"error": "Send an application/json request."})
                return
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError("Request must be a JSON object.")
            result = replay(data.get("commands")) if self.path == "/api/replay" else study(data)
        except (ValueError, UnicodeError) as exc:
            self.send_json(400, {"error": str(exc)})
        except subprocess.TimeoutExpired:
            self.send_json(504, {"error": "The calculation timed out. Try again."})
        except (OSError, RuntimeError) as exc:
            self.send_json(422, {"error": str(exc)})
        else:
            self.send_json(200, result)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    options = parser.parse_args()
    if not binary_path().exists():
        try:
            run(["make", "build/replay"], BOOK)
        except FileNotFoundError:
            print("Install GNU Make and a C++20 compiler first.", file=sys.stderr)
            sys.exit(1)
    with ThreadingHTTPServer(("127.0.0.1", options.port), Handler) as server:
        print(f"Open http://127.0.0.1:{server.server_port} in your browser.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
