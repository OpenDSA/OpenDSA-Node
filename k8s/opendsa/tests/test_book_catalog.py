import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from book_catalog import catalog


class CatalogTests(unittest.TestCase):
    def test_reads_real_rst_metadata_without_serving_source(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / 'RST'
            (root / 'en' / 'Intro').mkdir(parents=True)
            (root / 'fi').mkdir()
            (root / 'en' / 'Intro' / 'IntroDSA.rst').write_text('Data Structures\n===============\n\nFull content here')
            data = catalog(root)
            self.assertEqual(data['languages'], ['en', 'fi'])
            self.assertEqual(data['modules'], [{'path': 'Intro/IntroDSA', 'title': 'Data Structures', 'category': 'Intro'}])
            self.assertNotIn('Full content here', str(data))
            with self.assertRaises(ValueError):
                catalog(root, '../')

    def test_does_not_follow_external_files_or_hidden_directories(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / 'RST'
            (root / 'en' / '.private').mkdir(parents=True)
            (root / 'en' / '.private' / 'hidden.rst').write_text('Hidden')
            outside = Path(folder) / 'outside.rst'
            outside.write_text('Outside')
            (root / 'en' / 'external.rst').symlink_to(outside)
            self.assertEqual(catalog(root)['modules'], [])
