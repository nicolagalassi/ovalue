// Il pannello dell'exporter usa una copia generata dei moduli del sito: qui si verifica che
// sia aggiornata e che, eseguita, trovi le stesse cause con gli stessi importi.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { withSharedBlock } from '../scripts/sync-exporter';
import { explainGame, gameTotals } from '../src/composables/productionCheck';
import { causeTexts, isOnlyLithium } from '../src/composables/productionCauses';
import { calcPlanetMetalProduction, calcLFResearchBonus } from '../src/composables/productionFormulas';
import { applyExportToProduction } from '../src/composables/exporterImport';
import it_ from '../src/locales/it.json';
import { loadFixture, userscriptPath } from './helpers';

const src = readFileSync(userscriptPath, 'utf8');
const code = src.slice(src.indexOf('// ── PRODUCTION CORE'), src.indexOf('// ── STATO'));
const { OV } = new Function('d', `${code}; return { OV };`)({});
const clone = (x) => JSON.parse(JSON.stringify(x));

const rng = (seed) => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const LF = ['Humans', 'Rocktal', 'Mechas', 'Kaelesh'];
const SPECIES = { Humans: 'humans', Rocktal: 'rocktal', Mechas: 'mecha', Kaelesh: 'kaelesh' };
const RESEARCH = ['1102', '1108', '2101', '2103', '2105', '2107', '2110', '2118', '3101', '3106', '4112'];

// Un export dell'exporter (dati grezzi), con o senza un guasto simulato
const makeExport = (seed) => {
    const r = rng(seed), int = (a, b) => a + Math.floor(r() * (b - a + 1)), pick = (l) => l[int(0, l.length - 1)];
    const active = r() < 0.7, all = r() < 0.5;
    const raw = {
        playerClass: pick(['collector', 'general', 'explorer']), allianceClass: pick(['trader', 'warrior', 'none']),
        universeSpeed: int(1, 10), settings: { plasma: int(0, 25) }, lfBonuses: { metal: '0%' }, lfLevels: {}, lf_collected: true,
        officers: Object.fromEntries(['commander', 'admiral', 'engineer', 'geologist', 'technocrat'].map(o => [o, { active: o === 'geologist' ? active : all }])),
        realMetal: {}, realAt: 1e12, scannerLevels: {}, pageCheck: {}, planetResearches: {}, planetLifeforms: {}
    };
    raw.planets = Array.from({ length: int(1, 16) }, (_, i) => {
        const id = 100 + i;
        raw.planetResearches[id] = Object.fromEntries(RESEARCH.filter(() => r() < 0.4).map(k => [k, int(1, 12)]));
        return { id, name: `P${i}`, pos: int(1, 15), metal: r() < 0.05 ? 0 : int(5, 50), crystal: int(5, 40), deuterium: int(5, 40), crawlers: int(0, 1300),
            magma: int(0, 15), human: int(0, 15), item: pick([0, 0, 10, 20, 30, 40]), itemCustom: pick([0, 0, 20, 30]), lifeform: pick(LF), overload: false, lfBuildings: {}, lfResearch: {} };
    });
    const production = applyExportToProduction({ settings: {}, planets: [] }, clone(raw));
    const truth = clone(production), fault = seed % 8, k = int(0, raw.planets.length - 1);
    if (fault === 1) truth.planets[k].item = pick([0, 10, 20, 30, 40]);
    if (fault === 2) truth.settings.plasma += int(1, 4);
    if (fault === 3) truth.settings.playerClass = truth.settings.playerClass === 'collector' ? 'other' : 'collector';
    if (fault === 4) truth.planets[k].overload = true;
    const lf = calcLFResearchBonus(truth.planets, truth.settings);
    raw.planets.forEach((p, i) => {
        const c = calcPlanetMetalProduction(truth.planets[i], truth.settings, lf);
        let real = c.total;
        if (fault === 5 && i === k) real = c.natProd + (c.total - c.natProd) * (0.2 + r() * 0.7);
        if (fault === 6 && i === k) real = c.natProd;
        if (fault === 7) {
            const level = raw.scannerLevels[p.id] = int(5, 45);
            const spent = Math.floor(15.36 * level * 1.1 ** level * raw.universeSpeed) * 3 * 0.9;
            real -= spent;
            if (i === k) raw.pageCheck[p.id] = { minePct: 100, energyPct: 100, lithiumMetal: spent, lfPct: lf.metal, pageAt: 1e12 };
        }
        raw.realMetal[p.id] = real;
        raw.realLifeforms = { ...raw.realLifeforms, [p.id]: p.lifeform };
        raw.lfLevels[LF.indexOf(p.lifeform) + 1] = 0;
    });
    return raw;
};

describe('codice condiviso fra sito ed exporter', () => {
    it('il blocco generato è aggiornato (npm run exporter:sync)', () => {
        expect(withSharedBlock(src) === src).toBe(true);
    });

    it('nessuna formula di produzione scritta a mano fuori dal blocco', () => {
        const own = src.replace(code, '');
        expect(own).not.toMatch(/Math\.pow\(1\.1|1\.1 \*\*|calcMineProduction|natProd|mineBase/);
    });

    it('10.000 account: stessi totali, stesse cause, stessi importi', () => {
        const t = (k) => it_[k] ?? k;
        const site = causeTexts(t), panel = OV.causeTexts((k) => OV.TEXTS.it[k] ?? k);
        const different = [], untold = []; let alerts = 0;
        for (let seed = 0; seed < 10000; seed++) {
            const raw = makeExport(seed);
            const a = applyExportToProduction({ settings: {}, planets: [] }, clone(raw));
            const b = OV.applyExportToProduction({ settings: {}, planets: [] }, clone(raw));
            const ca = site.listCauses(explainGame(a.gameCheck)), cb = panel.listCauses(OV.explainGame(b.gameCheck));
            const ta = gameTotals(a.gameCheck);
            if (JSON.stringify([a, ta, ca, isOnlyLithium(ca)]) !== JSON.stringify([b, OV.gameTotals(b.gameCheck), cb, OV.isOnlyLithium(cb)])) different.push(seed);
            if (ca.length) {
                alerts++;
                // Le cause elencate fanno tutta la differenza (scarto: la soglia di avviso)
                const gap = ta.calc - ta.real, told = ca.reduce((s, c) => s + c.daily, 0);
                if (Math.abs(gap - told) > Math.abs(ta.real) * 0.002 + 48) untold.push(seed);
            }
        }
        expect(alerts).toBeGreaterThan(4000);
        expect(different).toEqual([]);
        expect(untold).toEqual([]);
    }, 60000);

    it('account reali', () => {
        for (const name of ['veritate', 'nembus', 'amico']) {
            const raw = loadFixture(name);
            const real = applyExportToProduction({ settings: {}, planets: [] }, clone(raw));
            expect(OV.applyExportToProduction({ settings: {}, planets: [] }, clone(raw))).toEqual(real);
        }
    });

    it('pagina Impostazioni risorse reale (conversione in litio, bonus LF attivo al 78,69%)', () => {
        const raw = makeExport(0);
        const id = raw.planets[0].id;
        raw.scannerLevels[id] = 40;
        raw.pageCheck[id] = { minePct: 100, energyPct: 100, lithiumMetal: 740366.7, lfPct: 1175486.903 / 1493744 * 100, pageAt: 1e12 };
        raw.realMetal[id] -= 740366.7;
        const run = (apply, explain, texts) => texts.listCauses(explain(apply({ settings: {}, planets: [] }, clone(raw)).gameCheck));
        const site = run(applyExportToProduction, explainGame, causeTexts((k) => it_[k] ?? k));
        expect(site.length).toBeGreaterThan(0);
        expect(run(OV.applyExportToProduction, OV.explainGame, OV.causeTexts((k) => OV.TEXTS.it[k] ?? k))).toEqual(site);
    });

    it('tetto crawler del Collezionista: come nel sito', () => {
        // 124 livelli di miniere × 8 × 1,25 = 1.240 con Geologo; la vecchia copia ne contava 1.274
        const p = { pos: 8, metal: 45, crystal: 40, deuterium: 39, crawlers: 2000, lifeform: 'mecha' };
        const s = { ecoSpeed: 8, playerClass: 'collector', geologist: true };
        const lf = { metal: 0, collectorBonus: 30, fromResearch: true };
        expect(OV.calcPlanetMetalProduction(p, s, lf)).toEqual(calcPlanetMetalProduction(p, s, lf));
    });

    it('testi: ogni chiave usata esiste nelle 4 lingue', () => {
        const keys = Object.keys(OV.TEXTS.it);
        for (const lang of ['en', 'de', 'fr']) expect(Object.keys(OV.TEXTS[lang])).toEqual(keys);
        for (const [, k] of src.matchAll(/\bT\('(\w+)'\)/g)) expect(keys).toContain(k);
    });
});
