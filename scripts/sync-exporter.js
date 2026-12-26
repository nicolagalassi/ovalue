// Copia nell'exporter le formule, il confronto con OGame e i testi delle cause del sito.
// Lo userscript non ha una build e deve restare leggibile (AGENTS.md), quindi non può
// importare i moduli: questo script li riporta, commenti compresi, tra due marcatori.
//
//   npm run exporter:sync     aggiorna util/OValue_Exporter_v3.user.js
//
// tests/exporter-shared.test.js fallisce se il blocco non corrisponde ai sorgenti.
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { OGAME_DB, LF_RESEARCH_BOOST_BUILDINGS, METAL_BOOSTER_PCTS, RES_AMP_PCTS } from '../src/data/ogame_db.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const SCRIPT = new URL('util/OValue_Exporter_v3.user.js', root);

const START = '    // ── CODICE CONDIVISO CON OVALUE (generato: npm run exporter:sync, non modificare qui) ──';
const END = '    // ── FINE CODICE CONDIVISO ──';
const MODULES = ['numberFormat', 'productionFormulas', 'exporterImport', 'productionCheck', 'productionCauses'];
const EXPORTS = ['formatInt', 'calcPlanetMetalProduction', 'calcLFResearchBonus', 'calcDailyProduction',
    'applyExportToProduction', 'explainGame', 'gameTotals', 'causeTexts', 'isOnlyLithium', 'signed', 'ALERT_TOL'];
// Testi del Production Core usati anche dal pannello, oltre a quelli delle cause
const PANEL_TEXTS = ['chk_ok', 'chk_title_lithium', 'chk_read_at', 'chk_old', 'chk_diff', 'chk_per_day'];

const moduleCode = (name) => {
    const code = read(`src/composables/${name}.js`)
        .replace(/^import .*;\n/gm, '').replace(/^export (?=const|function)/gm, '').trim();
    if (/^(import|export)\b/m.test(code)) throw new Error(`${name}.js: import/export non riconosciuto`);
    return `// src/composables/${name}.js\n${code}`;
};

// Dal database servono solo le ricerche LF con un bonus alla produzione
const compactDb = () => {
    const lines = ['humans', 'rocktal', 'mecha', 'kaelesh'].map(lf => {
        const items = Object.entries(OGAME_DB[`lf_${lf}_res`].items).filter(([, x]) => x.bonus?.some(v => v));
        return `    lf_${lf}_res: { items: {\n${items.map(([id, x]) => `        ${id}: { bonus: ${JSON.stringify(x.bonus).replace(/,/g, ', ')} }`).join(',\n')}\n    } }`;
    });
    return `// src/data/ogame_db.js (solo le voci usate qui sotto)
const OGAME_DB = {\n${lines.join(',\n')}\n};
const LF_RESEARCH_BOOST_BUILDINGS = ${JSON.stringify(LF_RESEARCH_BOOST_BUILDINGS)};
const METAL_BOOSTER_PCTS = ${JSON.stringify(METAL_BOOSTER_PCTS)};
const RES_AMP_PCTS = ${JSON.stringify(RES_AMP_PCTS)};`;
};

const texts = () => {
    const it = JSON.parse(read('src/locales/it.json'));
    const code = read('src/composables/productionCauses.js');
    const named = [...code.matchAll(/'((?:chk|lbl|opt)_\w+)'/g)].map(m => m[1]);
    const composed = Object.keys(it).filter(k => /^chk_lv_/.test(k) || /^opt_(humans|rocktal|mecha|kaelesh)$/.test(k));
    const keys = [...new Set([...named, ...composed, ...PANEL_TEXTS])].filter(k => it[k] != null).sort();
    return ['it', 'en', 'de', 'fr'].map(lang => {
        const dict = JSON.parse(read(`src/locales/${lang}.json`));
        return `${lang}: {\n${keys.map(k => `    ${k}: ${JSON.stringify(dict[k])}`).join(',\n')}\n}`;
    }).join(',\n');
};

export const sharedBlock = () => {
    const body = [compactDb(), ...MODULES.map(moduleCode), `// src/locales/*.json\nconst TEXTS = {\n${texts()}\n};`,
        `return { ${EXPORTS.join(', ')}, TEXTS };`].join('\n\n');
    return `${START}\n    const OV = (() => {\n${body.replace(/^(?=.)/gm, '    ')}\n    })();\n${END}`;
};

export const withSharedBlock = (source) => {
    const a = source.indexOf(START), b = source.indexOf(END);
    if (a < 0 || b < a) throw new Error('Marcatori del codice condiviso non trovati nello userscript');
    return source.slice(0, a) + sharedBlock() + source.slice(b + END.length);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const before = readFileSync(SCRIPT, 'utf8'), after = withSharedBlock(before);
    if (after !== before) writeFileSync(SCRIPT, after);
    console.log(after === before ? 'Exporter già aggiornato' : 'Exporter aggiornato');
}
