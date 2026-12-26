// Il pannello dell'exporter 5: cosa mostra in ogni stato, a cosa punta, cosa non tocca.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { Window } from 'happy-dom';
import { calcPlanetMetalProduction, calcLFResearchBonus } from '../src/composables/productionFormulas';
import { applyExportToProduction } from '../src/composables/exporterImport';
import { loadFixture, userscriptPath } from './helpers';

const src = readFileSync(userscriptPath, 'utf8');
const HOST = 's1-it.ogame.gameforge.com', KEY = `ovalue_data_${HOST}`;
let gm, calls, styles, windows;
beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-26T10:00:00Z') });
    gm = new Map(); calls = []; styles = []; windows = [];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
    vi.useRealTimers(); vi.restoreAllMocks();
    await Promise.all(windows.map(w => w.happyDOM.close()));
});

const sidebar = (planets) => planets.map(p => `<div class="smallplanet"><a class="planetlink" href="/game/index.php?page=ingame&component=overview&cp=${p.id}">
    <span class="planet-name">${p.name}</span><span class="planet-koords">[${p.coords || `1:${p.id % 400}:${p.pos}`}]</span></a></div>`).join('');
const open = async (planets, type = 'planet') => {
    const window = new Window({ url: `https://${HOST}/game/index.php?page=ingame&component=messages` }); windows.push(window);
    window.document.write(`<html><head><meta name="ogame-player-name" content="Tizio"><meta name="ogame-planet-id" content="1"><meta name="ogame-planet-type" content="${type}">
        <meta name="ogame-universe-name" content="Uni"><meta name="ogame-universe-speed" content="8"></head><body><ul id="menuTable"></ul><div id="planetList">${sidebar(planets)}</div></body></html>`);
    const env = {
        window, document: window.document, location: window.location, localStorage: window.localStorage, CustomEvent: window.CustomEvent,
        DOMParser: window.DOMParser, navigator: window.navigator, alert: () => {}, confirm: () => true,
        fetch: async (u) => { calls.push(String(u)); throw new Error('offline'); },
        GM_getValue: (k, def) => (gm.has(k) ? structuredClone(gm.get(k)) : def), GM_setValue: (k, v) => gm.set(k, structuredClone(v)),
        GM_deleteValue: (k) => gm.delete(k), GM_setClipboard: () => {}, GM_addStyle: (css) => styles.push(css), GM_addValueChangeListener: () => {}
    };
    new Function(...Object.keys(env), src)(...Object.values(env));
    await vi.advanceTimersByTimeAsync(3000);
    return (sel) => window.document.querySelector(sel);
};
const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();

// Account reale con la produzione che OGame darebbe, meno un eventuale guasto per pianeta
const account = (change = (real) => real) => {
    const d = loadFixture('nembus');
    const { planets, settings } = applyExportToProduction({ settings: {}, planets: [] }, structuredClone(d));
    const lf = calcLFResearchBonus(planets, settings);
    d.realMetal = {}; d.realAt = Date.now(); d.empire_api = true; d.empire_collected = true;
    d.planets.forEach((p, i) => { d.realMetal[p.id] = change(calcPlanetMetalProduction(planets[i], settings, lf), i); });
    return d;
};

describe('pannello exporter: stati', () => {
    it('nessun dato: dice da dove cominciare e nient\'altro', async () => {
        const $ = await open([{ id: 1, name: 'Alfa', pos: 8 }]);
        expect(text($('.ov_state'))).toBe('Nessun dato letto');
        expect($('#ov_hero a').getAttribute('href')).toContain('component=overview');
        expect($('#ov_sim_box').hidden && $('#ov_detail').hidden && $('#ov_issues').hidden).toBe(true);
    });

    it('tutto coincide: nessun problema e nessuna lettura richiesta', async () => {
        const d = account((c) => c.total); gm.set(KEY, d);
        const $ = await open(d.planets);
        expect(text($('.ov_state'))).toBe('✓ Coincide con OGame');
        expect($('#ov_issues').innerHTML + $('#ov_missing').innerHTML).toBe('');
        expect($('#ov_status_dot').className).toBe('ov_dot_ok');
        expect(calls.filter(u => !u.includes('serverData'))).toEqual([]);
    });

    it('energia insufficiente: pianeta, metallo perso e link alla sua pagina', async () => {
        const d = account((c, i) => i === 2 ? c.natProd + (c.total - c.natProd) * 0.63 : c.total);
        const id = d.planets[2].id;
        d.pageCheck = { [id]: { energyPct: 63, minePct: 100, pageAt: Date.now() } };
        gm.set(KEY, d);
        const $ = await open(d.planets);
        expect(text($('.ov_state'))).toBe('1 cosa da sistemare');
        const li = $('#ov_issues li');
        expect(text(li)).toContain(d.planets[2].name.trim());
        expect(text(li)).toContain('letta dal gioco');
        expect(text(li)).toContain('Energia insufficiente: resa delle miniere 63%');
        expect(li.querySelector('a').getAttribute('href')).toBe(`?page=ingame&component=resourcesettings&cp=${id}`);
        expect(text($('.ov_diff'))).toBe(`Differenza${text(li.querySelector('.ov_amount'))} metallo al giorno`);
    });

    it('conversione in litio: ricorda di toglierla prima dei pacchetti', async () => {
        const d = account((c) => c.total - Math.floor(15.36 * 30 * 1.1 ** 30 * loadFixture('nembus').universeSpeed) * 3);
        d.scannerLevels = Object.fromEntries(d.planets.map(p => [p.id, 30]));
        d.pageCheck = { [d.planets[0].id]: { minePct: 100, energyPct: 100, lithiumMetal: Math.floor(15.36 * 30 * 1.1 ** 30 * d.universeSpeed) * 3, pageAt: Date.now() } };
        gm.set(KEY, d);
        const $ = await open(d.planets);
        expect(text($('.ov_state'))).toContain('parte del metallo diventa litio');
        expect(text($('#ov_issues'))).toContain('prima di aprire i pacchetti');
    });

    it('dati vecchi e colonia nuova: cosa manca e perché', async () => {
        const d = account((c) => c.total); d.realAt -= 25 * 3600000; gm.set(KEY, d);
        const $ = await open([...d.planets, { id: 999999, name: 'Nuova', pos: d.planets[0].pos, coords: '9:499:8' }]);
        expect(text($('.ov_state'))).toBe('2 cose da sistemare');
        expect(text($('#ov_missing'))).toContain('Nuova');
        expect(text($('#ov_missing'))).toContain('Dati di oltre un giorno fa');
    });

    it('server senza produzione reale: solo la stima, e chiede solo ciò che serve', async () => {
        const d = loadFixture('nembus'); delete d.realMetal; d.empire_collected = true; d.playerClass = 'general'; d.alliance_collected = false; gm.set(KEY, d);
        const $ = await open(d.planets);
        expect(text($('#ov_hero'))).toContain('non comunica la produzione reale');
        expect(text($('#ov_missing'))).toContain('Classe alleanza');
        expect(text($('#ov_missing'))).not.toContain('Sovraccarico');   // non è Collezionista
    });

    it('dati della 4.8 e 4.9 (senza i campi nuovi): nessun errore', async () => {
        for (const name of ['veritate', 'nembus', 'amico']) {
            const d = loadFixture(name); d.empire_collected = true; gm.set(KEY, d);
            const $ = await open(d.planets);
            expect($('#ov_hero dd').textContent).toMatch(/^[\d.]+$/);
        }
    });

    it('la luna attiva non diventa il pianeta su cui leggere', async () => {
        const d = account((c) => c.total * 0.93); gm.set(KEY, d);
        const $ = await open(d.planets, 'moon');
        expect($('#ov_issues a').getAttribute('href')).toContain(`cp=${d.planets[0].id}`);
    });
});

describe('pannello exporter: comandi e regole', () => {
    it('simulatore, apertura, Esc e riquadri ricordati', async () => {
        const d = account((c) => c.total); gm.set(KEY, d);
        const $ = await open(d.planets);
        $('#ov_menu_btn').click();
        expect(gm.get('ovalue_panel_state')).toBe(true);
        const before = text($('#ov_sim'));
        $('#ov_sim [aria-pressed="false"]').click();
        expect(text($('#ov_sim'))).not.toBe(before);
        expect(text($('#ov_sim'))).toContain('simulato');
        const w = windows.at(-1);
        $('#ov_panel').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
        expect($('#ov_panel').classList.contains('ov_open')).toBe(false);
    });

    it('frecce per spostarlo, Home per rimetterlo a posto', async () => {
        const $ = await open([]);
        $('#ov_menu_btn').click();
        const key = (k) => $('#ov_move').dispatchEvent(new (windows.at(-1).KeyboardEvent)('keydown', { key: k }));
        key('ArrowRight'); key('ArrowDown');
        expect(gm.get('ovalue_panel_pos')).toEqual({ left: 20, top: 20 });
        key('Home');
        expect(gm.has('ovalue_panel_pos')).toBe(false);
    });

    it('donazione: un link facoltativo in nuova scheda (AGENTS.md §1.8)', async () => {
        const a = (await open([]))('#ov_kofi');
        expect([a.href, a.target, a.rel]).toEqual(['https://ko-fi.com/galax95', '_blank', 'noopener noreferrer']);
        expect(src.match(/ko-fi\.com/g)).toHaveLength(1);
    });

    it('ogni regola CSS parte da un elemento dello script', async () => {
        await open([]);
        const css = styles.join('').replace(/@media[^{]+\{/g, '');
        const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap(m => m[1].split(',')).map(s => s.trim()).filter(Boolean);
        expect(selectors.length).toBeGreaterThan(80);
        expect(selectors.filter(s => !/^#ov_(panel|icon_btn|status_dot)\b/.test(s))).toEqual([]);
    });

    it('nessuna risorsa remota e nessuna chiamata nuova', () => {
        const code = src.slice(src.indexOf('// ── STATO'));
        expect(code.match(/fetch\(/g)).toHaveLength(3);   // serverData, empire, accountInfo: come nella 4.9.1
        expect(code).not.toMatch(/XMLHttpRequest\(|setInterval|GM_xmlhttpRequest|@require|@resource|url\(|(src|srcset)="https?:/);
    });

    it('peso: al massimo 180 KiB, senza minificare', () => {
        expect(Buffer.byteLength(src)).toBeLessThanOrEqual(180 * 1024);
    });
});
