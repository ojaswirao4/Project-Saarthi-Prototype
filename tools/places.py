"""Places for the AI assistant, per area, from OpenStreetMap: sectors and localities, malls, markets, colleges,
hospitals, temples, parks, stations, named crossings — and the Hindi names of the roads and places.
So a road with no name of its own (half the Film City roads) can be named by what it is near:
"close the road near DLF Mall", "crash at Atta Market", "Rajnigandha Chowk".

  python tools/places.py          (all areas)
  python tools/places.py fco      (one area)

Writes js/networks/<id>-places.js. Road Hindi names come from tools/osm-cache/<id>.json (no download).
Python standard library only.
"""
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KY = 110540
MIRRORS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']


def network(area_id):
    """The area's centre and size, read from js/networks/<id>.js (the road network the apps use)."""
    with open(os.path.join(ROOT, 'js/networks', area_id + '.js'), encoding='utf-8') as f:
        src = f.read()
    m = re.search(r'const N = (\{.*?\});\s*\n', src, re.S)
    return json.loads(m.group(1))


def kind_of(t):
    a = t.get('amenity', '')
    if t.get('place'): return 'area'
    if t.get('shop') == 'mall': return 'mall'
    if a == 'marketplace' or t.get('shop') == 'supermarket' or t.get('landuse') == 'retail': return 'market'
    if a in ('hospital', 'clinic'): return 'hospital'
    if re.search('college|university|school', a): return 'college'
    if a == 'place_of_worship': return 'temple'
    if t.get('railway') == 'station' or t.get('public_transport') == 'station': return 'metro'
    if a == 'bus_station': return 'bus stand'
    if t.get('leisure'): return 'park'
    if t.get('highway') == 'traffic_signals' or t.get('junction'): return 'crossing'
    if a == 'police': return 'police'
    if a == 'cinema': return 'cinema'
    if t.get('tourism'): return 'landmark'
    if t.get('office') or t.get('building'): return 'building'
    if a == 'fuel': return 'petrol pump'
    return 'place'


def overpass(query):
    body = urllib.parse.urlencode({'data': query}).encode()
    for url in MIRRORS:
        try:
            req = urllib.request.Request(url, data=body, headers={'User-Agent': 'saarthi-places', 'Content-Type': 'application/x-www-form-urlencoded'})
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.loads(r.read().decode('utf-8'))
        except (OSError, ValueError) as e:
            print(f'  {urllib.parse.urlsplit(url).hostname}: {str(e)[:120]}')
    return None


def area(area_id):
    net = network(area_id)
    lat0, lon0 = net['center']
    w, h = net['size']['w'], net['size']['h']
    kx = math.cos(lat0 * math.pi / 180) * 111320
    to_xy = lambda lat, lon: [round((lon - lon0) * kx + w / 2), round(-(lat - lat0) * KY + h / 2)]
    bb = f'{lat0 - h / 2 / KY},{lon0 - w / 2 / kx},{lat0 + h / 2 / KY},{lon0 + w / 2 / kx}'
    q = f"""[out:json][timeout:80];(
      nwr["place"~"suburb|neighbourhood|quarter|locality|village|hamlet"]["name"]({bb});
      nwr["shop"~"mall|supermarket|department_store"]["name"]({bb});
      nwr["amenity"~"marketplace|hospital|clinic|college|university|school|place_of_worship|bus_station|police|cinema|fuel"]["name"]({bb});
      nwr["railway"="station"]["name"]({bb});
      nwr["leisure"~"park|stadium|sports_centre"]["name"]({bb});
      nwr["tourism"]["name"]({bb});
      nwr["landuse"="retail"]["name"]({bb});
      node["highway"="traffic_signals"]["name"]({bb});
      node["junction"]["name"]({bb});
      nwr["office"]["name"]({bb});
    );out center tags;"""
    data = overpass(q)
    places, seen = [], set()
    for el in (data or {}).get('elements', []):
        t = el.get('tags') or {}
        lat = el.get('lat', (el.get('center') or {}).get('lat'))
        lon = el.get('lon', (el.get('center') or {}).get('lon'))
        if not t.get('name') or lat is None:
            continue
        x, y = to_xy(lat, lon)
        if x < -200 or y < -200 or x > w + 200 or y > h + 200 or t['name'].lower() in seen:
            continue
        seen.add(t['name'].lower())
        p = {'name': t['name'], 'kind': kind_of(t), 'x': x, 'y': y}
        if t.get('name:hi'):
            p['hi'] = t['name:hi']
        places.append(p)
    # the Hindi names of the roads on the map (from the road data already downloaded)
    hi = {}
    cache = os.path.join(ROOT, 'tools/osm-cache', area_id + '.json')
    if os.path.isfile(cache):
        with open(cache, encoding='utf-8') as f:
            for el in json.load(f).get('elements', []):
                t = el.get('tags') or {}
                if t.get('highway') and t.get('name') and t.get('name:hi') and t['name'] not in hi:
                    hi[t['name']] = t['name:hi']
    target = os.path.join(ROOT, 'js/networks', f'{area_id}-places.js')
    if data is None and os.path.isfile(target):  # OpenStreetMap busy: keep the places already there
        with open(target, encoding='utf-8') as f:
            m = re.search(r'\] = (\{.*\});\s*$', f.read(), re.S)
        if m:
            places = json.loads(m.group(1)).get('places', [])
            print(f'  {area_id}: kept the {len(places)} places already downloaded')
    out = {'id': area_id, 'places': places, 'hi': hi}
    with open(target, 'w', encoding='utf-8') as f:
        f.write(f"/* Places for the assistant ({net.get('short') or area_id}), from OpenStreetMap © OpenStreetMap contributors, ODbL. Made by tools/places.py. */\n")
        f.write(f"(window.SAARTHI_PLACES = window.SAARTHI_PLACES || {{}})[{json.dumps(area_id)}] = {json.dumps(out, ensure_ascii=False, separators=(',', ':'))};\n")
    print(f"{area_id}: {len(places)} places, {len(hi)} Hindi road names{'' if data else ' (no places: Overpass unreachable)'}")


if __name__ == '__main__':
    for a in ([sys.argv[1]] if len(sys.argv) > 1 else ['fco', 'cp', 's62', 's34']):
        area(a)
