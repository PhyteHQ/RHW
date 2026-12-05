#!/usr/bin/env python3
"""Verify that the collector writes only observed RHW counts."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from capture_stock_history import append_sample, extract_stock, main, market_snapshot


class StockHistoryTest(unittest.TestCase):
    def test_scoped_market_and_collection_failure(self):
        at = '2026-12-05T20:10:00Z'
        shop = [
            {'name': 'MOX', 'nickname': 'commodity_mox_fuel', 'quantity': 123, 'sell_price': 26},
            {'name': 'Super Alloy', 'category': 'commodity'},
            {'name': 'Dunkirk', 'nickname': 'dunkirk', 'ship_class': 9},
        ]
        goods = [
            {'name': 'MOX', 'nickname': 'commodity_mox_fuel', 'base_sells': True, 'price_base_sells_for': '17'},
            {'name': 'Super Alloys', 'nickname': 'commodity_super_alloys', 'base_sells': True, 'price_base_sells_for': 0},
            {'name': 'Other', 'nickname': 'commodity_other', 'base_sells': True, 'price_base_sells_for': 10},
            {'name': 'MOX', 'nickname': 'commodity_mox_fuel', 'base_sells': False, 'price_base_sells_for': 1},
        ]
        bases = [
            {'nickname': 'thames', 'name': 'Thames Outpost', 'system_name': 'New London', 'market_goods': goods},
            {'nickname': 'some-pob', 'is_pob': True, 'market_goods': goods},
        ]
        snapshot = market_snapshot(shop, bases, at)
        self.assertEqual(snapshot['fetchedAt'], at)
        self.assertEqual(snapshot['manifest'], [{'name': 'MOX', 'nickname': 'commodity_mox_fuel'},
                                                {'name': 'Super Alloy', 'nickname': ''}])
        self.assertEqual([station['nickname'] for station in snapshot['bases']], ['thames'])
        self.assertEqual([g['price_base_sells_for'] for g in snapshot['bases'][0]['market_goods']], [17, 0])
        with self.assertRaises(ValueError):
            market_snapshot(shop, [], at)

        with TemporaryDirectory() as folder:
            directory = Path(folder)
            target = directory / 'months' / 'price-check.json'
            rhw = [{'name': 'Resolution Heavy Works', 'shop_items': shop, 'money': 42}]
            with patch('sys.argv', ['collector', '--directory', folder]), \
                    patch('capture_stock_history.fetch_pobs', return_value=rhw), \
                    patch('capture_stock_history.fetch_json', return_value=bases):
                main()
            published = target.read_bytes()
            self.assertNotIn(b'"money"', published)
            self.assertNotIn(b'"quantity"', published)
            with patch('sys.argv', ['collector', '--directory', folder]), \
                    patch('capture_stock_history.fetch_pobs', return_value=rhw), \
                    patch('capture_stock_history.fetch_json', side_effect=OSError('Upstream unavailable')):
                main()
            self.assertEqual(target.read_bytes(), published)
            self.assertTrue((directory / 'index.json').is_file())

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
