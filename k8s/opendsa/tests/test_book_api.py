"""Run with Flask and the compiler's tools package available (inside opendsa)."""
import unittest
from unittest.mock import patch
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as api


class ReferenceResponseTests(unittest.TestCase):
    def test_reference_response_preserves_authored_order_at_every_level(self):
        config = {'title': 'Order test', 'chapters': {
            'Z first': {'Trees/Z': {'sections': {'Z section': {}, 'A section': {}}}, 'Trees/A': {}},
            'A second': {'Intro/Z': {}, 'Intro/A': {}},
        }}
        with patch.object(api, 'reference_configs', return_value=config):
            response = api.app.test_client().get('/api/book-references/?name=Order.json')
        self.assertEqual(response.status_code, 200)
        chapters = response.get_json()['chapters']
        self.assertEqual(list(chapters), ['Z first', 'A second'])
        self.assertEqual(list(chapters['Z first']), ['Trees/Z', 'Trees/A'])
        self.assertEqual(list(chapters['Z first']['Trees/Z']['sections']), ['Z section', 'A section'])


if __name__ == '__main__':
    unittest.main()
