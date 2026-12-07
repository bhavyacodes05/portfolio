"""Fetch the pinned third-party input without committing market data to this repo."""

import hashlib
from pathlib import Path
from urllib.request import urlopen

COMMIT = "05fee83dc091e75cd27d03bd813432298246c4a9"
SHA256 = "6d05c7a8b7e3cdd03331666c67118d2b27bf1547928c04d6e2dc7d9daa6e53fe"
URL = f"https://raw.githubusercontent.com/manisahni/marketdata/{COMMIT}/daily_adjclose.csv"


def main() -> None:
    with urlopen(URL, timeout=30) as response:
        data = response.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != SHA256:
        raise ValueError(f"Unexpected input hash: {digest}")
    destination = Path("data/daily_adjclose.csv")
    destination.parent.mkdir(exist_ok=True)
    destination.write_bytes(data)
    print(f"{destination}  SHA-256 {digest}")


if __name__ == "__main__":
    main()
