// Avvio dell'app con i dati dell'exporter: import all'apertura, sync live, profili salvati
// da versioni precedenti e dati illeggibili.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { loadFixture } from './helpers';

const SRV = 's1-it.ogame.gameforge.com';
const PROFILES = 'ovalue_global_profiles', PENDING = 'ovalue_exporter_pending';
let store, win;

const start = async (initial = {}) => {
    vi.resetModules();
    store = new Map(Object.entries(initial));
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
    };
    win = globalThis.window = new EventTarget();
    // come src/main.js
    const m = await import('../src/composables/useProfiles');
    if (m.hasPendingImport()) await m.loadImporter();
    const api = m.useProfiles();
    api.loadProfiles();
    return api;
};
const pending = () => JSON.stringify({ [SRV]: { ...loadFixture('amico'), _exporterVersion: '4.8.0' } });

describe('avvio dei profili', () => {
    beforeEach(() => { globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } }; });

    it('dati dell\'exporter 4.8.0 in attesa: profilo creato subito e coda svuotata', async () => {
        const api = await start({ [PENDING]: pending() });
        expect(api.activeProfile.value.syncServer).toBe(SRV);
        expect(api.activeProfile.value.production.planets.length).toBeGreaterThan(0);
        expect(api.activeProfile.value.production.daily).toBeGreaterThan(0);
        expect(store.has(PENDING)).toBe(false);
    });

    it('sync live con i dati solo nell\'evento (memoria del sito piena)', async () => {
        const api = await start();
        win.dispatchEvent(new CustomEvent('ovalue-exporter-sync', { detail: JSON.parse(pending()) }));
        await vi.waitFor(() => expect(api.activeProfile.value.syncServer).toBe(SRV));
    });

    it('profilo salvato da una versione vecchia: resta e riceve i campi mancanti', async () => {
        const old = [{ id: 'p1', name: 'Vecchio', production: { settings: { ecoSpeed: 5 }, planets: [{ metal: 30 }] }, expirations: {} }];
        const api = await start({ [PROFILES]: JSON.stringify(old), ovalue_global_active_id: 'p1' });
        expect(api.activeProfile.value.name).toBe('Vecchio');
        expect(api.activeProfile.value.production.planets).toEqual([{ metal: 30 }]);
        expect(api.activeProfile.value.packExchange.settings.rateMet).toBe(3);
    });

    it('profili illeggibili: l\'app parte e i dati originali sono conservati', async () => {
        const api = await start({ [PROFILES]: '[{"id":' });
        expect(api.profiles.value).toHaveLength(1);
        expect(store.get('ovalue_global_profiles_corrupt')).toBe('[{"id":');
    });
});
