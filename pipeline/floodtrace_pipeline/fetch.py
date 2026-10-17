from __future__ import annotations

from pathlib import Path
from typing import Mapping

import requests


def fetch_cached(url: str, dest: Path, headers: dict | None = None) -> Path:
    """Download *url* atomically into *dest*, reusing a complete cache file."""
    dest = Path(dest)
    if dest.exists() and dest.is_file():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = Path(str(dest) + ".part")
    try:
        request_kwargs = {"stream": True, "timeout": 120}
        if headers is not None:
            request_kwargs["headers"] = headers
        with requests.get(url, **request_kwargs) as response:
            response.raise_for_status()
            with part.open("wb") as fh:
                for chunk in response.iter_content(chunk_size=1024 * 1024):
                    if chunk:
                        fh.write(chunk)
        part.replace(dest)
    except Exception:
        # A partial file is never considered a valid cache entry.
        if part.exists():
            part.unlink()
        raise
    return dest
