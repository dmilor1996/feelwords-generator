/* Lexical data is loaded from the same origin. See lexicon/LICENSE.txt. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TopicDictionary = api;
})(typeof window === 'undefined' ? globalThis : window, function() {
  'use strict';
  function createIndex(load, onChange) {
    const letters = new Map();
    function ensure(words, retry = false) {
      const tasks = [];
      for (const letter of new Set(words.filter(w => /^[a-z]+$/i.test(w)).map(w => w[0].toLowerCase()))) {
        let item = letters.get(letter);
        if (!item || (retry && item.status === 'error')) {
          item = {status:'loading'};
          letters.set(letter, item);
          item.promise = Promise.resolve().then(() => load(letter)).then(data => {
            item.entries = new Map(Object.entries(data));
            item.status = 'ready';
          }).catch(() => { item.status = 'error'; });
          tasks.push(item.promise);
        }
      }
      if (tasks.length) Promise.all(tasks).then(onChange);
    }
    function lookup(word) {
      const item = letters.get(word[0]);
      return {status:item?.status || 'idle', entries:item?.entries?.get(word) || []};
    }
    return {ensure, lookup};
  }

  // The score only orders choices. A lexical overlap never confirms a sense.
  function tokens(text) {
    return text.toLowerCase().normalize('NFC').replace(/\u0301/g,'').match(/[a-zа-яё]{3,}/g) || [];
  }
  // Bilingual cues supplement literal overlaps for short Russian topic titles.
  const domains = [
    /бейсбол|спорт|baseball|sports?|cricket|striking the ball/iu,
    /животн|млекопитающ|зоолог|animal|mammal|wildlife/iu,
    /финанс|банков|деньги|finance|banking|financial|money|банк(?:\s|$)/iu,
    /рек[аиу]|водоём|берег|river|lake|stream/iu,
    /музык|оркестр|music|instrument|pitch/iu,
    /рыб|морепродукт|fish|seafood/iu,
    /компьютер|информатик|computer|computing|software/iu,
    /птиц|пернат|birds?|avian/iu
  ];
  function options(entries, word, topic, neighbors) {
    const nameTokens = new Set(tokens(topic));
    const nearby = new Set(tokens(neighbors.filter(w => w.toLowerCase() !== word).join(' ')));
    const senses = [], readings = [];
    for (const [head, ipas, meanings] of entries) {
      for (const ipa of ipas) readings.push({head, ipa});
      for (const [sense, translations] of meanings) {
        const description = [sense, ...translations].join(' ');
        const words = new Set(tokens(description));
        let score = 0;
        for (const token of words) score += (nameTokens.has(token) ? 4 : 0) + (nearby.has(token) ? 1 : 0);
        for (const domain of domains) {
          if (domain.test(description)) score += domain.test(topic) ? 6 : domain.test([...nearby].join(' ')) ? 2 : 0;
        }
        senses.push({head, sense, translations, score});
      }
    }
    senses.sort((a,b) => b.score-a.score || Number(b.head===word)-Number(a.head===word));
    return {senses, readings};
  }

  function cleanNotes(value) {
    if (!value || typeof value.theme !== 'string' || value.theme.length > 120 || !value.words) return {};
    const pairs = [];
    for (const [word, item] of Object.entries(value.words)) {
      if (!/^[a-z]{2,15}$/.test(word) || !item || typeof item !== 'object') continue;
      const note = {};
      if (typeof item.ru === 'string' && item.ru.trim() && item.ru.length <= 120) note.ru = item.ru.trim();
      if (typeof item.ipa === 'string' && /^\/[^/\n]{1,110}\/$/.test(item.ipa) &&
          typeof item.head === 'string' && /^[a-zA-Z '-]{2,60}$/.test(item.head)) {
        note.ipa = item.ipa;
        note.head = item.head;
      }
      if (Object.keys(note).length) pairs.push([word, note]);
    }
    return pairs.length ? {wordNotes:{theme:value.theme, words:Object.fromEntries(pairs)}} : {};
  }
  return {createIndex, options, cleanNotes};
});
