// Logica sconti degli eventi shop, condivisa tra Shopping List e Planner
// apertura pacchi (unica fonte di verità per i fattori di sconto).
import { SHOP_ITEMS } from './ogame_db';

// Nuovi item (amplificatori risorse/spedizioni, computer spedizioni, offerte
// mercante, item anomalie/Orion) resi idonei agli sconti item e "item platino" a
// prescindere da categoria/tier — usato sia per l'idoneità sia per il fattore
// di sconto, così le due funzioni restano coerenti. Gli item Orion seguono i
// gemelli spedizione (stessi prezzi): ipotesi finché un evento non la smentisce.
const DISCOUNTABLE_NEW_ITEM = (itemKey) =>
    itemKey.startsWith('res_amp_') ||
    itemKey.startsWith('exp_res_amp_') ||
    itemKey === 'exp_computer' ||
    itemKey.startsWith('orion_') ||
    itemKey.startsWith('scrap_offer_');

// Evento Item Platino: lo sconto è scalare per tier — platino 20%, oro 15%,
// argento 10%; il bronzo non è scontato. Gli item senza tier (pacchetti
// risorse, classi, staff, nuovi item) prendono lo sconto pieno del 20%.
const PLATINUM_EVENT_TIER_FACTOR = { platinum: 0.80, gold: 0.85, silver: 0.90 };
const PLATINUM_EVENT_TIERED_ITEMS = [
    'booster_metal', 'booster_crystal', 'booster_deut', 'booster_energy',
    'fields_planet', 'fields_moon', 'moons',
    'slot_fleet', 'slot_expedition',
];
export const getPlatinumEventFactor = (itemKey, tier) => {
    if (DISCOUNTABLE_NEW_ITEM(itemKey)) return 0.8;
    if (String(itemKey).startsWith('res_package_')) return 0.8;
    if (String(itemKey).startsWith('class_') || (String(itemKey).startsWith('staff_') && itemKey !== 'staff_command')) return 0.8;
    if (tier === 'platinum' || PLATINUM_EVENT_TIERED_ITEMS.includes(itemKey)) {
        return PLATINUM_EVENT_TIER_FACTOR[tier] ?? 1;
    }
    return 1;
};

// Eventi a percentuale variabile: un id per percentuale ('discount_10',
// 'cashback_25'…). Gli id storici senza percentuale restano validi.
export const ITEM_DISCOUNT_PCTS = [10, 15, 20];
export const CASHBACK_PCTS = [15, 20, 25, 30];
const LEGACY_EVENT_IDS = { discount: 'discount_15', cashback: 'cashback_20' };
export const normalizeEventId = (eventId) => LEGACY_EVENT_IDS[eventId] || eventId || 'none';

// 'discount_15' → { group: 'discount', pct: 15 }; null per gli eventi fissi.
export const parseEventPct = (eventId) => {
    const m = /^(discount|cashback)_(\d+)$/.exec(normalizeEventId(eventId));
    return m ? { group: m[1], pct: parseInt(m[2]) } : null;
};
export const itemDiscountPct = (eventId) => {
    const p = parseEventPct(eventId);
    return p?.group === 'discount' ? p.pct : 0;
};
export const cashbackRate = (eventId) => {
    const p = parseEventPct(eventId);
    return p?.group === 'cashback' ? p.pct / 100 : 0;
};

// Idoneità allo sconto item: tutto tranne ufficiali, in-game, costruzioni e
// spedizioni, più i nuovi item.
export const isItemDiscountEligible = (itemKey) => {
    if (DISCOUNTABLE_NEW_ITEM(itemKey)) return true;
    const item = SHOP_ITEMS.items[itemKey];
    return !!item && !['officers_only', 'ingame', 'construction', 'expedition'].includes(item.cat);
};

export const getEventDiscountFactor = (itemKey, tier, dur, eventId) => {
    const itemPct = itemDiscountPct(eventId);
    if (itemPct) return isItemDiscountEligible(itemKey) ? 1 - itemPct / 100 : 1;
    if (eventId === 'boosters' && String(itemKey).includes('booster')) {
        if (dur === '7d')  return 0.9;
        if (dur === '30d') return 0.85;
        if (dur === '90d') return 0.8;
    }
    if (eventId === 'resources'  && String(itemKey).includes('res_package')) return 0.7;
    if (eventId === 'classes'    && (String(itemKey).includes('class_') || (String(itemKey).includes('staff_') && itemKey !== 'staff_command'))) return 0.8;
    if (eventId === 'platinum') return getPlatinumEventFactor(itemKey, tier);
    if (eventId === 'merchant'   && itemKey === 'ingame_merchant') return 2000 / 3500;
    if (eventId === 'relocate'   && itemKey === 'ingame_relocate') return 0.5;
    if (eventId === 'slots'      && (itemKey === 'slot_fleet' || itemKey === 'slot_expedition')) return 0.7;
    if (eventId === 'expedition' && String(itemKey).includes('exp_delay_')) return 0.8;
    return 1;
};

// Miglior sconto di prezzo tra gli eventi dello Shop: 30% sui pacchetti risorse
// (evento dedicato), al massimo 20% sugli item. Il cashback non è uno sconto:
// si paga il prezzo pieno e una quota delle MO torna qualche giorno dopo.
const PRICE_EVENT_IDS = [...ITEM_DISCOUNT_PCTS.map(p => `discount_${p}`), 'platinum', 'boosters', 'resources'];
export const getBestDiscountFactor = (itemKey, tier, dur) =>
    Math.min(...PRICE_EVENT_IDS.map(e => getEventDiscountFactor(itemKey, tier, dur, e)));

// Etichetta di un evento: per quelli a percentuale "Sconto Item (10%)".
export const eventLabel = (t, eventId) => {
    const p = parseEventPct(eventId);
    return p ? `${t(`shop_event_${p.group}`)} (${p.pct}%)` : t(`shop_event_${eventId}`);
};
