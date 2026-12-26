// Le quattro traduzioni devono coincidere: l'app carica solo la lingua in uso, senza
// una lingua di riserva (useLanguage.js). Nessuna chiave mancante, nessuna inutilizzata.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { OGAME_DB, SHOP_ITEMS } from '../src/data/ogame_db.js';

const root = new URL('..', import.meta.url).pathname;
const read = (l) => JSON.parse(readFileSync(join(root, `src/locales/${l}.json`), 'utf8'));
const dict = { it: read('it'), en: read('en'), de: read('de'), fr: read('fr') };
const files = (dir) => readdirSync(join(root, dir), { recursive: true }).filter(f => /\.(vue|js)$/.test(f)).map(f => join(root, dir, f));
const code = files('src').map(f => readFileSync(f, 'utf8')).join('\n');

// Chiavi composte a runtime (es. t('opt_' + specie)): si dichiarano qui
const COMPOSED = [
    /^strategy_(stop|contrib|step)_/, /^diag_outcome_/, /^contact_type_/, /^shop_event_/, /^chk_lv_/,
    /^tier_(platinum|gold|silver|bronze)$/, /^opt_(humans|rocktal|mecha|kaelesh|collector|general|none)$/
];

describe('traduzioni', () => {
    for (const lang of ['en', 'de', 'fr']) {
        it(`${lang}: stesse chiavi dell'italiano, nessun testo vuoto`, () => {
            expect(Object.keys(dict[lang]).sort()).toEqual(Object.keys(dict.it).sort());
            expect(Object.entries(dict[lang]).filter(([, v]) => !String(v).trim()).map(([k]) => k)).toEqual([]);
        });
        it(`${lang}: stessi segnaposto {…} dell'italiano`, () => {
            const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join();
            expect(Object.keys(dict.it).filter(k => ph(dict.it[k]) !== ph(dict[lang][k]))).toEqual([]);
        });
    }

    it('ogni chiave scritta nel codice esiste', () => {
        const used = [...code.matchAll(/\bt\(\s*'([a-z][a-z0-9_]*)'\s*\)/g)].map(m => m[1]);
        expect(used.length).toBeGreaterThan(300);
        expect([...new Set(used)].filter(k => !(k in dict.it))).toEqual([]);
    });

    it('edifici, ricerche, navi e oggetti dello Shop hanno tutti un nome', () => {
        const ids = [...Object.values(OGAME_DB).flatMap(c => Object.keys(c.items)), ...Object.keys(SHOP_ITEMS.items),
            ...SHOP_ITEMS.categories.map(c => c.name)];
        expect(ids.filter(k => !(k in dict.it))).toEqual([]);
    });

    it('nessuna chiave inutilizzata', () => {
        const words = new Set(code.match(/\w+/g));
        expect(Object.keys(dict.it).filter(k => !words.has(k) && !COMPOSED.some(r => r.test(k)))).toEqual([]);
    });
});
