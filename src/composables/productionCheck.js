// Perché OValue e OGame danno una produzione di metallo diversa.
//
// Confronta il calcolo con la produzione reale di accountInfo (production.gameCheck,
// scritto da exporterImport.js) e cerca le cause che riproducono il numero di OGame.
// Modulo puro: spiega soltanto, non cambia mai i dati del profilo.
//
// Livelli di certezza di una causa:
//   read → il gioco l'ha detto (pagina aperta, accountInfo, o modifica fatta in OValue)
//   num  → dedotta: con questa correzione i conti tornano
//   unk  → compatibile col numero, ma il numero da solo non basta a stabilirla
import { useOgameFormulas } from './useOgameFormulas';
import { METAL_BOOSTER_PCTS, RES_AMP_PCTS } from '../data/ogame_db';

const { calcPlanetMetalProduction, calcLFResearchBonus } = useOgameFormulas();

// Il calcolo riproduce OGame al metallo (tests/production.test.js), quindi lo scarto sano è
// il solo arrotondamento. La causa più piccola, 1 livello di Plasma, sposta oltre lo 0,1%
// fino a +900% di bonus: sotto quella soglia non c'è nulla da segnalare.
export const ALERT_TOL = 0.001;
const FIT_TOL = 0.0002;      // scarto massimo per dire "con questa causa i conti tornano"
const PAGE_TOL = 0.011;      // il fattore letto dalla pagina è arrotondato all'1%
const HOUR = 3600000;

// Scanner di anomalie: litio/h = ⌊15,36 × livello × 1,1^livello × velocità⌋, 3 metallo per
// litio meno il Catalizzatore di conversione. Verificato al decimale su una pagina
// Impostazioni risorse reale (livello 40, ×10, catalizzatore 11,25% → 740.366,7 metallo/h).
const lithiumMetal = (level, speed, catalyst) =>
    level > 0 ? Math.floor(15.36 * level * Math.pow(1.1, level) * (speed || 1)) * 3 * (1 - catalyst) : 0;
const MAX_CATALYST = 0.6;

const near = (calc, real, tol) => Math.abs(calc - real) <= Math.max(Math.abs(real) * tol, 2);

// Produzione oraria di un pianeta con un'ipotesi applicata
const predict = (p, settings, lf, h = {}) => {
    const s = h.settings ? { ...settings, ...h.settings } : settings;
    const pl = h.planet ? { ...p, ...h.planet } : p;
    const r = calcPlanetMetalProduction(pl, s, lf);
    let gross = r.total - r.natProd;
    if (h.crawlerPct != null || h.capWithLf) {
        const coll = s.playerClass === 'collector';
        const perCrawler = 0.02 * (coll ? 1 + 0.5 * r.collFactor : 1);
        const now = coll && pl.overload ? 1.5 : 1;
        const k = h.crawlerPct != null ? h.crawlerPct / 100 : now;
        let act = r.actCraw;
        if (h.capWithLf) {
            const mines = ['metal', 'crystal', 'deuterium'].reduce((a, f) => a + (parseInt(pl[f]) || 0), 0);
            act = Math.min(parseInt(pl.crawlers) || 0, Math.floor(mines * 8 * (1 + 0.1 * r.collFactor)));
        }
        gross += r.mineBase * (Math.min(act * perCrawler * k, 50) - Math.min(r.actCraw * perCrawler * now, 50)) / 100;
    }
    if (h.bonus) gross += r.mineBase * h.bonus / 100;
    const spent = h.catalyst != null ? lithiumMetal(p.scanner, s.ecoSpeed, h.catalyst) : 0;
    return r.natProd + gross * (h.factor ?? 1) - spent;
};

const opt = (key, level, a, b, h) => ({ key, level, a, b, h });

// ── Ipotesi sull'account: valgono per tutti i pianeti ──────────────────────
const accountHypotheses = (S, lf, rows) => {
    const coll = S.playerClass === 'collector';
    const out = [
        opt('playerClass', 'num', S.playerClass, coll ? 'other' : 'collector', { settings: { playerClass: coll ? 'other' : 'collector' } }),
        opt('allyClass', 'num', S.allyClass, S.allyClass === 'trader' ? 'none' : 'trader', { settings: { allyClass: S.allyClass === 'trader' ? 'none' : 'trader' } }),
        opt('geologist', 'num', !!S.geologist, !S.geologist, { settings: { geologist: !S.geologist } }),
        opt('staff', 'num', !!S.staff, !S.staff, { settings: { staff: !S.staff } })
    ];
    const plasma = parseInt(S.plasma) || 0;
    for (let n = Math.max(0, plasma - 15); n <= plasma + 15; n++)
        if (n !== plasma) out.push(opt('plasma', 'num', plasma, n, { settings: { plasma: n } }));
    if (coll && S.geologist && lf.collectorBonus > 0) out.push(opt('crawlerCap', 'num', null, null, { capWithLf: true }));
    // Scarto di bonus uguale ovunque: ΔT che più pianeti condividono (mediana)
    const deltas = rows.map(r => {
        const { mineBase } = calcPlanetMetalProduction(r.p, S, lf);
        return mineBase > 0 ? (r.real - r.calc) / mineBase * 100 : null;
    }).filter(v => v != null).sort((x, y) => x - y);
    const d = deltas[Math.floor(deltas.length / 2)];
    // Conversione in litio: con i livelli dello scanner basta trovare il catalizzatore
    const withScanner = rows.filter(r => r.p.scanner > 0);
    if (withScanner.length) {
        const cats = withScanner.map(r => 1 - (r.calc - r.real) / lithiumMetal(r.p.scanner, S.ecoSpeed, 0)).sort((x, y) => x - y);
        const catalyst = cats[Math.floor(cats.length / 2)];
        if (catalyst > -0.002 && catalyst < MAX_CATALYST) out.push(opt('lithium', 'num', null, null, { catalyst }));
    } else if (d < -0.05) out.push(opt('lithiumMaybe', 'unk', null, null, { bonus: d }));
    if (d && Math.abs(d) > 0.05) {
        const now = lf.fromResearch ? lf.metal : (Number(S.lfBonus) || 0);
        if (now + d >= -0.05) out.push(opt('lfBonus', 'unk', now, Math.max(0, now + d), { bonus: d }));
    }
    return out;
};

// ── Ipotesi sul singolo pianeta che riproducono `real` ─────────────────────
const planetOptions = (row, account, lf, base = {}) => {
    // Con una causa di account già trovata si ragiona sull'account corretto
    const S = { ...account, ...base.settings };
    const { p, real, page, at } = row;
    const out = [];
    const tryH = (key, level, a, b, h) => {
        const merged = { ...base, ...h };
        if (near(predict(p, S, lf, merged), real, FIT_TOL)) out.push(opt(key, level, a, b, h));
    };
    const item = parseInt(p.item) || 0, amp = parseInt(p.itemCustom) || 0;
    for (const v of [0, ...METAL_BOOSTER_PCTS]) if (v !== item) tryH('item', 'num', item, v, { planet: { item: v } });
    for (const v of [0, ...RES_AMP_PCTS]) if (v !== amp) tryH('itemCustom', 'num', amp, v, { planet: { itemCustom: v } });
    if (item && amp) tryH('items', 'num', item + amp, 0, { planet: { item: 0, itemCustom: 0 } });
    if (parseInt(p.crawlers) > 0) {
        const coll = S.playerClass === 'collector';
        const now = coll && p.overload ? 150 : 100;
        for (let v = 0; v <= (coll ? 150 : 100); v += 10) if (v !== now) tryH('crawlerPct', 'num', now, v, { crawlerPct: v });
    }
    if ((p.lifeform === 'rocktal' && parseInt(p.magma) > 0) || (p.lifeform === 'humans' && parseInt(p.human) > 0))
        tryH('lifeform', 'num', p.lifeform, null, { planet: { lifeform: 'kaelesh' } });
    for (const lfName of ['rocktal', 'humans'])
        if (p.lifeform !== lfName && parseInt(lfName === 'rocktal' ? p.magma : p.human) > 0)
            tryH('lifeform', 'num', p.lifeform, lfName, { planet: { lifeform: lfName } });

    // Rendimento sotto il 100%: energia o percentuale della miniera
    const full = predict(p, S, lf, base);
    const nat = calcPlanetMetalProduction(p, S, lf).natProd;
    const factor = full > nat ? (real - nat) / (full - nat) : 1;
    if (factor > 0 && factor < 1 && !near(full, real, ALERT_TOL)) {
        const pct = factor * 100, h = { factor };
        const energy = page?.ratio ?? (page?.energyPct != null ? page.energyPct / 100 : (page?.balance >= 0 ? 1 : null));
        const mine = page?.minePct != null ? page.minePct / 100 : null;
        const low = energy != null && energy < 0.995;
        if ((energy != null || mine != null) && (low || (mine ?? 1) < 1) &&
            Math.abs((energy ?? 1) * (mine ?? 1) - factor) <= PAGE_TOL) {
            // Il gioco dice il fattore e il numero lo conferma: le altre ipotesi cadono
            const read = [];
            if (low) read.push(opt('energy', 'read', null, energy * 100, h));
            if ((mine ?? 1) < 1) read.push(opt('mine', 'read', null, mine * 100, h));
            return { all: read, together: read.length > 1 };
        }
        // Una lettura vicina nel tempo che dice "tutto a posto" esclude la causa
        const fresh = (t) => t && at && Math.abs(t - at) < HOUR;
        const energyOk = energy != null && !low && fresh(page.energyAt || page.pageAt);
        const mineOk = mine === 1 && fresh(page.pageAt);
        const round = Math.round(pct / 10) * 10;
        if (!mineOk && round >= 10 && round <= 90 && near(nat + (full - nat) * round / 100, real, FIT_TOL))
            out.push(opt('mine', 'num', null, round, h));
        if (!(energyOk && mineOk)) out.push(opt(energyOk ? 'mineOrOther' : 'slow', 'unk', null, pct, h));
    }
    if (row.ampUnknown) {
        const { mineBase } = calcPlanetMetalProduction(p, S, lf);
        const pct = amp + (real - full) / mineBase * 100;
        // La percentuale è l'unica cosa che il gioco non ha saputo dire
        if (pct > 0 && Math.abs(pct - Math.round(pct)) < 0.1 && pct <= 100)
            out.unshift(opt('ampUnknown', 'num', amp, Math.round(pct), { planet: { itemCustom: Math.round(pct) } }));
    }
    return { all: out, together: false };
};

const optionId = (o) => `${o.key}|${o.a}|${o.b}`;
const publicOption = ({ key, level, a, b }) => ({ key, level, a, b });

// Differenze fra i dati letti dal gioco e la produzione che il gioco dichiara.
export const explainGame = (check) => {
    if (!check || !Array.isArray(check.planets)) return null;
    const S = check.settings;
    const result = { at: check.at, comparable: check.comparable !== false, species: [], lithium: null, lfRead: null, stopped: [], allStopped: false, account: null, planets: [] };
    if (!result.comparable) return result;

    let planets = check.planets.map(c => ({ ...c.data, scanner: c.scanner || 0 }));
    let lf = calcLFResearchBonus(planets, S);
    const build = () => check.planets.map((c, i) => ({
        i, p: planets[i], real: c.real, page: c.page, at: check.at, ampUnknown: c.ampUnknown,
        calc: calcPlanetMetalProduction(planets[i], S, lf).total,
        nat: calcPlanetMetalProduction(planets[i], S, lf).natProd
    })).filter(r => r.real != null && ((parseInt(r.p.metal) || 0) > 0 || r.p.scanner > 0 || r.page?.lithiumMetal > 0));
    const fits = (rows, h) => rows.filter(r => near(predict(r.p, S, lf, h), r.real, FIT_TOL)).length;
    let rows = build();
    if (!rows.length) return result;

    // 1. Specie diversa da quella che dichiara il gioco: vale solo se migliora i conti
    const wrong = check.planets.map((c, i) => i).filter(i => check.planets[i].lifeform && check.planets[i].lifeform !== planets[i].lifeform);
    if (wrong.length) {
        const gap = (rs) => rs.reduce((s, r) => s + Math.abs(r.calc - r.real), 0);
        const before = rows, oldPlanets = planets, oldLf = lf;
        planets = planets.map((p, i) => wrong.includes(i)
            ? { ...p, lifeform: check.planets[i].lifeform, lifeformLevel: check.planets[i].lifeformLevel || p.lifeformLevel } : p);
        lf = calcLFResearchBonus(planets, S);
        rows = build();
        if (gap(rows) < gap(before) && !before.every(r => near(r.calc, r.real, ALERT_TOL))) {
            const daily = before.reduce((s, r, k) => s + (r.calc - rows[k].calc) * 24, 0);
            result.species = wrong.map(i => ({ i, name: check.planets[i].data.name, a: oldPlanets[i].lifeform, b: check.planets[i].lifeform }));
            result.speciesDaily = daily;
        } else { planets = oldPlanets; lf = oldLf; rows = before; }
    }

    // 2. Conversione in litio e bonus LF davvero attivo, dalla pagina Impostazioni risorse.
    // Valgono solo se fanno tornare i conti su più pianeti di prima.
    const pages = rows.filter(r => r.page?.lithiumMetal != null).sort((x, y) => (y.page.pageAt || 0) - (x.page.pageAt || 0));
    if (pages.length) {
        const lfNow = lf.fromResearch ? lf.metal : (Number(S.lfBonus) || 0);
        const lfPct = pages.find(r => r.page.lfPct != null)?.page.lfPct;
        const known = pages.find(r => r.page.lithiumMetal > 0 && r.p.scanner > 0);
        const catalyst = known ? 1 - known.page.lithiumMetal / lithiumMetal(known.p.scanner, S.ecoSpeed, 0) : null;
        // Metallo convertito: letto, oppure calcolato dallo scanner, oppure uguale a un pianeta letto
        const amounts = (r) => r.page?.lithiumMetal != null ? [r.page.lithiumMetal]
            : catalyst != null && r.p.scanner > 0 ? [0, lithiumMetal(r.p.scanner, S.ecoSpeed, catalyst)]
            : [0, ...new Set(pages.map(q => q.page.lithiumMetal).filter(v => v > 0))];
        const attempt = (bonus) => {
            const lf2 = bonus == null ? lf : { ...lf, metal: bonus, fromResearch: true };
            const list = rows.map(r => {
                const calc = calcPlanetMetalProduction(r.p, S, lf2).total;
                const all = amounts(r), hit = all.find(v => near(calc - v, r.real, FIT_TOL));
                return { ...r, calc, spent: hit ?? (all.length === 1 ? all[0] : 0), hit: hit != null };
            });
            return { lf2, bonus, list, n: list.filter(x => x.hit).length };
        };
        const tries = [attempt(null)];
        if (lfPct != null && Math.abs(lfPct - lfNow) > 0.05) tries.push(attempt(lfPct));
        const win = tries.reduce((x, y) => (y.n > x.n ? y : x));
        if (win.n > rows.filter(r => near(r.calc, r.real, FIT_TOL)).length) {
            if (win.bonus != null) result.lfRead = {
                a: lfNow, b: win.bonus, daily: rows.reduce((s, r, k) => s + (r.calc - win.list[k].calc) * 24, 0)
            };
            const spending = win.list.filter(x => x.spent > 0);
            if (spending.length) result.lithium = {
                names: spending.map(x => x.p.name), all: spending.length === rows.length,
                level: spending.every(x => x.page?.lithiumMetal != null) ? 'read' : 'num',
                daily: spending.reduce((s, x) => s + x.spent * 24, 0)
            };
            // Da qui si ragiona sulla produzione prima della conversione
            lf = win.lf2;
            rows = win.list.map(({ spent, hit, ...r }) => ({ ...r, real: r.real + spent }));
        }
    }

    // 3. Produzione ferma
    // Senza miniera di metallo resta solo la produzione naturale: non è ferma
    rows = rows.filter(r => (parseInt(r.p.metal) || 0) > 0 || !near(r.calc, r.real, ALERT_TOL));
    const isStopped = (r) => (parseInt(r.p.metal) || 0) > 0 && r.real <= r.nat * 1.001 + 1;
    const stopped = rows.filter(isStopped);
    result.stopped = stopped.map(r => ({ i: r.i, name: r.p.name, daily: (r.calc - r.real) * 24 }));
    result.allStopped = stopped.length === rows.length;
    rows = rows.filter(r => !isStopped(r));
    if (!rows.length || rows.every(r => near(r.calc, r.real, ALERT_TOL))) return result;

    // 4. Account o pianeti? Vince l'ipotesi che fa tornare più pianeti; a parità, nessuna
    const accounts = accountHypotheses(S, lf, rows).map(o => ({ o, n: fits(rows, o.h) }));
    const best = Math.max(0, ...accounts.map(x => x.n));
    const healthy = rows.filter(r => near(r.calc, r.real, ALERT_TOL)).length;
    let base = {};
    if (best > healthy && (best === rows.length || (best >= 3 && best > rows.length / 2))) {
        const options = accounts.filter(x => x.n === best).map(x => x.o);
        // La stessa causa ripetuta su ogni pianeta dà lo stesso numero: va detto
        if (best === rows.length) {
            const lists = rows.filter(r => !near(r.calc, r.real, ALERT_TOL)).map(r => planetOptions(r, S, lf).all);
            const common = lists[0].filter(o => o.level !== 'unk' && lists.every(l => l.some(x => optionId(x) === optionId(o))));
            options.push(...common.map(o => ({ ...o, everywhere: true })));
        }
        base = options[0].h;
        const shifted = rows.map(r => ({ r, c: predict(r.p, S, lf, base) }));
        result.account = {
            options: options.map(o => ({ ...publicOption(o), everywhere: !!o.everywhere })),
            daily: shifted.reduce((s, x) => s + (x.r.calc - x.c) * 24, 0)
        };
        rows = shifted.map(x => ({ ...x.r, calc: x.c }));
    }

    // 5. Quello che resta, pianeta per pianeta
    result.planets = rows.filter(r => !near(r.calc, r.real, ALERT_TOL)).map(r => {
        const { all, together } = planetOptions(r, S, lf, base);
        return { i: r.i, name: r.p.name, real: r.real, calc: r.calc, daily: (r.calc - r.real) * 24, options: all.map(publicOption), together };
    });
    return result;
};

// ── Modifiche fatte in OValue rispetto ai dati letti dal gioco ─────────────
const SETTING_FIELDS = ['playerClass', 'allyClass', 'geologist', 'staff', 'plasma', 'ecoSpeed', 'rocktalEnhancement', 'lfBonus'];
const PLANET_FIELDS = ['metal', 'crystal', 'deuterium', 'pos', 'item', 'itemCustom', 'lifeform', 'magma', 'human', 'crawlers', 'overload'];
const LF_FIELDS = ['lifeformLevel', 'lfResearch', 'lfActive', 'lfBuildings'];

const hourly = (settings, planets) => {
    const lf = calcLFResearchBonus(planets, settings);
    return planets.reduce((s, p) => s + calcPlanetMetalProduction(p, settings, lf).total, 0);
};
// Oggetti {id: livello}: 0, false e assente sono la stessa cosa
const sameMap = (x = {}, y = {}) => [...new Set([...Object.keys(x || {}), ...Object.keys(y || {})])]
    .every(k => Number(x?.[k] || 0) === Number(y?.[k] || 0));
const sameValue = (f, x, y) => typeof (x ?? y) === 'object' && (x ?? y) !== null ? sameMap(x, y)
    : f === 'lifeform' || f === 'playerClass' || f === 'allyClass' ? x === y : Number(x || 0) === Number(y || 0);

export const listEdits = (check, settings, planets) => {
    if (!check) return [];
    const now = hourly(settings, planets);
    const out = [];
    const add = (key, s, pl, extra) => {
        const daily = (now - hourly(s, pl)) * 24;
        if (Math.abs(daily) >= 24) out.push({ key, daily, ...extra });
    };
    for (const f of SETTING_FIELDS) {
        const lfEdit = f === 'lfBonus' && !!settings.lfBonusManual;
        if (sameValue(f, settings[f], check.settings[f]) && !lfEdit) continue;
        add(f, { ...settings, [f]: check.settings[f], ...(f === 'lfBonus' ? { lfBonusManual: false } : {}) }, planets,
            { a: settings[f], b: lfEdit ? null : check.settings[f] });
    }
    const game = new Map(check.planets.map(c => [String(c.data.gid), c.data]));
    const linked = planets.map(p => (p.gid != null && game.get(String(p.gid))) || null);
    for (const f of [...PLANET_FIELDS, 'lf']) {
        const fields = f === 'lf' ? LF_FIELDS : [f];
        const hit = planets.map((p, i) => i).filter(i => linked[i] && fields.some(k => !sameValue(k, planets[i][k], linked[i][k])));
        if (!hit.length) continue;
        const reverted = planets.map((p, i) => hit.includes(i) ? { ...p, ...Object.fromEntries(fields.map(k => [k, linked[i][k]])) } : p);
        add(f, settings, reverted, { count: hit.length, name: planets[hit[0]].name, a: f === 'lf' ? null : planets[hit[0]][f], b: f === 'lf' ? null : linked[hit[0]][f] });
    }
    const extra = planets.filter((p, i) => !linked[i]);
    if (extra.length) add('added', settings, planets.filter((p, i) => linked[i]), { count: extra.length });
    const have = new Set(planets.map(p => String(p.gid)));
    const missing = check.planets.map(c => c.data).filter(p => !have.has(String(p.gid)));
    if (missing.length) add('removed', settings, [...planets, ...missing], { count: missing.length });
    return out;
};

// Totali del giorno. Se manca la produzione reale di qualche pianeta il confronto dei
// totali non avrebbe senso: `real` resta null.
export const gameTotals = (check) => {
    if (!check || check.planets.some(c => c.real == null)) return { real: null, calc: null };
    return {
        real: check.planets.reduce((s, c) => s + c.real, 0) * 24,
        calc: hourly(check.settings, check.planets.map(c => c.data)) * 24
    };
};
