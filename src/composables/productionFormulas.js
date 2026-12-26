// Formule della produzione di metallo e dei bonus LF.
// Modulo puro: lo usano il sito (useOgameFormulas.js) e l'exporter, che ne riceve una copia
// generata da scripts/sync-exporter.js. Dopo una modifica: npm run exporter:sync
import { OGAME_DB, LF_RESEARCH_BOOST_BUILDINGS } from '../data/ogame_db';

// Produzione base della miniera
// mineBase = 30 * Eco * PosMult * Lvl * 1.1^Lvl
export const calcMineProduction = (level, ecoSpeed, posMult) => {
    if (level <= 0) return 0;
    return Math.floor(30 * ecoSpeed * posMult * level * Math.pow(1.1, level));
};

// Moltiplicatore della posizione
export const getPosMult = (pos) => {
    pos = parseInt(pos);
    if (pos === 8) return 1.35;
    if (pos === 7 || pos === 9) return 1.23;
    if (pos === 6 || pos === 10) return 1.17;
    return 1.0;
};

// Numero massimo di crawler che lavorano
export const calcCrawlerCap = (metal, crystal, deut, isCollector, hasGeologist, rocktalEnhancement = 0) => {
    const mineSum = parseInt(metal||0) + parseInt(crystal||0) + parseInt(deut||0);
    let max = mineSum * 8;

    if (isCollector && hasGeologist) {
        const collFactor = 1 + (parseFloat(rocktalEnhancement || 0) / 100);
        const geoBonus = 0.1 * collFactor;
        max = Math.floor(max * (1 + geoBonus));
    }

    return max;
};

// ─── Calcolo produzione oraria metallo per un singolo pianeta ─────────────
// Unica fonte di verità usata da MetalCalc, PlanetCard e useStrategy.
// Restituisce tutti i valori numerici necessari al display e al calcolo.
//
// options:
//   lifeform — override della lifeform (per il planner); default: planet.lifeform
//
// Nota: "bonusProd" è il contributo del totPerc sul mineBase (non arrotondato);
// il totale orario è natProd + mineBase + bonusProd e va arrotondato solo sul
// giornaliero (Math.floor(hourly * 24)). La somma di .total su tutti i pianeti
// è esattamente uguale all'hourly del footer MetalCalc.
export const calcPlanetMetalProduction = (planet, settings, lfResearchPct, options = {}) => {
    const { lifeform: lfOverride = null } = options;

    const ecoSpeed   = settings.ecoSpeed || 1;
    const isCollector = settings.playerClass === 'collector';
    const collFactor  = 1
        + ((settings.rocktalEnhancement || 0) / 100)
        + ((lfResearchPct?.collectorBonus  || 0) / 100);

    const met      = parseInt(planet.metal) || 0;
    const posMult  = getPosMult(planet.pos);
    const natProd  = Math.floor(30 * ecoSpeed * posMult);
    const mineBase = calcMineProduction(met, ecoSpeed, posMult);

    let totPerc = (settings.plasma || 0) * 1;
    if (settings.geologist)           totPerc += 10;
    if (settings.staff)               totPerc += 2;
    if (isCollector)                  totPerc += 25 * collFactor;
    if (settings.allyClass === 'trader') totPerc += 5;
    totPerc += (parseInt(planet.item) || 0) + (parseInt(planet.itemCustom) || 0);

    const lf = lfOverride || planet.lifeform || 'humans';
    if (lf === 'rocktal') totPerc += (parseInt(planet.magma) || 0) * 2;
    else if (lf === 'humans') totPerc += (parseInt(planet.human) || 0) * 1.5;

    // Bonus LF: o calcolato dalle ricerche (globale, account-wide) o il totale
    // manuale settings.lfBonus — mai entrambi. Il totale manuale (o quello
    // importato dalla pagina Bonus LF) include già tutte le ricerche, quindi
    // sommarlo a lfResearchPct.metal conterebbe le ricerche due volte.
    totPerc += lfResearchPct?.fromResearch
        ? (lfResearchPct.metal || 0)
        : (settings.lfBonus || 0);

    const maxCraw  = calcCrawlerCap(met, planet.crystal, planet.deuterium,
                                    isCollector, settings.geologist, settings.rocktalEnhancement);
    const rawCraw  = parseInt(planet.crawlers) || 0;
    const actCraw  = Math.min(rawCraw, maxCraw);
    if (actCraw > 0) {
        let mult = 0.02;
        if (isCollector) {
            mult *= (1 + (50 * collFactor) / 100);
            if (planet.overload) mult *= 1.5;
        }
        totPerc += Math.min(actCraw * mult, 50);
    }

    // Come OGame: si arrotondano produzione naturale e base miniera, NON il bonus.
    // Il totale orario resta frazionario e si arrotonda solo il giornaliero
    // (verificato al metallo sul valore del "Pacchetto Metallo" di un account
    // reale: arrotondando anche il bonus si perdevano ~256 metallo al giorno).
    const bonusProd = mineBase * (totPerc / 100);
    return {
        natProd,
        mineBase,
        totPerc,
        bonusProd,
        total: natProd + mineBase + bonusProd,
        maxCraw,
        actCraw,
        collFactor,
        isCrawCapReached: rawCraw > maxCraw
    };
};

// Bonus GLOBALE delle ricerche LF: ogni pianeta contribuisce al totale dell'account, che si
// applica ugualmente a tutti i pianeti, anche con ricerche di altre specie.
// Bonus per livello: [metal, crystal, deut, metalCap, crystalCap, deutCap, collectorBonus]
//   0-2: frazione per livello (0.0006 = 0,06%) · 3-5: tetto (0 = nessuno) · 6: bonus Collezionista
// Il tetto vale per ricerca e per pianeta, quindi il totale è la somma dei contributi: il
// planner può aggiornare un pianeta alla volta.

// Moltiplicatore delle ricerche di un pianeta (additivo, come OGame):
//   1 + livello della specie attiva × 0,1% + edifici della specie attiva (quote in
//   LF_RESEARCH_BOOST_BUILDINGS). Gli edifici di specie usate in passato non contano.
export const calcPlanetResearchMult = (p) => {
    const lfLevel = parseInt(p.lifeformLevel) || 0;
    const bld     = p.lfBuildings || {};
    const rates   = LF_RESEARCH_BOOST_BUILDINGS[p.lifeform || 'humans'] || {};
    let mult = 1 + lfLevel * 0.001;
    for (const [id, rate] of Object.entries(rates)) mult += (parseInt(bld[id]) || 0) * rate;
    return mult;
};

// Solo le ricerche LF con almeno un bonus produzione, nello stesso ordine del
// database (specie, poi id): le altre contribuiscono 0. Calcolata una volta:
// calcPlanetLFContribution è il punto più caldo del planner.
const LF_BONUS_RESEARCH = [];
for (const species of ['humans', 'rocktal', 'mecha', 'kaelesh']) {
    const catData = OGAME_DB[`lf_${species}_res`];
    if (!catData) continue;
    for (const [idStr, itemData] of Object.entries(catData.items || {})) {
        const bonus = itemData.bonus;
        if (bonus && bonus.some(v => v)) LF_BONUS_RESEARCH.push([idStr, bonus]);
    }
}

export const calcPlanetLFContribution = (p) => {
    const contrib = { metal: 0, crystal: 0, deuterium: 0, collectorBonus: 0 };
    const lfData   = p.lfResearch || {};
    const lfActive = p.lfActive || {};
    let mult = null;   // calcolato solo se serve

    for (const [idStr, bonus] of LF_BONUS_RESEARCH) {
        const level = parseInt(lfData[idStr]) || 0;
        if (level <= 0) continue;
        if (lfActive[idStr] !== true) continue;
        if (mult === null) mult = calcPlanetResearchMult(p);

        contrib.metal          += Math.min(level * (bonus[0] || 0) * mult, bonus[3] || Infinity);
        contrib.crystal        += Math.min(level * (bonus[1] || 0) * mult, bonus[4] || Infinity);
        contrib.deuterium      += Math.min(level * (bonus[2] || 0) * mult, bonus[5] || Infinity);
        contrib.collectorBonus += level * (bonus[6] || 0) * mult;
    }
    return contrib;
};

// True se almeno un pianeta ha livelli di ricerca LF (anche non attivi):
// in quel caso il bonus LF arriva dalle ricerche e il campo manuale è ignorato.
export const hasLFResearchData = (planets) =>
    Array.isArray(planets) && planets.some(p => Object.values(p.lfResearch || {}).some(v => v > 0));

// Sorgente del bonus LF: le ricerche se ci sono dati, a meno che il profilo
// non usi il totale manuale (settings.lfBonusManual, solo profili non sincronizzati).
export const lfFromResearch = (planets, settings) => !settings?.lfBonusManual && hasLFResearchData(planets);

export const calcLFResearchBonus = (planets, settings) => {
    if (!Array.isArray(planets) || planets.length === 0)
        return { metal: 0, crystal: 0, deuterium: 0, collectorBonus: 0, fromResearch: false };

    const bonusPerc = { metal: 0, crystal: 0, deuterium: 0, collectorBonus: 0 };

    planets.forEach(p => {
        const c = calcPlanetLFContribution(p);
        bonusPerc.metal          += c.metal;
        bonusPerc.crystal        += c.crystal;
        bonusPerc.deuterium      += c.deuterium;
        bonusPerc.collectorBonus += c.collectorBonus;
    });

    return {
        metal:          bonusPerc.metal * 100,
        crystal:        bonusPerc.crystal * 100,
        deuterium:      bonusPerc.deuterium * 100,
        collectorBonus: bonusPerc.collectorBonus * 100,
        fromResearch:   lfFromResearch(planets, settings)
    };
};
