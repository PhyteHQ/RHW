#!/usr/bin/env python3
"""Publish observed RHW stock and the latest verified Price Check offers."""

import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


API = 'https://darkstat.dd84ai.com/api/pobs'
NPC_API = 'https://darkstat.dd84ai.com/api/npc_bases'
BASE = 'resolution heavy works'
LIMIT = 32 * 1024 * 1024
SCHEMA = 1


def fetch_json(url, payload=None):
    headers = {
        'Accept': 'application/json',
        'User-Agent': 'RHW stock history (https://github.com/PhyteHQ/RHW)',
    }
    data = None
    if payload is not None:
        data = json.dumps(payload).encode('utf-8')
        headers['Content-Type'] = 'application/json'
    request = Request(url, method='POST', headers=headers, data=data)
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


def fetch_pobs():
    return fetch_json(API)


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


def rhw_shop(payload):
    if not isinstance(payload, list):
        raise ValueError('Darkstat did not return a list of bases')
    matches = [
        base for base in payload
        if isinstance(base, dict) and any(str(base.get(key) or '').strip().casefold() == BASE
                                         for key in ('name', 'nickname'))
    ]
    if len(matches) != 1 or not isinstance(matches[0].get('shop_items'), list):
        raise ValueError('Expected exactly one RHW base with a stock list')
    return matches[0]['shop_items']


def extract_stock(payload):
    stock = {}
    for item in rhw_shop(payload):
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


def text(value):
    return value.strip() if isinstance(value, str) else ''


def commodity_name(value):
    name = text(value).lower().split('(', 1)[0].strip()
    return {'super alloys': 'super alloy',
            'multi-mode focusing chambers': 'multi-mode focusing chamber'}.get(name, name)


def market_price(value):
    if value is None:
        return None
    if type(value) not in (str, int, float):
        raise ValueError('Invalid NPC sale price')
    price = float(value)
    if not math.isfinite(price) or price < 0:
        raise ValueError('Invalid NPC sale price')
    return int(price) if price.is_integer() else price


def market_snapshot(shop, bases, at):
    manifest = []
    for item in shop:
        if (not isinstance(item, dict) or item.get('synthetic') or item.get('missing')
                or item.get('ship_class') is not None):
            continue
        nickname = text(item.get('nickname')).lower()
        category = text(item.get('category'))
        if category != 'commodity' and (category or not nickname.startswith('commodity_')):
            continue
        name = text(item.get('name')) or text(item.get('item_name')) or nickname
        if name:
            manifest.append({'name': name, 'nickname': nickname})

    if not manifest or not isinstance(bases, list):
        raise ValueError('Price Check requires RHW commodities and an NPC market list')
    ids = {item['nickname'] for item in manifest if item['nickname']}
    names = {commodity_name(item['name']) for item in manifest if not item['nickname']}
    markets = []
    for base in bases:
        if not isinstance(base, dict) or not text(base.get('nickname')):
            raise ValueError('Invalid NPC market station')
        if base.get('IsPob') or base.get('is_pob') or base.get('kind') == 'pob':
            continue
        goods = base.get('market_goods')
        if goods is None:
            continue
        if not isinstance(goods, list):
            raise ValueError('Invalid NPC market goods')
        offers = []
        for good in goods:
            if not isinstance(good, dict) or not text(good.get('nickname')):
                raise ValueError('Invalid NPC commodity listing')
            if (good.get('base_sells') is not True or good.get('PoB') or good.get('PoBGood')
                    or text(good.get('category')) not in ('', 'commodity')):
                continue
            nickname = text(good['nickname']).lower()
            name = text(good.get('name')) or nickname
            if nickname not in ids and commodity_name(name) not in names:
                continue
            offers.append({'nickname': nickname, 'name': name, 'base_sells': True,
                           'price_base_sells_for': market_price(good.get('price_base_sells_for'))})
        if offers:
            markets.append({'nickname': text(base['nickname']).lower(), 'name': text(base.get('name')),
                            'system_name': text(base.get('system_name') or base.get('system')),
                            'system_nickname': text(base.get('system_nickname')), 'market_goods': offers})
    if not any(good['price_base_sells_for'] is not None for base in markets for good in base['market_goods']):
        raise ValueError('No verified NPC prices for the RHW manifest')
    return {'schema': 1, 'fetchedAt': at, 'manifest': manifest, 'bases': markets}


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
    payload = fetch_pobs()
    stock = extract_stock(payload)
    at = datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')
    if append_sample(args.directory, at, stock):
        print(f'Recorded {len(stock)} RHW stock quantities at {at}.')
    else:
        print(f'History already contains a snapshot at or after {at}.')
    try:
        bases = fetch_json(NPC_API, {'include_market_goods': True, 'filter_to_useful': True,
                                    'filter_market_good_category': ['commodity']})
        fetched_at = datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')
        snapshot = market_snapshot(rhw_shop(payload), bases, fetched_at)
    except (OSError, ValueError, OverflowError) as error:
        print(f'Price Check snapshot unchanged: {error}')
    else:
        # Both stock-history triggers already publish the months directory.
        write_json(args.directory / 'months' / 'price-check.json', snapshot)
        print(f'Recorded Price Check offers from {len(snapshot["bases"])} NPC stations at {fetched_at}.')


if __name__ == '__main__':
    main()
