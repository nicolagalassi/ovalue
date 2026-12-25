// Bonus evento MO: elenco, MO di ogni taglio e spesa in € uguali in tutti gli strumenti.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { DM_EVENT_BONUSES, DM_PACKAGES, dmPackageAmount, planDmPurchase } from '../src/data/ogame_db.js';
import { computeEuroCost } from '../src/composables/useStrategy.js';

// Valori attesi scritti qui a parte: tagli dello Shop e conti con numeri interi
const SHOP = { 200: 5100000, 100: 2525000, 50: 1140000, 25: 480000, 10: 150000, 5: 60000 };
const BONUSES = [0, 30, 40, 50, 60, 70, 100, 110, 130, 140, 150];
const exact = (eur, pay, bonus) => Number(BigInt(SHOP[eur] + (pay ? eur * 1000 : 0)) * BigInt(100 + bonus) / 100n);

// Il calcolo com'era in Pack Exchange e nel Planner prima dell'unificazione
const before = (target, pay, bonus) => {
    const packs = Object.keys(SHOP).map(Number).sort((a, b) => b - a)
        .map(cost => ({ cost, amount: exact(cost, pay, bonus) }));
    const best = (left, list) => {
        if (left <= 0) return { totalCost: 0, packList: [] };
        const p = list[0], a = Math.ceil(left / p.amount), b = Math.floor(left / p.amount);
        if (list.length === 1) return { totalCost: a * p.cost, packList: [{ count: a, pack: p }] };
        const sub = best(left - b * p.amount, list.slice(1)), cost = b * p.cost + sub.totalCost;
        if (a * p.cost <= cost) return { totalCost: a * p.cost, packList: [{ count: a, pack: p }] };
        return { totalCost: cost, packList: b > 0 ? [...sub.packList, { count: b, pack: p }] : sub.packList };
    };
    const r = best(target, packs);
    r.packList.sort((a, b) => b.pack.cost - a.pack.cost);
    return r;
};

describe('bonus evento MO', () => {
    it('elenco completo, in ordine', () => expect(DM_EVENT_BONUSES).toEqual(BONUSES));

    it('MO di ogni taglio: tutte le 132 combinazioni', () => {
        let n = 0;
        for (const bonus of BONUSES) for (const pay of [true, false]) for (const pkg of DM_PACKAGES) {
            expect(dmPackageAmount(pkg, { paymentBonus: pay, eventBonus: bonus }), `+${bonus}% ${pkg.cost}€ pagamento ${pay}`)
                .toBe(exact(pkg.cost, pay, bonus));
            n++;
        }
        expect(n).toBe(132);
    });

    it('spesa e tagli identici a prima, e uguali fra Pack Exchange e Planner', () => {
        for (const bonus of BONUSES) for (const pay of [true, false]) for (const discount of [0, 20, 30]) for (let packs = 1; packs <= 400; packs += 7) {
            const mo = packs * (60000 * (1 - discount / 100));
            const { totalCost, packList } = planDmPurchase(mo, { paymentBonus: pay, eventBonus: bonus });
            expect({ totalCost, packList }).toEqual(before(mo, pay, bonus));
            const planner = computeEuroCost(packs, { shopDiscount: discount, moBonus: bonus, paymentBonus: pay });
            expect(planner).toEqual({ totalMO: mo, totalEuro: totalCost, packList });
            expect(packList.reduce((s, x) => s + x.count * x.pack.amount, 0)).toBeGreaterThanOrEqual(mo);
        }
    });

    it('tagli e percentuali scritti solo in ogame_db.js', () => {
        const root = new URL('../src', import.meta.url).pathname;
        const files = readdirSync(root, { recursive: true }).filter(f => /\.(vue|js)$/.test(f) && !f.endsWith('ogame_db.js'));
        const read = (f) => readFileSync(join(root, f), 'utf8');
        expect(files.filter(f => /\b(5100000|2525000|1140000)\b|\[\s*0,\s*30,\s*40,\s*50/.test(read(f)))).toEqual([]);
        expect(files.filter(f => read(f).includes('in DM_EVENT_BONUSES')).sort())
            .toEqual(['views/PackCalc.vue', 'views/ShoppingList.vue', 'views/StrategyView.vue']);
    });
});
