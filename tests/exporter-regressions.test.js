// Lo userscript INTERO, eseguito in una pagina di OGame (o di ovalue.net) finta.
// Ogni test blocca un difetto già corretto: la versione tra parentesi è quella della correzione.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { Window } from 'happy-dom';
import { userscriptPath } from './helpers';

const src = readFileSync(userscriptPath, 'utf8');
const HOST = 's1-it.ogame.gameforge.com';
const KEY = `ovalue_data_${HOST}`;
const URL_OF = (component) => `https://${HOST}/game/index.php?page=ingame&component=${component}`;

let gm, calls, windows;
beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-23T10:00:00Z') });
    gm = new Map(); calls = []; windows = [];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
    vi.useRealTimers(); vi.restoreAllMocks();
    await Promise.all(windows.map(w => w.happyDOM.close()));
});

const planetHtml = (id, name, pos) => `<div class="smallplanet"><a class="planetlink" href="/game/index.php?page=ingame&component=overview&cp=${id}">
    <span class="planet-name">${name}</span><span class="planet-koords">[1:100:${pos}]</span></a></div>`;
const gamePage = ({ player = 'Tizio', speed = 8, planets = planetHtml(11, 'Alfa', 8) } = {}) => `
    <head><meta name="ogame-player-name" content="${player}"><meta name="ogame-universe-name" content="Uni">
    <meta name="ogame-universe-speed" content="${speed}"><meta name="ogame-planet-id" content="11"></head>
    <body><ul id="menuTable"></ul><div id="planetList">${planets}</div></body>`;

const accountInfo = ({ buffs = [] } = {}) => ({
    playerName: 'Tizio', characterClassId: 1, allianceClassId: 2, researches: { 122: 12 },
    species: { values: { 702: { level: 20 } } }, officers: { geologist: true },
    planets: { 11: { id: 11, galaxy: 1, system: 100, position: 8, selectedSpeciesId: 702, buffs,
        buildings: { 1: 40, 2: 33, 3: 31 }, ships: { 217: 200 }, defenses: {}, speciesBuildings: { 12106: 9 },
        speciesResearches: { 12201: 4 }, selectedSpeciesTechnologyIds: [12201], production: { metal: 123456 } } }
});
const json = (body) => async () => ({ ok: true, status: 200, json: async () => body, text: async () => '<serverData><name>Uni</name><speed>1</speed></serverData>' });

// Carica una pagina ed esegue lo script; `gm` (memoria di Tampermonkey) resta tra una pagina e l'altra.
const open = async (url, html, reply = json(accountInfo()), extra = {}) => {
    const window = new Window({ url }); windows.push(window);
    window.document.write(`<html>${html}</html>`);
    const env = {
        window, document: window.document, location: window.location, localStorage: window.localStorage,
        CustomEvent: window.CustomEvent, DOMParser: window.DOMParser, navigator: window.navigator,
        alert: () => {}, confirm: () => true,
        fetch: async (u) => { calls.push(String(u)); return reply(u); },
        GM_getValue: (k, def) => (gm.has(k) ? structuredClone(gm.get(k)) : def),
        GM_setValue: (k, v) => gm.set(k, structuredClone(v)), GM_deleteValue: (k) => gm.delete(k),
        GM_setClipboard: () => {}, GM_addStyle: () => {}, GM_addValueChangeListener: () => {},
        GM_info: { script: { version: 'test' } }, ...extra
    };
    new Function(...Object.keys(env), src)(...Object.values(env));
    await vi.advanceTimersByTimeAsync(3000);
    return window;
};
const apiCalls = () => calls.filter(u => u.includes('accountInfo') || u.includes('component=empire'));

describe('exporter nel gioco', () => {
    it('Panoramica: una sola chiamata, dati completi salvati e pannello disegnato', async () => {
        const w = await open(URL_OF('overview'), gamePage());
        expect(apiCalls()).toHaveLength(1);
        const d = gm.get(KEY);
        expect(d.planets[0]).toMatchObject({ id: 11, pos: 8, metal: 40, crystal: 33, deuterium: 31, crawlers: 200, magma: 9, lifeform: 'Rocktal' });
        expect(d.settings.plasma).toBe(12);
        expect(d.playerClass).toBe('collector');
        expect(d.planetResearches).toEqual({ 11: { 2101: 4 } });
        expect(w.document.querySelector('#ov_hero .ov_hero_nick').textContent).toBe('Tizio');
    });

    it('nessun timer periodico né chiamate da fermo (AGENTS.md §1.3)', async () => {
        const every = vi.spyOn(globalThis, 'setInterval');
        await open(URL_OF('overview'), gamePage());
        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(every).not.toHaveBeenCalled();
        expect(apiCalls()).toHaveLength(1);
    });

    it('al massimo una chiamata ogni 3 minuti tra una pagina e l\'altra (4.7.2)', async () => {
        await open(URL_OF('overview'), gamePage());
        await open(URL_OF('overview'), gamePage());
        expect(apiCalls()).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
        await open(URL_OF('overview'), gamePage());
        expect(apiCalls()).toHaveLength(2);
    });

    it('il limite vale anche dopo una risposta di errore, e i dati restano (4.7.2)', async () => {
        await open(URL_OF('overview'), gamePage());
        await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
        calls = [];
        const ko = async () => ({ ok: false, status: 503 });
        await open(URL_OF('overview'), gamePage(), ko);
        const n = apiCalls().length;
        await open(URL_OF('overview'), gamePage(), ko);
        expect(apiCalls()).toHaveLength(n);
        expect(gm.get(KEY).planets[0].metal).toBe(40);
    });

    it('un amplificatore scaduto torna a 0 (4.5.3)', async () => {
        await open(URL_OF('overview'), gamePage(), json(accountInfo({ buffs: [{ name: 'Metal Booster Gold (30%)' }] })));
        expect(gm.get(KEY).planets[0].item).toBe(30);
        await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
        await open(URL_OF('overview'), gamePage(), json(accountInfo()));
        expect(gm.get(KEY).planets[0].item).toBe(0);
    });

    it('nomi con HTML mostrati come testo (4.8.1)', async () => {
        const evil = '&lt;img src=x class=evil&gt;';
        const w = await open(URL_OF('overview'), gamePage({ player: evil, planets: planetHtml(11, evil, 8) + planetHtml(12, evil, 9) }));
        const panel = w.document.querySelector('#ov_hero').parentElement;
        expect(panel.querySelector('.evil')).toBeNull();
        expect(panel.textContent).toContain('<img src=x class=evil>');
    });

    it('universo a velocità 1: serverData.xml letto una volta sola (4.8.1)', async () => {
        await open(URL_OF('overview'), gamePage({ speed: 1 }));
        await open(URL_OF('overview'), gamePage({ speed: 1 }));
        expect(calls.filter(u => u.includes('serverData'))).toHaveLength(1);
    });

    it('elenco universi rovinato: riparte invece di bloccarsi (4.8.1)', async () => {
        gm.set('ovalue_servers', 'x');
        await open(URL_OF('overview'), gamePage());
        expect(gm.get('ovalue_servers')).toEqual([HOST]);
    });

    it('il pulsante Aggiorna torna attivo anche se la rete non risponde (4.8.1)', async () => {
        const w = await open(URL_OF('overview'), gamePage(), async () => { throw new Error('offline'); });
        const btn = w.document.getElementById('ov_refresh');
        btn.click();
        await vi.advanceTimersByTimeAsync(100);
        expect(btn.disabled).toBe(false);
    });
});

describe('exporter su ovalue.net', () => {
    const page = '<body></body>';
    const seed = () => { gm.set('ovalue_servers', [HOST]); gm.set(KEY, { planets: [{ id: 11 }], planetLifeforms: { 11: 'Mechas' } }); };

    it('consegna i dati con la specie di ogni pianeta', async () => {
        seed();
        const w = await open('https://ovalue.net/', page);
        const pending = JSON.parse(w.localStorage.getItem('ovalue_exporter_pending'));
        expect(pending[HOST].planets[0].lifeform).toBe('Mechas');
        expect(calls).toEqual([]);
    });

    it('memoria del sito piena: i dati arrivano comunque con l\'evento (4.8.1)', async () => {
        seed();
        let got = null;
        const full = { getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('QuotaExceededError'); } };
        const window = new Window({ url: 'https://ovalue.net/' }); windows.push(window);
        window.addEventListener('ovalue-exporter-sync', e => { got = e.detail; });
        await open('https://ovalue.net/', page, undefined, { window, localStorage: full });
        expect(got[HOST].planets).toHaveLength(1);
    });

    it('scheda già aperta: un salvataggio nel gioco aggiorna OValue, raggruppato (4.4.0)', async () => {
        seed();
        const listeners = {};
        const w = await open('https://ovalue.net/', page, undefined, { GM_addValueChangeListener: (k, fn) => { listeners[k] = fn; } });
        let n = 0; w.addEventListener('ovalue-exporter-sync', () => n++);
        listeners[KEY](KEY, 0, 0, true); listeners[KEY](KEY, 0, 0, true); listeners[KEY](KEY, 0, 0, false);
        await vi.advanceTimersByTimeAsync(1000);
        expect(n).toBe(1);
    });
});
