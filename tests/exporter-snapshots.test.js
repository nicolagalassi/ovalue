// Foto ridotte dei dati exporter per la diagnostica (syncDiagnostics.js):
// ultime 2 per server, deduplicate per contenuto, incluse nel report.
import { describe, it, expect, beforeEach } from 'vitest';
import { loadFixture, profileFromFixture } from './helpers';

const store = new Map();
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
};

const { useSyncDiagnostics, generateDiagnosticReport } = await import('../src/composables/syncDiagnostics');
const { recordExporterSnapshot } = useSyncDiagnostics();

const SRV = 's1-it.ogame.gameforge.com';
let n = 0;
const fresh = () => {
    // server diverso per test: lo stato del modulo è condiviso
    const srv = `s${++n}-it.ogame.gameforge.com`;
    const { raw, production } = profileFromFixture('nembus');
    return { srv, raw, production };
};
const report = (srv) => generateDiagnosticReport({
    profiles: [{ id: 'p1', name: 'Test', syncServer: srv, autoSync: true }],
    activeProfileId: 'p1'
});

describe('foto exporter nella diagnostica', () => {
    beforeEach(() => store.clear());

    it('la stessa foto rimandata non spinge fuori la precedente', () => {
        const { srv, raw, production } = fresh();
        recordExporterSnapshot(srv, { ...raw, _savedAt: 1 }, production);       // es. pagina Impero
        const changed = JSON.parse(JSON.stringify(raw));
        changed.planets[0].item = 0;                                            // es. ↻ Aggiorna Dati
        for (let i = 0; i < 5; i++) recordExporterSnapshot(srv, { ...changed, _savedAt: 10 + i }, production);
        const list = JSON.parse(localStorage.getItem('ovalue_exporter_snapshots'))[srv];
        expect(list.length).toBe(2);
        expect(list[0].count).toBe(5);
        expect(list[0].planets[0].item).toBe(0);
        expect(list[1].planets[0].item).toBe(raw.planets[0].item);
    });

    it('ne tiene al massimo 2 per server', () => {
        const { srv, raw, production } = fresh();
        for (let i = 0; i < 4; i++) {
            const r = JSON.parse(JSON.stringify(raw));
            r.planets[0].metal = 40 + i;
            recordExporterSnapshot(srv, r, production);
        }
        const list = JSON.parse(localStorage.getItem('ovalue_exporter_snapshots'))[srv];
        expect(list.map(s => s.planets[0].metal)).toEqual([43, 42]);
    });

    it('il report mette OValue accanto a OGame e non contiene nomi né coordinate', () => {
        const { srv, raw, production } = fresh();
        const id = raw.planets[0].id;
        const r = {
            ...raw, playerName: 'Giocatore', _exporterVersion: '4.8.0',
            realMetal: { [id]: 100000 },
            buffNames: { [id]: [{ name: 'Amplificatore di metallo Oro', uuid: 'abc123' }] },
            empireDomCheck: { at: 1, planets: { [id]: { item: { accountInfo: 0, empire: 30 } } } },
            planetsFrom: { via: 'refresh', source: 'api', at: 2 }
        };
        recordExporterSnapshot(srv, r, production);
        const txt = report(srv);
        expect(txt).toContain(`DATI EXPORTER: ${srv}`);
        expect(txt).toMatch(new RegExp(`#${id} p\\d+ .*→ [\\d.]+ vs 100\\.000 Δ`));
        expect(txt).toContain('Amplificatore di metallo Oro [abc123]');
        expect(txt).toContain('accountInfo≠Impero: item 0→30');
        expect(txt).toContain('refresh (api)');
        expect(txt).not.toContain('Giocatore');
        raw.planets.forEach(p => { if (p.name) expect(txt).not.toContain(p.name); });
    });

    it('report di un account reale: dimensione contenuta', () => {
        const { srv, raw, production } = fresh();
        recordExporterSnapshot(srv, raw, production);
        const r2 = JSON.parse(JSON.stringify(raw)); r2.planets[1].crawlers += 1;
        recordExporterSnapshot(srv, r2, production);
        const size = new TextEncoder().encode(report(srv)).length;
        console.log(`report con 2 foto, ${raw.planets.length} pianeti: ${size} byte`);
        expect(size).toBeLessThan(20000);
    });
});
