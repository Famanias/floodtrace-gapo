from pathlib import Path
import tomllib

_REPO_ROOT = Path(__file__).resolve().parents[2]
_CONFIG_PATH = _REPO_ROOT / "pipeline" / "config.toml"


def load_config() -> dict:
    with _CONFIG_PATH.open("rb") as fh:
        return tomllib.load(fh)


def repo_path(rel: str) -> Path:
    return _REPO_ROOT / rel
