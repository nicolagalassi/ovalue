// Pagina Impero (collectEmpire nello userscript): con dati accountInfo recenti e chiamata
// saltata per il throttle, i valori restano quelli di accountInfo e il DOM serve solo da
// controllo (empireDomCheck) e per la % di un amplificatore di risorse ignota.
// Senza accountInfo il DOM resta la fonte. DOM finto: solo i selettori usati.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { userscriptPath } from './helpers';

const src = readFileSync(userscriptPath, 'utf8');
const slice = (from, to) => {
    const a = src.indexOf(from), b = src.indexOf(to, a);
    if (a < 0 || b < 0) throw new Error(`marcatori non trovati: ${from} / ${to}`);
    return src.slice(a, b);
};
const helpers = slice('// ── COSTANTI EMPIRE API', "// Chiama l'API empire (LEGACY");
const collect = slice('async function collectEmpire()', '// Attende che la tabella Impero');

const el = (text) => ({ textContent: String(text), querySelector: () => null, querySelectorAll: () => [] });
const section = (vals) => ({
    querySelector: (sel) => {
        const m = sel.match(/\[class~="(\d+)"\]/);
        return m && vals[m[1]] != null ? el(vals[m[1]]) : null;
    },
    querySelectorAll: () => []
});
const fakePlanet = ({ id, pos, metal, crawlers, tooltips = [] }) => {
    const sections = { '.values.supply': section({ 1: metal, 2: 30, 3: 30 }), '.values.ships': section({ 217: crawlers }) };
    return {
        id: `planet${id}`,
        querySelector: (sel) => sel === '.coords' ? el(`[1:100:${pos}]`)
            : sel === '.planetname' ? el(`P${id}`) : (sections[sel] || null),
        querySelectorAll: (sel) => sel === '.item_img' ? tooltips.map(t => ({ getAttribute: () => t })) : []
    };
};

const run = async (d, domPlanets, fetched) => {
    globalThis.document = { querySelectorAll: (sel) => sel.startsWith('.planet') ? domPlanets : [] };
    const fn = new Function('d', 'fetchApiPlanetsThrottled', 'getSidebarPlanets', 'inferOverloadFromProduction', 'save', 'updatePanel',
        `${helpers}\n${collect}\nreturn collectEmpire;`)(d, async () => fetched, () => [], () => {}, () => {}, () => {});
    await fn();
    return d;
};

const stored = () => ({
    empire_source: 'accountInfo', empire_api: true, settings: { plasma: 10 },
    planetLifeforms: {}, crawlerFactorByPlanet: {},
    planets: [
        { id: 1, pos: 8, metal: 45, crystal: 30, deuterium: 30, crawlers: 500, human: 0, magma: 0,
          item: 0, itemCustom: 0, ampUnknown: false, lfResearch: { 2101: 5 }, lfBuildings: {} },
        { id: 2, pos: 7, metal: 40, crystal: 30, deuterium: 30, crawlers: 300, human: 0, magma: 0,
          item: 0, itemCustom: 20, ampUnknown: true, lfResearch: {}, lfBuildings: {} }
    ]
});

describe('pagina Impero e accountInfo', () => {
    it('throttle con dati accountInfo: tiene i valori salvati e annota le differenze', async () => {
        const d = await run(stored(), [
            fakePlanet({ id: 1, pos: 8, metal: 45, crawlers: 500, tooltips: ['Amplificatore di metallo Oro|descr'] }),
            fakePlanet({ id: 2, pos: 7, metal: 40, crawlers: 300, tooltips: ['Amplificatore di risorse (25 %) Bronzo|descr'] })
        ], null);
        expect(d.planets[0].item).toBe(0);                      // accountInfo, non il tooltip
        expect(d.planets[0].lfResearch).toEqual({ 2101: 5 });   // dati non rimpiazzati dal DOM
        expect(d.empireDomCheck.planets[1]).toEqual({ item: { accountInfo: 0, empire: 30 } });
        expect(d.planets[1].itemCustom).toBe(25);               // % ignota ad accountInfo → DOM
        expect(d.empireDomCheck.planets[2]).toBeUndefined();
        expect(d.planetsFrom.source).toBe('stored');
    });

    it('% ignota ma tooltip illeggibile: resta il valore noto', async () => {
        const d = await run(stored(), [
            fakePlanet({ id: 1, pos: 8, metal: 45, crawlers: 500 }),
            fakePlanet({ id: 2, pos: 7, metal: 40, crawlers: 300 })
        ], null);
        expect(d.planets[1].itemCustom).toBe(20);
    });

    it('senza accountInfo: legge il DOM', async () => {
        const d = { ...stored(), empire_source: 'empire', empire_api: false };
        await run(d, [fakePlanet({ id: 1, pos: 8, metal: 47, crawlers: 600, tooltips: ['Amplificatore di metallo Oro|x'] })], []);
        expect(d.planets).toHaveLength(1);
        expect(d.planets[0]).toMatchObject({ metal: 47, crawlers: 600, item: 30 });
        expect(d.planetsFrom.source).toBe('dom');
        expect(d.empireDomCheck).toBeNull();
    });

    it('pianeta nuovo non ancora in accountInfo: DOM solo per lui', async () => {
        const d = await run(stored(), [
            fakePlanet({ id: 1, pos: 8, metal: 45, crawlers: 500 }),
            fakePlanet({ id: 3, pos: 4, metal: 12, crawlers: 0 })
        ], null);
        expect(d.planets.find(p => p.id === 3).metal).toBe(12);
        expect(d.planetsFrom.source).toBe('mixed');
    });
});
