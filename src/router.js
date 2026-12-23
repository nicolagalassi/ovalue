import { createRouter, createWebHistory, createMemoryHistory } from 'vue-router';

// `view` serve al prerender (scripts/prerender.js) per sapere quali file precaricare.
// title e description finiscono nell'HTML di ogni pagina e nella sitemap.
export const routes = [
    {
        path: '/',
        component: () => import('./views/Home.vue'),
        meta: {
            view: 'Home',
            title: 'OValue: calcolatori e strumenti per OGame',
            description: 'Strumenti gratuiti per OGame: produzione delle miniere di metallo, pacchetti di risorse, Shopping List in Materia Oscura e piano di sviluppo. Senza registrazione.'
        }
    },
    {
        path: '/metal',
        component: () => import('./views/MetalCalc.vue'),
        meta: {
            view: 'MetalCalc',
            title: 'Production Core: calcolo produzione metallo OGame - OValue',
            description: 'Calcola la produzione giornaliera di metallo di ogni pianeta OGame con plasma, crawler, amplificatori, classe, ufficiali e bonus Forme di Vita.'
        }
    },
    {
        path: '/pack',
        component: () => import('./views/PackCalc.vue'),
        meta: {
            view: 'PackCalc',
            title: 'Pack Exchange: costi OGame in pacchetti e MO - OValue',
            description: 'Converti il costo di edifici, ricerche e navi di OGame in pacchetti di risorse e Materia Oscura, e scopri quando conviene aprire i pacchetti.'
        }
    },
    {
        path: '/shopping',
        component: () => import('./views/ShoppingList.vue'),
        meta: {
            view: 'ShoppingList',
            title: 'Shopping List: prezzi dello Shop OGame in MO - OValue',
            description: 'Tutti gli oggetti dello Shop di OGame con i prezzi in Materia Oscura: componi il carrello, applica sconti ed eventi e vedi il costo totale.'
        }
    },
    {
        path: '/strategy',
        component: () => import('./views/StrategyView.vue'),
        meta: {
            view: 'StrategyView',
            title: 'Production Planner: piano di sviluppo OGame - OValue',
            description: 'Imposta un obiettivo di metallo al giorno e ottieni la sequenza più conveniente di miniere, plasma, edifici e ricerche Forme di Vita per OGame.'
        }
    },
    {
        path: '/settings',
        component: () => import('./views/SettingsView.vue'),
        meta: {
            view: 'SettingsView',
            title: 'Impostazioni, profili e segnalazioni - OValue',
            description: 'Gestisci i profili di OValue, la sincronizzazione con lo script Exporter, i backup e la lingua, oppure invia una segnalazione.'
        }
    },
    {
        path: '/:pathMatch(.*)*',
        name: 'NotFound',
        component: () => import('./views/NotFound.vue'),
        meta: {
            view: 'NotFound',
            title: 'Pagina non trovata - OValue',
            description: 'La pagina che stai cercando non esiste.'
        }
    }
];

const router = createRouter({
    history: import.meta.env.SSR ? createMemoryHistory() : createWebHistory(),
    routes,
    scrollBehavior(to, from, savedPosition) {
        if (savedPosition) return savedPosition;
        // Link diretti a una sezione (es. /settings#support), sotto l'header fisso
        if (to.hash) return { el: to.hash, top: 72, behavior: 'smooth' };
        return { top: 0 };
    }
});

// Navigando dentro l'app l'HTML non cambia: titolo, descrizione e URL canonico si aggiornano qui.
if (!import.meta.env.SSR) {
    router.afterEach((to) => {
        document.title = to.meta.title;
        document.querySelector('meta[name="description"]')?.setAttribute('content', to.meta.description);
        const canonical = document.querySelector('link[rel="canonical"]');
        if (to.name !== 'NotFound') canonical?.setAttribute('href', `https://ovalue.net${to.path}`);
    });
}

export default router;
