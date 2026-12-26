// Conversione dei dati dell'OValue Exporter nel modello `production` di un profilo.
// Modulo puro (niente Vue, niente localStorage): lo usano sia l'import automatico
// dall'exporter sia l'import manuale, i test sugli export reali e, in copia generata, il
// pannello dell'exporter (npm run exporter:sync).

import { calcPlanetMetalProduction, calcLFResearchBonus } from './productionFormulas';

const LF_MAP = { 'Humans': 'humans', 'Rocktal': 'rocktal', 'Mechas': 'mecha', 'Kaelesh': 'kaelesh' };
const LF_NUMBER = { humans: 1, rocktal: 2, mecha: 3, kaelesh: 4 };
const CLASS_MAP = {
    // vecchio formato IT (esportatore ≤3.2.x)
    'Collezionista': 'collector', 'Generale': 'other', 'Esploratore': 'other',
    // nuovo formato neutro (esportatore ≥3.3.0) + EN/DE/FR
    'collector': 'collector', 'general': 'other', 'explorer': 'other',
    'Collector': 'collector', 'General': 'other', 'Explorer': 'other',
    'Sammler': 'collector', 'Allgemein': 'other', 'Entdecker': 'other',
    'Collecteur': 'collector', 'Général': 'other', 'Explorateur': 'other'
};

// Produzione giornaliera di metallo (arrotondata come OGame: solo il giornaliero).
export const calcDailyProduction = (settings, planets) => {
    if (!Array.isArray(planets) || planets.length === 0) return 0;
    // Bonus globale: somma di tutti i pianeti, applicato ugualmente a ciascuno
    const lfResearchPct = calcLFResearchBonus(planets, settings);
    let hourly = 0;
    planets.forEach(p => {
        hourly += calcPlanetMetalProduction(p, settings, lfResearchPct).total;
    });
    return Math.floor(hourly * 24);
};

// Pianeti dell'export → pianeti del profilo.
const planetsFromExport = (raw) => raw.planets.map(p => {
    // LF_MAP[rawLf] ?? 'humans' gestisce anche 'none'/null
    const rawLf = p.lifeform || (raw.planetLifeforms?.[p.id]) || null;
    const lifeform = LF_MAP[rawLf] ?? 'humans';
    // Priorità: lfLevels dalla pagina LF (più affidabile) > per-pianeta dall'impero
    const lifeformLevel = raw.lfLevels?.[String(LF_NUMBER[lifeform])] || p.lifeformLevel || 0;
    // lfActive: default inattivo, contano solo le true esplicite.
    // Priorità: planetResearches (pagina lfresearch / API) > activeResearches (lfbonuses)
    const lfActive = {};
    const perPlanetResearches = raw.planetResearches?.[String(p.id)];
    if (perPlanetResearches) {
        Object.keys(perPlanetResearches).forEach(key => { lfActive[key] = true; });
    } else if (raw.lf_collected && Array.isArray(raw.activeResearches)) {
        raw.activeResearches.forEach(numId => {
            const key = String(numId);
            if (key in (p.lfResearch || {})) lfActive[key] = true;
        });
    }
    // Con planetResearches i livelli di quel pianeta sono più precisi
    const lfResearch = perPlanetResearches
        ? { ...p.lfResearch, ...perPlanetResearches }
        : (p.lfResearch ?? {});
    return {
        gid: p.id ?? null,   // id del pianeta in OGame, per il confronto con la produzione reale
        name: p.name ?? '',
        pos: p.pos ?? 8,
        metal: p.metal ?? 0,
        crystal: p.crystal ?? 0,
        deuterium: p.deuterium ?? 0,
        magma: p.magma ?? 0,
        human: p.human ?? 0,
        crawlers: p.crawlers ?? 0,
        item: p.item ?? 0,
        itemCustom: p.itemCustom ?? 0,
        lifeform,
        overload: p.overload ?? false,
        lifeformLevel,
        lfResearch,
        lfBuildings: p.lfBuildings ?? {},
        lfActive
    };
});

// Produzione reale di OGame accanto ai dati della stessa lettura: è ciò che serve a
// productionCheck.js per spiegare le differenze. null se l'exporter non la manda.
const gameCheckFromExport = (raw, production) => {
    const real = raw.realMetal;
    if (!real || !Object.keys(real).length || !Array.isArray(raw.planets) || !raw.planets.length) return null;
    const at = Number(raw.realAt) || Number(raw._lastEmpireAPIFetch) || null;
    // Pianeti riletti dal DOM, o livelli cambiati dopo la produzione: momenti diversi
    const source = raw.planetsFrom?.source;
    const comparable = !(source === 'dom' || source === 'mixed') && !(at && Number(raw.levelsChangedAt) > at);
    return {
        at, comparable,
        settings: { ...production.settings },
        planets: production.planets.map((p, i) => {
            const id = raw.planets[i].id;
            const lifeform = LF_MAP[raw.realLifeforms?.[id]] || null;
            return {
                data: JSON.parse(JSON.stringify(p)),
                real: real[id] != null ? Number(real[id]) : null,
                lifeform,
                lifeformLevel: lifeform ? (raw.lfLevels?.[String(LF_NUMBER[lifeform])] || 0) : 0,
                ampUnknown: !!raw.planets[i].ampUnknown,
                scanner: Number(raw.scannerLevels?.[id]) || 0,
                page: raw.pageCheck?.[id] || null
            };
        })
    };
};

// Applica un export a `production` (settings + pianeti + daily). Muta e restituisce production.
export const applyExportToProduction = (production, raw) => {
    const s = production.settings;
    if (raw.playerClass && raw.playerClass !== 'none') {
        s.playerClass = CLASS_MAP[raw.playerClass] ?? s.playerClass;
    }
    // Classe alleanza (esportatore ≥3.7.0): OValue applica il +5% solo per 'trader'
    if (raw.allianceClass) s.allyClass = raw.allianceClass === 'trader' ? 'trader' : 'none';
    if (raw.settings?.plasma != null) s.plasma = Number(raw.settings.plasma);
    if (raw.universeSpeed != null) s.ecoSpeed = Number(raw.universeSpeed);
    // Dati dal gioco: il bonus LF torna a essere calcolato dalle ricerche
    delete s.lfBonusManual;
    if (raw.lfBonuses?.metal) s.lfBonus = parseFloat(String(raw.lfBonuses.metal).replace(',', '.')) || 0;

    // Ufficiali → geologo + staff completo. Vecchio formato IT (≤3.2.x) e CSS-class (≥3.3.0)
    if (raw.officers) {
        const geologo = raw.officers['geologist'] || raw.officers['Geologo'];
        if (geologo) s.geologist = geologo.active === true;
        const OLD = ['Comandante', 'Ammiraglio', 'Ingegnere', 'Geologo', 'Tecnico'];
        const NEW = ['commander', 'admiral', 'engineer', 'geologist', 'technocrat'];
        const ORDER = NEW.some(n => raw.officers[n] !== undefined) ? NEW : OLD;
        if (ORDER.some(n => raw.officers[n] !== undefined)) {
            s.staff = ORDER.every(n => raw.officers[n]?.active === true);
        }
    }

    // Copia dei valori letti dal gioco: Production Core la usa per "Ripristina dal gioco"
    // dopo una modifica manuale delle impostazioni account.
    production.gameSettings = {
        ecoSpeed: s.ecoSpeed, playerClass: s.playerClass, allyClass: s.allyClass,
        plasma: s.plasma, geologist: s.geologist, staff: s.staff, lfBonus: s.lfBonus,
    };

    if (Array.isArray(raw.planets) && raw.planets.length > 0) {
        production.planets = planetsFromExport(raw);
    }
    production.daily = calcDailyProduction(s, production.planets);
    const check = gameCheckFromExport(raw, production);
    if (check) production.gameCheck = check; else delete production.gameCheck;
    return production;
};
