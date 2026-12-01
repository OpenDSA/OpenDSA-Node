"""Run the upstream compiler with configurable TOC depth, without editing its files."""
from pathlib import Path
import sys


def toc_depth(config):
    value = getattr(config, 'max_toc_depth', 3)
    if value is None:
        value = 3
    # Older Rails configurations stored this field as {"points": 3}.
    if isinstance(value, dict):
        value = value.get('points', 3)
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ValueError('Maximum TOC depth must be a positive whole number.')
    return value


def compiler_source(source):
    original = 'index_rst.write("   :maxdepth: 3\\n\\n")'
    replacement = 'index_rst.write("   :maxdepth: %s\\n\\n" % _book_toc_depth(config))'
    if source.count(original) != 2:
        raise RuntimeError('The upstream TOC generator changed; update the TOC depth integration.')
    return source.replace(original, replacement)


if __name__ == '__main__':
    script = Path(__file__).resolve().parent / 'tools' / 'configure.py'
    sys.path.insert(0, str(script.parent))
    exec(compile(compiler_source(script.read_text()), str(script), 'exec'),
         {'__name__': '__main__', '__file__': str(script), '_book_toc_depth': toc_depth})
