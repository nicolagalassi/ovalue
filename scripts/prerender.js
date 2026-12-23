// Plugin Vite: alla fine della build scrive un file HTML per ogni rotta, con titolo,
// descrizione, URL canonico, Open Graph e contenuto già pronti, più 404.html, shell.html
// (offline), sitemap.xml e robots.txt. I dati vengono da src/router.js: aggiungere una rotta lì basta.
// Gira in writeBundle, prima che vite-plugin-pwa (closeBundle) elenchi i file da
// mettere in cache per l'uso offline.
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SITE = 'https://ovalue.net';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const structuredData = (route) => JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'OValue',
    url: SITE + route.path,
    description: route.meta.description,
    image: `${SITE}/og-image.png`,
    applicationCategory: 'GameApplication',
    operatingSystem: 'Any',
    browserRequirements: 'Requires JavaScript',
    inLanguage: ['it', 'en', 'de', 'fr'],
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' }
});

const seoTags = (route, is404) => {
    const { title, description } = route.meta;
    if (is404) return '<meta name="robots" content="noindex" />';
    const url = SITE + route.path;
    return [
        `<link rel="canonical" href="${url}" />`,
        '<meta property="og:type" content="website" />',
        '<meta property="og:site_name" content="OValue" />',
        '<meta property="og:locale" content="it_IT" />',
        `<meta property="og:url" content="${url}" />`,
        `<meta property="og:title" content="${esc(title)}" />`,
        `<meta property="og:description" content="${esc(description)}" />`,
        `<meta property="og:image" content="${SITE}/og-image.png" />`,
        '<meta property="og:image:width" content="1200" />',
        '<meta property="og:image:height" content="630" />',
        '<meta property="og:image:alt" content="OValue" />',
        '<meta name="twitter:card" content="summary_large_image" />',
        `<script type="application/ld+json">${structuredData(route)}</script>`
    ].join('\n    ');
};

// File JS e CSS di un chunk e di tutti quelli che importa
const collect = (bundle, chunk, out = { js: new Set(), css: new Set() }) => {
    if (!chunk || out.js.has(chunk.fileName)) return out;
    out.js.add(chunk.fileName);
    chunk.viteMetadata?.importedCss?.forEach((f) => out.css.add(f));
    chunk.imports.forEach((f) => collect(bundle, bundle[f], out));
    return out;
};

export default function prerender() {
    let root, outDir;
    return {
        name: 'ovalue-prerender',
        apply: 'build',
        configResolved(config) { root = config.root; outDir = resolve(config.root, config.build.outDir); },
        async writeBundle(_, bundle) {
            const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
            const byModule = (suffix) => chunks.find((c) => c.facadeModuleId?.endsWith(suffix));

            const tmp = mkdtempSync(join(root, 'node_modules/.ovalue-ssr-'));
            try {
                await build({
                    root, configFile: false, logLevel: 'error', plugins: [vue()],
                    build: { ssr: 'src/entry-server.js', outDir: tmp, emptyOutDir: true, copyPublicDir: false }
                });
                // Stesse API del browser usate all'avvio, vuote
                const store = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
                Object.defineProperty(globalThis, 'localStorage', { value: store(), configurable: true });
                Object.defineProperty(globalThis, 'sessionStorage', { value: store(), configurable: true });
                const { render, routes } = await import(pathToFileURL(join(tmp, 'entry-server.js')).href);

                const template = readFileSync(join(outDir, 'index.html'), 'utf8');
                const loaded = collect(bundle, chunks.find((c) => c.isEntry));
                const langs = Object.fromEntries(['it', 'en', 'de', 'fr']
                    .map((l) => [l, '/' + byModule(`/locales/${l}.json`).fileName]));
                // Chi ha già un profilo o un'altra lingua vedrebbe per un attimo la pagina
                // vuota in italiano: resta nascosta finché l'app non ha disegnato la sua.
                const boot = `(function(d,l,s){try{s=localStorage;l=s.getItem('ogame_lang');`
                    + `if(Object.keys(s).some(function(k){return !k.indexOf('ovalue_')})||(l&&l!='it'))d.documentElement.classList.add('ov-wait')}catch(e){}`
                    + `var m=${JSON.stringify(langs)},p=d.createElement('link');p.rel='modulepreload';p.href=m[l]||m.it;d.head.appendChild(p)})(document)`;

                // Pagina vuota usata dal service worker (vite.config.js, navigateFallback)
                writeFileSync(join(outDir, 'shell.html'), template.replace('<!--seo-->', '<meta name="robots" content="noindex" />'));

                for (const route of routes) {
                    const is404 = route.name === 'NotFound';
                    const { title, description, view } = route.meta;
                    const files = collect(bundle, byModule(`/views/${view}.vue`));
                    const { html, teleports } = await render(is404 ? '/404' : route.path);
                    const headLinks = [
                        ...[...files.css].filter((f) => !loaded.css.has(f)).map((f) => `<link rel="stylesheet" crossorigin href="/${f}">`),
                        ...[...files.js].filter((f) => !loaded.js.has(f)).map((f) => `<link rel="modulepreload" crossorigin href="/${f}">`),
                        `<script>${boot}</script>`
                    ].join('\n    ');
                    const page = template
                        .replace('<title>OValue</title>', () => `<title>${esc(title)}</title>`)
                        .replace('<meta name="description" content="" />', () => `<meta name="description" content="${esc(description)}" />`)
                        .replace('<!--seo-->', () => seoTags(route, is404))
                        .replace('</head>', () => `  ${headLinks}\n  </head>`)
                        .replace('<div id="app"></div>', () => `<div id="app">${html}</div>`)
                        .replace('<div id="teleports"></div>', () => `<div id="teleports">${teleports}</div>`);
                    const name = is404 ? '404' : route.path === '/' ? 'index' : route.path.slice(1);
                    writeFileSync(join(outDir, `${name}.html`), page);
                }

                const urls = routes.filter((r) => r.name !== 'NotFound');
                writeFileSync(join(outDir, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n'
                    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                    + urls.map((r) => `  <url><loc>${SITE}${r.path}</loc></url>\n`).join('') + '</urlset>\n');
                writeFileSync(join(outDir, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
            } finally {
                rmSync(tmp, { recursive: true, force: true });
            }
        }
    };
}
