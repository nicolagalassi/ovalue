// Eventi shop a percentuale: sconto item 10/15/20% e cashback 15/20/25/30%.
import { describe, it, expect } from 'vitest';
import { SHOP_ITEMS } from '../src/data/ogame_db';
import { getEventDiscountFactor, getBestDiscountFactor, cashbackRate, normalizeEventId, eventLabel, CASHBACK_PCTS } from '../src/data/shopDiscounts';

describe('eventi shop a percentuale', () => {
    it('sconto item: 10/15/20% sugli item idonei, niente sugli esclusi', () => {
        expect(getEventDiscountFactor('booster_metal', 'gold', '7d', 'discount_10')).toBeCloseTo(0.9, 10);
        expect(getEventDiscountFactor('booster_metal', 'gold', '7d', 'discount_15')).toBeCloseTo(0.85, 10);
        expect(getEventDiscountFactor('res_amp_20', 'none', '30d', 'discount_20')).toBeCloseTo(0.8, 10);
        expect(getEventDiscountFactor('ingame_relocate', 'none', 'base', 'discount_20')).toBe(1);
    });

    it('gli id salvati prima restano validi', () => {
        expect(normalizeEventId('discount')).toBe('discount_15');
        expect(normalizeEventId('cashback')).toBe('cashback_20');
        expect(getEventDiscountFactor('booster_metal', 'gold', '7d', 'discount')).toBeCloseTo(0.85, 10);
        expect(cashbackRate('cashback')).toBe(0.2);
    });

    it('cashback 15/20/25/30% e nessuno sugli altri eventi', () => {
        expect(cashbackRate('cashback_15')).toBe(0.15);
        expect(cashbackRate('cashback_25')).toBe(0.25);
        expect(cashbackRate('cashback_30')).toBe(0.3);
        expect(CASHBACK_PCTS).toEqual([15, 20, 25, 30]);
        expect(cashbackRate('discount_20')).toBe(0);
        expect(cashbackRate('none')).toBe(0);
    });

    it('miglior sconto: 30% sui pacchetti, 20% sugli item', () => {
        expect(getBestDiscountFactor('res_package_metal', 'none', 'base')).toBe(0.7);
        for (const tier of ['bronze', 'silver', 'gold', 'platinum']) {
            expect(getBestDiscountFactor('booster_metal', tier, '7d')).toBe(0.8);
        }
        expect(getBestDiscountFactor('res_amp_20', 'none', '30d')).toBe(0.8);
    });

    it('cashback esatto su ogni prezzo dello Shop, senza MO perse nei decimali', () => {
        const prices = Object.values(SHOP_ITEMS.items).flatMap(i => Object.values(i.costs || {}).flatMap(c => Object.values(c))).filter(Number.isInteger);
        expect(prices.length).toBeGreaterThan(100);
        for (const pct of CASHBACK_PCTS) for (const mo of prices) {
            expect(Math.floor(mo * cashbackRate(`cashback_${pct}`)), `${mo} al ${pct}%`).toBe(Number(BigInt(mo) * BigInt(pct) / 100n));
        }
    });

    it('con il cashback il prezzo resta pieno', () => {
        expect(getEventDiscountFactor('res_package_metal', 'none', 'base', 'cashback_25')).toBe(1);
        expect(getEventDiscountFactor('booster_metal', 'gold', '7d', 'cashback_25')).toBe(1);
    });

    it('etichetta con la percentuale', () => {
        const t = k => ({ shop_event_cashback: 'Cashback', shop_event_platinum: 'Platino' })[k] || k;
        expect(eventLabel(t, 'cashback_25')).toBe('Cashback (25%)');
        expect(eventLabel(t, 'platinum')).toBe('Platino');
    });
});

// Item anomalie/Orion: stesse regole dei gemelli spedizione (exp_res_amp_*, exp_computer).
describe('item anomalie e Orion', () => {
    it('presi dallo Shop con durate 7d/30d/90d', async () => {
        const { SHOP_ITEMS } = await import('../src/data/ogame_db');
        const orion = Object.entries(SHOP_ITEMS.items).filter(([, v]) => v.cat === 'orion');
        expect(orion).toHaveLength(16);
        for (const [, v] of orion) expect(Object.keys(v.costs.none)).toEqual(['7d', '30d', '90d']);
        expect(SHOP_ITEMS.items.orion_res_amp_10.costs).toEqual(SHOP_ITEMS.items.exp_res_amp_10.costs);
        expect(SHOP_ITEMS.items.orion_computer.costs).toEqual(SHOP_ITEMS.items.exp_computer.costs);
    });

    it('sconto item e Item Platino come gli item spedizione, nessun effetto evento Booster', () => {
        for (const k of ['orion_res_amp_40', 'orion_ship_amp_10', 'orion_computer', 'orion_lithium']) {
            expect(getEventDiscountFactor(k, 'none', '30d', 'discount_20')).toBeCloseTo(0.8, 10);
            expect(getEventDiscountFactor(k, 'none', '30d', 'platinum')).toBeCloseTo(0.8, 10);
            expect(getEventDiscountFactor(k, 'none', '90d', 'boosters')).toBe(1);
        }
    });
});
