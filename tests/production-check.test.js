// Avviso "OValue e OGame non coincidono" (productionCheck.js): guasto simulato → causa
// indicata. La produzione "reale" nasce dalle formule con gli ingressi veri, mentre il
// profilo riceve quelli sbagliati: la causa giusta deve essere sempre fra quelle elencate.
// CHECK_REPORT=1 npx vitest run tests/production-check.test.js stampa la tabella completa.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { useOgameFormulas } from '../src/composables/useOgameFormulas';
import { explainGame, listEdits, gameTotals } from '../src/composables/productionCheck';
import { applyExportToProduction } from '../src/composables/exporterImport';
import { profileFromFixture, userscriptPath } from './helpers';

const { calcPlanetMetalProduction, calcLFResearchBonus } = useOgameFormulas();
const clone = (x) => JSON.parse(JSON.stringify(x));

// Generatore con seme fisso: gli account sono sempre gli stessi
const rng = (seed) => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));
const pick = (r, list) => list[Math.floor(r() * list.length)];
const SPECIES = ['humans', 'rocktal', 'mecha', 'kaelesh'];
const RESEARCH = ['1102', '1108', '2101', '2103', '2105', '2107', '2110', '2118', '3101', '3106', '4112'];

const makeAccount = (r) => {
    const collector = r() < 0.5, geologist = r() < 0.7;
    const settings = {
        ecoSpeed: int(r, 1, 10), playerClass: collector ? 'collector' : 'other', rocktalEnhancement: 0,
        allyClass: r() < 0.4 ? 'trader' : 'none', plasma: int(r, 0, 25), geologist, staff: geologist && r() < 0.6, lfBonus: 0
    };
    const planets = Array.from({ length: int(r, 4, 18) }, (_, i) => {
        const lifeform = pick(r, SPECIES), metal = int(r, 20, 55);
        const lfResearch = {}, lfActive = {};
        RESEARCH.forEach(id => { if (r() < 0.5) { lfResearch[id] = int(r, 1, 20); lfActive[id] = r() < 0.8; } });
        return {
            gid: 1000 + i, name: `P${i}`, pos: int(r, 1, 15), metal, crystal: metal - int(r, 3, 12), deuterium: metal - int(r, 3, 12),
            magma: lifeform === 'rocktal' ? int(r, 1, 35) : 0, human: lifeform === 'humans' ? int(r, 1, 35) : 0,
            crawlers: int(r, 100, 1400), item: pick(r, [0, 0, 10, 20, 30, 40]), itemCustom: pick(r, [0, 0, 0, 20, 40]),
            lifeform, overload: collector && r() < 0.4, lifeformLevel: int(r, 0, 100), lfResearch, lfActive,
            lfBuildings: lifeform === 'mecha' ? { 3007: int(r, 0, 15), 3011: int(r, 0, 15) } : {}
        };
    });
    return { settings, planets };
};

const realOf = ({ settings, planets }, factors = {}) => {
    const lf = calcLFResearchBonus(planets, settings);
    return planets.map((p, i) => {
        const c = calcPlanetMetalProduction(p, settings, lf);
        // OGame espone la produzione oraria intera
        return Math.round(c.natProd + (c.total - c.natProd) * (factors[i] ?? 1));
    });
};
// seen = ciò che OValue crede; real = ciò che OGame produce davvero
const makeCheck = (seen, real, extra = {}) => ({
    at: 1e12, comparable: true, settings: seen.settings,
    planets: seen.planets.map((p, i) => ({ data: p, real: real[i], lifeform: null, lifeformLevel: 0, ampUnknown: false, page: null, ...(extra[i] || {}) }))
});
const relGap = (a, b) => Math.abs(a - b) / b;

// Guasto → { seen, real, extra, truth: chiavi accettate come causa giusta, scope }
const planetFault = (key, change, factor) => (truth, r) => {
    const i = int(r, 0, truth.planets.length - 1);
    const seen = clone(truth);
    const f = factor ? factor(r) : 1;
    if (change && !change(seen.planets[i], r, truth)) return null;
    return { seen, real: realOf(truth, { [i]: f }), i, key, scope: 'planet', factor: f };
};
const accountFault = (key, change) => (truth, r) => {
    const seen = clone(truth);
    if (!change(seen.settings, r)) return null;
    return { seen, real: realOf(truth), key, scope: 'account' };
};
const FAULTS = {
    'energia (non letta)': planetFault('slow', null, r => 0.15 + r() * 0.8),
    'miniera sotto 100%': planetFault('mine', null, r => int(r, 1, 9) / 10),
    'produzione ferma': planetFault('stopped', null, () => 0),
    'ampl. metallo fantasma o mancante': planetFault('item', (p, r) => { const v = pick(r, [0, 10, 20, 30, 40].filter(x => x !== p.item)); p.item = v; return true; }),
    'ampl. risorse fantasma o mancante': planetFault('itemCustom', (p, r) => { const v = pick(r, [0, 15, 20, 25, 30, 40].filter(x => x !== p.itemCustom)); p.itemCustom = v; return true; }),
    'sovraccarico crawler': planetFault('crawlerPct', (p, r, t) => t.settings.playerClass === 'collector' && (p.overload = !p.overload, true)),
    'classe': accountFault('playerClass', s => { s.playerClass = s.playerClass === 'collector' ? 'other' : 'collector'; return true; }),
    'classe alleanza': accountFault('allyClass', s => { s.allyClass = s.allyClass === 'trader' ? 'none' : 'trader'; return true; }),
    'geologo': accountFault('geologist', s => { s.geologist = !s.geologist; return true; }),
    'staff': accountFault('staff', s => { s.staff = !s.staff; return true; }),
    'plasma': accountFault('plasma', (s, r) => { const n = Math.max(0, s.plasma + int(r, -5, 5)); if (n === s.plasma) return false; s.plasma = n; return true; })
};

const listed = (res, f) => {
    if (res.stopped.length && f.key === 'stopped') return res.stopped.some(s => s.i === f.i) ? ['stopped'] : [];
    if (f.scope === 'account') return res.account ? res.account.options.map(o => o.key) : [];
    const p = res.planets.find(x => x.i === f.i);
    return p ? p.options.map(o => o.key) : [];
};
const anyAlert = (res) => !!(res.lithium || res.lfRead || res.account || res.planets.length || res.stopped.length || res.species.length);
const report = (title, rows) => { if (process.env.CHECK_REPORT) { console.log(title); console.table(rows); } };

const accountsForFaults = () => [
    ...['veritate', 'nembus', 'amico'].map(n => { const { production } = profileFromFixture(n); return { settings: production.settings, planets: production.planets }; }),
    ...Array.from({ length: 1000 }, (_, k) => makeAccount(rng(k + 1)))
];

describe('nessun falso allarme sugli account sani', () => {
    it('3 export reali e 1.000 account generati', () => {
        let worst = 0, alarms = 0;
        accountsForFaults().forEach(a => {
            const real = realOf(a), lf = calcLFResearchBonus(a.planets, a.settings);
            a.planets.forEach((p, i) => { worst = Math.max(worst, relGap(calcPlanetMetalProduction(p, a.settings, lf).total, real[i])); });
            if (anyAlert(explainGame(makeCheck(a, real)))) alarms++;
        });
        report('Scarto massimo su account sani', [{ worst }]);
        expect(alarms).toBe(0);
        expect(worst).toBeLessThan(0.0001);
    });
});

describe('guasto simulato → causa indicata', () => {
    const table = [];
    for (const [name, fault] of Object.entries(FAULTS)) {
        it(name, () => {
            const row = { guasto: name, casi: 0, sola: 0, 'fra le elencate': 0, 'sotto soglia': 0, sbagliata: 0 };
            accountsForFaults().forEach((truth, k) => {
                const f = fault(truth, rng(k + 5000));
                if (!f) return;
                const lf = calcLFResearchBonus(f.seen.planets, f.seen.settings);
                const visible = f.seen.planets.some((p, i) => relGap(calcPlanetMetalProduction(p, f.seen.settings, lf).total, f.real[i]) > 0.001);
                row.casi++;
                const res = explainGame(makeCheck(f.seen, f.real));
                if (!visible && f.key !== 'stopped') { row['sotto soglia']++; expect(anyAlert(res)).toBe(false); return; }
                const keys = listed(res, f);
                if (!keys.includes(f.key)) row.sbagliata++;
                else if (keys.filter(x => x !== 'slow' && x !== 'lfBonus').every(x => x === f.key)) row.sola++;
                else row['fra le elencate']++;
            });
            table.push(row);
            expect(row.casi).toBeGreaterThan(300);
            expect(row.sbagliata).toBe(0);
        });
    }
    it('tabella', () => report('Causa vera / causa indicata', table));
});

describe('due cause insieme', () => {
    it('mai una causa certa e sbagliata: causa giusta elencata oppure nessuna certezza', () => {
        const names = Object.keys(FAULTS);
        const rows = { casi: 0, riconosciute: 0, 'dichiarate non determinabili': 0, 'coincidenza numerica': 0, 'secondo guasto senza effetto': 0 };
        const wrong = [];
        accountsForFaults().forEach((truth, k) => {
            const r = rng(k + 9000);
            const acc = FAULTS[pick(r, names.slice(6))](truth, r);
            const pl = FAULTS[pick(r, names.slice(0, 6))](truth, r);
            if (!acc || !pl) return;
            const seen = { settings: acc.seen.settings, planets: pl.seen.planets };
            // Guasto senza effetto (crawler al tetto, classe senza sovraccarico): la causa è una sola
            const alone = realOf({ settings: truth.settings, planets: pl.seen.planets });
            if (alone.every((v, i) => Math.abs(v - pl.real[i]) <= 1)) { rows['secondo guasto senza effetto']++; return; }
            const res = explainGame(makeCheck(seen, pl.real));
            rows.casi++;
            const accKeys = res.account ? res.account.options.map(o => o.key) : [];
            const plKeys = listed(res, pl);
            const sure = [...(res.account?.options || []), ...(res.planets.find(x => x.i === pl.i)?.options || [])].filter(o => o.level !== 'unk');
            if (accKeys.includes(acc.key) && plKeys.includes(pl.key)) rows.riconosciute++;
            else if (!sure.length) rows['dichiarate non determinabili']++;
            else { rows['coincidenza numerica']++; wrong.push({ vere: `${acc.key}+${pl.key}`, indicate: sure.map(o => o.key).join() }); }
        });
        report('Due cause', [rows]); report('Coincidenze', wrong.slice(0, 15));
        expect(rows.casi).toBeGreaterThan(800);
        expect(wrong).toEqual([]);
    });
});

describe('dati letti dal gioco', () => {
    const truth = makeAccount(rng(42));
    const at = 1e12;
    it('energia letta dalla pagina e confermata dal numero: causa certa, unica', () => {
        const res = explainGame(makeCheck(truth, realOf(truth, { 0: 0.48131 }), { 0: { page: { balance: -2899, ratio: 0.4813, energyAt: at } } }));
        expect(res.planets[0].options).toEqual([expect.objectContaining({ key: 'energy', level: 'read' })]);
    });
    it('energia e miniera insieme: entrambe', () => {
        const res = explainGame(makeCheck(truth, realOf(truth, { 0: 0.45 }), { 0: { page: { energyPct: 50, minePct: 90, pageAt: at } } }));
        expect(res.planets[0].options.map(o => o.key)).toEqual(['energy', 'mine']);
        expect(res.planets[0].together).toBe(true);
    });
    it('energia al 90% e miniera al 90%: stesso numero, indistinguibili senza la pagina', () => {
        const real = realOf(truth, { 0: 0.9 });
        expect(explainGame(makeCheck(truth, real)).planets[0].options.map(o => o.key)).toEqual(expect.arrayContaining(['mine', 'slow']));
        const read = explainGame(makeCheck(truth, real, { 0: { page: { energyPct: 100, minePct: 90, pageAt: at } } }));
        expect(read.planets[0].options.map(o => o.key)).toEqual(['mine']);
    });
    it('lettura che non spiega il numero: non viene spacciata per la causa', () => {
        const res = explainGame(makeCheck(truth, realOf(truth, { 0: 0.6 }), { 0: { page: { energyPct: 90, minePct: 100, pageAt: at } } }));
        expect(res.planets[0].options.some(o => o.level === 'read')).toBe(false);
    });
    it('amplificatore con percentuale ignota: la ricava', () => {
        const real = clone(truth); real.planets[0].itemCustom = 35;
        const seen = clone(truth); seen.planets[0].itemCustom = 0;
        const res = explainGame(makeCheck(seen, realOf(real), { 0: { ampUnknown: true } }));
        expect(res.planets[0].options[0]).toMatchObject({ key: 'ampUnknown', b: 35 });
    });
    it('specie diversa secondo accountInfo', () => {
        const t = clone(truth); Object.assign(t.planets[0], { lifeform: 'rocktal', magma: 20, lifeformLevel: 50 });
        const seen = clone(t); Object.assign(seen.planets[0], { lifeform: 'mecha', lifeformLevel: 80 });
        const res = explainGame(makeCheck(seen, realOf(t), { 0: { lifeform: 'rocktal', lifeformLevel: 50 } }));
        expect(res.species).toEqual([expect.objectContaining({ a: 'mecha', b: 'rocktal' })]);
        expect(res.planets).toEqual([]);
    });
    it('modalità vacanza: tutto fermo', () => {
        expect(explainGame(makeCheck(truth, truth.planets.map(() => 0))).allStopped).toBe(true);
    });
    it('letture di momenti diversi: nessuna causa', () => {
        const res = explainGame({ ...makeCheck(truth, truth.planets.map(() => 5)), comparable: false });
        expect(res.comparable).toBe(false);
        expect(anyAlert(res)).toBe(false);
    });
});

describe('conversione in litio', () => {
    // Pagina Impostazioni risorse reale (26/12/2026): miniera 46, pos. 8, ×10, scanner 40
    const planet = (gid, over = {}) => ({ gid, name: `P${gid}`, pos: 8, metal: 46, crystal: 34, deuterium: 37, magma: 20, human: 0, crawlers: 936,
        item: 0, itemCustom: 0, lifeform: 'rocktal', overload: false, lifeformLevel: 0, lfResearch: {}, lfActive: {}, lfBuildings: {}, ...over });
    const settings = { ecoSpeed: 10, playerClass: 'other', rocktalEnhancement: 0, allyClass: 'none', plasma: 20, geologist: true, staff: true, lfBonus: 84.11 };
    const PAGE = { minePct: 100, energyPct: 100, lithiumMetal: 740366.7, lfPct: 1175486.903 / 1493744 * 100, pageAt: 1e12 };

    it('pagina reale: litio e bonus LF letti, nessun resto', () => {
        const res = explainGame(makeCheck({ settings, planets: [planet(1)] }, [3284393.76], { 0: { page: PAGE, scanner: 40 } }));
        expect(res.lithium).toMatchObject({ level: 'read', all: true });
        expect(res.lithium.daily).toBeCloseTo(740366.7 * 24, 0);
        expect(res.lfRead.b).toBeCloseTo(78.694, 2);
        expect([res.account, res.planets, res.stopped]).toEqual([null, [], []]);
    });
    it('una sola pagina aperta spiega anche gli altri pianeti, con o senza livelli dello scanner', () => {
        const planets = [planet(1), planet(2), planet(3, { pos: 7, metal: 44 })];
        const lf = { metal: PAGE.lfPct, collectorBonus: 0, fromResearch: true };
        const real = planets.map(p => Math.round(calcPlanetMetalProduction(p, settings, lf).total - 740366.7));
        for (const scanner of [40, 0]) {
            const extra = { 0: { page: PAGE, scanner }, 1: { scanner }, 2: { scanner } };
            const res = explainGame(makeCheck({ settings, planets }, real, extra));
            expect(res.lithium).toMatchObject({ level: 'num', all: true });
            expect(res.lfRead.b).toBeCloseTo(78.694, 2);
            expect(anyAlert({ ...res, lithium: null, lfRead: null })).toBe(false);
        }
    });
    it('senza pagina: mai dato per certo il bonus LF, la conversione è fra le possibilità', () => {
        const planets = [planet(1), planet(2), planet(3)];
        const lf = calcLFResearchBonus(planets, settings);
        const real = planets.map(p => Math.round(calcPlanetMetalProduction(p, settings, lf).total - 740366.7));
        const none = explainGame(makeCheck({ settings, planets }, real)).account.options;
        expect(none.map(o => o.key)).toContain('lithiumMaybe');
        expect(none.every(o => o.level === 'unk')).toBe(true);
        const withScanner = explainGame(makeCheck({ settings, planets }, real, { 0: { scanner: 40 }, 1: { scanner: 40 }, 2: { scanner: 40 } }));
        expect(withScanner.account.options.map(o => o.key)).toContain('lithium');
    });
    it('1.000 account: scanner diversi, catalizzatore, ricerche LF non attive e un pianeta con poca energia', () => {
        let ok = 0, n = 0;
        for (let k = 0; k < 1000; k++) {
            const r = rng(k + 700000), a = makeAccount(r);
            const lf = calcLFResearchBonus(a.planets, a.settings);
            const catalyst = int(r, 0, 400) * 0.0005, active = lf.metal * (0.7 + r() * 0.25);
            const lf2 = { ...lf, metal: active, fromResearch: true };
            const slow = int(r, 1, a.planets.length - 2);
            a.planets.at(-1).metal = k % 2 ? 0 : a.planets.at(-1).metal;   // colonia senza miniera di metallo
            const f = 0.3 + r() * 0.6;
            const extra = {};
            const real = a.planets.map((p, i) => {
                const level = int(r, 5, 48), spent = Math.floor(15.36 * level * Math.pow(1.1, level) * a.settings.ecoSpeed) * 3 * (1 - catalyst);
                const c = calcPlanetMetalProduction(p, a.settings, lf2);
                extra[i] = { scanner: level, ...(i === 0 ? { page: { minePct: 100, energyPct: 100, lithiumMetal: spent, lfPct: active, pageAt: 1e12 } } : {}) };
                return c.natProd + (c.total - c.natProd) * (i === slow ? f : 1) - spent;
            });
            // OGame può scendere sotto zero: resta un dato valido
            const res = explainGame(makeCheck(a, real, extra)); n++;
            const others = [...res.planets.map(p => p.i), ...res.stopped.map(s => s.i)].filter(i => i !== slow);
            // Le cause elencate devono fare l'intera differenza, niente resti taciuti
            const total = res.lithium.daily + (res.lfRead?.daily || 0) + [...res.planets, ...res.stopped].reduce((s, x) => s + x.daily, 0);
            const gap = a.planets.reduce((s, p, i) => s + (calcPlanetMetalProduction(p, a.settings, lf).total - real[i]) * 24, 0);
            expect(Math.abs(total - gap) / gap).toBeLessThan(0.001);
            if (res.lithium && !res.account && !others.length) ok++;
        }
        report('Litio + LF + energia', [{ n, ok }]);
        expect(ok).toBe(n);
    });
});

describe('modifiche in OValue', () => {
    const { production } = profileFromFixture('nembus');
    const check = makeCheck({ settings: production.settings, planets: production.planets }, realOf(production));
    it('nessuna modifica: elenco vuoto', () => {
        expect(listEdits(check, production.settings, production.planets)).toEqual([]);
        const t = gameTotals(check);
        expect(relGap(t.calc, t.real)).toBeLessThan(0.0001);
    });
    it('livelli, impostazioni, bonus LF manuale, pianeti aggiunti e tolti', () => {
        const planets = clone(production.planets), settings = { ...production.settings, geologist: !production.settings.geologist, lfBonusManual: true, lfBonus: 5 };
        planets[1].metal += 3;
        planets[2].lfResearch = {}; planets[2].lfActive = {};
        planets.splice(4, 1);
        planets.push({ ...clone(planets[0]), gid: undefined });
        const keys = listEdits(check, settings, planets).map(e => e.key);
        expect(keys).toEqual(expect.arrayContaining(['geologist', 'lfBonus', 'metal', 'added', 'removed']));
    });
});

describe('import dell\'exporter', () => {
    const raw = () => { const d = clone(profileFromFixture('nembus').raw); d.realMetal = Object.fromEntries(d.planets.map(p => [p.id, 1000])); d._lastEmpireAPIFetch = 5000; return d; };
    const run = (d) => applyExportToProduction({ settings: {}, planets: [] }, d);
    it('exporter 4.8.1 e precedenti: confronto se c\'è la produzione reale, altrimenti niente', () => {
        expect(run(raw()).gameCheck).toMatchObject({ at: 5000, comparable: true });
        const old = raw(); delete old.realMetal;
        expect(run(old).gameCheck).toBeUndefined();
        expect(explainGame(undefined)).toBeNull();
    });
    it('pianeti dal DOM o livelli più nuovi: non confrontabili', () => {
        expect(run({ ...raw(), planetsFrom: { source: 'dom' } }).gameCheck.comparable).toBe(false);
        expect(run({ ...raw(), realAt: 6000, levelsChangedAt: 7000 }).gameCheck.comparable).toBe(false);
        expect(run({ ...raw(), realAt: 6000, levelsChangedAt: 5500 }).gameCheck.comparable).toBe(true);
    });
});

// ── Exporter ──────────────────────────────────────────────────────────────
const src = readFileSync(userscriptPath, 'utf8');
const slice = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); if (a < 0 || b < 0) throw new Error(`marcatori: ${from}`); return src.slice(a, b); };

describe('exporter: energia e percentuale miniera dal DOM', () => {
    // Attributi copiati da una vera pagina Impostazioni risorse (OGame 9.0.4)
    const TIP = 'Energy|<table class="resourceTooltip"><tr><th>Available:</th><td><span class="overmark">-2,899</span></td></tr><tr><th>Current production:</th><td><span class="undermark">+2,690</span></td></tr><tr><th>Consumption</th><td><span class="overmark">-5,589</span></td></tr></table>';
    const load = (els) => {
        const d = {}; let saves = 0;
        const document = { querySelector: (s) => els[Object.keys(els).find(k => s.includes(k))] || null };
        const api = new Function('d', 'document', 'getPlanetType', 'getPlanetId', 'save',
            `${slice('const numbersIn', 'function collectResourceSettings')}; return { collectEnergy, collectMineFactor };`)(d, document, () => 'planet', () => 7, () => { saves++; });
        return { d, api, saves: () => saves };
    };
    const attr = (o) => ({ getAttribute: (k) => o[k] ?? null });
    it('saldo e rendimento dal tooltip', () => {
        const x = load({ resources_energy: attr({ 'data-raw': '-2899' }), energy_box: attr({ title: TIP }) });
        x.api.collectEnergy(); x.api.collectEnergy();
        expect(x.d.pageCheck[7].balance).toBe(-2899);
        expect(x.d.pageCheck[7].ratio).toBeCloseTo(2690 / 5589, 6);
        expect(x.saves()).toBe(1);   // nulla di nuovo: nessun secondo salvataggio
    });
    it('tooltip con numeri incoerenti: resta il solo saldo', () => {
        const x = load({ resources_energy: attr({ 'data-raw': '-10' }), energy_box: attr({ title: TIP }) });
        x.api.collectEnergy();
        expect(x.d.pageCheck[7]).toMatchObject({ balance: -10, ratio: null });
    });
    it('pagina senza barra risorse: non scrive nulla', () => {
        const x = load({}); x.api.collectEnergy(); x.api.collectMineFactor(7);
        expect(x.d.pageCheck).toBeUndefined();
    });
    it('riga Conversione e bonus LF: numeri italiani e inglesi', () => {
        const row = (text, cls) => ({ classList: { contains: (c) => c === cls }, querySelector: () => attr({ 'data-tooltip-title': text }) });
        for (const [mine, conv, lf] of [['1.493.744', '740.366,7', '1.175.486,903'], ['1,493,744', '740,366.7', '1,175,486.903']]) {
            const x = load({ 'techid="1"': row(mine, 'undermark'), 'techid="45"': row(conv, 'overmark'), 'techid="1006"': row(lf, 'undermark') });
            x.api.collectMineFactor(7);
            expect(x.d.pageCheck[7].lithiumMetal).toBe(740366.7);
            expect(x.d.pageCheck[7].lfPct).toBeCloseTo(78.694, 3);
        }
        const off = load({ 'techid="1"': row('36.882', 'undermark'), 'techid="45"': row('0', 'normalmark') });
        off.api.collectMineFactor(7);
        expect(off.d.pageCheck[7].lithiumMetal).toBe(0);
    });
    it('fattore di produzione e percentuale della miniera', () => {
        const x = load({ 'productionFactor[1]': { value: '90' }, factorkey: { textContent: 'Production factor: 48%' } });
        x.api.collectMineFactor(7);
        expect(x.d.pageCheck[7]).toMatchObject({ minePct: 90, energyPct: 48 });
    });
});

describe('sito ed exporter su 10.000 account', () => {
    it('stessa produzione, tranne il tetto crawler del Collezionista con bonus LF', () => {
        const { planetHourlyMetal, lfResearchPercent } = new Function('d', `${slice('// ── PRODUCTION CORE', '// ── STATO')}; return { planetHourlyMetal, lfResearchPercent };`)({});
        let cap = 0, planets = 0; const other = []; let sample = null;
        for (let k = 0; k < 10000; k++) {
            const a = makeAccount(rng(k + 100000));
            const lfA = calcLFResearchBonus(a.planets, a.settings), lfB = lfResearchPercent(a.planets);
            a.planets.forEach(p => {
                planets++;
                const c = calcPlanetMetalProduction(p, a.settings, lfA), e = planetHourlyMetal(p, a.settings, lfB);
                if (Math.abs(c.total - e) < 1) return;
                if (a.settings.playerClass === 'collector' && a.settings.geologist && lfA.collectorBonus > 0 && c.isCrawCapReached) { cap++; sample ||= { p, sito: c.total, exporter: e, coll: lfA.collectorBonus, max: c.maxCraw }; }
                else other.push(k);
            });
        }
        report('Sito / exporter', [{ planets, cap, other: other.length, sito: sample?.sito, exporter: sample?.exporter, coll: sample?.coll, crawler: sample?.p.crawlers, max: sample?.max }]);
        expect(other).toEqual([]);
    });
});
