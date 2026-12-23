import { ref, shallowRef } from 'vue';

// Si carica solo la lingua in uso: le quattro traduzioni hanno le stesse chiavi
// (lo verifica tests/i18n.test.js), quindi non serve una lingua di riserva.
const loaders = {
    it: () => import('../locales/it.json'),
    en: () => import('../locales/en.json'),
    de: () => import('../locales/de.json'),
    fr: () => import('../locales/fr.json')
};

const LANG_KEY = 'ogame_lang';
const savedLang = localStorage.getItem(LANG_KEY);
const currentLang = ref(loaders[savedLang] ? savedLang : 'it');
const messages = shallowRef({});

// Ultima lingua richiesta: se l'utente ne sceglie due di fila vince la seconda,
// anche se la prima finisce di caricarsi dopo.
let requested = null;
const load = async (lang) => {
    requested = lang;
    const dict = (await loaders[lang]()).default;
    if (requested !== lang) return false;
    messages.value = dict;
    currentLang.value = lang;
    if (typeof document !== 'undefined') document.documentElement.lang = lang;
    return true;
};

// Da attendere prima di montare l'app
export const loadLanguage = () => load(currentLang.value);

export function useLanguage() {
    const setLanguage = async (lang) => {
        if (!loaders[lang]) return;
        if (await load(lang)) localStorage.setItem(LANG_KEY, lang);
    };

    const t = (key) => (key ? messages.value[key] ?? key : '');

    return { currentLang, setLanguage, t };
}
