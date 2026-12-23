import { createApp, createSSRApp } from 'vue';
import './style.css';
import App from './App.vue';
import router from './router';
import { loadLanguage } from './composables/useLanguage';
import { useProfiles, hasPendingImport, loadImporter } from './composables/useProfiles';

// La rotella del mouse sopra un campo numerico con il focus ne cambia il valore
// (es. tassi 3:2:1 che diventano 3:3:3 scorrendo la pagina): si toglie il focus
// al campo, così la rotella scorre la pagina e il valore resta quello scritto.
document.addEventListener('wheel', (e) => {
    const el = document.activeElement;
    if (el && el.type === 'number' && el === e.target) el.blur();
}, { passive: true });

// Un file dell'app non più sul server (è uscita una versione nuova mentre la scheda era
// aperta): si ricarica una volta sola per prendere quella aggiornata.
const RELOAD_KEY = 'ovalue_chunk_reload';
window.addEventListener('vite:preloadError', (e) => {
    try {
        if (sessionStorage.getItem(RELOAD_KEY)) return;
        sessionStorage.setItem(RELOAD_KEY, '1');
    } catch { return; }
    e.preventDefault();
    window.location.reload();
});

// Statistiche e service worker non servono a usare la pagina: partono dopo.
const afterLoad = () => {
    const s = document.createElement('script');
    s.src = 'https://cloud.umami.is/script.js';
    s.dataset.websiteId = 'bdaa12b6-4f65-47d0-9696-c2495b66e857';
    document.head.appendChild(s);

    // Service worker in autoUpdate: quando una nuova versione prende il controllo la
    // pagina si ricarica da sola.
    import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true })).catch(() => { /* offline o bloccato: l'app funziona lo stesso */ });
};

async function start() {
    // Prima visita: l'HTML preparato in build è già giusto e Vue lo riusa senza ridisegnarlo.
    // Con dati salvati (o in una lingua diversa) la pagina si disegna da capo.
    const root = document.getElementById('app');
    const firstVisit = !Object.keys(localStorage).some(k => k.startsWith('ovalue_'))
        && document.documentElement.lang === (localStorage.getItem('ogame_lang') || 'it');
    const app = (root.firstChild && firstVisit ? createSSRApp : createApp)(App);
    app.use(router);
    await Promise.all([
        loadLanguage(),
        router.isReady(),
        // Se il modulo non si carica i dati restano in attesa per la prossima apertura
        hasPendingImport() ? loadImporter().catch(() => null) : null
    ]);
    useProfiles().loadProfiles();
    app.mount(root);
    document.documentElement.classList.remove('ov-wait');
    try { sessionStorage.removeItem(RELOAD_KEY); } catch { /* storage bloccato */ }

    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
    if (document.readyState === 'complete') idle(afterLoad);
    else window.addEventListener('load', () => idle(afterLoad), { once: true });
}

start().catch((err) => {
    console.error(err);
    document.documentElement.classList.remove('ov-wait');   // resta leggibile l'HTML della pagina
});
