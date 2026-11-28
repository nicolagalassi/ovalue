// Eventi shop a percentuale: sconto item 10/15/20% e cashback 15/20/25%.
import { describe, it, expect } from 'vitest';
import { getEventDiscountFactor, cashbackRate, normalizeEventId, eventLabel } from '../src/data/shopDiscounts';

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

    it('cashback 15/20/25% e nessuno sugli altri eventi', () => {
        expect(cashbackRate('cashback_15')).toBe(0.15);
        expect(cashbackRate('cashback_25')).toBe(0.25);
        expect(cashbackRate('discount_20')).toBe(0);
        expect(cashbackRate('none')).toBe(0);
    });

    it('etichetta con la percentuale', () => {
        const t = k => ({ shop_event_cashback: 'Cashback', shop_event_platinum: 'Platino' })[k] || k;
        expect(eventLabel(t, 'cashback_25')).toBe('Cashback (25%)');
        expect(eventLabel(t, 'platinum')).toBe('Platino');
    });
});
