// ==UserScript==
// @name         OValue Exporter
// @namespace    https://greasyfork.org/it/users/1546037-nicolagalassi
// @version      4.9.1
// @description  Raccoglie i dati dell'impero, li sincronizza con OValue e mostra la produzione di metallo 24h con simulatore di classe (Production Core)
// @author       OValue
// @license      MIT
// @match        https://*.ogame.gameforge.com/game/index.php*
// @match        https://ovalue.net/*
// @match        https://www.ovalue.net/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=ogame.gameforge.com
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_setClipboard
// @grant        GM_addStyle
// @grant        GM_addValueChangeListener
// @run-at       document-idle
// @downloadURL  https://update.greasyfork.org/scripts/574448/OValue%20Exporter.user.js
// @updateURL    https://update.greasyfork.org/scripts/574448/OValue%20Exporter.meta.js
// ==/UserScript==

(async function () {
    'use strict';

    // ── BRIDGE MODE ──────────────────────────────────────────────────────────
    const savedServers = () => {
        const list = GM_getValue('ovalue_servers', []);
        return Array.isArray(list) ? list : [];
    };

    function syncToOValue() {
        // Sincronizza la preferenza lingua da OValue → GM_setValue
        // così l'exporter la legge su ogame.gameforge.com
        const ovLang = localStorage.getItem('ogame_lang') || 'it';
        GM_setValue('ovalue_ui_lang', ovLang);

        const version = (typeof GM_info !== 'undefined' && GM_info.script?.version) || null;
        const servers = savedServers();

        // Segnala a OValue la presenza dell'exporter e lo stato della memoria anche se
        // non ci sono ancora dati OGame pronti da importare.
        const ping = {
            version,
            at: Date.now(),
            serversCount: servers.length,
            servers
        };
        try { localStorage.setItem('ovalue_exporter_ping', JSON.stringify(ping)); } catch { /* memoria piena: resta l'evento qui sotto */ }
        try { window.dispatchEvent(new CustomEvent('ovalue-exporter-ping', { detail: ping })); } catch { /* il ping è accessorio */ }

        const allData = {};
        for (const srv of servers) {
            const d = GM_getValue('ovalue_data_' + srv, null);
            if (!d) continue;
            if (d.planets && d.planetLifeforms) {
                d.planets.forEach(p => {
                    if (p.id != null && d.planetLifeforms[p.id])
                        p.lifeform = d.planetLifeforms[p.id];
                });
            }
            d._exporterVersion = version;
            allData[srv] = d;
        }
        if (!Object.keys(allData).length) return;
        // Memoria del sito piena: i dati arrivano comunque nel `detail` dell'evento
        try { localStorage.setItem('ovalue_exporter_pending', JSON.stringify(allData)); } catch (e) {
            console.warn('[OValue Exporter] dati non salvati per la prossima apertura:', e.message);
        }
        window.dispatchEvent(new CustomEvent('ovalue-exporter-sync', { detail: allData }));
    }

    // Eliminazione dei dati di un universo richiesta da OValue (Impostazioni →
    // Diagnostica, server bloccati che non si giocano più). I dati stanno nello
    // storage di Tampermonkey, che solo lo script può toccare: OValue scrive la
    // richiesta in localStorage e lancia un evento senza payload (il `detail` di un
    // evento della pagina non è sempre leggibile dalla sandbox dello userscript).
    // CONFORMITÀ (AGENTS.md): solo cancellazione di dati locali, su azione esplicita
    // dell'utente; nessuna chiamata a OGame.
    const FORGET_KEY = 'ovalue_exporter_forget';
    const SERVER_RE = /^[a-z0-9-]+\.ogame\.gameforge\.com$/i;
    function processForgetRequests() {
        let req = [];
        try { req = JSON.parse(localStorage.getItem(FORGET_KEY) || '[]'); } catch { /* richiesta illeggibile: si ignora */ }
        if (!Array.isArray(req) || !req.length) return;
        localStorage.removeItem(FORGET_KEY);
        const servers = savedServers();
        const forget = req.filter(s => typeof s === 'string' && SERVER_RE.test(s));
        forget.forEach(s => GM_deleteValue('ovalue_data_' + s));
        GM_setValue('ovalue_servers', servers.filter(s => !forget.includes(s)));
        // Il ping successivo conferma a OValue l'elenco aggiornato
        syncToOValue();
    }

    if (window.location.hostname.includes('ovalue.net')) {
        // Richieste rimaste in sospeso (es. evento perso): si evadono all'apertura
        processForgetRequests();
        syncToOValue();
        watchForLiveSync();
        window.addEventListener('ovalue-exporter-forget', processForgetRequests);
        return;
    }

    // Sync live verso una scheda di OValue già aperta: quando la scheda di OGame salva
    // dati nuovi (GM_setValue, es. dopo "↻ Aggiorna Dati" o aprendo la Panoramica),
    // il gestore di userscript avvisa questa scheda e i dati passano subito a OValue,
    // senza ricaricare la pagina.
    // CONFORMITÀ (AGENTS.md): è solo comunicazione locale tra due schede del browser,
    // scatenata da un salvataggio fatto dall'utente navigando OGame. Nessuna chiamata
    // a OGame, nessun polling: l'unico timer è un debounce di 300 ms che raggruppa i
    // salvataggi ravvicinati della stessa raccolta dati.
    function watchForLiveSync() {
        if (typeof GM_addValueChangeListener !== 'function') return;   // gestore senza supporto
        let debounce = null;
        const schedule = () => { clearTimeout(debounce); debounce = setTimeout(syncToOValue, 300); };
        const watched = new Set();
        const watchServers = () => {
            for (const srv of savedServers()) {
                const key = 'ovalue_data_' + srv;
                if (watched.has(key)) continue;
                watched.add(key);
                // remote = true: la modifica arriva da un'altra scheda (quella di OGame)
                GM_addValueChangeListener(key, (_n, _old, _new, remote) => { if (remote) schedule(); });
            }
        };
        watchServers();
        // Server nuovo (primo accesso a un altro universo): si inizia a seguire anche quello
        GM_addValueChangeListener('ovalue_servers', (_n, _old, _new, remote) => {
            watchServers();
            if (remote) schedule();
        });
    }

    // ── LINGUA ───────────────────────────────────────────────────────────────
    // Problema: ogame-language meta e html lang riflettono la lingua del SERVER (es. "it" per
    // s275-it), non la lingua di VISUALIZZAZIONE scelta dall'utente nelle impostazioni OGame.
    // Soluzione: rilevare dalla pagina stessa tramite keyword note nei tooltip degli ufficiali.

    function detectDisplayLang() {
        // 1. Tooltip ufficiali (pagina Overview) — parola chiave univoca per lingua
        //    EN "Hire Commander"  DE "Anheuern Kommandant"  FR "Embaucher Commandant"  IT "Assumi Comandante"
        const offTip = document.querySelector('#officers a[data-tooltip-title]')
            ?.getAttribute('data-tooltip-title') || '';
        if (offTip) {
            if (/\bhire\b/i.test(offTip))      return 'en';
            if (/\banheuern\b/i.test(offTip))  return 'de';
            if (/\bembaucher\b/i.test(offTip)) return 'fr';
            if (/\bassumi\b/i.test(offTip))    return 'it';
        }

        // 2. Testo label del menu di navigazione
        for (const el of document.querySelectorAll('#menuTable .textlabel, #menuTable span')) {
            const t = (el.textContent || '').trim().toLowerCase();
            if (!t) continue;
            if (/(overview|empire|research|fleet|galaxy)/i.test(t))  return 'en';
            if (/(übersicht|imperium|forschung|flotte|galaxie)/i.test(t)) return 'de';
            if (/(aperçu|recherche|flotte|galaxie)/i.test(t)) return 'fr';
            if (/(panoramica|impero|ricerca|flotta|galassia)/i.test(t)) return 'it';
        }

        return null; // non rilevato su questa pagina
    }

    // Rileva dalla pagina e salva per le sessioni successive (utile su pagine senza officers)
    const _detected = detectDisplayLang();
    if (_detected) GM_setValue('ovalue_detected_lang', _detected);

    // GAME_LANG: lingua effettiva di visualizzazione OGame
    // Priorità: rilevata dalla pagina > persistita da sessione precedente > html lang > meta > 'it'
    const GAME_LANG = (
        _detected ||
        GM_getValue('ovalue_detected_lang', null) ||
        document.documentElement.lang?.split(/[-_]/)[0]?.toLowerCase() ||
        document.querySelector('meta[name="ogame-language"]')?.content?.toLowerCase() ||
        'it'
    ).replace(/[-_].*/,'');  // normalizza "it-IT" → "it"

    // UI_LANG: lingua del pannello exporter
    // Priorità: preferenza OValue (bridge da ovalue.net) > lingua rilevata nel gioco
    const UI_LANG = (GM_getValue('ovalue_ui_lang', null) || GAME_LANG).toLowerCase();

    // L = stringhe UI del pannello nella lingua scelta

    // Testi UI per le 4 lingue supportate
    const UI = {
        it: {
            overview: '👤 Panoramica', lifeform: '🧬 LifeForm', empire: '🌍 Impero',
            badgeMissing: '✗ MANCANTE', badgeOk: '✓ LETTO',
            player: 'Giocatore', pclass: 'Classe', allyClass: 'Classe All.', planets: 'Pianeti', plasma: 'Plasma',
            dataSourceApi: '⚡ API', dataSourceDom: '📄 DOM',
            missingPlanets: n => `⚠ Pianeti Mancanti (${n})`,
            missingLf:      n => `⚠ Razze Mancanti (${n})`,
            activeLf:       n => `Razze Attive (${n})`,
            crawlerOverload: (n, tot) => `⚡ Sovraccarico Crawler (${n}/${tot})`,
            hintOverload: 'Per questi pianeti il sovraccarico non si deduce dalla produzione: apri le loro <b>Impostazioni risorse</b> per leggerlo.',
            overloadCapped: 'al tetto, ininfluente', overloadAuto: 'Dedotto dalla produzione reale',
            bonusMetal: 'Bonus Metallo', bonusClass: 'Bonus Classe',
            lfApiNote: 'Bonus e ricerche letti dall\'API — nessuna pagina da visitare.',
            lifeformLevels: 'Livelli Forme di Vita',
            activeResearches: n => `Ricerche Attive (${n})`,
            hintActiveResearches: 'Le ricerche LF attive sono state registrate.',
            lfResearch: '🔬 Ricerche LF',
            lfResearchPlanets: (n, tot) => `Pianeti con ricerche: ${n}/${tot}`,
            hintLfResearch: 'Visita la pagina <a href="?page=ingame&component=lfresearch">Ricerche LF</a> per ogni pianeta per registrare le tecnologie attive.',
            hintOverview: 'Vai alla <a href="?page=ingame&component=overview">Panoramica</a> e attendi il caricamento.',
            hintLf: 'Vai ai <a href="?page=ingame&component=lfbonuses">Bonus LifeForm</a> e attendi il caricamento.',
            hintEmpire:          url => `Vai alla <a class="ov_empire_link" href="${url}" target="_blank">pagina Impero</a> e attendi.`,
            hintMissingPlanets:  url => `Visita la <a class="ov_empire_link" href="${url}" target="_blank">pagina Impero</a> per leggerli.`,
            hintMissingLf: 'Clicca su ciascun pianeta per registrare la specie.',
            export: '⬇ Esporta Dati OValue', reset: '🗑 Svuota Cache Universo', close: '✕',
            refresh: '↻ Aggiorna Dati',
            refreshing: '↻ Aggiornamento…', openOValue: '↗ Apri OValue', report: '⚑ Segnala un problema',
            prod24h: 'Metallo / 24h',
            prodSim: 'simulato',
            prodVsCurrent: 'vs attuale',
            prodOtherClass: 'Gen. / Espl.',
            hintProd: 'Leggi prima l\'Impero: la produzione si calcola dai pianeti raccolti.',
            exportOk: '✅ Dati OValue copiati negli appunti!',
            resetConfirm: srv => `Svuotare la cache per "${srv}"?`,
            resetDone: 'Cache azzerata! Ricarica la pagina per ricominciare.'
        },
        en: {
            overview: '👤 Overview', lifeform: '🧬 LifeForm', empire: '🌍 Empire',
            badgeMissing: '✗ MISSING', badgeOk: '✓ READ',
            player: 'Player', pclass: 'Class', allyClass: 'Ally Class', planets: 'Planets', plasma: 'Plasma',
            dataSourceApi: '⚡ API', dataSourceDom: '📄 DOM',
            missingPlanets: n => `⚠ Missing Planets (${n})`,
            missingLf:      n => `⚠ Missing Species (${n})`,
            activeLf:       n => `Active Species (${n})`,
            crawlerOverload: (n, tot) => `⚡ Crawler Overload (${n}/${tot})`,
            hintOverload: 'For these planets the overload cannot be worked out from production: open their <b>Resource Settings</b> to read it.',
            overloadCapped: 'at cap, no effect', overloadAuto: 'Worked out from real production',
            bonusMetal: 'Metal Bonus', bonusClass: 'Class Bonus',
            lfApiNote: 'Bonuses and researches read from the API — no page to visit.',
            lifeformLevels: 'Lifeform Levels',
            activeResearches: n => `Active Researches (${n})`,
            hintActiveResearches: 'Active LF researches have been recorded.',
            lfResearch: '🔬 LF Research',
            lfResearchPlanets: (n, tot) => `Planets with research: ${n}/${tot}`,
            hintLfResearch: 'Visit the <a href="?page=ingame&component=lfresearch">LF Research</a> page for each planet to record active technologies.',
            hintOverview: 'Go to <a href="?page=ingame&component=overview">Overview</a> and wait for loading.',
            hintLf: 'Go to <a href="?page=ingame&component=lfbonuses">LifeForm Bonuses</a> and wait.',
            hintEmpire:         url => `Go to the <a class="ov_empire_link" href="${url}" target="_blank">Empire page</a> and wait.`,
            hintMissingPlanets: url => `Visit the <a class="ov_empire_link" href="${url}" target="_blank">Empire page</a> to collect them.`,
            hintMissingLf: 'Click each planet to register its species.',
            export: '⬇ Export OValue Data', reset: '🗑 Clear Universe Cache', close: '✕',
            refresh: '↻ Refresh Data', refreshing: '↻ Refreshing…', openOValue: '↗ Open OValue', report: '⚑ Report a problem',
            prod24h: 'Metal / 24h',
            prodSim: 'simulated',
            prodVsCurrent: 'vs current',
            prodOtherClass: 'Gen. / Expl.',
            hintProd: 'Read the Empire first: production is computed from the collected planets.',
            exportOk: '✅ OValue data copied to clipboard!',
            resetConfirm: srv => `Clear cache for "${srv}"?`,
            resetDone: 'Cache cleared! Reload the page to start over.'
        },
        de: {
            overview: '👤 Übersicht', lifeform: '🧬 Lebensform', empire: '🌍 Imperium',
            badgeMissing: '✗ FEHLT', badgeOk: '✓ GELESEN',
            player: 'Spieler', pclass: 'Klasse', allyClass: 'Allianz-Kl.', planets: 'Planeten', plasma: 'Plasma',
            dataSourceApi: '⚡ API', dataSourceDom: '📄 DOM',
            missingPlanets: n => `⚠ Fehlende Planeten (${n})`,
            missingLf:      n => `⚠ Fehlende Spezies (${n})`,
            activeLf:       n => `Aktive Spezies (${n})`,
            crawlerOverload: (n, tot) => `⚡ Crawler-Überladung (${n}/${tot})`,
            hintOverload: 'Für diese Planeten lässt sich die Überladung nicht aus der Produktion ableiten: öffne ihre <b>Ressourcen-Einstellungen</b>, um sie zu lesen.',
            overloadCapped: 'am Limit, ohne Wirkung', overloadAuto: 'Aus der realen Produktion abgeleitet',
            bonusMetal: 'Metall-Bonus', bonusClass: 'Klassen-Bonus',
            lfApiNote: 'Boni und Forschungen aus der API — keine Seite nötig.',
            lifeformLevels: 'Lebensform-Stufen',
            activeResearches: n => `Aktive Forschungen (${n})`,
            hintActiveResearches: 'Aktive LF-Forschungen wurden gespeichert.',
            lfResearch: '🔬 LF-Forschungen',
            lfResearchPlanets: (n, tot) => `Planeten mit Forschung: ${n}/${tot}`,
            hintLfResearch: 'Besuche die <a href="?page=ingame&component=lfresearch">LF-Forschungsseite</a> für jeden Planeten, um aktive Technologien zu erfassen.',
            hintOverview: 'Gehe zur <a href="?page=ingame&component=overview">Übersicht</a> und warte auf das Laden.',
            hintLf: 'Gehe zu den <a href="?page=ingame&component=lfbonuses">Lebensform-Boni</a> und warte.',
            hintEmpire:         url => `Gehe zur <a class="ov_empire_link" href="${url}" target="_blank">Imperium-Seite</a> und warte.`,
            hintMissingPlanets: url => `Besuche die <a class="ov_empire_link" href="${url}" target="_blank">Imperium-Seite</a> um sie zu lesen.`,
            hintMissingLf: 'Klicke jeden Planeten an, um seine Spezies zu registrieren.',
            export: '⬇ OValue-Daten exportieren', reset: '🗑 Universum-Cache leeren', close: '✕',
            refresh: '↻ Daten aktualisieren', refreshing: '↻ Wird geladen…', openOValue: '↗ OValue öffnen', report: '⚑ Problem melden',
            prod24h: 'Metall / 24h',
            prodSim: 'simuliert',
            prodVsCurrent: 'vs aktuell',
            prodOtherClass: 'Allg. / Entd.',
            hintProd: 'Zuerst das Imperium lesen: die Produktion wird aus den erfassten Planeten berechnet.',
            exportOk: '✅ OValue-Daten in die Zwischenablage kopiert!',
            resetConfirm: srv => `Cache leeren für "${srv}"?`,
            resetDone: 'Cache geleert! Seite neu laden.'
        },
        fr: {
            overview: '👤 Aperçu', lifeform: '🧬 Forme de vie', empire: '🌍 Empire',
            badgeMissing: '✗ MANQUANT', badgeOk: '✓ LU',
            player: 'Joueur', pclass: 'Classe', allyClass: "Classe All.", planets: 'Planètes', plasma: 'Plasma',
            dataSourceApi: '⚡ API', dataSourceDom: '📄 DOM',
            missingPlanets: n => `⚠ Planètes manquantes (${n})`,
            missingLf:      n => `⚠ Espèces manquantes (${n})`,
            activeLf:       n => `Espèces actives (${n})`,
            crawlerOverload: (n, tot) => `⚡ Surcharge Crawler (${n}/${tot})`,
            hintOverload: 'Pour ces planètes, la surcharge ne peut pas être déduite de la production : ouvrez leurs <b>Paramètres de ressources</b> pour la lire.',
            overloadCapped: 'au plafond, sans effet', overloadAuto: 'Déduit de la production réelle',
            bonusMetal: 'Bonus métal', bonusClass: 'Bonus classe',
            lfApiNote: 'Bonus et recherches lus depuis l\'API — aucune page à visiter.',
            lifeformLevels: 'Niveaux des formes de vie',
            activeResearches: n => `Recherches actives (${n})`,
            hintActiveResearches: 'Les recherches LF actives ont été enregistrées.',
            lfResearch: '🔬 Recherches LF',
            lfResearchPlanets: (n, tot) => `Planètes avec recherches : ${n}/${tot}`,
            hintLfResearch: 'Visitez la page <a href="?page=ingame&component=lfresearch">Recherches LF</a> pour chaque planète afin d\'enregistrer les technologies actives.',
            hintOverview: "Allez à l'<a href=\"?page=ingame&component=overview\">Aperçu</a> et attendez le chargement.",
            hintLf: 'Allez aux <a href="?page=ingame&component=lfbonuses">Bonus Formes de vie</a> et attendez.',
            hintEmpire:         url => `Allez à la <a class="ov_empire_link" href="${url}" target="_blank">page Empire</a> et attendez.`,
            hintMissingPlanets: url => `Visitez la <a class="ov_empire_link" href="${url}" target="_blank">page Empire</a> pour les collecter.`,
            hintMissingLf: 'Cliquez sur chaque planète pour enregistrer son espèce.',
            export: '⬇ Exporter les données OValue', reset: '🗑 Vider le cache univers', close: '✕',
            refresh: '↻ Actualiser les données', refreshing: '↻ Chargement…', openOValue: '↗ Ouvrir OValue', report: '⚑ Signaler un problème',
            prod24h: 'Métal / 24h',
            prodSim: 'simulé',
            prodVsCurrent: 'vs actuelle',
            prodOtherClass: 'Gén. / Expl.',
            hintProd: 'Lisez d\'abord l\'Empire : la production est calculée à partir des planètes collectées.',
            exportOk: '✅ Données OValue copiées dans le presse-papiers !',
            resetConfirm: srv => `Vider le cache pour "${srv}" ?`,
            resetDone: 'Cache vidé ! Rechargez la page.'
        }
    };
    const L = UI[UI_LANG] || UI[GAME_LANG] || UI.en;

    // Nomi localizzati delle classi giocatore (usati solo nel pannello UI)
    const CLASS_NAMES = {
        it: { collector: 'Collezionista', general: 'Generale',  explorer: 'Esploratore' },
        en: { collector: 'Collector',     general: 'General',   explorer: 'Explorer' },
        de: { collector: 'Sammler',       general: 'Allgemein', explorer: 'Entdecker' },
        fr: { collector: 'Collecteur',    general: 'Général',   explorer: 'Explorateur' }
    }[UI_LANG] || { collector: 'Collector', general: 'General', explorer: 'Explorer' };

    // Nomi localizzati classi alleanza (solo per il pannello UI; storage resta neutro)
    const ALLY_NAMES = {
        it: { warrior: 'Guerriero', trader: 'Commerciante', researcher: 'Ricercatore' },
        en: { warrior: 'Warrior',   trader: 'Trader',       researcher: 'Researcher' },
        de: { warrior: 'Krieger',   trader: 'Händler',      researcher: 'Forscher' },
        fr: { warrior: 'Guerrier',  trader: 'Commerçant',   researcher: 'Chercheur' }
    }[UI_LANG] || { warrior: 'Warrior', trader: 'Trader', researcher: 'Researcher' };

    // ── COSTANTI ─────────────────────────────────────────────────────────────
    const SERVER_KEY  = window.location.hostname;
    const STORAGE_KEY = 'ovalue_data_' + SERVER_KEY;
    const PANEL_KEY     = 'ovalue_panel_state';
    const PANEL_POS_KEY = 'ovalue_panel_pos';
    const PANEL_COL_KEY = 'ovalue_panel_collapsed';

    const LIFEFORM_CLASS = {
        lifeform1: 'Humans',
        lifeform2: 'Rocktal',
        lifeform3: 'Mechas',
        lifeform4: 'Kaelesh'
    };

    // CSS class names = chiavi di storage (language-neutral)
    const OFFICER_ROLES = ['commander', 'admiral', 'engineer', 'geologist', 'technocrat'];

    // Classi alleanza OGame — nomi CSS interni (language-neutral), come per la classe giocatore.
    // Storage neutro: 'warrior' | 'trader' | 'researcher' | 'none'. A OValue serve soprattutto
    // 'trader' (Commerciante), che dà +5% alla produzione mineraria.
    const ALLIANCE_CLASS_CSS = ['warrior', 'trader', 'researcher'];

    // ── PRODUCTION CORE ───────────────────────────────────────────────────────
    // Porta la matematica di produzione del "production core" di OValue DENTRO lo script,
    // così il pannello può mostrare la produzione di metallo su 24h e simulare il cambio
    // di classe (es. da Esploratore a Collezionista) SENZA aprire l'app.
    //
    // CONFORMITÀ (AGENTS.md): questa è pura visualizzazione/calcolo "what-if" sui dati GIÀ
    // raccolti (nessuna nuova chiamata al server, nessun timer/loop, nessuna azione di gioco,
    // 1 nessun cambio pianeta). Non tocca monetizzazione né UI di gioco. Non richiede feature
    // premium. Riusa esattamente le formule di src/composables (calcDailyProduction /
    // calcLFResearchBonus) per restare coerente con ciò che l'app mostrerebbe dopo l'import.

    // Tabella compatta dei bonus produzione METALLO delle ricerche LF.
    // Estratta da src/data/ogame_db.js (solo le ricerche con bonus[0] > 0):
    //   id → [frazionePerLivello, capFrazione]  (cap 0 = nessun cap)
    // I bonus crystal/deut non incidono sul metallo → esclusi per leggerezza.
    const LF_RES_METAL = {
        // Humans
        '1102': [0.0006, 0], '1108': [0.0006, 0],
        // Rocktal
        // 2109 (costo Plasma) e 2113 (cap crawler) non danno metallo diretto: esclusi
        '2105': [0.0008, 0], '2107': [0.0008, 0], '2110': [0.0008, 0],
        // Mecha
        '3106': [0.0006, 0], '3113': [0.0006, 0],
        // Kaelesh
        '4112': [0.0006, 0]
    };
    // Ricerche che aumentano il bonus Collezionista (bonus[6] > 0): id → frazionePerLivello.
    const LF_RES_COLL = { '2118': 0.002 };

    // Contributo LF (frazioni raw) di UN pianeta al bonus globale metallo + collector.
    // Replica src/composables/useOgameFormulas.js#calcPlanetLFContribution, limitato a
    // metallo e collectorBonus (gli unici termini che incidono sulla produzione di metallo).
    // Moltiplicatore (formula additiva OGame): 1 + livello specie attiva × 0.1% + boost
    // degli edifici della specie ATTIVA. Vale per TUTTE le ricerche del pianeta, ma gli
    // edifici di specie usate in passato restano sul pianeta inattivi e non contano.
    // Replica src/composables/useOgameFormulas.js#calcPlanetResearchMult.
    const LF_RESEARCH_BOOST_BUILDINGS = {
        humans:  { '1011': 0.005 },                  // Metropolis            0.5%/lvl
        rocktal: {},
        mecha:   { '3007': 0.003, '3011': 0.004 },   // HPT 0.3%/lvl, Chip Mass 0.4%/lvl
        kaelesh: { '4007': 0.0025 }                  // Cloning Lab           0.25%/lvl
    };
    function lfContribMetal(p) {
        const contrib = { metal: 0, collectorBonus: 0 };
        const lfData   = p.lfResearch || {};
        const lfActive = p.lfActive || {};
        const lfLevel  = parseInt(p.lifeformLevel) || 0;

        const bld   = p.lfBuildings || {};
        const rates = LF_RESEARCH_BOOST_BUILDINGS[p.lifeform || 'humans'] || {};
        let mult = 1 + lfLevel * 0.001;
        for (const [id, rate] of Object.entries(rates)) mult += (parseInt(bld[id]) || 0) * rate;

        for (const [idStr, level] of Object.entries(lfData)) {
            const lvl = parseInt(level) || 0;
            if (lvl <= 0) continue;
            if (lfActive[idStr] !== true) continue;   // solo ricerche ATTIVE, come nell'app
            const m = LF_RES_METAL[idStr];
            if (m) contrib.metal += Math.min(lvl * m[0] * mult, m[1] || Infinity);
            const c = LF_RES_COLL[idStr];
            if (c) contrib.collectorBonus += lvl * c * mult;
        }
        return contrib;
    }

    // Bonus globale ricerche LF (in %) su tutto l'account. Le ricerche LF sono account-wide:
    // ogni pianeta contribuisce al pool globale, applicato ugualmente a tutti i pianeti.
    // Replica calcLFResearchBonus (solo metallo + collectorBonus).
    function lfResearchPercent(planets) {
        const acc = { metal: 0, collectorBonus: 0 };
        (planets || []).forEach(p => {
            const c = lfContribMetal(p);
            acc.metal += c.metal;
            acc.collectorBonus += c.collectorBonus;
        });
        // fromResearch: c'è almeno un livello di ricerca LF → il totale manuale/importato
        // (lfBonus) è ignorato, altrimenti le ricerche verrebbero contate due volte.
        const fromResearch = (planets || []).some(p => Object.values(p.lfResearch || {}).some(v => v > 0));
        return { metal: acc.metal * 100, collectorBonus: acc.collectorBonus * 100, fromResearch };
    }

    const getPosMult = (pos) => {
        pos = parseInt(pos);
        if (pos === 8) return 1.35;
        if (pos === 7 || pos === 9) return 1.23;
        if (pos === 6 || pos === 10) return 1.17;
        return 1.0;
    };

    // Produzione oraria di metallo di un singolo pianeta.
    // Replica esattamente la formula di src/composables/useProfiles.js#calcDailyProduction
    // (ciclo per-pianeta). `settings.playerClass` è 'collector' | 'other' (general/explorer
    // danno lo stesso metallo → mappati entrambi a 'other').
    function planetHourlyMetal(p, settings, lfResearchPct) {
        const ecoSpeed  = settings.ecoSpeed || 1;
        const isCollector = settings.playerClass === 'collector';
        const collFactor = 1 + ((settings.rocktalEnhancement || 0) / 100) + ((lfResearchPct.collectorBonus || 0) / 100);

        const met     = parseInt(p.metal) || 0;
        const posMult = getPosMult(p.pos || 8);
        const natProd  = Math.floor(30 * ecoSpeed * posMult);
        const mineBase = met <= 0 ? 0 : Math.floor(30 * ecoSpeed * posMult * met * Math.pow(1.1, met));

        let totPerc = (settings.plasma || 0) * 1;
        if (settings.geologist) totPerc += 10;
        if (settings.staff)     totPerc += 2;
        if (isCollector)                        totPerc += 25 * collFactor;
        if (settings.allyClass === 'trader')    totPerc += 5;
        totPerc += (parseInt(p.item) || 0) + (parseInt(p.itemCustom) || 0);
        if (p.lifeform === 'rocktal')      totPerc += (parseInt(p.magma) || 0) * 2;
        else if (p.lifeform === 'humans')  totPerc += (parseInt(p.human) || 0) * 1.5;
        // Bonus LF: dalle ricerche (globale) oppure il totale della pagina Bonus LF, mai entrambi
        totPerc += lfResearchPct.fromResearch ? (lfResearchPct.metal || 0) : (settings.lfBonus || 0);

        const mineSum = met + (parseInt(p.crystal) || 0) + (parseInt(p.deuterium) || 0);
        let maxCraw = mineSum * 8;
        if (isCollector && settings.geologist) maxCraw = Math.floor(maxCraw * (1 + 0.1 * collFactor));
        const actCraw = Math.min(parseInt(p.crawlers) || 0, maxCraw);
        if (actCraw > 0) {
            let mult = 0.02;
            if (isCollector) {
                mult *= (1 + (50 * collFactor) / 100);
                if (p.overload) mult *= 1.5;
            }
            totPerc += Math.min(actCraw * mult, 50);
        }
        // Bonus non arrotondato, come OGame: si arrotonda solo il giornaliero
        return natProd + mineBase + mineBase * (totPerc / 100);
    }

    // Costruisce il modello { settings, planets } dai dati raccolti `d`, con la STESSA
    // mappatura di src/composables/useProfiles.js#importFromExporter (classi, ufficiali,
    // lfActive/lfResearch da planetResearches/activeResearches). Così i numeri mostrati
    // qui coincidono con quelli che l'app calcolerebbe dopo l'import.
    const LF_NAME_TO_APP = { 'Humans': 'humans', 'Rocktal': 'rocktal', 'Mechas': 'mecha', 'Kaelesh': 'kaelesh' };
    const LF_APP_TO_NUM  = { humans: 1, rocktal: 2, mecha: 3, kaelesh: 4 };
    function buildProductionModel() {
        // Classe giocatore reale: solo 'collector' conta per il metallo; il resto → 'other'.
        const realClass = d.playerClass === 'collector' ? 'collector' : 'other';

        // Ufficiali → geologo + staff completo (5 su 5)
        const officers = d.officers || {};
        const geologist = officers.geologist?.active === true;
        const ROLES = ['commander', 'admiral', 'engineer', 'geologist', 'technocrat'];
        const staff = ROLES.every(r => officers[r]?.active === true);

        const settings = {
            ecoSpeed: Number(d.universeSpeed) || 1,
            playerClass: realClass,
            rocktalEnhancement: 0,
            allyClass: d.allianceClass === 'trader' ? 'trader' : 'none',
            plasma: Number(d.settings?.plasma) || 0,
            geologist,
            staff,
            lfBonus: parseFloat(String(d.lfBonuses?.metal || '0').replace(',', '.')) || 0
        };

        const planetResearches = d.planetResearches || {};
        const activeResearches = Array.isArray(d.activeResearches) ? d.activeResearches : [];
        const planets = (Array.isArray(d.planets) ? d.planets : []).map(p => {
            const rawLf   = p.lifeform || d.planetLifeforms?.[p.id] || null;
            const lifeform = LF_NAME_TO_APP[rawLf] || 'humans';
            const lfNumber = LF_APP_TO_NUM[lifeform];
            const lifeformLevel = d.lfLevels?.[String(lfNumber)] || p.lifeformLevel || 0;

            // lfActive/lfResearch: priorità planetResearches (pagina lfresearch) > activeResearches
            const lfActive = {};
            const perPlanet = planetResearches[String(p.id)];
            let lfResearch = p.lfResearch || {};
            if (perPlanet) {
                Object.keys(perPlanet).forEach(k => { lfActive[k] = true; });
                lfResearch = { ...p.lfResearch, ...perPlanet };
            } else if (d.lf_collected) {
                activeResearches.forEach(numId => {
                    const k = String(numId);
                    if (k in (p.lfResearch || {})) lfActive[k] = true;
                });
            }

            return {
                name: p.name || '', pos: p.pos ?? 8,
                metal: p.metal ?? 0, crystal: p.crystal ?? 0, deuterium: p.deuterium ?? 0,
                magma: p.magma ?? 0, human: p.human ?? 0, crawlers: p.crawlers ?? 0,
                item: p.item ?? 0, itemCustom: p.itemCustom ?? 0,
                lifeform, overload: p.overload ?? false,
                lifeformLevel, lfResearch, lfActive,
                lfBuildings: p.lfBuildings || {}
            };
        });

        return { settings, planets, realClass };
    }

    // Produzione 24h totale (e per-pianeta) per una data classe simulata.
    // classOverride: 'collector' | 'other' | null (usa la classe reale).
    function computeProduction(model, classOverride) {
        const settings = classOverride
            ? { ...model.settings, playerClass: classOverride }
            : model.settings;
        const lfPct = lfResearchPercent(model.planets);
        let hourly = 0;
        const perPlanet = model.planets.map(p => {
            const h = planetHourlyMetal(p, settings, lfPct);
            hourly += h;
            return { name: p.name, pos: p.pos, lifeform: p.lifeform, daily: h * 24 };
        });
        return { daily: Math.floor(hourly * 24), perPlanet };
    }

    // ── STATO ────────────────────────────────────────────────────────────────
    let d = GM_getValue(STORAGE_KEY, {});
    const DEFAULTS = {
        overview_collected: false, lf_collected: false, empire_collected: false, empire_api: false,
        alliance_collected: false,
        playerName: '', playerClass: 'none', allianceClass: 'none',
        universeName: '', universeSpeed: 1,
        officers: {}, lfBonuses: { metal: '0%', classBonus: '0%' },
        settings: { plasma: 0 }, planets: [], planetLifeforms: {},
        crawlerFactorByPlanet: {}
    };
    for (const [k, v] of Object.entries(DEFAULTS)) {
        if (d[k] === undefined)
            d[k] = typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
    }
    // Item globali: non più raccolti (servivano al vecchio tracker scadenze di OValue).
    // Si rimuovono anche dai dati salvati dalle versioni precedenti.
    delete d.globalItems;
    delete d._itemsFromEmpireDom;

    const knownServers = savedServers();
    if (!knownServers.includes(SERVER_KEY)) {
        knownServers.push(SERVER_KEY);
        GM_setValue('ovalue_servers', knownServers);
    }

    // Classe attualmente selezionata nel simulatore di produzione (null = classe reale).
    // Valori: 'collector' | 'general' | 'explorer' | null.
    let simClass = null;

    // ── HELPERS DOM ──────────────────────────────────────────────────────────
    const meta          = (name) => document.querySelector(`meta[name="${name}"]`)?.content ?? null;
    const getPlanetId   = () => { const v = meta('ogame-planet-id'); return v ? parseInt(v) : null; };
    const getPlanetType = () => meta('ogame-planet-type');
    const getPlayerName = () => meta('ogame-player-name') || document.querySelector('#playerName')?.textContent?.trim() || '';

    function getSidebarPlanets() {
        return [...document.querySelectorAll('#planetList .smallplanet')].flatMap(el => {
            const link   = el.querySelector('.planetlink');
            const nameEl = el.querySelector('.planet-name');
            if (!link) return [];
            let id = null;
            try { id = parseInt(new URL(link.href, location.origin).searchParams.get('cp')) || null; } catch { /* link senza URL valido: pianeta senza id */ }
            // OGLight nasconde le coordinate nel DOM — prendo dal tooltip se mancano
            const coordsEl = el.querySelector('.planet-koords');
            let raw = coordsEl ? coordsEl.textContent.replace(/[^0-9:]/g, '') : '';
            if (!raw.match(/^\d+:\d+:\d+$/)) {
                const tip = link.getAttribute('data-tooltip-title') || '';
                const cm  = tip.match(/\[(\d+:\d+:\d+)\]/);
                raw = cm ? cm[1] : '';
            }
            const m = raw.match(/^(\d+):(\d+):(\d+)$/);
            if (!m) return [];
            return [{ id, name: nameEl?.textContent.trim() || '', coords: raw, pos: parseInt(m[3]) }];
        });
    }

    function captureLifeformsFromSidebar() {
        const LF_TOOLTIP = {
            'humans': 'Humans', 'umani': 'Humans', 'menschen': 'Humans', 'humains': 'Humans',
            'rocktal': 'Rocktal',
            'mechas': 'Mechas', 'mecha': 'Mechas',
            'kaelesh': 'Kaelesh'
        };
        for (const el of document.querySelectorAll('#planetList .smallplanet')) {
            const link = el.querySelector('.planetlink');
            if (!link) continue;
            let id = null;
            try { id = parseInt(new URL(link.href, location.origin).searchParams.get('cp')) || null; } catch { /* link senza URL valido: pianeta senza id */ }
            if (!id) continue;
            const tip = link.getAttribute('data-tooltip-title') || '';
            const lfm = tip.match(/(?:forma di vita|lifeform|lebensform|forme de vie):\s*(\w+)/i);
            if (!lfm) continue;
            const name = LF_TOOLTIP[lfm[1].toLowerCase()] || null;
            if (name) d.planetLifeforms[id] = name;
        }
    }

    // _savedAt: quando i dati sono stati raccolti nel gioco (diagnostica sync in OValue)
    function save() { d._savedAt = Date.now(); GM_setValue(STORAGE_KEY, d); }

    // ── CLASSE ALLEANZA ──────────────────────────────────────────────────────
    // Rileva la classe alleanza dal DOM già presente nella pagina che l'utente ha aperto
    // (tipicamente la pagina Alleanza). Leggere il DOM di una pagina caricata dall'utente
    // NON è una chiamata di background e non genera attività in galassia (AGENTS.md §4):
    // nessun fetch dedicato, nessun timer, nessun cambio pianeta.
    // Priorità: classe CSS language-neutral (robusta e indipendente dalla lingua) →
    // fallback su tooltip a parole chiave, ristretto agli elementi che sono davvero
    // l'indicatore di classe alleanza (evita falsi positivi su nomi membri, ecc.).
    function detectAllianceClass() {
        const candidates = document.querySelectorAll(
            '.allianceclass.sprite, .sprite.allianceclass, [class*="allianceclass"] .sprite, [class*="allianceclass"]'
        );
        for (const el of candidates) {
            const cls = ALLIANCE_CLASS_CSS.find(c => el.classList.contains(c));
            if (cls) return cls;
        }
        // Fallback lingua-dipendente (IT/EN/DE/FR) SOLO su elementi realmente marcati come classe alleanza
        for (const el of document.querySelectorAll('[class*="allianceclass"][data-tooltip-title], [class*="allianceClass"][data-tooltip-title]')) {
            const t = el.getAttribute('data-tooltip-title') || '';
            if (/(commerciante|trader|händler|handler|commer[çc]ant)/i.test(t)) return 'trader';
            if (/(guerriero|warrior|krieger|guerrier)/i.test(t))               return 'warrior';
            if (/(ricercatore|researcher|forscher|chercheur)/i.test(t))        return 'researcher';
        }
        return null;
    }

    function collectAllianceClass() {
        const detected = detectAllianceClass();
        if (!detected) return;
        d.alliance_collected = true;
        if (d.allianceClass !== detected) d.allianceClass = detected;
        save();
        updatePanel();
    }

    // ── SOVRACCARICO CRAWLER ─────────────────────────────────────────────────
    // Il fattore di produzione crawler (0..150%, il sovraccarico >100% solo per Collezionisti)
    // NON è nell'API accountInfo: esiste solo sulla pagina Impostazioni risorse, come
    // <select name="productionFactor[217]"> con l'opzione selezionata = fattore corrente.
    // Lo leggiamo dal DOM della pagina che l'utente ha aperto (nessun fetch di background,
    // nessun cp=: AGENTS.md §4). È per-pianeta → serve visitare ogni pianeta ("girare i pianeti").
    // OValue modella l'overload come booleano (×1.5 = 150%): overload = fattore > 100%.
    function detectCrawlerFactor() {
        const sel = document.querySelector(
            'select[name="productionFactor[217]"], [data-ipi-hint="ipiResourcesetting217"] select'
        );
        if (!sel) return null;
        const raw = sel.value || (sel.querySelector('option[selected]') || {}).value;
        const n = parseInt(raw);
        return Number.isFinite(n) ? n : null;
    }

    // ── ENERGIA E PERCENTUALE MINIERA ────────────────────────────────────────
    // Spiegano perché OGame produce meno del calcolo. accountInfo non le espone: si leggono
    // dal DOM delle pagine che il giocatore apre (nessun fetch, nessun cp=).
    const numbersIn = (html) => (String(html || '').replace(/<[^>]*>/g, ' ')
        .match(/[-+]?\d[\d.,'\u00a0\u202f]*/g) || []).map(n => parseInt(n.replace(/[^\d-]/g, ''), 10));

    // Barra risorse in alto: saldo e, dal tooltip, prodotta/consumata del pianeta attivo.
    function readEnergyBar() {
        const el = document.querySelector('#resources_energy');
        const raw = el && el.getAttribute('data-raw');
        const balance = raw == null || raw === '' ? NaN : Math.round(Number(raw));
        if (!Number.isFinite(balance)) return null;
        const box = document.querySelector('#energy_box');
        const tip = box ? (box.getAttribute('data-tooltip-title') || box.getAttribute('title') || '') : '';
        const [avail, made, used] = numbersIn(tip.split('|').pop());
        // I tre numeri valgono solo se tornano fra loro (saldo = prodotta - consumata)
        const ok = used && avail === balance && Math.abs(made - Math.abs(used) - balance) <= 1;
        return { balance, ratio: ok ? Math.max(0, Math.min(1, made / Math.abs(used))) : null };
    }

    function collectEnergy() {
        if (getPlanetType() === 'moon') return;
        const planetId = getPlanetId();
        const energy = planetId == null ? null : readEnergyBar();
        if (!energy) return;
        d.pageCheck = d.pageCheck || {};
        const old = d.pageCheck[planetId];
        // Si salva solo se cambia qualcosa di utile: un salvataggio avvisa anche OValue
        const same = old && old.balance != null &&
            (energy.balance >= 0 ? old.balance >= 0 : old.balance === energy.balance && old.ratio === energy.ratio);
        if (same) return;
        d.pageCheck[planetId] = { ...old, ...energy, energyAt: Date.now() };
        save();
    }

    // "740.366,7" · "1,175,486.903" · "36.882": con due separatori diversi l'ultimo è il
    // decimale; uno solo, ripetuto o seguito da tre cifre, separa le migliaia.
    const decimalIn = (text) => {
        const s = String(text || '').replace(/[^\d.,]/g, '');
        if (!/\d/.test(s)) return NaN;
        const i = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
        const sep = s[i], other = sep === '.' ? ',' : '.';
        const isDecimal = i >= 0 && s.indexOf(sep) === i && (s.includes(other) || s.length - i - 1 !== 3);
        return isDecimal ? Number(`${s.slice(0, i).replace(/\D/g, '')}.${s.slice(i + 1)}`) : Number(s.replace(/\D/g, ''));
    };
    // Metallo di una riga della tabella: 1 miniera, 45 conversione in litio, 1006 bonus LF
    const settingsRow = (techId) => {
        const cell = document.querySelector(`tr[data-techid="${techId}"] td[data-resourceidx="metal"]`);
        const span = cell && cell.querySelector('[data-tooltip-title]');
        const value = span ? decimalIn(span.getAttribute('data-tooltip-title')) : NaN;
        return Number.isFinite(value) ? { value, spent: cell.classList.contains('overmark') } : null;
    };

    function collectMineFactor(planetId) {
        const sel = document.querySelector('select[name="productionFactor[1]"], select[name="last1"], [data-ipi-hint="ipiResourcesetting1"] select');
        const minePct = sel ? parseInt(sel.value || (sel.querySelector('option[selected]') || {}).value) : NaN;
        const m = (document.querySelector('.factorkey')?.textContent || '').match(/(\d+)\s*%/);
        const mine = settingsRow(1), conversion = settingsRow(45), lfRow = settingsRow(1006);
        if (!Number.isFinite(minePct) && !m && !mine) return;
        d.pageCheck = d.pageCheck || {};
        d.pageCheck[planetId] = {
            ...d.pageCheck[planetId],
            ...(Number.isFinite(minePct) ? { minePct } : {}),
            ...(m ? { energyPct: parseInt(m[1]) } : {}),
            // Metallo/h convertito in litio e bonus LF davvero attivo (% della miniera)
            ...(mine ? { lithiumMetal: conversion && conversion.spent ? conversion.value : 0 } : {}),
            ...(mine && mine.value > 0 && lfRow ? { lfPct: lfRow.value / mine.value * 100 } : {}),
            pageAt: Date.now()
        };
        save();
    }

    function collectResourceSettings() {
        if (getPlanetType() === 'moon') return;    // le lune non hanno crawler
        const planetId = getPlanetId();
        if (planetId == null) return;
        collectMineFactor(planetId);
        const factor = detectCrawlerFactor();
        if (factor === null) return;               // non rilevato → non sovrascrivere
        d.crawlerFactorByPlanet = d.crawlerFactorByPlanet || {};
        d.crawlerFactorByPlanet[planetId] = factor;
        if (d.overloadCheck && d.overloadCheck[planetId]) d.overloadCheck[planetId].result = 'page';
        // Aggiorna anche il pianeta già letto dall'impero, se presente
        if (Array.isArray(d.planets)) {
            const p = d.planets.find(p => p.id === planetId);
            if (p) p.overload = factor > 100;
        }
        save();
        updatePanel();
    }

    // ── RACCOLTA DATI ────────────────────────────────────────────────────────

    async function collectUniverseInfo() {
        d.playerName   = d.playerName   || getPlayerName();
        d.universeName = d.universeName || meta('ogame-universe-name') || '';
        if (!d.universeSpeed || d.universeSpeed === 1)
            d.universeSpeed = parseInt(meta('ogame-universe-speed')) || 1;

        // Una volta sola per universo: con velocità 1 la condizione resterebbe sempre vera
        // e la richiesta partirebbe a ogni pagina.
        if ((!d.universeName || d.universeSpeed === 1) && !d.serverDataAt) {
            try {
                const resp = await fetch('/api/serverData.xml');
                if (!resp.ok) throw new Error('serverData HTTP ' + resp.status);
                const text = await resp.text();
                const xml  = new DOMParser().parseFromString(text, 'text/xml');
                d.universeName  = xml.querySelector('name')?.textContent  || d.universeName;
                d.universeSpeed = parseInt(xml.querySelector('speed')?.textContent) || d.universeSpeed;
                if (d.universeName) d.serverDataAt = Date.now();
            } catch (e) {
                console.warn('[OValue Exporter] serverData.xml non disponibile:', e.message);
            }
        }
        save();
        updatePanel();
    }

    function captureLifeform(retries = 6) {
        if (getPlanetType() === 'moon') return;
        const planetId = getPlanetId();
        if (!planetId) return;

        const icon = document.querySelector('#lifeform .lifeform-item-icon');
        if (!icon) {
            if (retries > 0) setTimeout(() => captureLifeform(retries - 1), 500);
            return;
        }

        let detected = 'none';
        for (const [cls, name] of Object.entries(LIFEFORM_CLASS)) {
            if (icon.classList.contains(cls)) { detected = name; break; }
        }
        if (d.planetLifeforms[planetId] !== detected) {
            d.planetLifeforms[planetId] = detected;
            d.levelsChangedAt = Date.now();
            save();
            updatePanel();
        }
    }

    function collectOverview() {
        d.playerName = getPlayerName() || d.playerName;

        // Classe giocatore: usa CSS class (language-neutral), salva valore neutro
        const sprite = document.querySelector('#characterclass .sprite');
        if (sprite) {
            if      (sprite.classList.contains('miner'))    d.playerClass = 'collector';
            else if (sprite.classList.contains('warrior'))  d.playerClass = 'general';
            else if (sprite.classList.contains('explorer')) d.playerClass = 'explorer';
        }

        d.overview_collected = true;
        // Opportunistico: alcune versioni OGame mostrano la classe alleanza in overview.
        // Se presente la leggiamo qui (stesso DOM già caricato), altrimenti resta la
        // rilevazione sulla pagina Alleanza.
        const ac = detectAllianceClass();
        if (ac) { d.allianceClass = ac; d.alliance_collected = true; }
        captureLifeformsFromSidebar();
        captureLifeform();
        save();
        updatePanel();
    }

    function collectLFBonuses() {
        const bonuses = { metal: '0%', classBonus: '0%' };
        const activeResearches = [];

        // --- Estrai bonus totali per categoria dalla sezione subCategory ---
        // La pagina usa elementi con .subCategoryTitle + .subCategoryBonus dentro wrapper vari.
        // Tentiamo sia [data-toggable] (struttura vecchia) che ricerca diretta delle coppie titolo+bonus.
        document.querySelectorAll('[data-toggable]').forEach(el => {
            const key = el.getAttribute('data-toggable');
            if (!key) return;
            if (/^\d{3,5}$/.test(key)) {
                const id = parseInt(key);
                if (id >= 1000 && id < 5000) activeResearches.push(id);
                return;
            }
            const titleEl = el.querySelector('.subCategoryTitle');
            const bonusEl = el.querySelector('.subCategoryBonus');
            if (!titleEl || !bonusEl) return;
            const title = (titleEl.getAttribute('aria-label') || titleEl.textContent).trim();
            const bonus = bonusEl.textContent.replace(/Totale:|Total:|Gesamt:|Total\s*:/gi, '').trim();
            if (!bonus) return;
            if (/^(Metallo|Metal|Metall|M[eé]tal)$/i.test(title))  bonuses.metal = bonus;
            if (/^(Collezionista|Collector|Sammler|Collecteur)$/i.test(title)) bonuses.classBonus = bonus;
        });

        // Fallback: cerca la sezione Metallo cercando la coppia titolo+bonus più vicina
        if (bonuses.metal === '0%') {
            document.querySelectorAll('.subCategoryTitle').forEach(titleEl => {
                const title = titleEl.textContent.trim();
                if (!/^(Metallo|Metal|Metall|M[eé]tal)$/i.test(title)) return;
                const parent = titleEl.closest('div, section, li') || titleEl.parentElement;
                if (!parent) return;
                const bonusEl = parent.querySelector('.subCategoryBonus');
                if (!bonusEl) return;
                bonuses.metal = bonusEl.textContent.replace(/Totale:|Total:|Gesamt:|Total\s*:/gi, '').trim() || '0%';
            });
        }

        // --- Estrai livello della lifeform attiva dalla pagina lfbonuses ---
        // Struttura: <div class="lifeform-item-icon small lifeformX"><span>LVL</span></div>
        const lfLevels = d.lfLevels || {};
        const activeIcon = document.querySelector('.lifeform-item-icon.small[class*="lifeform"]');
        if (activeIcon) {
            const cls = Array.from(activeIcon.classList).find(c => /^lifeform\d$/.test(c));
            const span = activeIcon.querySelector('span');
            if (cls && span) {
                const species = cls.replace('lifeform', '');
                const lvl = parseInt(span.textContent.trim()) || 0;
                if (lvl > 0) lfLevels[species] = lvl;
            }
        }
        // Fallback: struttura <lifeform-item> (alcune versioni OGame)
        document.querySelectorAll('lifeform-item').forEach(item => {
            const icon = item.querySelector('.lifeform-item-icon');
            const lvl  = item.querySelector('.currentlevel strong');
            if (!icon || !lvl) return;
            const cls = Array.from(icon.classList).find(c => /^lifeform\d$/.test(c));
            if (!cls) return;
            lfLevels[cls.replace('lifeform', '')] = parseInt(lvl.textContent.trim()) || 0;
        });

        d.lfBonuses = bonuses;
        d.activeResearches = activeResearches;
        d.lfLevels = lfLevels;
        d.lf_collected = true;
        captureLifeform();
        save();
        updatePanel();
    }

    // ── COSTANTI EMPIRE API ──────────────────────────────────────────────────
    // Chiavi LF edifici/ricerche: 1{specie}{tipo}{sub:02d}  tipo1=edificio tipo2=ricerca
    const LF_NUM_MAP   = { '1': 'Humans', '2': 'Rocktal', '3': 'Mechas', '4': 'Kaelesh' };
    const empireApiKey = k => /^1[1-4][12]\d{2}$/.test(k);
    const apiKeyToOgId = k => {
        const sp = parseInt(k[1]), type = parseInt(k[2]), sub = parseInt(k.slice(3));
        return String(sp * 1000 + (type === 2 ? 100 : 0) + sub);
    };
    // Edifici amplificatori LF rilevanti per OValue
    const AMP_BLD_KEYS = ['11111', '13107', '13111', '14107'];

    // Estrae ricerche + edifici amplificatori LF da un pianeta della risposta API empire.
    // Helper condiviso da applyAPIToPlanets() e collectEmpire() per evitare la duplicazione
    // della logica di decodifica chiavi (schema 1{specie}{tipo}{sub}, tipo2=ricerca).
    function parseLfFromApi(ap) {
        const lfResearch = {}, lfBuildings = {};
        for (const [k, v] of Object.entries(ap)) {
            if (empireApiKey(k) && parseInt(k[2]) === 2 && v > 0) lfResearch[apiKeyToOgId(k)] = v;
        }
        for (const k of AMP_BLD_KEYS) {
            if ((ap[k] || 0) > 0) lfBuildings[apiKeyToOgId(k)] = ap[k];
        }
        return { lfResearch, lfBuildings };
    }

    // ── ITEM: rilevamento amplificatori (condiviso DOM + buffs accountInfo) ───
    // I tooltip DOM sono nella forma "Nome item|<html descrizione>": per riconoscere
    // l'item si usa solo la parte prima della pipe, altrimenti il testo della
    // descrizione (che cita spedizioni, percentuali, ecc.) falsa il match.
    // I buff di accountInfo espongono già il solo nome → stessa funzione.
    function itemName(t) {
        return String(t || '').split('|')[0].trim();
    }

    // Item legati alle spedizioni: non toccano la produzione dei pianeti.
    // Es. "Amplificatore risorse per spedizioni (25 %)" ha lo stesso prefisso
    // dell'amplificatore di produzione → senza questo filtro verrebbe conteggiato.
    const EXPEDITION_ITEM_RE = /spedizion|expedition|exp[ée]dition/i;

    // Amplificatore metallo → livello 10/20/30/40. Riconosce il nome nelle 4 lingue,
    // sia dal tooltip DOM (.item_img) sia dal campo `name` dei buff v13 (stesso testo).
    function metalAmpLevel(t) {
        const n = itemName(t);
        if (!n) return 0;
        let lvl = 0;
        if (/(?:metallo?|m[eé]tal|Metall)\s+(?:Bronzo|Bronze)\b/i.test(n) ||
            /(?:Bronze)\s+(?:Metal|Metall)/i.test(n))                                lvl = Math.max(lvl, 10);
        if (/(?:metallo?|m[eé]tal|Metall)\s+(?:Argento|Silver|Silber|Argent)\b/i.test(n) ||
            /(?:Silver)\s+(?:Metal|Metall)/i.test(n))                                lvl = Math.max(lvl, 20);
        if (/(?:metallo?|m[eé]tal|Metall)\s+(?:Oro|Gold|Or)\b/i.test(n) ||
            /(?:Gold)\s+(?:Metal|Metall)/i.test(n))                                  lvl = Math.max(lvl, 30);
        if (/(?:metallo?|m[eé]tal|Metall)\s+(?:Platino|Platinum|Platin|Platine)\b/i.test(n) ||
            /(?:Platinum)\s+(?:Metal|Metall)/i.test(n))                              lvl = Math.max(lvl, 40);
        // Tagli senza nome di metallo prezioso, con la percentuale nel nome
        // ("Metal Booster 50% (3 days)", server di test build r12).
        if (!lvl) {
            const m = n.match(/(?:metall?o?|m[eé]tal)[^\d%]*(\d+)\s*%/i);
            const pct = m ? parseInt(m[1]) : 0;
            if (pct > 0 && pct <= 100) lvl = pct;
        }
        return lvl;
    }

    // Amplificatore di risorse (produzione pianeta) → percentuale dal nome.
    // Nome reale nello shop IT: "Amplificatore di risorse (20 %) Bronzo" — percentuale
    // fra parentesi e suffisso di tier finale (tutti i tagli sono Bronzo). Il "di" è
    // opzionale nel match perché l'omonimo item da spedizione ne fa a meno
    // ("Amplificatore risorse per spedizioni (25 %)"), ed è comunque escluso a monte.
    // Tagli attuali 15/20/25/30/40, ma la percentuale viene letta così com'è:
    // se OGame ne aggiunge una, arriva comunque nel calcolatore.
    function resourceAmpPct(t) {
        const n = itemName(t);
        if (!n || EXPEDITION_ITEM_RE.test(n)) return 0;
        const amp = n.match(/(?:Amplificatore(?:\s+di)?\s+risorse|Resource\s+(?:Amplifier|Booster)|Ressourcenverst[äa]rker|Amplificateur\s+de\s+ressources)[^\d]*(\d+)\s*%/i);
        const pct = amp ? parseInt(amp[1]) : 0;
        return (pct > 0 && pct <= 100) ? pct : 0;
    }

    // Amplificatori riconosciuti dall'uuid dell'item (campo itemUuid dei buff
    // accountInfo, attributo ref nello Shop). L'uuid identifica il TIPO di item, è
    // uguale in tutte le lingue e cambia per durata (7/30/90 giorni), quindi ogni
    // amplificatore ha più uuid. Serve soprattutto per l'amplificatore di risorse:
    // accountInfo lo chiama "Amplificatore di risorse (#amount# %) Bronzo", senza la
    // percentuale, che si ricava solo da qui.
    // Fonte: Shop IT + buff accountInfo (novembre 2026) e catalogo item dello Shop
    // (build s808, dicembre 2026, grazie a yssarile.cz), che ha più uuid per lo stesso item (varianti 1g/7g/
    // 30g/90g, buddy, eventi). Un uuid assente ricade sul nome; `buffNames` nell'export
    // mostra gli uuid nuovi da aggiungere.
    const AMP_BY_UUID = {
        // Amplificatore di metallo → item (10/20/30/40)
        'de922af379061263a56d7204d1c395cefcfb7d75': ['metal', 10],
        'edba0cd47829a8ca25bfe22d8dba4dd22a3d3223': ['metal', 10],
        '8a469c50ed10b78eaf872ea766ca66495da31a17': ['metal', 10],
        'aa8d69b5eef76d250255e9f82108a5d76462d4eb': ['metal', 10],
        '9ce31395cbd1e60d29e0770b9e20c6eb6053a344': ['metal', 10],
        'c3c5983fdc4e44fbd97c03f1d2e5aa8842bad12f': ['metal', 10],
        'b956c46faa8e4e5d8775701c69dbfbf53309b279': ['metal', 10],   // 1 giorno, punti amico
        'b1ce85c1e70c6cb3ea1ed6974fe4140638ceb6d2': ['metal', 20],
        'f6dc16cef5cf29a9a29703f1ae203c9137e7c000': ['metal', 20],
        '182d43d43592c2325a242a3182cc95486cd6b76e': ['metal', 20],
        '13f3d11b15d8b84208d92e570e93d8595085ec5f': ['metal', 30],
        'b451cd4884ce50b95156bceb29737df04c783308': ['metal', 30],
        'a31648d2fbaa981f8756fa27e92322371a594e8d': ['metal', 40],
        // 50% e 60% (3 e 7 giorni): per ora solo sul server di test (build r12)
        '4d2a9839deeb1a1595eb97b8e35f4cb1c1f5ef22': ['metal', 50],
        '8041d2ea7f806c53ac21e7efc5763a09373e3871': ['metal', 50],
        '4f883dd61bb3340f8245d6a9da6dc50815430bc6': ['metal', 60],
        '0c4134dedb4375c05968666e46e528d4a339cecb': ['metal', 60],
        'ba85cc2b8a5d986bbfba6954e2164ef71af95d4a': ['metal', 20],
        '6f44dcd2bd84875527abba69158b4e976c308bbc': ['metal', 20],
        '742743b3b0ae1f0b8a1e01921042810b58f12f39': ['metal', 20],
        '05294270032e5dc968672425ab5611998c409166': ['metal', 30],
        '21c1a65ca6aecf54ffafb94c01d0c60d821b325d': ['metal', 30],
        '6fecb993169fe918d9c63cd37a2e541cc067664e': ['metal', 30],
        'ca34cab42a4d7ad7e6e6f6a78da60c15b93ee12d': ['metal', 30],
        'a83cfdc15b8dba27c82962d57e50d8101d263cfb': ['metal', 40],
        'ca7f903a65467b70411e513b0920d66c417aa3a2': ['metal', 40],
        'c690f492cffe5f9f2952337e8eed307a8a62d6cf': ['metal', 40],
        '0fe8a0ef6f1b9a1b080c0a63fd683933fbc361d2': ['metal', 40],
        'f987d3c403a49959b267f18f137a19c879d3f020': ['metal', 40],
        // Amplificatore di risorse (produzione pianeta) → itemCustom (%)
        // 7 giorni
        'bcb20e54eb10a87ba790afeaab17b83535f4d61d': ['resource', 15],
        'd0d2170c7aaf21307de7eeada3b80fe3cf3c651e': ['resource', 15],
        'f9d1b87629cce6b6facaa7e8cb7eeee496a9e081': ['resource', 20],
        'fb789353aaf19ff8a9dd2647e443793d44e776fc': ['resource', 20],
        '921d52e3c3fbfaec9962a0c58978c8549b75efe4': ['resource', 25],
        '93a105a1653413d2085830d994ddb3dcebd49e31': ['resource', 25],
        '7c3a3f09ec8e319e23755a2d9af8d46f8be9e5f3': ['resource', 30],
        'babda88faa3befeb7d63660b0302b8a836885d33': ['resource', 40],
        'f1467a91383ab72ca364f78f0009bb661bcb3eaa': ['resource', 40],
        // Server di test (build r12): 10%/20% da 3 e 7 giorni, e i due "ALLBOOST" col
        // nome non ancora tradotto (LOCA_PREMIUM_ITEM_ALLBOOST20/40), che il nome
        // non riconoscerebbe.
        '7523e903eaa24a47209268c8312e49f48844291f': ['resource', 10],
        '0b5495f7909a95a6ffcce5fca99a541f8251a16e': ['resource', 10],
        '888f6c03930c049b6e2b33cea5e3f2f3d9386eff': ['resource', 20],
        '794a6b92c254d0b50b4fb1fbc43c151d0a874f31': ['resource', 20],
        'd15eb1d93c938ac20a453e6362752b91572f8c4d': ['resource', 40],
        // 30 e 90 giorni
        '302b246f44585109ca5b3ed94178707d7d4c32c0': ['resource', 15],
        '828c11637d6177cf7369dddeffa63521d9f05c8c': ['resource', 15],
        'beff9da8ce9ed2a03f73fb412347ef02adf4e9f4': ['resource', 20],
        'bfc5896632e0d809947dac4d8ced39ad7974f686': ['resource', 20],
        'f76a859138dab12d181590ff46bb11d0be5b79bd': ['resource', 25],
        '4fa71c28e076fd5a5f1fdba2d83b9537e7557295': ['resource', 25],
        'be06b5c24ec29aadfe9e348ec022e698a5367dd0': ['resource', 30],
        '98fb2c053a8bd8608e9a307fe6f94e9b87754504': ['resource', 30],
        // 30% da 7 giorni (fuori dallo Shop: pacchi/eventi). Verificato sulla produzione
        // reale di accountInfo: +30% della base miniera sul pianeta.
        'c2448fc38c14bbf92ef5f072ff73117301d604e9': ['resource', 30],
        '8cc0f382c3e6bb0751b42b8e9b9a0d3648313f25': ['resource', 40],
        '370a7d4f976480fa054ef23068c442fc6e476301': ['resource', 40]
    };

    // Amplificatore di risorse riconosciuto dal nome ma senza percentuale leggibile
    // (accountInfo: "(#amount# %)"). Il chiamante usa allora un'altra fonte.
    function isResourceAmpName(t) {
        const n = itemName(t);
        return !!n && !EXPEDITION_ITEM_RE.test(n) &&
            /Amplificatore(?:\s+di)?\s+risorse|Resource\s+(?:Amplifier|Booster)|Ressourcenverst[äa]rker|Amplificateur\s+de\s+ressources/i.test(n);
    }

    // Estrae dall'array `buffs` di un pianeta accountInfo (v13) gli unici item che
    // incidono sulla produzione: amplificatore metallo (item) e amplificatore risorse
    // (itemCustom), per-pianeta come nel DOM. Gli altri item (slot flotta, spedizioni,
    // energia…) servivano solo al vecchio tracker scadenze e non vengono più letti.
    // `names` = nomi grezzi di tutti i buff del pianeta: finiscono nell'export
    // (d.buffNames) come diagnostica, così una segnalazione mostra lingua e nome
    // reale di un item che non viene riconosciuto.
    // Ordine: uuid (indipendente dalla lingua) → nome. `itemCustomUnknown` = c'è un
    // amplificatore di risorse attivo ma né l'uuid né il nome dicono la percentuale.
    function parseBuffs(buffs) {
        let item = 0, itemCustom = 0, itemCustomUnknown = false;
        const names = [];
        for (const b of (Array.isArray(buffs) ? buffs : [])) {
            const name = (b && b.name) || '';
            const uuid = (b && b.itemUuid) || null;
            if (!name && !uuid) continue;
            names.push({ name, uuid, rarity: (b && b.rarity) || null });
            const known = uuid ? AMP_BY_UUID[String(uuid).toLowerCase()] : null;
            if (known) {
                if (known[0] === 'metal') item = Math.max(item, known[1]);
                else itemCustom = Math.max(itemCustom, known[1]);
                continue;
            }
            const ml = metalAmpLevel(name);
            if (ml) { item = Math.max(item, ml); continue; }
            const rp = resourceAmpPct(name);
            if (rp) itemCustom = Math.max(itemCustom, rp);
            else if (isResourceAmpName(name)) itemCustomUnknown = true;
        }
        return { item, itemCustom, itemCustomUnknown: itemCustomUnknown && !itemCustom, names };
    }

    // Amplificatori di un pianeta dai buffs accountInfo. accountInfo elenca TUTTI gli
    // item attivi del pianeta, quindi è autorevole anche quando un item manca: un
    // amplificatore scaduto deve tornare a 0 (prima restava il valore vecchio).
    // Restituisce null se il pianeta non viene da accountInfo (endpoint empire legacy,
    // nessun campo buffs): in quel caso il chiamante tiene la sua fonte di ripiego.
    // itemCustom = null: amplificatore di risorse attivo ma percentuale ignota (uuid
    // nuovo) → il chiamante tiene il valore noto (Panoramica) o legge il DOM (Impero).
    function buffsAmplifiers(ap, planetId) {
        if (!ap || !ap._fromAccountInfo) return null;
        const parsed = parseBuffs(ap.buffs);
        if (planetId != null) {
            d.buffNames = d.buffNames || {};
            d.buffNames[planetId] = parsed.names;
        }
        return { item: parsed.item, itemCustom: parsed.itemCustomUnknown ? null : parsed.itemCustom };
    }

    // Chiama l'API empire (LEGACY, server pre-v13). Su OGame v13 questo endpoint
    // risponde 405 Method Not Allowed → usato solo come fallback dopo accountInfo.
    async function callEmpireAPI() {
        const resp = await fetch(
            `https://${window.location.host}/game/index.php?page=ajax&component=empire&ajax=1&planetType=0&asJson=1`,
            { headers: { 'X-Requested-With': 'XMLHttpRequest' } }
        );
        if (!resp.ok) throw new Error('empire HTTP ' + resp.status);
        const json = await resp.json();
        return JSON.parse(json.mergedArray).planets || [];
    }

    // ── ACCOUNTINFO — OGame v13 External Data Export (fonte primaria) ─────────
    // Endpoint ufficiale, unica risposta con TUTTI i pianeti: miniere, navi, difese,
    // edifici/ricerche LF, produzione oraria reale, ufficiali, classi, livelli LF.
    // ID ufficiali (verificati su alaingilbert/ogame): specie 701..704 → LF 1..4;
    // characterClassId 1=Collector 2=General 3=Discoverer; allianceClassId 1=Warrior
    // 2=Trader 3=Researcher.
    const CHAR_CLASS_ID  = { 1: 'collector', 2: 'general', 3: 'explorer' };
    const ALLY_CLASS_ID  = { 1: 'warrior', 2: 'trader', 3: 'researcher' };

    async function callAccountInfo() {
        const resp = await fetch(
            `https://${window.location.host}/game/index.php?page=componentOnly&component=externaldataexport&action=accountInfo&asJson=1`,
            { headers: { 'X-Requested-With': 'XMLHttpRequest' } }
        );
        if (!resp.ok) throw new Error('accountInfo HTTP ' + resp.status);
        return resp.json();
    }

    // Converte un pianeta accountInfo nella forma "flat" (chiavi numeriche) che
    // applyAPIToPlanets()/collectEmpire() già consumano: così tutta la logica di
    // merge esistente resta invariata e riusiamo empireApiKey()/apiKeyToOgId().
    function accToFlatPlanet(p) {
        const flat = {};
        for (const src of ['buildings', 'ships', 'defenses', 'speciesBuildings', 'speciesResearches']) {
            for (const [k, v] of Object.entries(p[src] || {})) flat[k] = v;
        }
        flat.id = p.id; flat.planetID = p.id;
        // selectedSpeciesId 703 → lifeform '3' (LF_NUM_MAP)
        flat.lifeform = p.selectedSpeciesId ? (p.selectedSpeciesId - 700) : 0;
        flat.coords = `${p.galaxy}:${p.system}:${p.position}`;
        flat.buffs = Array.isArray(p.buffs) ? p.buffs : [];  // item attivi (amplificatori + booster impero)
        flat._fromAccountInfo = true;  // buffs autorevoli: assenza di un item = item non attivo
        return flat;
    }

    // Applica i dati account-level di accountInfo (classi, livelli LF, ufficiali)
    // SENZA toccare d.planets (gestiti dai consumer della forma flat).
    function applyAccountInfoMeta(acc) {
        if (!acc) return;
        if (acc.playerName) d.playerName = d.playerName || acc.playerName;
        if (CHAR_CLASS_ID[acc.characterClassId]) d.playerClass = CHAR_CLASS_ID[acc.characterClassId];
        // Classe alleanza dall'ID ufficiale (autorevole, language-neutral, nessuna
        // dipendenza dai selettori DOM della pagina Alleanza).
        if (acc.allianceClassId != null) {
            d.allianceClass = ALLY_CLASS_ID[acc.allianceClassId] || 'none';
            d.alliance_collected = true;
        }
        // Livelli lifeform per specie (701..704 → 1..4)
        if (acc.species && acc.species.values) {
            d.lfLevels = d.lfLevels || {};
            for (const [sp, info] of Object.entries(acc.species.values)) {
                const n = String(parseInt(sp) - 700);
                if (info && info.level > 0) d.lfLevels[n] = info.level;
            }
        }
        // Ufficiali: solo attivo/non attivo, da accountInfo. Servono a OValue per il
        // Geologo e lo staff completo (produzione); le scadenze non vengono più lette.
        if (acc.officers) {
            const off = {};
            for (const role of OFFICER_ROLES) off[role] = { active: !!acc.officers[role] };
            d.officers = off;
        }

        // Produzione oraria reale di metallo per pianeta: serve a dedurre il sovraccarico
        // crawler (inferOverloadFromProduction), che non è nei dati di accountInfo.
        if (acc.planets) {
            d.realMetal = {};
            d.realLifeforms = {};
            d.scannerLevels = {};
            d.realAt = Date.now();
            for (const [pid, p] of Object.entries(acc.planets)) {
                // Lo zero è un dato (produzione ferma), il campo assente no
                const m = p && p.production && p.production.metal;
                // (con la conversione in litio può anche essere negativo)
                if (m != null && Number.isFinite(Number(m))) d.realMetal[pid] = Number(m);
                // Scanner di anomalie (struttura 45): converte metallo in litio
                const scanner = Number(p && p.buildings && p.buildings['45']);
                if (scanner > 0) d.scannerLevels[pid] = scanner;
                // Specie secondo accountInfo: solo confronto, non sostituisce quella letta dal DOM
                const lf = p && LF_NUM_MAP[String((p.selectedSpeciesId || 0) - 700)];
                if (lf) d.realLifeforms[pid] = lf;
            }
        }

        // Ricerche LF ATTIVE per pianeta, direttamente dall'API — così la sezione
        // "Ricerche LF" si completa senza dover aprire ogni pianeta.
        // selectedSpeciesTechnologyIds = slot tech attivi (edifici + ricerche): filtriamo
        // le sole RICERCHE (tipo=2) e prendiamo il livello da speciesResearches.
        // I livelli di TUTTE le ricerche (attive e non) restano comunque in p.lfResearch
        // (da speciesResearches), quindi non serve leggere la pagina Impero per le LF non attive.
        if (acc.planets) {
            d.planetResearches = d.planetResearches || {};
            const activeUnion = new Set(Array.isArray(d.activeResearches) ? d.activeResearches : []);
            for (const [pid, p] of Object.entries(acc.planets)) {
                const levels = p.speciesResearches || {};
                const res = {};
                for (const tid of (p.selectedSpeciesTechnologyIds || [])) {
                    const k = String(tid);
                    if (!empireApiKey(k) || parseInt(k[2]) !== 2) continue; // solo ricerche
                    const lvl = levels[k] || 0;
                    if (lvl > 0) {
                        const ogId = apiKeyToOgId(k);
                        res[ogId] = lvl;
                        activeUnion.add(parseInt(ogId));
                    }
                }
                if (Object.keys(res).length) d.planetResearches[pid] = res;
            }
            d.activeResearches = [...activeUnion];
            if (Object.keys(d.planetResearches).length) {
                // Le ricerche attive (e i livelli) arrivano dall'API: la pagina Bonus LF
                // serviva solo per l'aggregato % di fallback, ora non necessario.
                d.lf_collected = true;
                d.lf_from_api = true;
            }
        }
    }

    // Sorgente unica di "pianeti API" in forma flat: prova accountInfo (v13),
    // poi ricade sul vecchio endpoint empire (server pre-v13). Chiamata SOLO al
    // page-load, mai in polling/loop (§4.1), una sola risposta per tutti i pianeti,
    // nessun cp= (§4.2).
    async function fetchApiPlanets() {
        try {
            const acc = await callAccountInfo();
            if (acc && acc.planets && Object.keys(acc.planets).length) {
                applyAccountInfoMeta(acc);
                const plasma = acc.researches ? acc.researches['122'] : null;
                d.empire_source = 'accountInfo';
                return Object.values(acc.planets).map(p => {
                    const flat = accToFlatPlanet(p);
                    if (plasma != null && flat['122'] == null) flat['122'] = plasma; // plasma = ricerca account-wide
                    return flat;
                });
            }
        } catch (e) {
            console.warn('[OValue Exporter] accountInfo non disponibile, fallback empire:', e.message);
        }
        // Fallback legacy (sui server v13 dà 405 → array vuoto → i consumer usano il DOM)
        d.empire_source = 'empire';
        try { return await callEmpireAPI(); } catch { return []; }
    }

    // Sovraccarico crawler dedotto dalla produzione reale (accountInfo `production.metal`),
    // senza aprire le Impostazioni risorse: per ogni pianeta si calcola la produzione con
    // crawler al 100% e al 150% e si tiene il valore che coincide con quella reale.
    // Solo Collezionista (per le altre classi il sovraccarico non ha effetto). Esiti in
    // d.overloadCheck[id] (anche diagnostica nell'export):
    //   'api'    → dedotto, scritto in crawlerFactorByPlanet (100 o 150);
    //   'capped' → crawler al tetto del +50% in entrambi i casi: il sovraccarico non
    //              cambia nulla, non serve leggerlo;
    //   'nomatch'→ nessuno dei due coincide (energia insufficiente, miniere sotto il
    //              100%, dati incompleti…): resta la lettura dalla pagina, se c'è.
    // Nessuna chiamata: usa la risposta accountInfo già scaricata e i dati raccolti.
    const OVERLOAD_TOLERANCE = 0.005;   // scarto relativo massimo per accettare un calcolo
    function inferOverloadFromProduction() {
        if (d.playerClass !== 'collector' || !d.realMetal || !Array.isArray(d.planets)) return;
        const model = buildProductionModel();
        const lfPct = lfResearchPercent(model.planets);
        d.overloadCheck = {};
        d.crawlerFactorByPlanet = d.crawlerFactorByPlanet || {};
        d.planets.forEach((p, i) => {
            const real = d.realMetal[p.id];
            const mp = model.planets[i];
            if (!real || !mp || !(parseInt(mp.crawlers) > 0)) return;
            const h100 = planetHourlyMetal({ ...mp, overload: false }, model.settings, lfPct);
            const h150 = planetHourlyMetal({ ...mp, overload: true }, model.settings, lfPct);
            const check = { real: Math.round(real), calc100: Math.round(h100), calc150: Math.round(h150) };
            const e100 = Math.abs(h100 - real) / real, e150 = Math.abs(h150 - real) / real;
            if (Math.abs(h150 - h100) / real < OVERLOAD_TOLERANCE) {
                check.result = 'capped';
            } else if (e150 <= OVERLOAD_TOLERANCE && e100 > OVERLOAD_TOLERANCE) {
                check.result = 'api'; d.crawlerFactorByPlanet[p.id] = 150; p.overload = true;
            } else if (e100 <= OVERLOAD_TOLERANCE && e150 > OVERLOAD_TOLERANCE) {
                check.result = 'api'; d.crawlerFactorByPlanet[p.id] = 100; p.overload = false;
            } else {
                check.result = 'nomatch';
            }
            d.overloadCheck[p.id] = check;
        });
    }

    // Costruisce/aggiorna d.planets dalla sidebar + dati API.
    // Usato quando non siamo sulla pagina Impero (nessun DOM .planet disponibile).
    // Preserva i dati già raccolti (items, lifeformLevel, overload) se esistenti.
    // via: 'overview' (caricamento Panoramica) | 'refresh' (pulsante ↻), solo diagnostica.
    function applyAPIToPlanets(apiPlanets, via = 'overview') {
        const sidebar = getSidebarPlanets();
        if (!sidebar.length) return false;

        d.planets = sidebar.map(sp => {
            // Cerca per id o planetID (i due campi possono essere diversi nell'API)
            const ap = apiPlanets.find(a =>
                String(a.id) === String(sp.id) || String(a.planetID) === String(sp.id)
            ) || null;

            const existing = Array.isArray(d.planets)
                ? (d.planets.find(p => p.id === sp.id) || {})
                : {};

            let lfResearch = existing.lfResearch || {}, lfBuildings = existing.lfBuildings || {};
            let item = existing.item || 0, itemCustom = existing.itemCustom || 0;
            let ampUnknown = existing.ampUnknown || false;
            if (ap) {
                ({ lfResearch, lfBuildings } = parseLfFromApi(ap));
                // Salva razza dall'API se non già catturata via DOM
                const lfFromAPI = LF_NUM_MAP[String(ap.lifeform || '')] || null;
                if (lfFromAPI && !d.planetLifeforms[sp.id]) {
                    d.planetLifeforms[sp.id] = lfFromAPI;
                }
                // Amplificatori per-pianeta dai buffs accountInfo (v13): si idratano
                // senza aprire la pagina Impero, e si azzerano quando scadono.
                const amps = buffsAmplifiers(ap, sp.id);
                if (amps) {
                    item = amps.item;
                    // % ignota: resta il valore noto, letto dalla pagina Impero (vedi collectEmpire)
                    ampUnknown = amps.itemCustom === null;
                    if (!ampUnknown) itemCustom = amps.itemCustom;
                }
            }

            return {
                ...existing,
                id: sp.id, name: sp.name, coords: sp.coords, pos: sp.pos,
                lifeform:  d.planetLifeforms[sp.id] || existing.lifeform || null,
                metal:     ap ? (ap['1']   || 0) : (existing.metal     || 0),
                crystal:   ap ? (ap['2']   || 0) : (existing.crystal   || 0),
                deuterium: ap ? (ap['3']   || 0) : (existing.deuterium || 0),
                crawlers:  ap ? (ap['217'] || 0) : (existing.crawlers  || 0),
                human:     ap ? (ap['11106'] || 0) : (existing.human   || 0),
                magma:     ap ? (ap['12106'] || 0) : (existing.magma   || 0),
                item, itemCustom, ampUnknown,
                overload: (d.crawlerFactorByPlanet && d.crawlerFactorByPlanet[sp.id] !== undefined)
                          ? d.crawlerFactorByPlanet[sp.id] > 100 : (existing.overload || false),
                lifeformLevel: existing.lifeformLevel || 0,
                lfResearch, lfBuildings
            };
        });


        // Plasma
        const firstWithPlasma = apiPlanets.find(ap => ap['122'] != null);
        if (firstWithPlasma) d.settings.plasma = firstWithPlasma['122'] || 0;

        d.empire_collected = true;
        d.empire_api = true;
        d.planetsFrom = { via, source: 'api', at: Date.now() };
        inferOverloadFromProduction();
        return true;
    }

    // Unico punto da cui partono le chiamate accountInfo/empire (Panoramica, Impero,
    // pulsante ↻): al massimo una ogni 3 minuti, qualunque pagina la richieda
    // (AGENTS.md §4.1). Restituisce null se la chiamata è stata saltata per il throttle.
    // force=true bypassa il throttle: solo per il pulsante manuale (1 clic = 1 chiamata).
    const API_THROTTLE_MS = 3 * 60 * 1000;
    async function fetchApiPlanetsThrottled(force = false) {
        const now = Date.now();
        if (!force && (now - (d._lastEmpireAPIFetch || 0)) < API_THROTTLE_MS) return null;
        d._lastEmpireAPIFetch = now;
        save();   // il timestamp va salvato anche se la chiamata fallisce o torna vuota
        return fetchApiPlanets();
    }

    // Recupera i dati dell'impero via API da qualsiasi pagina.
    async function collectEmpireFromAPI(force = false) {
        try {
            const apiPlanets = await fetchApiPlanetsThrottled(force);
            if (!apiPlanets?.length) return;
            applyAPIToPlanets(apiPlanets, force ? 'refresh' : 'overview');
            save();
            updatePanel();
        } catch (e) {
            console.warn('[OValue Exporter] collectEmpireFromAPI failed:', e.message);
        }
    }

    async function collectEmpire() {
        let apiPlanets = [];
        try {
            // accountInfo (v13) → fallback empire; in forma flat, così il merge DOM sotto resta invariato.
            // Entro 3 minuti dall'ultima chiamata non si richiama (AGENTS.md §4.1): restano i
            // valori di quella risposta (vedi `useStored` sotto).
            const fetched = await fetchApiPlanetsThrottled();
            if (fetched) {
                apiPlanets = fetched;
                // Plasma dalla chiave globale 122
                const first = apiPlanets.find(ap => ap['122'] != null);
                if (first) d.settings.plasma = first['122'] || 0;
                d.empire_api = apiPlanets.length > 0;
            }
        } catch (e) {
            console.warn('[OValue Exporter] Empire API fetch failed, using DOM fallback:', e.message);
        }

        // Plasma DOM fallback: solo se l'API non ha restituito dati
        if (!d.settings.plasma) {
            document.querySelectorAll('.planet').forEach(p => {
                if (d.settings.plasma) return;
                const node = p.querySelector('.values.research [class~="122"]');
                if (!node) return;
                const src = node.querySelector('a:not(.active)') || node.querySelector('span') || node;
                const m = src.textContent.replace(/\./g, '').match(/\d+/);
                if (m) d.settings.plasma = parseInt(m[0]);
            });
        }

        const sidebar = getSidebarPlanets();
        const coordToId = {};
        sidebar.forEach(sp => { if (sp.id && sp.coords) coordToId[sp.coords] = sp.id; });

        // I valori numerici stanno nella sezione .values.container (div con classe numerica),
        // non nella sezione .headers.container (ul > li con i nomi degli edifici).
        const lvl = (p, container, cls) => {
            const section = p.querySelector('.values.' + container) || p.querySelector('.' + container);
            if (!section) return 0;
            const node = section.querySelector('[class~="' + cls + '"]');
            if (!node) return 0;
            const src = node.querySelector('a:not(.active)') || node.querySelector('span') || node;
            const m = src.textContent.replace(/\./g, '').match(/\d+/);
            return m ? parseInt(m[0]) : 0;
        };

        // Estrae TUTTI i livelli delle ricerche LF da un pianeta nell'impero.
        // I valori stanno nella sezione .values.lifeformXresearch (div con classe 1{lf}2{nn}),
        // NON nella sezione .headers (ul > li che contiene i nomi delle ricerche).
        // Schema classi: 1{lifeform}2{id_due_cifre} → es. 11202 = humans research #02 → ogame_db ID 1102
        const extractLfResearchLevels = (p) => {
            const result = {};
            for (let lfNum = 1; lfNum <= 4; lfNum++) {
                const valSection = p.querySelector('.values.lifeform' + lfNum + 'research');
                if (!valSection) continue;
                valSection.querySelectorAll('div').forEach(div => {
                    const cls = Array.from(div.classList).find(c => /^1\d{4}$/.test(c));
                    if (!cls) return;
                    const src = div.querySelector('span') || div;
                    const raw = src.textContent.trim().replace(/\./g, '');
                    if (!/^\d+$/.test(raw)) return;  // salta se non è un numero puro
                    const empireLvl = parseInt(raw);
                    if (empireLvl <= 0) return;
                    const lf   = parseInt(cls[1]);
                    const type = parseInt(cls[2]);
                    const sub  = parseInt(cls.slice(3));
                    const ogId = lf * 1000 + (type === 2 ? 100 : 0) + sub;
                    result[String(ogId)] = empireLvl;
                });
            }
            return result;
        };

        // Estrae i livelli degli edifici amplificatori LF dalla sezione .values.lifeformXbuildings.
        // Schema classi: 1{lifeform}1{id_due_cifre} → es. 11111 = Metropolis (lifeform1, bld #11)
        const extractAmpBuildings = (p) => {
            const result = {};
            const bldMap = {
                '1011': { container: 'lifeform1buildings', empireId: 11111 },
                '3007': { container: 'lifeform3buildings', empireId: 13107 },
                '3011': { container: 'lifeform3buildings', empireId: 13111 },
                '4007': { container: 'lifeform4buildings', empireId: 14107 }
            };
            for (const [ogId, { container, empireId }] of Object.entries(bldMap)) {
                const valSection = p.querySelector('.values.' + container);
                if (!valSection) continue;
                const valueDiv = valSection.querySelector('[class~="' + empireId + '"]');
                if (!valueDiv) continue;
                const src = valueDiv.querySelector('span') || valueDiv;
                const m = src.textContent.replace(/\./g, '').match(/\d+/);
                if (m && parseInt(m[0]) > 0) result[ogId] = parseInt(m[0]);
            }
            return result;
        };

        // Restituisce il livello lifeform per un pianeta.
        // Priorità: d.lfLevels dalla pagina LF (più affidabile) > testo dell'empire view.
        const LF_SPECIES_NUM = { Humans: 1, Rocktal: 2, Mechas: 3, Kaelesh: 4 };
        const getLifeformLevel = (planetId, lifeformName) => {
            const speciesNum = LF_SPECIES_NUM[lifeformName];
            if (speciesNum && d.lfLevels?.[speciesNum]) return d.lfLevels[speciesNum];
            // Fallback: cerca nel testo della sezione lifeform dell'empire view
            return 0;
        };

        // Chiamata saltata per il throttle ma dati già presi da accountInfo (≤3 min fa):
        // si tengono quelli. Prima la pagina Impero li ricostruiva dal DOM e "↻ Aggiorna
        // Dati" li riscriveva da accountInfo: due fonti per lo stesso dato, e il valore
        // mostrato cambiava a seconda dell'ultima pagina aperta.
        // Il DOM (pagina aperta dall'utente, nessuna rete) resta la fonte per ciò che
        // accountInfo non dice — % di un amplificatore di risorse sconosciuto — e serve da
        // controllo: le differenze col DOM finiscono in d.empireDomCheck (diagnostica).
        const useStored = !apiPlanets.length && d.empire_source === 'accountInfo' && d.empire_api
                          && Array.isArray(d.planets) && d.planets.length > 0;
        const storedById = {};
        if (useStored) d.planets.forEach(sp => { if (sp.id != null) storedById[sp.id] = sp; });
        const DOM_CHECK_FIELDS = ['metal', 'crystal', 'deuterium', 'crawlers', 'human', 'magma', 'item', 'itemCustom'];
        const domCheck = {};
        const origins = new Set();

        const planets = [];
        document.querySelectorAll('.planet:not(.summary)').forEach(p => {
            const coordsRaw = p.querySelector('.coords')?.textContent.trim() || '';
            const cm = coordsRaw.match(/(\d+):(\d+):(\d+)/);
            if (!cm) return;
            const coords   = `${cm[1]}:${cm[2]}:${cm[3]}`;
            const idMatch  = (p.id || '').match(/\d+/);
            const planetId = (idMatch ? parseInt(idMatch[0]) : null) || coordToId[coords] || null;
            const pos      = parseInt(cm[3]);

            // Dati API per questo pianeta — cerca per id O per planetID (i due campi possono differire)
            const ap = apiPlanets.find(a =>
                String(a.id) === String(planetId) || String(a.planetID) === String(planetId)
            ) || null;

            // Amplificatori: buffs accountInfo (stessa fonte della Panoramica, così le due
            // pagine non si contraddicono) → tooltip DOM solo se accountInfo non c'è.
            let item = 0, itemCustom = 0;
            let domItem = 0, domItemCustom = 0;
            p.querySelectorAll('.item_img').forEach(img => {
                const t = img.getAttribute('data-tooltip-title') || '';
                domItem  = Math.max(domItem, metalAmpLevel(t));
                const rp = resourceAmpPct(t);
                if (rp) domItemCustom = Math.max(domItemCustom, rp);
            });
            const amps = buffsAmplifiers(ap, planetId);
            if (amps) {
                item       = amps.item;
                itemCustom = amps.itemCustom !== null ? amps.itemCustom : domItemCustom;
            } else {
                item = domItem; itemCustom = domItemCustom;
            }

            // Lifeform: solo DOM — l'API non espone la razza in modo affidabile.
            // Priorità: valore già acquisito da navigazione precedente → icona DOM → null.
            let lifeformName = planetId != null ? (d.planetLifeforms[planetId] || null) : null;
            if (!lifeformName) {
                const lfIcon = p.querySelector('.lifeform-item-icon');
                if (lfIcon) {
                    const lfCls = Array.from(lfIcon.classList).find(c => /^lifeform[1-4]$/.test(c));
                    if (lfCls) {
                        lifeformName = LF_NUM_MAP[lfCls.replace('lifeform', '')] || null;
                        if (lifeformName && planetId != null)
                            d.planetLifeforms[planetId] = lifeformName;
                    }
                }
            }

            // Lettura DOM del pianeta: fonte se accountInfo non c'è, controllo se c'è
            const dom = {
                metal:     lvl(p, 'supply', '1'),
                crystal:   lvl(p, 'supply', '2'),
                deuterium: lvl(p, 'supply', '3'),
                crawlers:  lvl(p, 'ships', '217'),
                human:     lvl(p, 'lifeform1buildings', '11106'),
                magma:     lvl(p, 'lifeform2buildings', '12106'),
                item: domItem, itemCustom: domItemCustom
            };
            const name = p.querySelector('.planetname')?.textContent.trim() || '';
            const overload = (planetId != null && d.crawlerFactorByPlanet && d.crawlerFactorByPlanet[planetId] !== undefined)
                             ? d.crawlerFactorByPlanet[planetId] > 100 : false;
            const lifeformLevel = getLifeformLevel(planetId, lifeformName);
            const stored = useStored && planetId != null ? storedById[planetId] : null;

            let planet;
            if (stored) {
                // Valori di accountInfo già salvati; dal DOM solo la % di un amplificatore
                // di risorse che accountInfo non sa leggere (ampUnknown)
                origins.add('stored');
                planet = {
                    ...stored, name, coords, pos,
                    lifeform: lifeformName || stored.lifeform || null,
                    // DOM a 0 (tooltip assente/illeggibile): resta il valore già noto
                    itemCustom: stored.ampUnknown && dom.itemCustom ? dom.itemCustom : stored.itemCustom,
                    overload, lifeformLevel: lifeformLevel || stored.lifeformLevel || 0
                };
            } else if (ap) {
                origins.add('api');
                const { lfResearch, lfBuildings } = parseLfFromApi(ap);
                planet = {
                    id: planetId, name, coords, pos, lifeform: lifeformName,
                    metal: ap['1'] || 0, crystal: ap['2'] || 0, deuterium: ap['3'] || 0,
                    crawlers: ap['217'] || 0, human: ap['11106'] || 0, magma: ap['12106'] || 0,
                    item, itemCustom, ampUnknown: !!(amps && amps.itemCustom === null),
                    overload, lifeformLevel, lfResearch, lfBuildings
                };
            } else {
                // Server senza accountInfo (o pianeta assente dalla risposta): solo DOM
                origins.add('dom');
                planet = {
                    id: planetId, name, coords, pos, lifeform: lifeformName,
                    ...dom, ampUnknown: false,
                    overload, lifeformLevel,
                    lfResearch: extractLfResearchLevels(p), lfBuildings: extractAmpBuildings(p)
                };
            }
            if ((stored || ap) && planetId != null) {
                const diff = {};
                DOM_CHECK_FIELDS.forEach(f => {
                    if ((planet[f] || 0) !== dom[f]) diff[f] = { accountInfo: planet[f] || 0, empire: dom[f] };
                });
                if (Object.keys(diff).length) domCheck[planetId] = diff;
            }
            planets.push(planet);
        });
        d.planets = planets;
        d.planetsFrom = { via: 'empire', source: origins.size === 1 ? [...origins][0] : 'mixed', at: Date.now() };
        // Confronto accountInfo ↔ pagina Impero (solo diagnostica: non cambia nessun valore)
        d.empireDomCheck = (origins.has('api') || origins.has('stored'))
            ? { at: Date.now(), planets: domCheck } : null;
        // Solo con una risposta API fresca: realMetal e livelli devono venire dalla stessa lettura
        if (apiPlanets.length) inferOverloadFromProduction();

        d.empire_collected = true;
        save();
        updatePanel();
    }

    // Attende che la tabella Impero sia nel DOM (lettura locale, nessuna rete) per al
    // massimo 10 s; poi rinuncia invece di ricontrollare all'infinito.
    function tryCollectEmpire(retries = 20) {
        if (document.querySelectorAll('.planet .coords').length > 0) collectEmpire();
        else if (retries > 0) setTimeout(() => tryCollectEmpire(retries - 1), 500);
    }

    // Legge le ricerche LF attive dalla pagina lfresearch (per-pianeta).
    // Tutti gli elementi .technology.lifeformTechXXXXX visibili = ricerche attive cross-species.
    // ID encoding: lifeformTechSTPP → species S, type T (2=research), sub PP → ogId = S*1000+100+PP
    function collectLFResearch() {
        const planetId = getPlanetId();
        if (!planetId) return;

        if (!d.planetResearches) d.planetResearches = {};
        const researches = {};

        document.querySelectorAll('.technology[class*="lifeformTech"]').forEach(el => {
            const techCls = Array.from(el.classList).find(c => /^lifeformTech\d{5}$/.test(c));
            if (!techCls) return;
            const code    = techCls.replace('lifeformTech', ''); // '14201'
            if (parseInt(code[2]) !== 2) return;                 // solo ricerche (type=2), non edifici
            const species = parseInt(code[1]);
            const sub     = parseInt(code.slice(3));
            const ogId    = species * 1000 + 100 + sub;

            const lvlEl = el.querySelector('.level[data-value]');
            const level = lvlEl ? (parseInt(lvlEl.dataset.value) || 0) : 0;
            if (level > 0) researches[String(ogId)] = level;
        });

        if (Object.keys(researches).length === 0) return;
        // Livelli più nuovi della produzione reale: OValue non deve confrontarli fra loro
        if (Object.keys({ ...d.planetResearches[String(planetId)], ...researches })
            .some(k => d.planetResearches[String(planetId)]?.[k] !== researches[k])) d.levelsChangedAt = Date.now();
        d.planetResearches[String(planetId)] = researches;

        // Aggiorna anche d.planets se questo pianeta è già stato letto dall'impero
        if (Array.isArray(d.planets)) {
            const p = d.planets.find(p => p.id === planetId);
            if (p) p.lfResearch = { ...p.lfResearch, ...researches };
        }

        // LF level dalla pagina
        if (!d.lfLevels) d.lfLevels = {};
        const activeIcon = document.querySelector('.lifeform-item-icon.small[class*="lifeform"]');
        if (activeIcon) {
            const cls  = Array.from(activeIcon.classList).find(c => /^lifeform\d$/.test(c));
            const span = activeIcon.querySelector('span');
            if (cls && span) {
                const sp  = cls.replace('lifeform', '');
                const lvl = parseInt(span.textContent.trim()) || 0;
                if (lvl > 0) d.lfLevels[sp] = lvl;
            }
        }

        save();
        updatePanel();
    }

    // ── ROUTING ──────────────────────────────────────────────────────────────
    const params    = new URLSearchParams(location.search);
    const page      = params.get('page')      || '';
    const component = params.get('component') || '';

    collectUniverseInfo();
    if (page === 'ingame') setTimeout(collectEnergy, 1000);

    if (page === 'ingame' && component === 'overview') {
        setTimeout(collectOverview, 1000);
        // Idrata mine/LF/classi di tutti i pianeti via accountInfo (v13) SOLO al page-load
        // (mai timer/loop/auto-refresh — AGENTS.md §1.3/§4), una sola risposta, senza cp=
        // (§4.2), con throttle di 3 min per non ripetere la chiamata a ogni navigazione.
        // Parte subito al caricamento, senza ritardo: i dati arrivano dalla risposta, non dal DOM.
        collectEmpireFromAPI();
    } else if (page === 'ingame' && component === 'lfbonuses') {
        setTimeout(collectLFBonuses, 1000);
    } else if (page === 'ingame' && component === 'lfresearch') {
        setTimeout(collectLFResearch, 1000);
    } else if (page === 'ingame' && component === 'alliance') {
        // Classe alleanza dal DOM della pagina Alleanza aperta dall'utente (nessun fetch)
        setTimeout(collectAllianceClass, 1000);
    } else if (page === 'ingame' && component === 'resourcesettings') {
        // Sovraccarico crawler dal DOM della pagina Impostazioni risorse (per-pianeta, nessun fetch)
        setTimeout(collectResourceSettings, 1000);
    } else if (component === 'empire') {
        tryCollectEmpire();
    } else {
        setTimeout(captureLifeform, 500);
    }

    // ── UI ───────────────────────────────────────────────────────────────────
    const empireUrl = () => '?page=standalone&component=empire';

    const lfColor = (name) =>
        ({ Humans: '#6aafdf', Rocktal: '#df8a6a', Mechas: '#a08ad0', Kaelesh: '#8adf6a' }[name] || '#a0bcd4');

    // Nomi di pianeti e giocatori li scrivono gli utenti di OGame: mai come HTML
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const row      = (l, r) => `<div class="ov_row"><span class="ov_lbl">${l}</span><span>${r}</span></div>`;
    const subTitle = (t)    => `<div class="ov_sub">${t}</div>`;

    function getMissingPlanets() {
        if (!d.empire_collected) return [];
        const collected = new Set(d.planets.map(p => p.pos));
        return getSidebarPlanets().filter(p => !collected.has(p.pos));
    }
    function getMissingLifeforms() {
        return getSidebarPlanets().filter(p => p.id && !d.planetLifeforms[p.id]);
    }

    function updatePanel() {
        const setbadge = (id, ok) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.className = ok ? 'ov_badge ov_ok' : 'ov_badge ov_ko';
            el.textContent = ok ? L.badgeOk : L.badgeMissing;
        };
        setbadge('ov_bdg_ov',  d.overview_collected);
        setbadge('ov_bdg_lf',  d.lf_collected);
        setbadge('ov_bdg_lfr', d.planetResearches && Object.keys(d.planetResearches).length > 0);
        setbadge('ov_bdg_emp', d.empire_collected);

        const spd = document.getElementById('ov_speed');
        if (spd) spd.textContent =
            `${SERVER_KEY.split('.')[0].toUpperCase()} · ${d.universeName || '?'} · eco ${d.universeSpeed}x`;

        document.querySelectorAll('.ov_empire_link').forEach(a => {
            a.setAttribute('href', empireUrl());
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
        });

        // ── Overview body ─────────────────────────────────────────────────────
        const ovBody = document.getElementById('ov_body_ov');
        if (ovBody) {
            if (!d.overview_collected) {
                ovBody.innerHTML = `<div class="ov_hint">${L.hintOverview}</div>`;
            } else {
                // Nick e classe giocatore vivono nell'hero in cima al pannello;
                // qui la Panoramica mostra la classe alleanza.
                const ally = d.allianceClass && d.allianceClass !== 'none'
                    ? `<span style="color:#ffb800;font-weight:bold">${esc(ALLY_NAMES[d.allianceClass] || d.allianceClass)}</span>`
                    : '<span class="ov_dim">—</span>';
                ovBody.innerHTML = row(L.allyClass, ally);
            }
        }

        // ── LF body ───────────────────────────────────────────────────────────
        const lfBody = document.getElementById('ov_body_lf');
        if (lfBody) {
            if (!d.lf_collected) {
                lfBody.innerHTML = `<div class="ov_hint">${L.hintLf}</div>`;
            } else {
                // Mostra i bonus aggregati solo se davvero letti dalla pagina Bonus LF
                // (valore ≠ 0%); con i dati da accountInfo il bonus metallo è calcolato
                // da OValue dalle ricerche attive, quindi evitiamo un fuorviante "0%".
                const hasAggBonus = /[1-9]/.test(String(d.lfBonuses.metal)) || /[1-9]/.test(String(d.lfBonuses.classBonus));
                let html = '';
                if (hasAggBonus) {
                    html += row(L.bonusMetal, `<span class="ov_val">${esc(d.lfBonuses.metal)}</span>`) +
                            row(L.bonusClass, `<span class="ov_val">${esc(d.lfBonuses.classBonus)}</span>`);
                } else if (d.lf_from_api) {
                    html += `<div class="ov_hint">${L.lfApiNote}</div>`;
                }
                if (d.lfLevels && Object.keys(d.lfLevels).length) {
                    const lfNames  = { 1: 'Humans', 2: "Rock'tal", 3: 'Mechas', 4: 'Kaelesh' };
                    const lfColors = { 1: '#6fc52a', 2: '#e8a83a', 3: '#5a9ac8', 4: '#c850c0' };
                    const levels = Object.entries(d.lfLevels).map(([k, v]) =>
                        `<span style="color:${lfColors[k] || '#a0bcd4'}">${lfNames[k] || k}: <b>${esc(v)}</b></span>`).join(' · ');
                    html += subTitle(L.lifeformLevels);
                    html += `<div class="ov_row" style="display:block;padding:3px 0">${levels}</div>`;
                }
                lfBody.innerHTML = html;
            }
        }

        // ── LF Research body ─────────────────────────────────────────────────
        const lfrBody = document.getElementById('ov_body_lfr');
        if (lfrBody) {
            const pr    = d.planetResearches || {};
            const total = getSidebarPlanets().length;
            const done  = Object.keys(pr).length;
            if (done === 0) {
                lfrBody.innerHTML = `<div class="ov_hint">${L.hintLfResearch}</div>`;
            } else {
                let html = row(L.lfResearchPlanets(done, total), '');
                if (done < total) html += `<div class="ov_hint">${L.hintLfResearch}</div>`;
                lfrBody.innerHTML = html;
            }
        }

        // ── Empire body ───────────────────────────────────────────────────────
        const empBody = document.getElementById('ov_body_emp');
        if (empBody) {
            if (!d.empire_collected) {
                empBody.innerHTML = `<div class="ov_hint">${L.hintEmpire(empireUrl())}</div>`;
            } else {
                const srcLabel = d.empire_api
                    ? `<span class="ov_api_ok">${L.dataSourceApi}</span>`
                    : `<span class="ov_api_dom">${L.dataSourceDom}</span>`;
                let html = row(L.planets, `<span class="ov_val">${d.planets.length}</span> ${srcLabel}`) +
                           row(L.plasma,  `<span class="ov_val">Lv. ${esc(d.settings.plasma)}</span>`);

                const missing = getMissingPlanets();
                if (missing.length) {
                    html += subTitle(L.missingPlanets(missing.length));
                    html += `<div class="ov_hint">${L.hintMissingPlanets(empireUrl())}</div>`;
                    missing.forEach(p => { html += row(`✗ ${esc(p.name)} [${esc(p.coords)}]`, '—'); });
                }

                const lfMissing = getMissingLifeforms();
                if (lfMissing.length) {
                    html += subTitle(L.missingLf(lfMissing.length));
                    html += `<div class="ov_hint">${L.hintMissingLf}</div>`;
                    lfMissing.forEach(p => {
                        const href = `?page=ingame&component=overview&cp=${p.id}`;
                        html += `<div class="ov_row ov_dim"><span class="ov_lbl">✗ <a href="${href}" style="color:#5a9aca">${esc(p.name || p.coords)}</a></span><span>—</span></div>`;
                    });
                }

                const knownLf = d.planets
                    .map(p => ({ ...p, lifeform: d.planetLifeforms[p.id] || p.lifeform }))
                    .filter(p => p.lifeform && p.lifeform !== 'none');
                if (knownLf.length) {
                    html += subTitle(L.activeLf(knownLf.length));
                    knownLf.forEach(p => {
                        html += `<div class="ov_row"><span class="ov_lbl">P${String(p.pos).padStart(2,'0')} · ${esc(p.name || '—')}</span>` +
                                `<span style="color:${lfColor(p.lifeform)};font-weight:bold">${esc(p.lifeform)}</span></div>`;
                    });
                }

                // Sovraccarico crawler — per-pianeta, solo Collezionista. Dedotto dalla
                // produzione reale quando possibile (⚡), ininfluente se i crawler sono al
                // tetto; altrimenti va letto dalle Impostazioni risorse di quel pianeta.
                if (d.playerClass === 'collector') {
                    const facMap   = d.crawlerFactorByPlanet || {};
                    const chk      = d.overloadCheck || {};
                    const capped   = id => chk[id] && chk[id].result === 'capped';
                    const plist    = getSidebarPlanets();
                    const readList = plist.filter(p => p.id != null && (facMap[p.id] !== undefined || capped(p.id)));
                    html += subTitle(L.crawlerOverload(readList.length, plist.length));
                    readList.forEach(p => {
                        const lbl = `<span class="ov_lbl">P${String(p.pos).padStart(2,'0')} · ${esc(p.name || '—')}</span>`;
                        if (facMap[p.id] === undefined) {
                            html += `<div class="ov_row">${lbl}<span class="ov_dim">${L.overloadCapped}</span></div>`;
                            return;
                        }
                        const f    = facMap[p.id];
                        const auto = chk[p.id] && chk[p.id].result === 'api' ? ` <span class="ov_dim" title="${L.overloadAuto}">⚡</span>` : '';
                        html += `<div class="ov_row">${lbl}<span class="${f > 100 ? 'ov_ok_txt' : 'ov_dim'}">${f}%${auto}</span></div>`;
                    });
                    const ovMissing = plist.filter(p => p.id != null && facMap[p.id] === undefined && !capped(p.id));
                    if (ovMissing.length) {
                        html += `<div class="ov_hint">${L.hintOverload}</div>`;
                        ovMissing.forEach(p => {
                            const href = `?page=ingame&component=resourcesettings&cp=${p.id}`;
                            html += `<div class="ov_row ov_dim"><span class="ov_lbl">✗ <a href="${href}" style="color:#5a9aca">${esc(p.name || p.coords)}</a></span><span>—</span></div>`;
                        });
                    }
                }

                empBody.innerHTML = html;
            }
        }

        document.querySelectorAll('.ov_empire_link').forEach(a => {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
        });

        renderProduction();
        updateMenuStatus();
    }

    // ── RENDER PRODUZIONE (hero in cima al pannello) ────────────────────────────
    // Blocco riassuntivo sempre visibile: nick + classe, produzione metallo 24h e un
    // toggle di classe (Collezionista ⟷ Generale/Esploratore — un solo tasto perché
    // Generale ed Esploratore danno la stessa produzione mineraria).
    // Pura visualizzazione "what-if": non modifica nulla nel gioco (AGENTS.md).
    const fmtNum   = (n) => new Intl.NumberFormat().format(Math.floor(n || 0));
    const CLASS_COL = { collector: '#6aafdf', general: '#df8a6a', explorer: '#8adf6a' };

    function renderProduction() {
        const hero = document.getElementById('ov_hero');
        if (!hero) return;

        if (!d.empire_collected || !Array.isArray(d.planets) || d.planets.length === 0) {
            hero.innerHTML = `<div class="ov_hint">${L.hintProd}</div>`;
            return;
        }

        const model = buildProductionModel();                 // realClass: 'collector' | 'other'
        const real  = computeProduction(model, null);         // produzione classe reale
        // Un solo tasto per Generale/Esploratore → valori neutri 'collector' | 'other'.
        const selPc = simClass || model.realClass;
        const sim   = computeProduction(model, selPc);
        const delta = sim.daily - real.daily;
        const isReal = selPc === model.realClass;

        // Identità (nick + classe reale) — la produzione va "sotto al nick e classe".
        const pc = d.playerClass;
        const className = pc && pc !== 'none' ? (CLASS_NAMES[pc] || pc) : '—';
        const classCol  = CLASS_COL[pc] || '#7a9ab2';
        let html = `<div class="ov_hero_id">` +
                   `<span class="ov_hero_nick">${esc(d.playerName || '—')}</span>` +
                   `<span class="ov_hero_class" style="color:${classCol};border-color:${classCol}33">${esc(className)}</span>` +
                   `</div>`;

        // Produzione grande (classe selezionata). Se sto simulando, mostro anche il delta.
        html += `<div class="ov_hero_label">${L.prod24h}${isReal ? '' : ` · ${L.prodSim}`}</div>`;
        html += `<div class="ov_hero_val">${fmtNum(sim.daily)}</div>`;
        if (!isReal) {
            const up = delta >= 0;
            const dCol = up ? '#00ff9d' : '#ff2a6d';
            const sign = up ? '+' : '';
            const pct  = real.daily > 0 ? ` (${sign}${(delta / real.daily * 100).toFixed(1)}%)` : '';
            html += `<div class="ov_hero_delta" style="color:${dCol}">${sign}${fmtNum(delta)}${pct} <span class="ov_dim">${L.prodVsCurrent}</span></div>`;
        }

        // Toggle classe: Collezionista ⟷ Generale/Esploratore
        html += `<div class="ov_pc_row">`;
        for (const opt of [{ pc: 'collector', label: CLASS_NAMES.collector }, { pc: 'other', label: L.prodOtherClass }]) {
            const on = opt.pc === selPc;
            const col = opt.pc === 'collector' ? CLASS_COL.collector : '#df8a6a';
            html += `<button class="ov_pc_btn${on ? ' ov_pc_on' : ''}" data-pc="${opt.pc}" ` +
                    `style="${on ? `border-color:${col};color:${col}` : ''}">${opt.label}</button>`;
        }
        html += `</div>`;

        hero.innerHTML = html;

        // Handler dei pulsanti classe (nodi freschi ad ogni render → nessun leak)
        hero.querySelectorAll('.ov_pc_btn').forEach(btn => {
            btn.addEventListener('click', () => {
                simClass = btn.getAttribute('data-pc');
                renderProduction();
            });
        });
    }

    function updateMenuStatus() {
        const circle = document.getElementById('ov_status_circle');
        if (!circle) return;
        const all = d.overview_collected && d.lf_collected && d.empire_collected;
        const any = d.overview_collected || d.lf_collected || d.empire_collected;
        if (all) {
            circle.setAttribute('fill', '#00ff9d');
            circle.setAttribute('filter', 'url(#ov_dot_glow)');
        } else if (any) {
            circle.setAttribute('fill', '#ffb800');
            circle.setAttribute('filter', 'url(#ov_dot_glow)');
        } else {
            circle.setAttribute('fill', '#334155');
            circle.removeAttribute('filter');
        }
    }

    // ── INJECT UI ─────────────────────────────────────────────────────────────
    GM_addStyle(`
        #ov_panel { position:fixed; left:0; top:0; width:232px;
            background:#151923; border-right:1px solid rgba(255,255,255,.07); z-index:9999; color:#e2e8f0;
            display:none; box-shadow:4px 0 24px rgba(0,0,0,.7);
            font-family:ui-sans-serif,system-ui,-apple-system,sans-serif; font-size:12px; user-select:none;
            flex-direction:column; }
        #ov_panel.ov_open { display:flex; }
        #ov_hdr { background:#070c18; border-bottom:1px solid rgba(255,255,255,.07);
            padding:8px 10px; display:flex; align-items:center; gap:6px;
            cursor:move; flex-shrink:0; }
        #ov_hdr_title { font-weight:700; color:#e2e8f0; font-size:10px; flex-grow:1; text-decoration:none;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
            text-transform:uppercase; letter-spacing:.1em; }
        #ov_speed { font-size:9px; color:#64748b; white-space:nowrap;
            overflow:hidden; text-overflow:ellipsis; max-width:105px;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
        #ov_close { background:none; border:none; color:#64748b; cursor:pointer;
            font-size:14px; line-height:1; padding:0 2px; flex-shrink:0;
            font-family:inherit; transition:color 150ms; }
        #ov_close:hover { color:#94a3b8; }
        #ov_content { flex:1; overflow-y:auto; padding:6px 8px;
            scrollbar-width:thin; scrollbar-color:#2d3748 #0b0e14; }
        #ov_content::-webkit-scrollbar { width:3px; }
        #ov_content::-webkit-scrollbar-track { background:#0b0e14; }
        #ov_content::-webkit-scrollbar-thumb { background:#2d3748; border-radius:2px; }
        #ov_footer { padding:7px 8px; border-top:1px solid rgba(255,255,255,.06); flex-shrink:0;
            display:flex; flex-direction:column; gap:5px; }
        .ov_sec { margin-bottom:2px; }
        .ov_sec_hdr { display:flex; align-items:center; gap:5px;
            padding:5px 4px; cursor:pointer; border-radius:6px; transition:background 150ms; }
        .ov_sec_hdr:hover { background:rgba(255,255,255,.04); }
        .ov_sec_dot { width:5px; height:5px; border-radius:50%;
            background:#00f0ff; opacity:.45; flex-shrink:0; transition:opacity 150ms; }
        .ov_sec_hdr:hover .ov_sec_dot { opacity:1; }
        .ov_sec_lnk { font-size:9px; font-weight:900; color:#64748b; text-decoration:none;
            letter-spacing:.1em; text-transform:uppercase; flex-shrink:0;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace; transition:color 150ms; }
        .ov_sec_hdr:hover .ov_sec_lnk,
        .ov_sec_lnk:hover { color:#94a3b8; }
        .ov_sec_div { flex:1; height:1px; background:rgba(255,255,255,.05); }
        .ov_sec_toggle { font-size:9px; color:#64748b; flex-shrink:0; transition:transform 150ms; line-height:1; }
        .ov_badge { font-size:8px; font-weight:900; padding:2px 5px; border-radius:4px; white-space:nowrap;
            text-transform:uppercase; letter-spacing:.04em;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
        .ov_ok  { background:rgba(0,255,157,.1); color:#00ff9d; border:1px solid rgba(0,255,157,.2); }
        .ov_ko  { background:rgba(255,42,109,.08); color:#ff2a6d; border:1px solid rgba(255,42,109,.15); }
        .ov_body { overflow:hidden; }
        .ov_body.collapsed { display:none; }
        .ov_row { display:flex; justify-content:space-between; align-items:center;
            padding:4px 4px; font-size:11px; border-bottom:1px solid rgba(255,255,255,.04); gap:4px; }
        .ov_row:last-child { border-bottom:none; }
        .ov_lbl { color:#64748b; flex-shrink:0; }
        .ov_val { color:#94a3b8; text-align:right; font-weight:600; }
        .ov_ok_txt { color:#00ff9d; font-weight:600; }
        .ov_warn { color:#ffb800; }
        .ov_dim  { color:#334155; font-style:italic; }
        .ov_api_ok { color:#00ff9d; font-size:8px; font-weight:900;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
            background:rgba(0,255,157,.08); border:1px solid rgba(0,255,157,.2);
            border-radius:4px; padding:1px 4px; text-transform:uppercase; letter-spacing:.04em; }
        .ov_api_dom { color:#ffb800; font-size:8px; font-weight:900;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
            background:rgba(255,184,0,.08); border:1px solid rgba(255,184,0,.2);
            border-radius:4px; padding:1px 4px; text-transform:uppercase; letter-spacing:.04em; }
        .ov_hint { font-size:11px; color:#64748b; padding:4px 4px; line-height:1.45; }
        .ov_hint a { color:#38bdf8; text-decoration:underline; }
        .ov_sub { font-size:9px; font-weight:700; color:#64748b; margin:6px 4px 2px;
            text-transform:uppercase; letter-spacing:.1em;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
        .ov_item_name { max-width:140px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        #ov_open_app, #ov_report, #ov_refresh, #ov_export, #ov_reset { display:block; box-sizing:border-box; text-decoration:none; width:100%; padding:7px 0;
            border-radius:8px; font-size:11px; font-family:inherit; font-weight:600;
            text-align:center; cursor:pointer; transition:background 150ms,border-color 150ms; }
        #ov_open_app { background:rgba(0,255,157,.08); border:1px solid rgba(0,255,157,.2); color:#00ff9d; font-weight:700; }
        #ov_open_app:hover { background:rgba(0,255,157,.15); border-color:rgba(0,255,157,.35); }
        #ov_report { background:rgba(255,184,0,.07); border:1px solid rgba(255,184,0,.18); color:#ffb800; }
        #ov_report:hover { background:rgba(255,184,0,.13); border-color:rgba(255,184,0,.3); }
        #ov_refresh { background:rgba(56,189,248,.07); border:1px solid rgba(56,189,248,.15); color:#38bdf8; }
        #ov_refresh:hover { background:rgba(56,189,248,.13); border-color:rgba(56,189,248,.25); }
        #ov_refresh:disabled { opacity:.4; cursor:not-allowed; }
        #ov_export { background:rgba(0,240,255,.07); border:1px solid rgba(0,240,255,.15); color:#00f0ff; }
        #ov_export:hover { background:rgba(0,240,255,.13); border-color:rgba(0,240,255,.25); }
        #ov_reset { background:rgba(255,42,109,.07); border:1px solid rgba(255,42,109,.15); color:#ff2a6d; }
        #ov_reset:hover { background:rgba(255,42,109,.13); border-color:rgba(255,42,109,.25); }
        #ov_hero { padding:9px 10px 10px; margin:-6px -8px 6px; background:#0f131c;
            border-bottom:1px solid rgba(255,255,255,.07); }
        #ov_hero .ov_hint { padding:6px 2px; }
        .ov_hero_id { display:flex; align-items:center; gap:6px; margin-bottom:8px; min-width:0; }
        .ov_hero_nick { color:#e2e8f0; font-weight:700; font-size:12px; flex:1; min-width:0;
            overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .ov_hero_class { flex-shrink:0; font-size:9px; font-weight:700; padding:2px 6px; border-radius:4px;
            border:1px solid transparent; text-transform:uppercase; letter-spacing:.05em;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace; }
        .ov_hero_label { font-size:9px; color:#64748b; text-transform:uppercase; letter-spacing:.1em;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace; margin-bottom:1px; }
        .ov_hero_val { font-size:22px; font-weight:800; color:#00ff9d; line-height:1.15;
            font-family:ui-monospace,SFMono-Regular,Menlo,monospace; letter-spacing:-.02em; }
        .ov_hero_delta { font-size:11px; font-weight:700; margin-top:2px; }
        .ov_pc_row { display:flex; gap:5px; margin-top:8px; }
        .ov_pc_btn { flex:1; padding:6px 0; font-size:10px; font-family:inherit; font-weight:600;
            color:#94a3b8; background:rgba(255,255,255,.03); border:1px solid rgba(255,255,255,.1);
            border-radius:6px; cursor:pointer; transition:background 150ms,border-color 150ms,color 150ms;
            white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
        .ov_pc_btn:hover { background:rgba(255,255,255,.07); }
        .ov_pc_btn.ov_pc_on { background:rgba(0,240,255,.06); font-weight:700; }
    `);

    function injectUI() {
        const menuTable = document.getElementById('menuTable');
        if (menuTable) {
            const li = document.createElement('li');
            li.innerHTML = `
                <span class="menu_icon">
                    <a id="ov_icon_btn" href="#" target="_self" style="display:block;line-height:0;">
                        <svg id="ov_icon_svg" width="26" height="26" viewBox="0 0 26 26" xmlns="http://www.w3.org/2000/svg">
                            <defs>
                                <filter id="ov_dot_glow" x="-100%" y="-100%" width="300%" height="300%">
                                    <feGaussianBlur stdDeviation="2" result="blur"/>
                                    <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
                                </filter>
                            </defs>
                            <rect width="26" height="26" rx="4" fill="#0b0e14" stroke="rgba(255,255,255,.15)" stroke-width="1"/>
                            <circle id="ov_status_circle" cx="13" cy="13" r="4" fill="#334155"/>
                        </svg>
                    </a>
                </span>
                <a class="menubutton" href="#" id="ov_menu_btn"><span class="textlabel">OValue</span></a>
            `;
            menuTable.appendChild(li);
            const togglePanel = e => {
                e.preventDefault();
                const panel = document.getElementById('ov_panel');
                const open  = !panel.classList.contains('ov_open');
                panel.classList.toggle('ov_open', open);
                GM_setValue(PANEL_KEY, open);
            };
            document.getElementById('ov_menu_btn').addEventListener('click', togglePanel);
            document.getElementById('ov_icon_btn').addEventListener('click', togglePanel);
        }

        const panel = document.createElement('div');
        panel.id = 'ov_panel';
        if (GM_getValue(PANEL_KEY, false)) panel.classList.add('ov_open');
        // Stato collasso sezioni (persistito)
        const collapsed = GM_getValue(PANEL_COL_KEY, {});
        const mkSec = (id, lnkHref, lnkLabel, badgeId, bodyId, bodyHtml, lnkExtra = '') => {
            const isCollapsed = !!collapsed[id];
            // Separa l'emoji dal testo per evitare che letter-spacing/uppercase si applichi all'emoji
            const emojiMatch = lnkLabel.match(/^([\p{Emoji_Presentation}\p{Extended_Pictographic}])\s*/u);
            const emoji = emojiMatch ? `<span style="font-size:10px;letter-spacing:0;text-transform:none;margin-right:2px;">${emojiMatch[1]}</span>` : '';
            const labelText = emojiMatch ? lnkLabel.slice(emojiMatch[0].length) : lnkLabel;
            return `
            <div class="ov_sec" data-sec="${id}">
                <div class="ov_sec_hdr">
                    <span class="ov_sec_dot"></span>
                    <a class="ov_sec_lnk${lnkExtra ? ' ' + lnkExtra : ''}" href="${lnkHref}"${lnkExtra ? ' target="_blank" rel="noopener noreferrer"' : ''}>${emoji}${labelText}</a>
                    <span class="ov_sec_div"></span>
                    <span id="${badgeId}" class="ov_badge ov_ko">${L.badgeMissing}</span>
                    <span class="ov_sec_toggle" style="transform:rotate(${isCollapsed ? '-90' : '0'}deg)">▾</span>
                </div>
                <div id="${bodyId}" class="ov_body${isCollapsed ? ' collapsed' : ''}">${bodyHtml}</div>
            </div>`;
        };

        panel.innerHTML = `
            <div id="ov_hdr">
                <a id="ov_hdr_title" href="https://ovalue.net/" target="_blank" rel="noopener noreferrer" title="${L.openOValue}">⬡ OValue ↗</a>
                <span id="ov_speed"></span>
                <button id="ov_close" title="${L.close}">${L.close}</button>
            </div>
            <div id="ov_content">
                <div id="ov_hero"><div class="ov_hint">${L.hintProd}</div></div>
                ${mkSec('ov', '?page=ingame&component=overview', L.overview, 'ov_bdg_ov', 'ov_body_ov', `<div class="ov_hint">${L.hintOverview}</div>`)}
                ${mkSec('lf', '?page=ingame&component=lfbonuses', L.lifeform, 'ov_bdg_lf', 'ov_body_lf', `<div class="ov_hint">${L.hintLf}</div>`)}
                ${mkSec('lfr', '?page=ingame&component=lfresearch', L.lfResearch, 'ov_bdg_lfr', 'ov_body_lfr', `<div class="ov_hint">${L.hintLfResearch}</div>`)}
                ${mkSec('emp', empireUrl(), L.empire, 'ov_bdg_emp', 'ov_body_emp', `<div class="ov_hint">${L.hintEmpire(empireUrl())}</div>`, 'ov_empire_link')}
            </div>
            <div id="ov_footer">
                <a id="ov_open_app" href="https://ovalue.net/" target="_blank" rel="noopener noreferrer">${L.openOValue}</a>
                <!-- Solo un link: il modulo di segnalazione (con diagnostica opzionale) sta su
                     ovalue.net, che aprendosi riceve anche i dati aggiornati dall'exporter.
                     Nessun dato parte da qui (AGENTS.md §1.9). -->
                <a id="ov_report" href="https://ovalue.net/settings#support" target="_blank" rel="noopener noreferrer">${L.report}</a>
                <button id="ov_refresh">${L.refresh}</button>
                <button id="ov_export">${L.export}</button>
                <button id="ov_reset">${L.reset}</button>
            </div>
        `;
        document.body.appendChild(panel);

        // Rileva l'altezza del footer OGame per non sovrapporre i pulsanti
        function ogameFooterHeight() {
            for (const sel of ['#footer', 'footer', '.footer', '#ogame_footer', '#legal']) {
                const el = document.querySelector(sel);
                if (el) {
                    const h = Math.ceil(el.getBoundingClientRect().height);
                    if (h > 0) return h;
                }
            }
            return 22; // fallback tipico OGame
        }

        function applyPanelHeight(top) {
            const fh  = ogameFooterHeight();
            const avail = window.innerHeight - (top || 0) - fh;
            panel.style.height = Math.max(200, avail) + 'px';
        }

        // Posizione: il pannello è docked a sinistra (left:0, top:0) per default.
        // Se l'utente lo ha trascinato, ripristina la posizione salvata.
        const savedPos = GM_getValue(PANEL_POS_KEY, null);
        if (savedPos && savedPos.left != null) {
            panel.style.left = savedPos.left + 'px';
            panel.style.top  = savedPos.top  + 'px';
        }
        applyPanelHeight(parseInt(panel.style.top) || 0);
        // Ricalcola se il footer OGame viene aggiunto dopo il caricamento
        setTimeout(() => applyPanelHeight(parseInt(panel.style.top) || 0), 1500);

        // ── Drag & drop sull'header ──────────────────────────────────────────
        let dragging = false, ox = 0, oy = 0;
        const hdr = document.getElementById('ov_hdr');
        hdr.addEventListener('mousedown', e => {
            if (e.target.id === 'ov_close' || e.target.closest('a')) return;  // link: niente drag
            dragging = true;
            const r = panel.getBoundingClientRect();
            ox = e.clientX - r.left;
            oy = e.clientY - r.top;
            e.preventDefault();
        });
        document.addEventListener('mousemove', e => {
            if (!dragging) return;
            const nx = Math.max(0, Math.min(window.innerWidth  - panel.offsetWidth, e.clientX - ox));
            const ny = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - oy));
            panel.style.left = nx + 'px';
            panel.style.top  = ny + 'px';
            applyPanelHeight(ny);
        });
        document.addEventListener('mouseup', () => {
            if (!dragging) return;
            dragging = false;
            GM_setValue(PANEL_POS_KEY, {
                left: parseInt(panel.style.left) || 0,
                top:  parseInt(panel.style.top)  || 0
            });
        });

        // ── Sezioni collassabili ─────────────────────────────────────────────
        panel.querySelectorAll('.ov_sec').forEach(sec => {
            const secId  = sec.dataset.sec;
            const hdrEl  = sec.querySelector('.ov_sec_hdr');
            const body   = sec.querySelector('.ov_body');
            const toggle = sec.querySelector('.ov_sec_toggle');
            hdrEl.addEventListener('click', e => {
                if (e.target.tagName === 'A') return; // link cliccabile normalmente
                const isNowCollapsed = body.classList.toggle('collapsed');
                toggle.style.transform = isNowCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
                const state = GM_getValue(PANEL_COL_KEY, {});
                state[secId] = isNowCollapsed;
                GM_setValue(PANEL_COL_KEY, state);
            });
        });

        document.getElementById('ov_close').addEventListener('click', () => {
            panel.classList.remove('ov_open');
            GM_setValue(PANEL_KEY, false);
        });

        document.getElementById('ov_refresh').addEventListener('click', async () => {
            const btn = document.getElementById('ov_refresh');
            btn.disabled = true;
            btn.textContent = L.refreshing;
            try {
                await collectEmpireFromAPI(true); // force=true bypassa throttle
            } finally {
                btn.disabled = false;
                btn.textContent = L.refresh;
            }
        });

        document.getElementById('ov_export').addEventListener('click', () => {
            d.planets.forEach(p => {
                if (p.id != null && d.planetLifeforms[p.id])
                    p.lifeform = d.planetLifeforms[p.id];
            });
            save();
            const json = JSON.stringify(d, null, 2);
            GM_setClipboard(json, 'text');
            alert(L.exportOk);
        });

        document.getElementById('ov_reset').addEventListener('click', () => {
            if (!confirm(L.resetConfirm(SERVER_KEY))) return;
            GM_deleteValue(STORAGE_KEY);
            alert(L.resetDone);
            location.reload();
        });

        updatePanel();
    }

    setTimeout(injectUI, 500);

})();
