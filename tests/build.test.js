// Controlli sulla build vera (in una cartella temporanea): peso, SEO, pagine e service worker.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'fs';
import { gzipSync } from 'zlib';
import { tmpdir } from 'os';
import { join } from 'path';

const root = new URL('..', import.meta.url).pathname;
const SITE = 'https://ovalue.net';
const PAGES = { index: '/', metal: '/metal', pack: '/pack', shopping: '/shopping', strategy: '/strategy', settings: '/settings' };
let out;
const file = (f) => readFileSync(join(out, f), 'utf8');
const attr = (html, re) => (html.match(re) || [])[1];

// Processo a parte, come `npm run build`: dentro Vitest i componenti Vue vengono compilati
// in modo diverso e il peso misurato non è quello pubblicato.
beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'ovalue-build-'));
    const { VITEST, ...env } = process.env;
    execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'],
        { cwd: root, env: { ...env, NODE_ENV: 'production' } });
}, 120000);
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('peso', () => {
    const kb = (n) => n / 1024;
    it('JS iniziale oltre a Vue, router e traduzione: massimo 14 KB gzip', () => {
        const js = [...file('shell.html').matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map(m => m[1]).filter(f => !/vendor/.test(f));
        expect(js.length).toBeGreaterThan(0);
        expect(kb(js.reduce((s, f) => s + gzipSync(file(f)).length, 0))).toBeLessThan(14);
    });
    it('file salvati per l\'uso offline: massimo 720 KiB, 240 compressi', () => {
        const urls = [...file('sw.js').matchAll(/url:\s*"([^"]+)"/g)].map(m => m[1]);
        expect(urls.length).toBeGreaterThan(20);
        expect(urls.filter(u => /Immagini/.test(u))).toEqual([]);
        expect(kb(urls.reduce((s, u) => s + statSync(join(out, u)).size, 0))).toBeLessThan(720);
        expect(kb(urls.reduce((s, u) => s + gzipSync(readFileSync(join(out, u))).length, 0))).toBeLessThan(240);
    });
    it('nessuna immagine degli oggetti oltre 15 KB', () => {
        const dir = join(out, 'Immagini Ogame');
        expect(readdirSync(dir).filter(f => statSync(join(dir, f)).size > 15 * 1024)).toEqual([]);
    });
    it('nessuno script esterno nell\'HTML', () => {
        for (const p of Object.keys(PAGES)) expect(file(`${p}.html`)).not.toMatch(/<script[^>]+src="https?:/);
    });
});

describe('SEO', () => {
    for (const [name, path] of Object.entries(PAGES)) {
        it(`${path}: titolo, descrizione, canonical, Open Graph e contenuto senza JavaScript`, () => {
            const html = file(`${name}.html`);
            const title = attr(html, /<title>([^<]+)<\/title>/), desc = attr(html, /<meta name="description" content="([^"]+)"/);
            expect(title.length).toBeGreaterThan(20); expect(title.length).toBeLessThanOrEqual(65);
            expect(desc.length).toBeGreaterThan(70); expect(desc.length).toBeLessThanOrEqual(165);
            expect(attr(html, /<link rel="canonical" href="([^"]+)"/)).toBe(SITE + path);
            expect(attr(html, /og:url" content="([^"]+)"/)).toBe(SITE + path);
            const img = attr(html, /og:image" content="([^"]+)"/);
            expect(existsSync(join(out, img.replace(SITE, '')))).toBe(true);
            expect(() => JSON.parse(attr(html, /<script type="application\/ld\+json">(.*?)<\/script>/))).not.toThrow();
            expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
            const text = html.slice(html.indexOf('<body')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
            expect(text.length).toBeGreaterThan(250);
            expect(html).not.toMatch(/noindex/);
        });
    }
    it('titoli e descrizioni diversi per ogni pagina', () => {
        const pick = (re) => Object.keys(PAGES).map(p => attr(file(`${p}.html`), re));
        expect(new Set(pick(/<title>([^<]+)/)).size).toBe(6);
        expect(new Set(pick(/name="description" content="([^"]+)"/)).size).toBe(6);
    });
    it('sitemap e robots puntano al dominio giusto e a pagine esistenti', () => {
        expect([...file('sitemap.xml').matchAll(/<loc>([^<]+)/g)].map(m => m[1])).toEqual(Object.values(PAGES).map(p => SITE + p));
        expect(file('robots.txt')).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    });
    it('404 vero e fuori dai motori di ricerca', () => {
        expect(file('404.html')).toMatch(/noindex/);
        expect(readFileSync(join(root, 'wrangler.jsonc'), 'utf8')).toContain('"not_found_handling": "404-page"');
    });
});

describe('avvio', () => {
    it('i Teleport non puntano a body: Vue, riusando la pagina pronta, cancellerebbe l\'app', () => {
        const vue = readdirSync(join(root, 'src'), { recursive: true }).filter(f => f.endsWith('.vue'));
        expect(vue.filter(f => /<Teleport[^>]*to="body"/.test(readFileSync(join(root, 'src', f), 'utf8')))).toEqual([]);
        expect(file('index.html')).toContain('id="teleports"');
    });
});
