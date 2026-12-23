// Usato solo in build da scripts/prerender.js: disegna una pagina con il profilo vuoto
// e in italiano, cioè quello che vede chi arriva per la prima volta.
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import App from './App.vue';
import router, { routes } from './router';
import { loadLanguage } from './composables/useLanguage';
import { useProfiles } from './composables/useProfiles';

export { routes };

export async function render(url) {
    await loadLanguage();
    useProfiles().loadProfiles();
    const app = createSSRApp(App);
    app.use(router);
    await router.push(url);
    await router.isReady();
    const ctx = {};
    const html = await renderToString(app, ctx);
    // Contenuto dei <Teleport to="#teleports"> (dialoghi, avvisi)
    return { html, teleports: ctx.teleports?.['#teleports'] || '' };
}
