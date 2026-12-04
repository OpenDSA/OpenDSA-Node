import io
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from book_compile import compiler_source, toc_depth


class CompileTests(unittest.TestCase):
    def test_depth_supports_default_scalar_and_legacy_object(self):
        self.assertEqual(toc_depth(SimpleNamespace()), 3)
        self.assertEqual(toc_depth(SimpleNamespace(max_toc_depth=1)), 1)
        self.assertEqual(toc_depth(SimpleNamespace(max_toc_depth={'points': 5})), 5)
        self.assertEqual(toc_depth(SimpleNamespace(max_toc_depth=None)), 3)
        for invalid in [0, -1, True, 1.5, '3']:
            with self.assertRaises(ValueError):
                toc_depth(SimpleNamespace(max_toc_depth=invalid))

    def test_both_toc_writes_use_selected_depth_and_detect_upstream_changes(self):
        source = ('index_rst.write("   :maxdepth: 3\\n\\n")\n') * 2
        output = io.StringIO()
        exec(compiler_source(source), {'index_rst': output, 'config': SimpleNamespace(max_toc_depth=2), '_book_toc_depth': toc_depth})
        self.assertEqual(output.getvalue(), '   :maxdepth: 2\n\n' * 2)
        with self.assertRaises(RuntimeError):
            compiler_source('changed upstream compiler')
