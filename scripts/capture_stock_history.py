#!/usr/bin/env python3
"""Append one validated RHW stock sample to the public history branch."""

import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


API = 'https://darkstat.dd84ai.com/api/pobs'
BASE = 'resolution heavy works'
LIMIT = 32 * 1024 * 1024
SCHEMA = 1


def fetch_pobs():
    request = Request(API, method='POST', headers={
        'Accept': 'application/json',
        'User-Agent': 'RHW stock history (https://github.com/PhyteHQ/RHW)',
    })
    for delay in (2, 0):
        try:
            with urlopen(request, timeout=24) as response:
                body = response.read(LIMIT + 1)
            if len(body) > LIMIT:
                raise ValueError('Darkstat response exceeds the size limit')
            return json.loads(body)
        except HTTPError as error:
            if not delay or error.code not in (429, 500, 502, 503, 504):
                raise
        except (URLError, TimeoutError):
            if not delay:
                raise
        time.sleep(delay)


def reported_quantity(item):
    for key in ('quantity', 'amount', 'stock'):
        raw = item.get(key)
        if type(raw) not in (str, int, float):
            continue
        try:
            value = float(raw)
        except (ValueError, OverflowError):
            continue
        if math.isfinite(value) and 0 <= value < 2**53 and value.is_integer():
            return int(value)
    return None


def extract_stock(payload):
    if not isinstance(payload, list):
        raise ValueError('Darkstat did not return a list of bases')
    matches = [
        base for base in payload
        if isinstance(base, dict) and any(str(base.get(key) or '').strip().casefold() == BASE
                                         for key in ('name', 'nickname'))
    ]
    if len(matches) != 1 or not isinstance(matches[0].get('shop_items'), list):
        raise ValueError('Expected exactly one RHW base with a stock list')
    stock = {}
    for item in matches[0]['shop_items']:
        if not isinstance(item, dict):
            continue
        name = next((value.strip() for key in ('name', 'item_name', 'nickname')
                     if isinstance(value := item.get(key), str) and value.strip()), '')
        amount = reported_quantity(item)
        if name and amount is not None:
            stock.setdefault(name, amount)
    if not stock:
        raise ValueError('RHW returned no valid stock quantities')
    return stock


def read_json(path, initial):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else initial


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def append_sample(directory, at, stock):
    index_path = directory / 'index.json'
    index = read_json(index_path, {'schema': SCHEMA, 'months': [], 'latest': None})
    if index.get('schema') != SCHEMA or not isinstance(index.get('months'), list):
        raise ValueError('Unsupported history index')
    latest = index['latest']
    if latest and at <= latest:
        return False

    month = at[:7]
    month_path = directory / 'months' / f'{month}.json'
    history = read_json(month_path, {'schema': SCHEMA, 'month': month, 'samples': []})
    if history.get('schema') != SCHEMA or history.get('month') != month:
        raise ValueError(f'Unsupported history for {month}')
    samples = history['samples']
    expected = latest if latest and latest.startswith(month) else None
    if (samples[-1]['at'] if samples else None) != expected:
        raise ValueError(f'The index and history for {month} disagree')

    samples.append({'at': at, 'stock': stock})
    months = sorted(set([*index['months'], month]))
    write_json(month_path, history)
    write_json(index_path, {'schema': SCHEMA, 'months': months, 'latest': at})
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', type=Path, required=True)
    args = parser.parse_args()
    stock = extract_stock(fetch_pobs())
    at = datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')
    if append_sample(args.directory, at, stock):
        print(f'Recorded {len(stock)} RHW stock quantities at {at}.')
    else:
        print(f'History already contains a snapshot at or after {at}.')


if __name__ == '__main__':
    main()
