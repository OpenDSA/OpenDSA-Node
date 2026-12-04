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


class ReferenceTests(unittest.TestCase):
    def test_lists_only_authored_configs_and_reads_a_selected_config(self):
        import json
        from book_catalog import reference_configs
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            data = {'title': 'Reference Book', 'chapters': {'Intro': {'Background/IntroDSA': {}}}}
            (root / 'Book.json').write_text(json.dumps(data))
            (root / 'Book_generated.json').write_text(json.dumps(data))
            (root / '.private.json').write_text(json.dumps(data))
            (root / 'bad.json').write_text('{invalid')
            (root / 'metadata.json').write_text('{"title":"Not a book"}')
            (root / 'temp').mkdir()
            (root / 'temp' / 'draft.json').write_text(json.dumps(data))
            (root / 'alias.json').symlink_to(root / 'temp' / 'draft.json')
            self.assertEqual(reference_configs(root), {'configs': [{'name': 'Book.json', 'title': 'Reference Book'}]})
            self.assertEqual(reference_configs(root, 'Book.json'), data)
            for name in ['../Book.json', 'temp/draft.json', '.private.json', 'Book_generated.json', 'alias.json']:
                with self.assertRaises(ValueError):
                    reference_configs(root, name)
            with self.assertRaises(FileNotFoundError):
                reference_configs(root, 'missing.json')
