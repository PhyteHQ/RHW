#!/usr/bin/env python3
"""Verify that the collector writes only observed RHW counts."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from capture_stock_history import append_sample, extract_stock


class StockHistoryTest(unittest.TestCase):
    def test_extract_rhw_only(self):
        bases = [
            {'name': 'Nearby station', 'shop_items': [{'name': 'Other stock', 'quantity': 999}]},
            {'name': 'Resolution Heavy Works', 'money': 42, 'shop_items': [
                {'name': 'Food Rations', 'quantity': 0, 'buy_price': 20},
                {'name': 'Nickel', 'quantity': None, 'amount': '10'},
                {'name': 'Unknown', 'quantity': None},
                {'name': 'Invalid', 'quantity': True},
                {'name': 'Negative', 'quantity': -1},
            ]},
        ]
        self.assertEqual(extract_stock(bases), {'Food Rations': 0, 'Nickel': 10})
        with self.assertRaises(ValueError):
            extract_stock(bases[:1])
        with self.assertRaises(ValueError):
            extract_stock([bases[1], bases[1]])
        with self.assertRaises(ValueError):
            extract_stock([{'name': 'Resolution Heavy Works', 'shop_items': []}])

    def test_append_and_roll_over(self):
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            first = '2026-11-30T23:11:01Z'
            second = '2026-12-01T06:17:12Z'
            third = '2026-12-01T12:17:15Z'
            self.assertTrue(append_sample(directory, first, {'Food Rations': 450}))
            self.assertTrue(append_sample(directory, second, {'Food Rations': 0}))
            self.assertFalse(append_sample(directory, second, {'Food Rations': 1000}))
            self.assertFalse(append_sample(directory, first, {'Food Rations': 1000}))
            self.assertTrue(append_sample(directory, third, {'Food Rations': 900}))
            self.assertEqual(json.loads((directory / 'index.json').read_text()), {
                'schema': 1, 'months': ['2026-11', '2026-12'], 'latest': third,
            })
            self.assertEqual(json.loads((directory / 'months/2026-11.json').read_text())['samples'], [
                {'at': first, 'stock': {'Food Rations': 450}},
            ])
            self.assertEqual(json.loads((directory / 'months/2026-12.json').read_text())['samples'], [
                {'at': second, 'stock': {'Food Rations': 0}},
                {'at': third, 'stock': {'Food Rations': 900}},
            ])


if __name__ == '__main__':
    unittest.main()
