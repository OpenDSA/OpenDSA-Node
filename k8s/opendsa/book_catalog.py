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
