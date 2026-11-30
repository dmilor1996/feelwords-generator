"""Build the bundled US IPA / Russian sense index from a Kaikki English JSONL.GZ dump."""
import collections
import gzip
import json
import pathlib
import re
import sys

target = pathlib.Path(__file__).resolve().parents[1] / 'assets' / 'lexicon'
entries = collections.defaultdict(dict)
multiple_senses = set()
seen_headwords = set()
with gzip.open(sys.argv[1], 'rt', encoding='utf8') as stream:
    for line in stream:
        entry = json.loads(line)
        title = entry.get('word', '')
        key = re.sub(r"[ '-]", '', title).lower()
        if not re.fullmatch('[a-z]{2,15}', key) or entry.get('lang_code') != 'en':
            continue
        # A single Russian translation may cover only one of several English senses.
        if title in seen_headwords or len(entry.get('senses', [])) > 1:
            multiple_senses.add(title)
        seen_headwords.add(title)
        readings = set()
        for sound in entry.get('sounds', []):
            ipa = sound.get('ipa', '')
            tags = sound.get('tags', [])
            if {'US', 'General-American'} & set(tags) and re.fullmatch('/[^/\n]{1,110}/', ipa):
                readings.add(ipa)
        senses = collections.defaultdict(dict)
        for group in [*entry.get('senses', []), entry]:
            for t in group.get('translations', []):
                word = t.get('word', '').strip()
                if t.get('code') != 'ru' or not re.search('[А-Яа-яЁё]', word) or len(word) > 100:
                    continue
                if {'archaic', 'obsolete', 'offensive', 'rare'} & set(t.get('tags', [])):
                    continue
                sense = t.get('sense') or next(iter(group.get('glosses', [])), entry.get('pos', ''))
                senses[sense][word] = None
        if readings or senses:
            ipas, meanings = entries[key].setdefault(title, (set(), collections.defaultdict(dict)))
            ipas.update(readings)
            for sense, words in senses.items():
                meanings[sense].update(words)

target.mkdir(exist_ok=True)
for letter in 'abcdefghijklmnopqrstuvwxyz':
    shard = {}
    for key in sorted(k for k in entries if k.startswith(letter)):
        shard[key] = [[title, sorted(ipas), [[s, list(words)] for s, words in meanings.items()]]
                      for title, (ipas, meanings) in entries[key].items()]
    data = json.dumps(shard, ensure_ascii=False, separators=(',', ':')).encode()
    (target / (letter + '.json.gz')).write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
ambiguous = sorted(key for key, heads in entries.items() if key in multiple_senses
                   and key in heads and len(heads[key][1]) == 1)
data = json.dumps(ambiguous, separators=(',', ':')).encode()
(target / 'ambiguous.json.gz').write_bytes(gzip.compress(data, compresslevel=9, mtime=0))
print(len(entries), 'lookup keys;', len(ambiguous), 'single translations needing sense review')
