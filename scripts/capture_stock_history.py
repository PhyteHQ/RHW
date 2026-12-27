#!/usr/bin/env python3
"""Publish observed RHW stock and the latest verified Price Check offers."""

import argparse
from datetime import datetime, timezone
import json
import math
import os
import subprocess
import sys
import tempfile
from pathlib import Path
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


API = 'https://darkstat.dd84ai.com/api/pobs'
NPC_API = 'https://darkstat.dd84ai.com/api/npc_bases'
BASE = 'resolution heavy works'
LIMIT = 32 * 1024 * 1024
SCHEMA = 1
SLOT = 30 * 60
MIN_SPACING = 15 * 60
BACKUP_AGE = 45 * 60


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


def rhw_base(payload):
    if not isinstance(payload, list):
        raise ValueError('Darkstat did not return a list of bases')
    matches = [
        base for base in payload
        if isinstance(base, dict) and any(str(base.get(key) or '').strip().casefold() == BASE
                                         for key in ('name', 'nickname'))
    ]
    if len(matches) != 1 or not isinstance(matches[0].get('shop_items'), list):
        raise ValueError('Expected exactly one RHW base with a stock list')
    return matches[0]


def rhw_shop(payload):
    return rhw_base(payload)['shop_items']


def extract_stock(payload):
    stock, conflicts = {}, set()
    for item in rhw_shop(payload):
        if not isinstance(item, dict) or item.get("synthetic") or item.get("missing"):
            continue
        name = next((value.strip() for key in ('name', 'item_name', 'nickname')
                     if isinstance(value := item.get(key), str) and value.strip()), '')
        amount = reported_quantity(item)
        if name and amount is not None:
            if name in stock and stock[name] != amount:
                conflicts.add(name)
            stock.setdefault(name, amount)
    for name in conflicts:
        stock.pop(name)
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


def append_sample(directory, at, stock, valuation=None):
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

    sample = {'at': at, 'stock': stock}
    if valuation is not None:
        # Keep schema 1 and at/stock readable by the deployed 4.5 client.
        # A basis is immutable, deduplicated within the month, fetched only for audit.
        sample['intervalMinutes'] = SLOT // 60
        finance = dict(valuation['summary'])
        basis = valuation.get('basis')
        if basis is not None:
            basis_path = directory / 'months' / f'{month}-bases.json'
            archive = read_json(basis_path, {'schema': 1, 'month': month, 'bases': []})
            if archive.get('schema') != 1 or archive.get('month') != month or not isinstance(archive.get('bases'), list):
                raise ValueError('Unsupported price basis archive')
            bases = archive['bases']
            # A partial checkout must never reset indices used by older observations.
            for existing in samples:
                used = (existing.get('finance') or {}).get('basisIndex')
                if used is not None and not (type(used) is int and 0 <= used < len(bases)):
                    raise ValueError(f'Missing recorded price basis for {month}')
            if basis not in bases:
                bases.append(basis)
                write_json(basis_path, archive)
            finance['basisIndex'] = bases.index(basis)
        sample['finance'] = finance
    samples.append(sample)
    months = sorted(set([*index['months'], month]))
    write_json(month_path, history)
    write_json(index_path, {'schema': SCHEMA, 'months': months, 'latest': at})
    return True


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def stamp(value):
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.tzinfo is None:
        raise ValueError('Missing time zone in archive timestamp')
    return int(dt.timestamp())


def stock_due(latest, now, backup):
    if not latest:
        return True
    previous, current = stamp(latest), stamp(now)
    if previous > current + 300:
        raise ValueError('Future stock archive timestamp')
    # Dot can arrive next to a regular job. All writers check after acquiring
    # the shared workflow lock. A late job cannot backfill an unobserved slot.
    return (current // SLOT > previous // SLOT and
            current - previous >= (BACKUP_AGE if backup else MIN_SPACING))


def latest_observation(directory):
    # Never bootstrap a new archive from a failed or incomplete checkout.
    index = read_json(directory / 'index.json', None)
    if not isinstance(index, dict) or index.get('schema') != SCHEMA:
        raise ValueError('Missing or unsupported stock history index')
    latest = index.get('latest')
    months = index.get('months')
    if (not isinstance(latest, str) or not latest.endswith('Z')
            or not isinstance(months, list) or not months or months[-1] != latest[:7]):
        raise ValueError('Inconsistent stock history index')
    stamp(latest)
    return latest


def market_due(path, now):
    if not path.exists():
        return True
    try:
        last = stamp(read_json(path, {})['fetchedAt'])
        return stamp(now) - last >= 3600 or last > stamp(now) + 300
    except (KeyError, AttributeError, TypeError, ValueError):
        return True


def value_snapshot(base, at):
    # Both workflows check out main. The legacy external trigger copies only
    # this script to RUNNER_TEMP before switching to the archive branch.
    root = Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory() as temp:
        if not (root / 'scripts' / 'value_stock.js').is_file():
            if os.environ.get('GITHUB_ACTIONS') != 'true':
                raise ValueError('Missing valuation source')
            root = Path(temp)
            # Materialize just the checked-out, trusted application files.
            subprocess.run(['git', 'restore', '--source=refs/heads/main',
                            '--worktree', '--', 'scripts/value_stock.js', 'js', 'assets/recipes'],
                           check=True, env={**os.environ, 'GIT_WORK_TREE': str(root),
                                            'GIT_DIR': str(Path('.git').resolve())})
        result = subprocess.run(['node', str(root / 'scripts' / 'value_stock.js')],
                                input=json.dumps(base), capture_output=True, text=True,
                                timeout=25, check=True)
    data = json.loads(result.stdout)
    if not isinstance(data.get('summary'), dict) or not isinstance(data.get('basis'), dict):
        raise ValueError('Invalid valuation')
    data['summary']['pricesAt'] = at
    data['basis']['source'] = 'RHW shop'
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', type=Path, required=True)
    parser.add_argument('--check-only', action='store_true',
                        help='Check a published index before downloading the monthly files')
    args = parser.parse_args()
    directory = args.directory
    backup = os.environ.get('GITHUB_REF') == 'refs/heads/stock-history-trigger'
    # A standalone first capture can still initialize an empty directory.
    # A published archive must be present and internally consistent.
    existing = (directory / 'index.json').exists() or (directory / 'months').exists()
    latest = latest_observation(directory) if args.check_only or existing else None
    now = utc_now()
    due = stock_due(latest, now, backup)
    if args.check_only:
        age = stamp(now) - stamp(latest)
        if age > BACKUP_AGE:
            print(f'::warning::Last observation is {age // 60} minutes old ({latest}).', file=sys.stderr)
        print('due' if due else 'fresh')
        return
    if not due:
        print('Stock archive fresh. No Darkstat request needed.')
        return
    payload = fetch_pobs()
    stock = extract_stock(payload)
    at = utc_now()
    base = rhw_base(payload)
    valuation = value_snapshot(base, at)
    if not append_sample(directory, at, stock, valuation):
        return
    print(f'Recorded {len(stock)} RHW stock quantities at {at}.')
    # The NPC cache has no role in inventory valuation. Failure never
    # prevents a verified observation from reaching the history branch.
    target = directory / 'months' / 'price-check.json'
    if backup or not market_due(target, at):
        return
    try:
        bases = fetch_json(NPC_API, {'include_market_goods': True, 'filter_to_useful': True,
                                    'filter_market_good_category': ['commodity']})
        snapshot = market_snapshot(base['shop_items'], bases, utc_now())
    except (OSError, ValueError, OverflowError) as error:
        print(f'Price Check snapshot unchanged: {error}')
    else:
        write_json(target, snapshot)
        print(f'Recorded Price Check offers from {len(snapshot["bases"])} NPC stations.')


if __name__ == '__main__':
    main()
