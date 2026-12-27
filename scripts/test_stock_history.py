#!/usr/bin/env python3
"""Verify that the collector writes only observed RHW counts."""

from contextlib import redirect_stdout, redirect_stderr
from datetime import datetime, timedelta, timezone
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from capture_stock_history import append_sample, extract_stock, main, market_snapshot, stock_due, market_due, value_snapshot


class StockHistoryTest(unittest.TestCase):
    @patch.dict(os.environ, {'GITHUB_REF': 'refs/heads/main'})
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

    def test_freshness(self):
        old = '2026-12-26T08:07:00Z'
        self.assertFalse(stock_due(old, '2026-12-26T08:25:00Z', False))
        self.assertFalse(stock_due(old, '2026-12-26T08:38:00Z', True))
        self.assertTrue(stock_due(old, '2026-12-26T08:37:00Z', False))
        self.assertTrue(stock_due(old, '2026-12-26T09:10:00Z', True))
        with TemporaryDirectory() as folder:
            target = Path(folder) / 'market.json'
            target.write_text(json.dumps({'fetchedAt':old}))
            self.assertFalse(market_due(target, '2026-12-26T08:37:00Z'))
            self.assertTrue(market_due(target, '2026-12-26T09:07:00Z'))
            append_sample(Path(folder), old, {'Water': 10})
            with patch('sys.argv', ['collector', '--directory', folder]), \
                    patch('capture_stock_history.utc_now', return_value='2026-12-26T08:08:09Z'), \
                    patch('capture_stock_history.fetch_json') as fetch:
                main()
            fetch.assert_not_called()

    def test_schedule_with_lost_starts(self):
        start = datetime(2026, 12, 31, 12, tzinfo=timezone.utc)
        for attempts in ((7, 17, 27), (17, 27), (27,)):
            with self.subTest(attempts=attempts):
                last, readings = None, []
                for slot in range(48):
                    for minute in attempts:
                        now = start + timedelta(minutes=slot*30+minute)
                        when = now.isoformat().replace('+00:00', 'Z')
                        if stock_due(last, when, False):
                            readings.append(slot)
                            last = when
                self.assertEqual(readings, list(range(48)))
        # A late retry at :27 must not trigger another read ten minutes later.
        last = '2026-12-27T13:27:00Z'
        self.assertFalse(stock_due(last, '2026-12-27T13:37:00Z', False))
        self.assertTrue(stock_due(last, '2026-12-27T13:47:00Z', False))
        self.assertFalse(stock_due(last, '2026-12-27T14:11:59Z', True))
        self.assertTrue(stock_due(last, '2026-12-27T14:12:00Z', True))

    @patch.dict(os.environ, {'GITHUB_REF': 'refs/heads/main'})
    def test_index_only_gate_never_reads_darkstat_or_writes_files(self):
        with TemporaryDirectory() as folder, \
                patch('sys.argv', ['collector', '--directory', folder, '--check-only']), \
                patch('capture_stock_history.fetch_json') as fetch:
            path = Path(folder) / 'index.json'
            with self.assertRaises(ValueError):
                main()
            old = '2026-12-27T13:07:00Z'
            path.write_text(json.dumps({'schema': 1, 'months': ['2026-12'], 'latest': old}))
            before = path.read_bytes()
            for now, expected in [('13:17:00', 'fresh'), ('13:27:00', 'fresh'), ('13:37:00', 'due'),
                                  ('18:30:00', 'due')]:
                out, err = StringIO(), StringIO()
                with patch('capture_stock_history.utc_now', return_value=f'2026-12-27T{now}Z'), \
                        redirect_stdout(out), redirect_stderr(err):
                    main()
                self.assertEqual(out.getvalue().strip(), expected)
                self.assertEqual('::warning::' in err.getvalue(), now == '18:30:00')
            self.assertEqual(list(Path(folder).iterdir()), [path])
            self.assertEqual(path.read_bytes(), before)
            path.write_text(json.dumps({'schema': 1, 'months': ['2026-10'], 'latest': old}))
            with self.assertRaises(ValueError):
                main()
            fetch.assert_not_called()

    def test_retries_and_backup_share_real_time_slots(self):
        payload = [{'name': 'Resolution Heavy Works', 'money': 50, 'shop_items': [
            {'name': 'Water', 'nickname': 'commodity_water', 'quantity': 0, 'sell_price': 5}]}]
        npc = [{'nickname': 'npc', 'market_goods': [
            {'name': 'Water', 'nickname': 'commodity_water', 'base_sells': True, 'price_base_sells_for': 5}]}]
        with TemporaryDirectory() as folder, patch('sys.argv', ['collector', '--directory', folder]), \
                patch('capture_stock_history.fetch_pobs', return_value=payload) as fetch, \
                patch('capture_stock_history.fetch_json', return_value=npc) as market, redirect_stdout(StringIO()):
            def run(when, ref='main'):
                with patch.dict(os.environ, {'GITHUB_REF': 'refs/heads/' + ref}), \
                        patch('capture_stock_history.utc_now', return_value=when):
                    main()
            run('2026-12-31T23:07:00Z')
            run('2026-12-31T23:17:00Z')
            run('2026-12-31T23:27:00Z')
            run('2026-12-31T23:37:00Z', 'stock-history-trigger')
            self.assertEqual(fetch.call_count, 1)
            with patch('capture_stock_history.fetch_pobs', side_effect=TimeoutError), self.assertRaises(TimeoutError):
                run('2026-12-31T23:37:04Z')
            run('2026-12-31T23:47:00Z', 'stock-history-clock')
            run('2026-12-31T23:47:01Z')
            self.assertEqual(market.call_count, 1)
            run('2027-01-01T00:07:00Z')
            self.assertEqual(market.call_count, 2)
            run('2027-01-01T02:39:00Z', 'stock-history-trigger')
            run('2027-01-01T02:43:00Z', 'stock-history-clock')
            run('2027-01-01T02:47:00Z')
            self.assertEqual(fetch.call_count, 4)
            self.assertEqual(market.call_count, 2)
            months = Path(folder) / 'months'
            dec, jan = [json.loads((months / f'{m}.json').read_text())['samples']
                        for m in ['2026-12', '2027-01']]
            self.assertEqual([s['at'] for s in dec + jan], [
                '2026-12-31T23:07:00Z', '2026-12-31T23:47:00Z',
                '2027-01-01T00:07:00Z', '2027-01-01T02:39:00Z'])
            for sample in dec + jan:
                self.assertEqual(sample['stock'], {'Water': 0})
                self.assertEqual(sample['intervalMinutes'], 30)
                self.assertEqual(sample['finance']['pricesAt'], sample['at'])

    def test_frozen_basis(self):
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            first = '2026-12-09T08:07:00Z'
            self.assertTrue(append_sample(directory, first, {'Water': 10}))
            for idx, price in enumerate((5, 5, 6)):
                at = f'2026-12-09T{9+idx:02d}:07:00Z'
                base = {'money': 50, 'shop_items':[{'name':'Water','quantity':10,'sell_price':price}]}
                value = value_snapshot(base, at)
                self.assertTrue(append_sample(directory, at, {'Water':10}, value))
            history = json.loads((directory / 'months/2026-12.json').read_text())
            self.assertNotIn('finance', history['samples'][0])
            entries = [p['finance'] for p in history['samples'][1:]]
            self.assertEqual([p['totalAssetsAtCost'] for p in entries], [100,100,110])
            self.assertEqual([p['basisIndex'] for p in entries], [0,0,1])
            self.assertEqual(entries[0]['fallback'],1)
            self.assertTrue((directory / 'months/2026-12-bases.json').exists())

    def test_partial_checkout_cannot_reset_recorded_bases(self):
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            valuation = {'summary': {'baseCredits': 123}, 'basis': {'prices': []}}
            append_sample(directory, '2026-12-27T13:07:00Z', {'Water': 10}, valuation)
            path = directory / 'months/2026-12-bases.json'
            path.unlink()
            before = {p: p.read_bytes() for p in directory.rglob('*.json')}
            with self.assertRaisesRegex(ValueError, 'Missing recorded price basis'):
                append_sample(directory, '2026-12-27T13:37:00Z', {'Water': 11}, valuation)
            self.assertEqual({p: p.read_bytes() for p in directory.rglob('*.json')}, before)

    def test_mox_basis_change_preserves_original_observation(self):
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            stock = {'MOX': 333}
            old = {'summary': {'inventoryAtCost': 1000, 'inventoryAtSaleValue': 8658},
                   'basis': {'policy': 'rhw-4.6-standard-v1', 'prices': [
                       ['MOX', 'commodity_mox_fuel', 26, 26, 1000 / 333, 'recipe_mox_fuel_basic', 0]]}}
            self.assertTrue(append_sample(directory, '2026-12-26T13:07:00Z', stock, old))
            samples = directory / 'months/2026-12.json'
            bases = directory / 'months/2026-12-bases.json'
            first = json.loads(samples.read_text())['samples'][0]
            at = '2026-12-26T13:37:00Z'
            current = value_snapshot({'shop_items': [
                {'name': 'MOX', 'nickname': 'commodity_mox_fuel', 'quantity': 333,
                 'price_to_sell_to_base': 26, 'price_to_buy_from_base': 26, 'min_stock': 0}]}, at)
            self.assertTrue(append_sample(directory, at, stock, current))
            previous, latest = json.loads(samples.read_text())['samples']
            self.assertEqual(previous, first)
            self.assertEqual(previous['finance']['basisIndex'], 0)
            self.assertEqual(latest['finance']['basisIndex'], 1)
            self.assertEqual(latest['finance']['inventoryAtCost'], 8658)
            original, updated = json.loads(bases.read_text())['bases']
            self.assertEqual(original, old['basis'])
            self.assertEqual(updated['policy'], 'rhw-4.6-standard-v2')
            self.assertEqual(updated['prices'][0][4:6], [26, None])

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
