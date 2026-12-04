"""Read-only module metadata for the book builder; never serves RST contents."""
from pathlib import Path
import re


def catalog(root, language="en"):
    root = Path(root).resolve()
    languages = sorted(p.name for p in root.iterdir()
                       if p.name in {"en", "fi", "pt"} and p.is_dir() and re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,15}", p.name)
                       and p.resolve().is_relative_to(root))
    if language not in languages:
        raise ValueError("Unknown book language.")
    language_root = (root / language).resolve()
    modules = []
    for file in sorted(language_root.rglob("*.rst")):
        if not file.resolve().is_relative_to(language_root):
            continue
        relative = file.relative_to(language_root)
        if any(part.startswith(".") for part in relative.parts):
            continue
        title = file.stem
        lines = file.read_text(encoding="utf-8", errors="replace").splitlines()
        for index, line in enumerate(lines):
            if index and re.fullmatch(r"={3,}", line.strip()) and lines[index - 1].strip():
                title = lines[index - 1].strip()
                break
        modules.append({"path": relative.with_suffix("").as_posix(), "title": title,
                        "category": relative.parent.as_posix()})
    return {"languages": languages, "language": language, "modules": modules}


def reference_configs(root, name=None):
    """Only authored top-level config JSON; never temp/generated files or other paths."""
    import json
    root = Path(root).resolve()

    def read(file):
        if (not file.is_file() or file.is_symlink() or file.name.startswith('.') or file.suffix != '.json'
                or '_generated' in file.name or not file.resolve().is_relative_to(root)
                or file.stat().st_size > 10 * 1024 * 1024):
            raise ValueError('Invalid reference configuration.')
        data = json.loads(file.read_text(encoding='utf-8'))
        if not isinstance(data, dict) or not isinstance(data.get('title'), str) or not data['title'].strip() or not isinstance(data.get('chapters'), dict):
            raise ValueError('Invalid reference configuration.')
        return data

    if name is not None:
        if not isinstance(name, str) or Path(name).name != name or '/' in name or '\\' in name:
            raise ValueError('Invalid reference configuration name.')
        file = root / name
        if not file.exists():
            raise FileNotFoundError('Reference configuration not found.')
        return read(file)
    configs = []
    for file in root.glob('*.json'):
        try:
            data = read(file)
            configs.append({'name': file.name, 'title': data['title']})
        except (ValueError, OSError):
            continue
    return {'configs': sorted(configs, key=lambda entry: (entry['title'].lower(), entry['name']))}
