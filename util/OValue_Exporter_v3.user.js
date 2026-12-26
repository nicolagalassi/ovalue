// ==UserScript==
// @name         OValue Exporter
// @namespace    https://greasyfork.org/it/users/1546037-nicolagalassi
// @version      5.0.0
// @description  Raccoglie i dati dell'impero, li sincronizza con OValue e spiega perché la produzione di metallo reale differisce da quella piena
// @author       OValue
// @license      MIT
// @match        https://*.ogame.gameforge.com/game/index.php*
// @match        https://ovalue.net/*
// @match        https://www.ovalue.net/*
// @icon         https://ovalue.net/favicon.png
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

    // ── BRIDGE MODE ──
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

    // ── LINGUA ──
    // I meta di OGame danno la lingua del server, non quella scelta dal giocatore: si ricava
    // dai testi della pagina.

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

    // Testi del pannello. Quelli delle cause e del confronto arrivano da OValue (OV.TEXTS).
    const UI = {
        it: {
            real: 'OGame, reale', estimated: 'OValue, piena', estimatedOnly: 'Metallo in 24 ore',
            todo: n => n === 1 ? '1 cosa da sistemare' : `${n} cose da sistemare`,
            noCompare: 'Confronto non disponibile', noData: 'Nessun dato letto',
            fix: 'Da sistemare', missing: 'Cosa manca', detail: 'Dati letti', sim: 'Simulatore di classe',
            start: 'Apri la <a href="?page=ingame&component=overview">Panoramica</a>: l\'Exporter legge tutti i pianeti in una volta sola.',
            noReal: 'Questo server non comunica la produzione reale: qui vedi solo la stima di OValue.',
            goSettings: 'Impostazioni risorse', goResearch: 'Ricerche LF', goEmpire: 'Pagina Impero', goOverview: 'Panoramica', goAlliance: 'Alleanza', goBonuses: 'Bonus LifeForm',
            mStale: ['Dati da rileggere', 'Livelli e produzione sono di momenti diversi e non si possono confrontare. Premi «Aggiorna dati».'],
            mOld: ['Dati di oltre un giorno fa', 'La produzione può essere cambiata. Premi «Aggiorna dati».'],
            mPlanets: ['Pianeti non ancora letti', 'Senza questi il totale è più basso del vero. Premi «Aggiorna dati».'],
            mReal: ['Produzione reale assente', 'OGame non l\'ha data per questi pianeti, quindi il totale non è confrontabile. Premi «Aggiorna dati».'],
            mSpecies: ['Specie non letta', 'Decide quale edificio LF aumenta il metallo. Apri ogni pianeta una volta.'],
            mOverload: ['Sovraccarico dei crawler', 'Cambia la produzione del Collezionista. Apri le Impostazioni risorse di questi pianeti.'],
            mAmp: ['Amplificatore di risorse senza percentuale', 'Senza la percentuale il bonus non è completo. Apri la pagina Impero.'],
            mClass: ['Classe non letta', 'Il Collezionista produce il 25% in più. Apri la Panoramica.'],
            mAlliance: ['Classe alleanza non letta', 'I Commercianti danno il 5% in più. Apri la pagina Alleanza.'],
            mLf: ['Bonus LifeForm non letti', 'Aumentano il metallo di tutti i pianeti. Apri la pagina Bonus LifeForm.'],
            account: 'Account', lifeform: 'LifeForm', planetsSec: 'Produzione per pianeta', species: 'Specie attive', overload: 'Sovraccarico crawler',
            allyClass: 'Classe alleanza', planets: 'Pianeti', plasma: 'Plasma', source: 'Fonte', srcApi: 'dati di OGame', srcDom: 'pagina Impero',
            bonusMetal: 'Bonus metallo', bonusClass: 'Bonus classe', levels: 'Livelli', research: 'Pianeti con ricerche LF', lfAuto: 'calcolato dalle ricerche attive',
            overloadCapped: 'al tetto, ininfluente', overloadAuto: 'dedotto', overloadUnknown: 'non letto', none: 'nessuna', perDay: 'al giorno',
            simulated: 'simulato', vsCurrent: 'rispetto a ora', otherClass: 'Generale / Esploratore',
            refresh: 'Aggiorna dati', refreshing: 'Aggiornamento…', refreshOk: 'Dati aggiornati.', refreshKo: 'OGame non ha risposto: i dati sono quelli di prima.',
            openOValue: 'Apri OValue', report: 'Segnala un problema', exportData: 'Copia i dati', exportOk: 'Dati copiati negli appunti.',
            reset: 'Svuota i dati', resetConfirm: srv => `Svuotare i dati salvati di "${srv}"?`,
            close: 'Chiudi', move: 'Sposta il pannello: trascina o usa le frecce, Home per rimetterlo a posto', newTab: 'si apre in una nuova scheda', donate: 'Offri un caffè'
        },
        en: {
            real: 'OGame, actual', estimated: 'OValue, full', estimatedOnly: 'Metal in 24 hours',
            todo: n => n === 1 ? '1 thing to fix' : `${n} things to fix`,
            noCompare: 'Comparison not available', noData: 'No data read yet',
            fix: 'To fix', missing: 'What is missing', detail: 'Data read', sim: 'Class simulator',
            start: 'Open the <a href="?page=ingame&component=overview">Overview</a>: the Exporter reads all planets in one go.',
            noReal: 'This server does not report actual production: you only see OValue\'s estimate.',
            goSettings: 'Resource settings', goResearch: 'LF Research', goEmpire: 'Empire page', goOverview: 'Overview', goAlliance: 'Alliance', goBonuses: 'LifeForm Bonuses',
            mStale: ['Data to read again', 'Levels and production come from different moments and cannot be compared. Press “Refresh data”.'],
            mOld: ['Data over a day old', 'Production may have changed. Press “Refresh data”.'],
            mPlanets: ['Planets not read yet', 'Without them the total is lower than it should be. Press “Refresh data”.'],
            mReal: ['Actual production missing', 'OGame did not report it for these planets, so totals cannot be compared. Press “Refresh data”.'],
            mSpecies: ['Species not read', 'It decides which LF building boosts metal. Open each planet once.'],
            mOverload: ['Crawler overload', 'It changes Collector production. Open the Resource settings of these planets.'],
            mAmp: ['Resource amplifier without a percentage', 'The bonus is incomplete without it. Open the Empire page.'],
            mClass: ['Class not read', 'Collectors produce 25% more. Open the Overview.'],
            mAlliance: ['Alliance class not read', 'Traders give 5% more. Open the Alliance page.'],
            mLf: ['LifeForm bonuses not read', 'They boost metal on every planet. Open the LifeForm Bonuses page.'],
            account: 'Account', lifeform: 'LifeForm', planetsSec: 'Production per planet', species: 'Active species', overload: 'Crawler overload',
            allyClass: 'Alliance class', planets: 'Planets', plasma: 'Plasma', source: 'Source', srcApi: 'OGame data', srcDom: 'Empire page',
            bonusMetal: 'Metal bonus', bonusClass: 'Class bonus', levels: 'Levels', research: 'Planets with LF research', lfAuto: 'worked out from active research',
            overloadCapped: 'at cap, no effect', overloadAuto: 'worked out', overloadUnknown: 'not read', none: 'none', perDay: 'per day',
            simulated: 'simulated', vsCurrent: 'compared to now', otherClass: 'General / Explorer',
            refresh: 'Refresh data', refreshing: 'Refreshing…', refreshOk: 'Data refreshed.', refreshKo: 'OGame did not answer: the data has not changed.',
            openOValue: 'Open OValue', report: 'Report a problem', exportData: 'Copy data', exportOk: 'Data copied to the clipboard.',
            reset: 'Clear data', resetConfirm: srv => `Clear the saved data for "${srv}"?`,
            close: 'Close', move: 'Move the panel: drag it or use the arrow keys, Home to put it back', newTab: 'opens in a new tab', donate: 'Buy a coffee'
        },
        de: {
            real: 'OGame, real', estimated: 'OValue, voll', estimatedOnly: 'Metall in 24 Stunden',
            todo: n => n === 1 ? '1 Punkt zu beheben' : `${n} Punkte zu beheben`,
            noCompare: 'Vergleich nicht verfügbar', noData: 'Noch keine Daten gelesen',
            fix: 'Zu beheben', missing: 'Was fehlt', detail: 'Gelesene Daten', sim: 'Klassen-Simulator',
            start: 'Öffne die <a href="?page=ingame&component=overview">Übersicht</a>: Der Exporter liest alle Planeten auf einmal.',
            noReal: 'Dieser Server meldet die reale Produktion nicht: Du siehst nur die Schätzung von OValue.',
            goSettings: 'Rohstoffeinstellungen', goResearch: 'LF-Forschung', goEmpire: 'Imperium-Seite', goOverview: 'Übersicht', goAlliance: 'Allianz', goBonuses: 'Lebensform-Boni',
            mStale: ['Daten neu lesen', 'Stufen und Produktion stammen aus verschiedenen Momenten und sind nicht vergleichbar. Drücke „Daten aktualisieren“.'],
            mOld: ['Daten älter als ein Tag', 'Die Produktion kann sich geändert haben. Drücke „Daten aktualisieren“.'],
            mPlanets: ['Noch nicht gelesene Planeten', 'Ohne sie ist die Summe zu niedrig. Drücke „Daten aktualisieren“.'],
            mReal: ['Reale Produktion fehlt', 'OGame hat sie für diese Planeten nicht gemeldet, die Summe ist nicht vergleichbar. Drücke „Daten aktualisieren“.'],
            mSpecies: ['Spezies nicht gelesen', 'Sie bestimmt, welches LF-Gebäude Metall erhöht. Öffne jeden Planeten einmal.'],
            mOverload: ['Crawler-Überladung', 'Sie ändert die Produktion des Sammlers. Öffne die Rohstoffeinstellungen dieser Planeten.'],
            mAmp: ['Ressourcenverstärker ohne Prozentwert', 'Ohne ihn ist der Bonus unvollständig. Öffne die Imperium-Seite.'],
            mClass: ['Klasse nicht gelesen', 'Sammler produzieren 25% mehr. Öffne die Übersicht.'],
            mAlliance: ['Allianzklasse nicht gelesen', 'Händler geben 5% mehr. Öffne die Allianz-Seite.'],
            mLf: ['Lebensform-Boni nicht gelesen', 'Sie erhöhen das Metall aller Planeten. Öffne die Lebensform-Boni.'],
            account: 'Account', lifeform: 'Lebensform', planetsSec: 'Produktion pro Planet', species: 'Aktive Spezies', overload: 'Crawler-Überladung',
            allyClass: 'Allianzklasse', planets: 'Planeten', plasma: 'Plasma', source: 'Quelle', srcApi: 'OGame-Daten', srcDom: 'Imperium-Seite',
            bonusMetal: 'Metall-Bonus', bonusClass: 'Klassen-Bonus', levels: 'Stufen', research: 'Planeten mit LF-Forschung', lfAuto: 'aus aktiver Forschung berechnet',
            overloadCapped: 'am Limit, ohne Wirkung', overloadAuto: 'abgeleitet', overloadUnknown: 'nicht gelesen', none: 'keine', perDay: 'pro Tag',
            simulated: 'simuliert', vsCurrent: 'gegenüber jetzt', otherClass: 'General / Entdecker',
            refresh: 'Daten aktualisieren', refreshing: 'Wird geladen…', refreshOk: 'Daten aktualisiert.', refreshKo: 'OGame hat nicht geantwortet: Die Daten sind unverändert.',
            openOValue: 'OValue öffnen', report: 'Problem melden', exportData: 'Daten kopieren', exportOk: 'Daten in die Zwischenablage kopiert.',
            reset: 'Daten leeren', resetConfirm: srv => `Gespeicherte Daten für "${srv}" leeren?`,
            close: 'Schließen', move: 'Panel verschieben: ziehen oder Pfeiltasten, Pos1 setzt es zurück', newTab: 'öffnet in neuem Tab', donate: 'Kaffee spendieren'
        },
        fr: {
            real: 'OGame, réelle', estimated: 'OValue, pleine', estimatedOnly: 'Métal en 24 heures',
            todo: n => n === 1 ? '1 point à corriger' : `${n} points à corriger`,
            noCompare: 'Comparaison indisponible', noData: 'Aucune donnée lue',
            fix: 'À corriger', missing: 'Ce qui manque', detail: 'Données lues', sim: 'Simulateur de classe',
            start: 'Ouvrez l\'<a href="?page=ingame&component=overview">Aperçu</a> : l\'Exporter lit toutes les planètes en une fois.',
            noReal: 'Ce serveur ne donne pas la production réelle : vous voyez seulement l\'estimation d\'OValue.',
            goSettings: 'Paramètres de ressources', goResearch: 'Recherches FDV', goEmpire: 'Page Empire', goOverview: 'Aperçu', goAlliance: 'Alliance', goBonuses: 'Bonus Formes de vie',
            mStale: ['Données à relire', 'Niveaux et production datent de moments différents et ne sont pas comparables. Appuyez sur « Actualiser ».'],
            mOld: ['Données de plus d\'un jour', 'La production a pu changer. Appuyez sur « Actualiser ».'],
            mPlanets: ['Planètes pas encore lues', 'Sans elles, le total est trop bas. Appuyez sur « Actualiser ».'],
            mReal: ['Production réelle absente', 'OGame ne l\'a pas donnée pour ces planètes : le total n\'est pas comparable. Appuyez sur « Actualiser ».'],
            mSpecies: ['Espèce non lue', 'Elle décide quel bâtiment FDV augmente le métal. Ouvrez chaque planète une fois.'],
            mOverload: ['Surcharge des crawlers', 'Elle change la production du Collecteur. Ouvrez les Paramètres de ressources de ces planètes.'],
            mAmp: ['Amplificateur de ressources sans pourcentage', 'Sans lui, le bonus est incomplet. Ouvrez la page Empire.'],
            mClass: ['Classe non lue', 'Le Collecteur produit 25% de plus. Ouvrez l\'Aperçu.'],
            mAlliance: ['Classe d\'alliance non lue', 'Les Commerçants donnent 5% de plus. Ouvrez la page Alliance.'],
            mLf: ['Bonus Formes de vie non lus', 'Ils augmentent le métal de toutes les planètes. Ouvrez la page des bonus.'],
            account: 'Compte', lifeform: 'Formes de vie', planetsSec: 'Production par planète', species: 'Espèces actives', overload: 'Surcharge des crawlers',
            allyClass: 'Classe d\'alliance', planets: 'Planètes', plasma: 'Plasma', source: 'Source', srcApi: 'données d\'OGame', srcDom: 'page Empire',
            bonusMetal: 'Bonus métal', bonusClass: 'Bonus de classe', levels: 'Niveaux', research: 'Planètes avec recherches FDV', lfAuto: 'calculé depuis les recherches actives',
            overloadCapped: 'au plafond, sans effet', overloadAuto: 'déduit', overloadUnknown: 'non lue', none: 'aucune', perDay: 'par jour',
            simulated: 'simulé', vsCurrent: 'par rapport à maintenant', otherClass: 'Général / Explorateur',
            refresh: 'Actualiser', refreshing: 'Chargement…', refreshOk: 'Données actualisées.', refreshKo: 'OGame n\'a pas répondu : les données n\'ont pas changé.',
            openOValue: 'Ouvrir OValue', report: 'Signaler un problème', exportData: 'Copier les données', exportOk: 'Données copiées dans le presse-papiers.',
            reset: 'Vider les données', resetConfirm: srv => `Vider les données enregistrées de "${srv}" ?`,
            close: 'Fermer', move: 'Déplacer le panneau : glissez ou utilisez les flèches, Début pour le remettre en place', newTab: 'ouvre un nouvel onglet', donate: 'Offrir un café'
        }
    };
    const PANEL_LANG = [UI_LANG, GAME_LANG, 'en'].find(l => UI[l]);
    const L = UI[PANEL_LANG];

    // Nomi localizzati delle classi giocatore (usati solo nel pannello UI)
    const CLASS_NAMES = {
        it: { collector: 'Collezionista', general: 'Generale',  explorer: 'Esploratore' },
        en: { collector: 'Collector',     general: 'General',   explorer: 'Explorer' },
        de: { collector: 'Sammler',       general: 'Allgemein', explorer: 'Entdecker' },
        fr: { collector: 'Collecteur',    general: 'Général',   explorer: 'Explorateur' }
    }[PANEL_LANG];

    // Nomi localizzati classi alleanza (solo per il pannello UI; storage resta neutro)
    const ALLY_NAMES = {
        it: { warrior: 'Guerriero', trader: 'Commerciante', researcher: 'Ricercatore' },
        en: { warrior: 'Warrior',   trader: 'Trader',       researcher: 'Researcher' },
        de: { warrior: 'Krieger',   trader: 'Händler',      researcher: 'Forscher' },
        fr: { warrior: 'Guerrier',  trader: 'Commerçant',   researcher: 'Chercheur' }
    }[PANEL_LANG];

    // ── COSTANTI ──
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

    // ── PRODUCTION CORE ──
    // Produzione di metallo, confronto con OGame e cause delle differenze: lo stesso codice
    // del sito, copiato qui sotto da scripts/sync-exporter.js.
    //
    // CONFORMITÀ (AGENTS.md): solo calcolo e visualizzazione sui dati GIÀ raccolti (nessuna
    // chiamata al server, nessun timer, nessuna azione di gioco, nessun cambio pianeta).

    // ── CODICE CONDIVISO CON OVALUE (generato: npm run exporter:sync, non modificare qui) ──
    const OV = (() => {
    // src/data/ogame_db.js (solo le voci usate qui sotto)
    const OGAME_DB = {
        lf_humans_res: { items: {
            1102: { bonus: [0.0006, 0.0006, 0.0006, 0, 0, 0] },
            1108: { bonus: [0.0006, 0.0006, 0.0006, 0, 0, 0] }
        } },
        lf_rocktal_res: { items: {
            2102: { bonus: [0, 0.0008, 0, 0, 0, 0] },
            2103: { bonus: [0, 0, 0.0008, 0, 0, 0] },
            2105: { bonus: [0.0008, 0.0008, 0.0008, 0, 0, 0] },
            2107: { bonus: [0.0008, 0, 0, 0, 0, 0] },
            2110: { bonus: [0.0008, 0, 0, 0, 0, 0] },
            2111: { bonus: [0, 0.0008, 0, 0, 0, 0] },
            2112: { bonus: [0, 0, 0.0008, 0, 0, 0] },
            2118: { bonus: [0, 0, 0, 0, 0, 0, 0.002] }
        } },
        lf_mecha_res: { items: {
            3101: { bonus: [0, 0, 0.0008, 0, 0, 0] },
            3106: { bonus: [0.0006, 0.0006, 0.0006, 0, 0, 0] },
            3113: { bonus: [0.0006, 0.0006, 0.0006, 0, 0, 0] }
        } },
        lf_kaelesh_res: { items: {
            4101: { bonus: [0, 0, 0.0008, 0, 0, 0] },
            4112: { bonus: [0.0006, 0.0006, 0.0006, 0, 0, 0] }
        } }
    };
    const LF_RESEARCH_BOOST_BUILDINGS = {"humans":{"1011":0.005},"rocktal":{},"mecha":{"3007":0.003,"3011":0.004},"kaelesh":{"4007":0.0025}};
    const METAL_BOOSTER_PCTS = [10,20,30,40];
    const RES_AMP_PCTS = [15,20,25,30,40];

    // src/composables/numberFormat.js
    // Numeri interi con separatore delle migliaia sempre presente: in it-IT Intl non raggruppa
    // i numeri a 4 cifre ("7500" accanto a "28.000" nelle colonne).
    const NUM_FMT = new Intl.NumberFormat('it-IT', { useGrouping: 'always' });
    const formatInt = (n) => NUM_FMT.format(Math.floor(n));
    // Percentuali e decimali con la virgola italiana e un numero fisso di cifre
    const formatPct = (v, d = 2) => new Intl.NumberFormat('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v || 0);

    // src/composables/productionFormulas.js
    // Formule della produzione di metallo e dei bonus LF.
    // Modulo puro: lo usano il sito (useOgameFormulas.js) e l'exporter, che ne riceve una copia
    // generata da scripts/sync-exporter.js. Dopo una modifica: npm run exporter:sync

    // Produzione base della miniera
    // mineBase = 30 * Eco * PosMult * Lvl * 1.1^Lvl
    const calcMineProduction = (level, ecoSpeed, posMult) => {
        if (level <= 0) return 0;
        return Math.floor(30 * ecoSpeed * posMult * level * Math.pow(1.1, level));
    };

    // Moltiplicatore della posizione
    const getPosMult = (pos) => {
        pos = parseInt(pos);
        if (pos === 8) return 1.35;
        if (pos === 7 || pos === 9) return 1.23;
        if (pos === 6 || pos === 10) return 1.17;
        return 1.0;
    };

    // Numero massimo di crawler che lavorano
    const calcCrawlerCap = (metal, crystal, deut, isCollector, hasGeologist, rocktalEnhancement = 0) => {
        const mineSum = parseInt(metal||0) + parseInt(crystal||0) + parseInt(deut||0);
        let max = mineSum * 8;

        if (isCollector && hasGeologist) {
            const collFactor = 1 + (parseFloat(rocktalEnhancement || 0) / 100);
            const geoBonus = 0.1 * collFactor;
            max = Math.floor(max * (1 + geoBonus));
        }

        return max;
    };

    // ─── Calcolo produzione oraria metallo per un singolo pianeta ─────────────
    // Unica fonte di verità usata da MetalCalc, PlanetCard e useStrategy.
    // Restituisce tutti i valori numerici necessari al display e al calcolo.
    //
    // options:
    //   lifeform — override della lifeform (per il planner); default: planet.lifeform
    //
    // Nota: "bonusProd" è il contributo del totPerc sul mineBase (non arrotondato);
    // il totale orario è natProd + mineBase + bonusProd e va arrotondato solo sul
    // giornaliero (Math.floor(hourly * 24)). La somma di .total su tutti i pianeti
    // è esattamente uguale all'hourly del footer MetalCalc.
    const calcPlanetMetalProduction = (planet, settings, lfResearchPct, options = {}) => {
        const { lifeform: lfOverride = null } = options;

        const ecoSpeed   = settings.ecoSpeed || 1;
        const isCollector = settings.playerClass === 'collector';
        const collFactor  = 1
            + ((settings.rocktalEnhancement || 0) / 100)
            + ((lfResearchPct?.collectorBonus  || 0) / 100);

        const met      = parseInt(planet.metal) || 0;
        const posMult  = getPosMult(planet.pos);
        const natProd  = Math.floor(30 * ecoSpeed * posMult);
        const mineBase = calcMineProduction(met, ecoSpeed, posMult);

        let totPerc = (settings.plasma || 0) * 1;
        if (settings.geologist)           totPerc += 10;
        if (settings.staff)               totPerc += 2;
        if (isCollector)                  totPerc += 25 * collFactor;
        if (settings.allyClass === 'trader') totPerc += 5;
        totPerc += (parseInt(planet.item) || 0) + (parseInt(planet.itemCustom) || 0);

        const lf = lfOverride || planet.lifeform || 'humans';
        if (lf === 'rocktal') totPerc += (parseInt(planet.magma) || 0) * 2;
        else if (lf === 'humans') totPerc += (parseInt(planet.human) || 0) * 1.5;

        // Bonus LF: o calcolato dalle ricerche (globale, account-wide) o il totale
        // manuale settings.lfBonus — mai entrambi. Il totale manuale (o quello
        // importato dalla pagina Bonus LF) include già tutte le ricerche, quindi
        // sommarlo a lfResearchPct.metal conterebbe le ricerche due volte.
        totPerc += lfResearchPct?.fromResearch
            ? (lfResearchPct.metal || 0)
            : (settings.lfBonus || 0);

        const maxCraw  = calcCrawlerCap(met, planet.crystal, planet.deuterium,
                                        isCollector, settings.geologist, settings.rocktalEnhancement);
        const rawCraw  = parseInt(planet.crawlers) || 0;
        const actCraw  = Math.min(rawCraw, maxCraw);
        if (actCraw > 0) {
            let mult = 0.02;
            if (isCollector) {
                mult *= (1 + (50 * collFactor) / 100);
                if (planet.overload) mult *= 1.5;
            }
            totPerc += Math.min(actCraw * mult, 50);
        }

        // Come OGame: si arrotondano produzione naturale e base miniera, NON il bonus.
        // Il totale orario resta frazionario e si arrotonda solo il giornaliero
        // (verificato al metallo sul valore del "Pacchetto Metallo" di un account
        // reale: arrotondando anche il bonus si perdevano ~256 metallo al giorno).
        const bonusProd = mineBase * (totPerc / 100);
        return {
            natProd,
            mineBase,
            totPerc,
            bonusProd,
            total: natProd + mineBase + bonusProd,
            maxCraw,
            actCraw,
            collFactor,
            isCrawCapReached: rawCraw > maxCraw
        };
    };

    // Bonus GLOBALE delle ricerche LF: ogni pianeta contribuisce al totale dell'account, che si
    // applica ugualmente a tutti i pianeti, anche con ricerche di altre specie.
    // Bonus per livello: [metal, crystal, deut, metalCap, crystalCap, deutCap, collectorBonus]
    //   0-2: frazione per livello (0.0006 = 0,06%) · 3-5: tetto (0 = nessuno) · 6: bonus Collezionista
    // Il tetto vale per ricerca e per pianeta, quindi il totale è la somma dei contributi: il
    // planner può aggiornare un pianeta alla volta.

    // Moltiplicatore delle ricerche di un pianeta (additivo, come OGame):
    //   1 + livello della specie attiva × 0,1% + edifici della specie attiva (quote in
    //   LF_RESEARCH_BOOST_BUILDINGS). Gli edifici di specie usate in passato non contano.
    const calcPlanetResearchMult = (p) => {
        const lfLevel = parseInt(p.lifeformLevel) || 0;
        const bld     = p.lfBuildings || {};
        const rates   = LF_RESEARCH_BOOST_BUILDINGS[p.lifeform || 'humans'] || {};
        let mult = 1 + lfLevel * 0.001;
        for (const [id, rate] of Object.entries(rates)) mult += (parseInt(bld[id]) || 0) * rate;
        return mult;
    };

    // Solo le ricerche LF con almeno un bonus produzione, nello stesso ordine del
    // database (specie, poi id): le altre contribuiscono 0. Calcolata una volta:
    // calcPlanetLFContribution è il punto più caldo del planner.
    const LF_BONUS_RESEARCH = [];
    for (const species of ['humans', 'rocktal', 'mecha', 'kaelesh']) {
        const catData = OGAME_DB[`lf_${species}_res`];
        if (!catData) continue;
        for (const [idStr, itemData] of Object.entries(catData.items || {})) {
            const bonus = itemData.bonus;
            if (bonus && bonus.some(v => v)) LF_BONUS_RESEARCH.push([idStr, bonus]);
        }
    }

    const calcPlanetLFContribution = (p) => {
        const contrib = { metal: 0, crystal: 0, deuterium: 0, collectorBonus: 0 };
        const lfData   = p.lfResearch || {};
        const lfActive = p.lfActive || {};
        let mult = null;   // calcolato solo se serve

        for (const [idStr, bonus] of LF_BONUS_RESEARCH) {
            const level = parseInt(lfData[idStr]) || 0;
            if (level <= 0) continue;
            if (lfActive[idStr] !== true) continue;
            if (mult === null) mult = calcPlanetResearchMult(p);

            contrib.metal          += Math.min(level * (bonus[0] || 0) * mult, bonus[3] || Infinity);
            contrib.crystal        += Math.min(level * (bonus[1] || 0) * mult, bonus[4] || Infinity);
            contrib.deuterium      += Math.min(level * (bonus[2] || 0) * mult, bonus[5] || Infinity);
            contrib.collectorBonus += level * (bonus[6] || 0) * mult;
        }
        return contrib;
    };

    // True se almeno un pianeta ha livelli di ricerca LF (anche non attivi):
    // in quel caso il bonus LF arriva dalle ricerche e il campo manuale è ignorato.
    const hasLFResearchData = (planets) =>
        Array.isArray(planets) && planets.some(p => Object.values(p.lfResearch || {}).some(v => v > 0));

    // Sorgente del bonus LF: le ricerche se ci sono dati, a meno che il profilo
    // non usi il totale manuale (settings.lfBonusManual, solo profili non sincronizzati).
    const lfFromResearch = (planets, settings) => !settings?.lfBonusManual && hasLFResearchData(planets);

    const calcLFResearchBonus = (planets, settings) => {
        if (!Array.isArray(planets) || planets.length === 0)
            return { metal: 0, crystal: 0, deuterium: 0, collectorBonus: 0, fromResearch: false };

        const bonusPerc = { metal: 0, crystal: 0, deuterium: 0, collectorBonus: 0 };

        planets.forEach(p => {
            const c = calcPlanetLFContribution(p);
            bonusPerc.metal          += c.metal;
            bonusPerc.crystal        += c.crystal;
            bonusPerc.deuterium      += c.deuterium;
            bonusPerc.collectorBonus += c.collectorBonus;
        });

        return {
            metal:          bonusPerc.metal * 100,
            crystal:        bonusPerc.crystal * 100,
            deuterium:      bonusPerc.deuterium * 100,
            collectorBonus: bonusPerc.collectorBonus * 100,
            fromResearch:   lfFromResearch(planets, settings)
        };
    };

    // src/composables/exporterImport.js
    // Conversione dei dati dell'OValue Exporter nel modello `production` di un profilo.
    // Modulo puro (niente Vue, niente localStorage): lo usano sia l'import automatico
    // dall'exporter sia l'import manuale, i test sugli export reali e, in copia generata, il
    // pannello dell'exporter (npm run exporter:sync).


    const LF_MAP = { 'Humans': 'humans', 'Rocktal': 'rocktal', 'Mechas': 'mecha', 'Kaelesh': 'kaelesh' };
    const LF_NUMBER = { humans: 1, rocktal: 2, mecha: 3, kaelesh: 4 };
    const CLASS_MAP = {
        // vecchio formato IT (esportatore ≤3.2.x)
        'Collezionista': 'collector', 'Generale': 'other', 'Esploratore': 'other',
        // nuovo formato neutro (esportatore ≥3.3.0) + EN/DE/FR
        'collector': 'collector', 'general': 'other', 'explorer': 'other',
        'Collector': 'collector', 'General': 'other', 'Explorer': 'other',
        'Sammler': 'collector', 'Allgemein': 'other', 'Entdecker': 'other',
        'Collecteur': 'collector', 'Général': 'other', 'Explorateur': 'other'
    };

    // Produzione giornaliera di metallo (arrotondata come OGame: solo il giornaliero).
    const calcDailyProduction = (settings, planets) => {
        if (!Array.isArray(planets) || planets.length === 0) return 0;
        // Bonus globale: somma di tutti i pianeti, applicato ugualmente a ciascuno
        const lfResearchPct = calcLFResearchBonus(planets, settings);
        let hourly = 0;
        planets.forEach(p => {
            hourly += calcPlanetMetalProduction(p, settings, lfResearchPct).total;
        });
        return Math.floor(hourly * 24);
    };

    // Pianeti dell'export → pianeti del profilo.
    const planetsFromExport = (raw) => raw.planets.map(p => {
        // LF_MAP[rawLf] ?? 'humans' gestisce anche 'none'/null
        const rawLf = p.lifeform || (raw.planetLifeforms?.[p.id]) || null;
        const lifeform = LF_MAP[rawLf] ?? 'humans';
        // Priorità: lfLevels dalla pagina LF (più affidabile) > per-pianeta dall'impero
        const lifeformLevel = raw.lfLevels?.[String(LF_NUMBER[lifeform])] || p.lifeformLevel || 0;
        // lfActive: default inattivo, contano solo le true esplicite.
        // Priorità: planetResearches (pagina lfresearch / API) > activeResearches (lfbonuses)
        const lfActive = {};
        const perPlanetResearches = raw.planetResearches?.[String(p.id)];
        if (perPlanetResearches) {
            Object.keys(perPlanetResearches).forEach(key => { lfActive[key] = true; });
        } else if (raw.lf_collected && Array.isArray(raw.activeResearches)) {
            raw.activeResearches.forEach(numId => {
                const key = String(numId);
                if (key in (p.lfResearch || {})) lfActive[key] = true;
            });
        }
        // Con planetResearches i livelli di quel pianeta sono più precisi
        const lfResearch = perPlanetResearches
            ? { ...p.lfResearch, ...perPlanetResearches }
            : (p.lfResearch ?? {});
        return {
            gid: p.id ?? null,   // id del pianeta in OGame, per il confronto con la produzione reale
            name: p.name ?? '',
            pos: p.pos ?? 8,
            metal: p.metal ?? 0,
            crystal: p.crystal ?? 0,
            deuterium: p.deuterium ?? 0,
            magma: p.magma ?? 0,
            human: p.human ?? 0,
            crawlers: p.crawlers ?? 0,
            item: p.item ?? 0,
            itemCustom: p.itemCustom ?? 0,
            lifeform,
            overload: p.overload ?? false,
            lifeformLevel,
            lfResearch,
            lfBuildings: p.lfBuildings ?? {},
            lfActive
        };
    });

    // Produzione reale di OGame accanto ai dati della stessa lettura: è ciò che serve a
    // productionCheck.js per spiegare le differenze. null se l'exporter non la manda.
    const gameCheckFromExport = (raw, production) => {
        const real = raw.realMetal;
        if (!real || !Object.keys(real).length || !Array.isArray(raw.planets) || !raw.planets.length) return null;
        const at = Number(raw.realAt) || Number(raw._lastEmpireAPIFetch) || null;
        // Pianeti riletti dal DOM, o livelli cambiati dopo la produzione: momenti diversi
        const source = raw.planetsFrom?.source;
        const comparable = !(source === 'dom' || source === 'mixed') && !(at && Number(raw.levelsChangedAt) > at);
        return {
            at, comparable,
            settings: { ...production.settings },
            planets: production.planets.map((p, i) => {
                const id = raw.planets[i].id;
                const lifeform = LF_MAP[raw.realLifeforms?.[id]] || null;
                return {
                    data: JSON.parse(JSON.stringify(p)),
                    real: real[id] != null ? Number(real[id]) : null,
                    lifeform,
                    lifeformLevel: lifeform ? (raw.lfLevels?.[String(LF_NUMBER[lifeform])] || 0) : 0,
                    ampUnknown: !!raw.planets[i].ampUnknown,
                    scanner: Number(raw.scannerLevels?.[id]) || 0,
                    page: raw.pageCheck?.[id] || null
                };
            })
        };
    };

    // Applica un export a `production` (settings + pianeti + daily). Muta e restituisce production.
    const applyExportToProduction = (production, raw) => {
        const s = production.settings;
        if (raw.playerClass && raw.playerClass !== 'none') {
            s.playerClass = CLASS_MAP[raw.playerClass] ?? s.playerClass;
        }
        // Classe alleanza (esportatore ≥3.7.0): OValue applica il +5% solo per 'trader'
        if (raw.allianceClass) s.allyClass = raw.allianceClass === 'trader' ? 'trader' : 'none';
        if (raw.settings?.plasma != null) s.plasma = Number(raw.settings.plasma);
        if (raw.universeSpeed != null) s.ecoSpeed = Number(raw.universeSpeed);
        // Dati dal gioco: il bonus LF torna a essere calcolato dalle ricerche
        delete s.lfBonusManual;
        if (raw.lfBonuses?.metal) s.lfBonus = parseFloat(String(raw.lfBonuses.metal).replace(',', '.')) || 0;

        // Ufficiali → geologo + staff completo. Vecchio formato IT (≤3.2.x) e CSS-class (≥3.3.0)
        if (raw.officers) {
            const geologo = raw.officers['geologist'] || raw.officers['Geologo'];
            if (geologo) s.geologist = geologo.active === true;
            const OLD = ['Comandante', 'Ammiraglio', 'Ingegnere', 'Geologo', 'Tecnico'];
            const NEW = ['commander', 'admiral', 'engineer', 'geologist', 'technocrat'];
            const ORDER = NEW.some(n => raw.officers[n] !== undefined) ? NEW : OLD;
            if (ORDER.some(n => raw.officers[n] !== undefined)) {
                s.staff = ORDER.every(n => raw.officers[n]?.active === true);
            }
        }

        // Copia dei valori letti dal gioco: Production Core la usa per "Ripristina dal gioco"
        // dopo una modifica manuale delle impostazioni account.
        production.gameSettings = {
            ecoSpeed: s.ecoSpeed, playerClass: s.playerClass, allyClass: s.allyClass,
            plasma: s.plasma, geologist: s.geologist, staff: s.staff, lfBonus: s.lfBonus,
        };

        if (Array.isArray(raw.planets) && raw.planets.length > 0) {
            production.planets = planetsFromExport(raw);
        }
        production.daily = calcDailyProduction(s, production.planets);
        const check = gameCheckFromExport(raw, production);
        if (check) production.gameCheck = check; else delete production.gameCheck;
        return production;
    };

    // src/composables/productionCheck.js
    // Perché OValue e OGame danno una produzione di metallo diversa.
    //
    // Confronta il calcolo con la produzione reale di accountInfo (production.gameCheck,
    // scritto da exporterImport.js) e cerca le cause che riproducono il numero di OGame.
    // Modulo puro: spiega soltanto, non cambia mai i dati del profilo. L'exporter ne riceve una
    // copia generata (npm run exporter:sync).
    //
    // Livelli di certezza di una causa:
    //   read → il gioco l'ha detto (pagina aperta, accountInfo, o modifica fatta in OValue)
    //   num  → dedotta: con questa correzione i conti tornano
    //   unk  → compatibile col numero, ma il numero da solo non basta a stabilirla

    // Il calcolo riproduce OGame al metallo (tests/production.test.js), quindi lo scarto sano è
    // il solo arrotondamento. La causa più piccola, 1 livello di Plasma, sposta oltre lo 0,1%
    // fino a +900% di bonus: sotto quella soglia non c'è nulla da segnalare.
    const ALERT_TOL = 0.001;
    const FIT_TOL = 0.0002;      // scarto massimo per dire "con questa causa i conti tornano"
    const PAGE_TOL = 0.011;      // il fattore letto dalla pagina è arrotondato all'1%
    const HOUR = 3600000;

    // Scanner di anomalie: litio/h = ⌊15,36 × livello × 1,1^livello × velocità⌋, 3 metallo per
    // litio meno il Catalizzatore di conversione. Verificato al decimale su una pagina
    // Impostazioni risorse reale (livello 40, ×10, catalizzatore 11,25% → 740.366,7 metallo/h).
    const lithiumMetal = (level, speed, catalyst) =>
        level > 0 ? Math.floor(15.36 * level * Math.pow(1.1, level) * (speed || 1)) * 3 * (1 - catalyst) : 0;
    const MAX_CATALYST = 0.6;

    const near = (calc, real, tol) => Math.abs(calc - real) <= Math.max(Math.abs(real) * tol, 2);

    // Produzione oraria di un pianeta con un'ipotesi applicata
    const predict = (p, settings, lf, h = {}) => {
        const s = h.settings ? { ...settings, ...h.settings } : settings;
        const pl = h.planet ? { ...p, ...h.planet } : p;
        const r = calcPlanetMetalProduction(pl, s, lf);
        let gross = r.total - r.natProd;
        if (h.crawlerPct != null || h.capWithLf) {
            const coll = s.playerClass === 'collector';
            const perCrawler = 0.02 * (coll ? 1 + 0.5 * r.collFactor : 1);
            const now = coll && pl.overload ? 1.5 : 1;
            const k = h.crawlerPct != null ? h.crawlerPct / 100 : now;
            let act = r.actCraw;
            if (h.capWithLf) {
                const mines = ['metal', 'crystal', 'deuterium'].reduce((a, f) => a + (parseInt(pl[f]) || 0), 0);
                act = Math.min(parseInt(pl.crawlers) || 0, Math.floor(mines * 8 * (1 + 0.1 * r.collFactor)));
            }
            gross += r.mineBase * (Math.min(act * perCrawler * k, 50) - Math.min(r.actCraw * perCrawler * now, 50)) / 100;
        }
        if (h.bonus) gross += r.mineBase * h.bonus / 100;
        const spent = h.catalyst != null ? lithiumMetal(p.scanner, s.ecoSpeed, h.catalyst) : 0;
        return r.natProd + gross * (h.factor ?? 1) - spent;
    };

    const opt = (key, level, a, b, h) => ({ key, level, a, b, h });

    // ── Ipotesi sull'account: valgono per tutti i pianeti ──────────────────────
    const accountHypotheses = (S, lf, rows) => {
        const coll = S.playerClass === 'collector';
        const out = [
            opt('playerClass', 'num', S.playerClass, coll ? 'other' : 'collector', { settings: { playerClass: coll ? 'other' : 'collector' } }),
            opt('allyClass', 'num', S.allyClass, S.allyClass === 'trader' ? 'none' : 'trader', { settings: { allyClass: S.allyClass === 'trader' ? 'none' : 'trader' } }),
            opt('geologist', 'num', !!S.geologist, !S.geologist, { settings: { geologist: !S.geologist } }),
            opt('staff', 'num', !!S.staff, !S.staff, { settings: { staff: !S.staff } })
        ];
        const plasma = parseInt(S.plasma) || 0;
        for (let n = Math.max(0, plasma - 15); n <= plasma + 15; n++)
            if (n !== plasma) out.push(opt('plasma', 'num', plasma, n, { settings: { plasma: n } }));
        if (coll && S.geologist && lf.collectorBonus > 0) out.push(opt('crawlerCap', 'num', null, null, { capWithLf: true }));
        // Scarto di bonus uguale ovunque: ΔT che più pianeti condividono (mediana)
        const deltas = rows.map(r => {
            const { mineBase } = calcPlanetMetalProduction(r.p, S, lf);
            return mineBase > 0 ? (r.real - r.calc) / mineBase * 100 : null;
        }).filter(v => v != null).sort((x, y) => x - y);
        const d = deltas[Math.floor(deltas.length / 2)];
        // Conversione in litio: con i livelli dello scanner basta trovare il catalizzatore
        const withScanner = rows.filter(r => r.p.scanner > 0);
        if (withScanner.length) {
            const cats = withScanner.map(r => 1 - (r.calc - r.real) / lithiumMetal(r.p.scanner, S.ecoSpeed, 0)).sort((x, y) => x - y);
            const catalyst = cats[Math.floor(cats.length / 2)];
            if (catalyst > -0.002 && catalyst < MAX_CATALYST) out.push(opt('lithium', 'num', null, null, { catalyst }));
        } else if (d < -0.05) out.push(opt('lithiumMaybe', 'unk', null, null, { bonus: d }));
        if (d && Math.abs(d) > 0.05) {
            const now = lf.fromResearch ? lf.metal : (Number(S.lfBonus) || 0);
            if (now + d >= -0.05) out.push(opt('lfBonus', 'unk', now, Math.max(0, now + d), { bonus: d }));
        }
        return out;
    };

    // ── Ipotesi sul singolo pianeta che riproducono `real` ─────────────────────
    const planetOptions = (row, account, lf, base = {}) => {
        // Con una causa di account già trovata si ragiona sull'account corretto
        const S = { ...account, ...base.settings };
        const { p, real, page, at } = row;
        const out = [];
        const tryH = (key, level, a, b, h) => {
            const merged = { ...base, ...h };
            if (near(predict(p, S, lf, merged), real, FIT_TOL)) out.push(opt(key, level, a, b, h));
        };
        const item = parseInt(p.item) || 0, amp = parseInt(p.itemCustom) || 0;
        for (const v of [0, ...METAL_BOOSTER_PCTS]) if (v !== item) tryH('item', 'num', item, v, { planet: { item: v } });
        for (const v of [0, ...RES_AMP_PCTS]) if (v !== amp) tryH('itemCustom', 'num', amp, v, { planet: { itemCustom: v } });
        if (item && amp) tryH('items', 'num', item + amp, 0, { planet: { item: 0, itemCustom: 0 } });
        if (parseInt(p.crawlers) > 0) {
            const coll = S.playerClass === 'collector';
            const now = coll && p.overload ? 150 : 100;
            for (let v = 0; v <= (coll ? 150 : 100); v += 10) if (v !== now) tryH('crawlerPct', 'num', now, v, { crawlerPct: v });
        }
        if ((p.lifeform === 'rocktal' && parseInt(p.magma) > 0) || (p.lifeform === 'humans' && parseInt(p.human) > 0))
            tryH('lifeform', 'num', p.lifeform, null, { planet: { lifeform: 'kaelesh' } });
        for (const lfName of ['rocktal', 'humans'])
            if (p.lifeform !== lfName && parseInt(lfName === 'rocktal' ? p.magma : p.human) > 0)
                tryH('lifeform', 'num', p.lifeform, lfName, { planet: { lifeform: lfName } });

        // Rendimento sotto il 100%: energia o percentuale della miniera
        const full = predict(p, S, lf, base);
        const nat = calcPlanetMetalProduction(p, S, lf).natProd;
        const factor = full > nat ? (real - nat) / (full - nat) : 1;
        if (factor > 0 && factor < 1 && !near(full, real, ALERT_TOL)) {
            const pct = factor * 100, h = { factor };
            const energy = page?.ratio ?? (page?.energyPct != null ? page.energyPct / 100 : (page?.balance >= 0 ? 1 : null));
            const mine = page?.minePct != null ? page.minePct / 100 : null;
            const low = energy != null && energy < 0.995;
            if ((energy != null || mine != null) && (low || (mine ?? 1) < 1) &&
                Math.abs((energy ?? 1) * (mine ?? 1) - factor) <= PAGE_TOL) {
                // Il gioco dice il fattore e il numero lo conferma: le altre ipotesi cadono
                const read = [];
                if (low) read.push(opt('energy', 'read', null, energy * 100, h));
                if ((mine ?? 1) < 1) read.push(opt('mine', 'read', null, mine * 100, h));
                return { all: read, together: read.length > 1 };
            }
            // Una lettura vicina nel tempo che dice "tutto a posto" esclude la causa
            const fresh = (t) => t && at && Math.abs(t - at) < HOUR;
            const energyOk = energy != null && !low && fresh(page.energyAt || page.pageAt);
            const mineOk = mine === 1 && fresh(page.pageAt);
            const round = Math.round(pct / 10) * 10;
            if (!mineOk && round >= 10 && round <= 90 && near(nat + (full - nat) * round / 100, real, FIT_TOL))
                out.push(opt('mine', 'num', null, round, h));
            if (!(energyOk && mineOk)) out.push(opt(energyOk ? 'mineOrOther' : 'slow', 'unk', null, pct, h));
        }
        if (row.ampUnknown) {
            const { mineBase } = calcPlanetMetalProduction(p, S, lf);
            const pct = amp + (real - full) / mineBase * 100;
            // La percentuale è l'unica cosa che il gioco non ha saputo dire
            if (pct > 0 && Math.abs(pct - Math.round(pct)) < 0.1 && pct <= 100)
                out.unshift(opt('ampUnknown', 'num', amp, Math.round(pct), { planet: { itemCustom: Math.round(pct) } }));
        }
        return { all: out, together: false };
    };

    const optionId = (o) => `${o.key}|${o.a}|${o.b}`;
    const publicOption = ({ key, level, a, b }) => ({ key, level, a, b });

    // Differenze fra i dati letti dal gioco e la produzione che il gioco dichiara.
    const explainGame = (check) => {
        if (!check || !Array.isArray(check.planets)) return null;
        const S = check.settings;
        const result = { at: check.at, comparable: check.comparable !== false, species: [], lithium: null, lfRead: null, stopped: [], allStopped: false, account: null, planets: [] };
        if (!result.comparable) return result;

        let planets = check.planets.map(c => ({ ...c.data, scanner: c.scanner || 0 }));
        let lf = calcLFResearchBonus(planets, S);
        const build = () => check.planets.map((c, i) => ({
            i, p: planets[i], real: c.real, page: c.page, at: check.at, ampUnknown: c.ampUnknown,
            calc: calcPlanetMetalProduction(planets[i], S, lf).total,
            nat: calcPlanetMetalProduction(planets[i], S, lf).natProd
        })).filter(r => r.real != null && ((parseInt(r.p.metal) || 0) > 0 || r.p.scanner > 0 || r.page?.lithiumMetal > 0));
        const fits = (rows, h) => rows.filter(r => near(predict(r.p, S, lf, h), r.real, FIT_TOL)).length;
        let rows = build();
        if (!rows.length) return result;

        // 1. Specie diversa da quella che dichiara il gioco: vale solo se migliora i conti
        const wrong = check.planets.map((c, i) => i).filter(i => check.planets[i].lifeform && check.planets[i].lifeform !== planets[i].lifeform);
        if (wrong.length) {
            const gap = (rs) => rs.reduce((s, r) => s + Math.abs(r.calc - r.real), 0);
            const before = rows, oldPlanets = planets, oldLf = lf;
            planets = planets.map((p, i) => wrong.includes(i)
                ? { ...p, lifeform: check.planets[i].lifeform, lifeformLevel: check.planets[i].lifeformLevel || p.lifeformLevel } : p);
            lf = calcLFResearchBonus(planets, S);
            rows = build();
            if (gap(rows) < gap(before) && !before.every(r => near(r.calc, r.real, ALERT_TOL))) {
                const daily = before.reduce((s, r, k) => s + (r.calc - rows[k].calc) * 24, 0);
                result.species = wrong.map(i => ({ i, name: check.planets[i].data.name, a: oldPlanets[i].lifeform, b: check.planets[i].lifeform }));
                result.speciesDaily = daily;
            } else { planets = oldPlanets; lf = oldLf; rows = before; }
        }

        // 2. Conversione in litio e bonus LF davvero attivo, dalla pagina Impostazioni risorse.
        // Valgono solo se fanno tornare i conti su più pianeti di prima.
        const pages = rows.filter(r => r.page?.lithiumMetal != null).sort((x, y) => (y.page.pageAt || 0) - (x.page.pageAt || 0));
        if (pages.length) {
            const lfNow = lf.fromResearch ? lf.metal : (Number(S.lfBonus) || 0);
            const lfPct = pages.find(r => r.page.lfPct != null)?.page.lfPct;
            const known = pages.find(r => r.page.lithiumMetal > 0 && r.p.scanner > 0);
            const catalyst = known ? 1 - known.page.lithiumMetal / lithiumMetal(known.p.scanner, S.ecoSpeed, 0) : null;
            // Metallo convertito: letto, oppure calcolato dallo scanner, oppure uguale a un pianeta letto
            const amounts = (r) => r.page?.lithiumMetal != null ? [r.page.lithiumMetal]
                : catalyst != null && r.p.scanner > 0 ? [0, lithiumMetal(r.p.scanner, S.ecoSpeed, catalyst)]
                : [0, ...new Set(pages.map(q => q.page.lithiumMetal).filter(v => v > 0))];
            const attempt = (bonus) => {
                const lf2 = bonus == null ? lf : { ...lf, metal: bonus, fromResearch: true };
                const list = rows.map(r => {
                    const calc = calcPlanetMetalProduction(r.p, S, lf2).total;
                    const all = amounts(r), hit = all.find(v => near(calc - v, r.real, FIT_TOL));
                    return { ...r, calc, spent: hit ?? (all.length === 1 ? all[0] : 0), hit: hit != null };
                });
                return { lf2, bonus, list, n: list.filter(x => x.hit).length };
            };
            const tries = [attempt(null)];
            if (lfPct != null && Math.abs(lfPct - lfNow) > 0.05) tries.push(attempt(lfPct));
            const win = tries.reduce((x, y) => (y.n > x.n ? y : x));
            if (win.n > rows.filter(r => near(r.calc, r.real, FIT_TOL)).length) {
                if (win.bonus != null) result.lfRead = {
                    a: lfNow, b: win.bonus, daily: rows.reduce((s, r, k) => s + (r.calc - win.list[k].calc) * 24, 0)
                };
                const spending = win.list.filter(x => x.spent > 0);
                if (spending.length) result.lithium = {
                    i: spending[0].i, names: spending.map(x => x.p.name), all: spending.length === rows.length,
                    level: spending.every(x => x.page?.lithiumMetal != null) ? 'read' : 'num',
                    daily: spending.reduce((s, x) => s + x.spent * 24, 0)
                };
                // Da qui si ragiona sulla produzione prima della conversione
                lf = win.lf2;
                rows = win.list.map(({ spent, hit, ...r }) => ({ ...r, real: r.real + spent }));
            }
        }

        // 3. Produzione ferma
        // Senza miniera di metallo resta solo la produzione naturale: non è ferma
        rows = rows.filter(r => (parseInt(r.p.metal) || 0) > 0 || !near(r.calc, r.real, ALERT_TOL));
        const isStopped = (r) => (parseInt(r.p.metal) || 0) > 0 && r.real <= r.nat * 1.001 + 1;
        const stopped = rows.filter(isStopped);
        result.stopped = stopped.map(r => ({ i: r.i, name: r.p.name, daily: (r.calc - r.real) * 24 }));
        result.allStopped = rows.length > 0 && stopped.length === rows.length;
        rows = rows.filter(r => !isStopped(r));
        if (!rows.length || rows.every(r => near(r.calc, r.real, ALERT_TOL))) return result;

        // 4. Account o pianeti? Vince l'ipotesi che fa tornare più pianeti; a parità, nessuna
        const accounts = accountHypotheses(S, lf, rows).map(o => ({ o, n: fits(rows, o.h) }));
        const best = Math.max(0, ...accounts.map(x => x.n));
        const healthy = rows.filter(r => near(r.calc, r.real, ALERT_TOL)).length;
        let base = {};
        if (best > healthy && (best === rows.length || (best >= 3 && best > rows.length / 2))) {
            const options = accounts.filter(x => x.n === best).map(x => x.o);
            // La stessa causa ripetuta su ogni pianeta dà lo stesso numero: va detto
            if (best === rows.length) {
                const lists = rows.filter(r => !near(r.calc, r.real, ALERT_TOL)).map(r => planetOptions(r, S, lf).all);
                const common = lists[0].filter(o => o.level !== 'unk' && lists.every(l => l.some(x => optionId(x) === optionId(o))));
                options.push(...common.map(o => ({ ...o, everywhere: true })));
            }
            base = options[0].h;
            const shifted = rows.map(r => ({ r, c: predict(r.p, S, lf, base) }));
            result.account = {
                options: options.map(o => ({ ...publicOption(o), everywhere: !!o.everywhere })),
                daily: shifted.reduce((s, x) => s + (x.r.calc - x.c) * 24, 0)
            };
            rows = shifted.map(x => ({ ...x.r, calc: x.c }));
        }

        // 5. Quello che resta, pianeta per pianeta
        result.planets = rows.filter(r => !near(r.calc, r.real, ALERT_TOL)).map(r => {
            const { all, together } = planetOptions(r, S, lf, base);
            return { i: r.i, name: r.p.name, real: r.real, calc: r.calc, daily: (r.calc - r.real) * 24, options: all.map(publicOption), together };
        });
        return result;
    };

    const hourly = (settings, planets) => {
        const lf = calcLFResearchBonus(planets, settings);
        return planets.reduce((s, p) => s + calcPlanetMetalProduction(p, settings, lf).total, 0);
    };
    // Totali del giorno. Se manca la produzione reale di qualche pianeta il confronto dei
    // totali non avrebbe senso: `real` resta null.
    const gameTotals = (check) => {
        if (!check || check.planets.some(c => c.real == null)) return { real: null, calc: null };
        return {
            real: check.planets.reduce((s, c) => s + c.real, 0) * 24,
            calc: hourly(check.settings, check.planets.map(c => c.data)) * 24
        };
    };

    // src/composables/productionCauses.js
    // Le cause trovate da productionCheck.js come elenco pronto da mostrare: titolo, testo,
    // metallo al giorno, certezza e pagina di OGame in cui intervenire. Stesso elenco nel
    // Production Core e nel pannello dell'exporter (copia generata: npm run exporter:sync).

    const LABEL = {
        playerClass: 'lbl_player_class', allyClass: 'lbl_ally_class', geologist: 'lbl_geo', staff: 'lbl_staff',
        plasma: 'lbl_plasma', lfBonus: 'lbl_lf_bonus', item: 'lbl_item', itemCustom: 'lbl_item_additional',
        lifeform: 'lbl_lifeform', crawlerPct: 'lbl_crawlers'
    };
    const PERCENT = ['item', 'itemCustom', 'items', 'crawlerPct', 'lfBonus', 'rocktalEnhancement'];
    const SENTENCE = { energy: 'chk_energy', mine: 'chk_mine', slow: 'chk_slow', mineOrOther: 'chk_other' };
    const ITEM_KEYS = ['item', 'itemCustom', 'items', 'ampUnknown'];

    const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatInt(Math.abs(Math.round(n)))}`;

    // t = traduzione di una chiave nella lingua in uso; labels = etichette di altri campi
    const causeTexts = (t, labels = {}) => {
        const fill = (key, vars) => Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, () => v), t(key));
        const pct = (v) => formatPct(v, Number.isInteger(Math.round(v * 100) / 100) ? 0 : 1);
        const value = (key, v) => {
            if (key === 'playerClass') return t(v === 'collector' ? 'opt_collector' : 'opt_general');
            if (key === 'allyClass') return t(v === 'trader' ? 'opt_trader' : 'opt_none');
            if (key === 'lifeform') return v ? t('opt_' + v) : t('chk_lf_other');
            if (typeof v === 'boolean') return t(v ? 'chk_yes' : 'chk_no');
            if (key === 'lfBonus') return v == null ? t('lbl_auto') : `${formatPct(v, 2)}%`;
            return PERCENT.includes(key) ? `${v}%` : formatInt(Number(v) || 0);
        };
        const label = (key) => key === 'items' ? `${t('lbl_item')} + ${t('lbl_item_additional')}` : t(LABEL[key] || labels[key]);
        const compare = (key, a, b) => fill('chk_compare', { k: label(key), a: value(key, a), b: value(key, b) });
        const causeText = (o) => {
            let s;
            if (SENTENCE[o.key]) s = fill(SENTENCE[o.key], { p: pct(o.b) });
            else if (o.key === 'ampUnknown') s = fill('chk_amp_unknown', { p: o.b });
            else if (o.key === 'lithium') s = t('chk_lithium');
            else if (o.key === 'lithiumMaybe') s = t('chk_lithium_maybe');
            else if (o.key === 'crawlerCap') s = t('chk_crawler_cap');
            else s = compare(o.key, o.a, o.b);
            return o.everywhere ? `${s} (${t('chk_everywhere')})` : s;
        };

        // Solo una causa unica è una conclusione: con più cause compatibili va verificato
        const group = (title, options, daily, page, i, together = false) => ({
            title, daily, page, i,
            level: together ? 'read' : options.length === 1 ? options[0].level : 'unk',
            intro: together ? t('chk_together') : options.length > 1 ? t('chk_one_of') : '',
            lines: options.length ? options.map(causeText) : [t('chk_unknown')]
        });

        // game = explainGame(check). Ordine: metallo spostato, dal più grande.
        // page: 'settings' | 'research' | 'empire' | 'overview' | null; i: indice del pianeta o null
        const listCauses = (game) => {
            if (!game || !game.comparable) return [];
            const all = t('chk_all_planets');
            if (game.allStopped) return [{
                title: all, daily: game.stopped.reduce((s, x) => s + x.daily, 0), level: 'num', intro: '',
                lines: [t('chk_vacation')], page: null, i: null
            }];
            const out = [];
            if (game.species.length) out.push({
                title: game.species.map(x => x.name).join(', '), daily: game.speciesDaily, level: 'read', intro: '',
                lines: game.species.map(x => `${game.species.length > 1 ? `${x.name} · ` : ''}${compare('lifeform', x.a, x.b)}`),
                page: 'overview', i: game.species[0].i
            });
            if (game.lithium) out.push({
                key: 'lithium', title: game.lithium.all ? all : game.lithium.names.join(', '),
                daily: game.lithium.daily, level: game.lithium.level, intro: '', lines: [t('chk_lithium')],
                page: 'settings', i: game.lithium.i
            });
            if (game.lfRead) out.push({
                title: all, daily: game.lfRead.daily, level: 'read', intro: '',
                lines: [compare('lfBonus', game.lfRead.a, game.lfRead.b), ...(game.lfRead.b < game.lfRead.a ? [t('chk_lf_inactive')] : [])],
                page: 'research', i: null
            });
            // La pagina Impostazioni risorse elenca classe, ufficiali, Plasma, LF e conversione
            if (game.account) out.push(group(all, game.account.options, game.account.daily, 'settings', null));
            game.stopped.forEach(x => out.push({
                title: x.name, daily: x.daily, level: 'num', intro: '', lines: [t('chk_stopped')], page: 'settings', i: x.i
            }));
            game.planets.forEach(x => {
                const items = x.options.length > 0 && x.options.every(o => ITEM_KEYS.includes(o.key));
                out.push(group(x.name, x.options, x.daily, items ? 'empire' : 'settings', x.i, x.together));
            });
            return out.sort((a, b) => Math.abs(b.daily) - Math.abs(a.daily));
        };
        return { fill, label, compare, listCauses };
    };

    // Solo conversione in litio: OValue è giusto, il metallo viene speso dopo
    const isOnlyLithium = (causes) => causes.length > 0 && causes.every(c => c.key === 'lithium');

    // src/locales/*.json
    const TEXTS = {
    it: {
        chk_all_planets: "Tutti i pianeti",
        chk_amp_unknown: "Amplificatore di risorse attivo che l'Exporter non riconosce: dai conti risulta {p}%.",
        chk_compare: "{k}: {a} in OValue, {b} in OGame",
        chk_crawler_cap: "Crawler oltre il limite: OGame ne fa lavorare più di quanti ne conta OValue.",
        chk_diff: "Differenza",
        chk_energy: "Energia insufficiente: resa delle miniere {p}%. Serve più energia.",
        chk_everywhere: "su ogni pianeta",
        chk_lf_inactive: "Di solito alcune ricerche LF selezionate non sono ancora attive, per esempio per la popolazione bassa.",
        chk_lf_other: "un'altra",
        chk_lithium: "Conversione in litio: lo Scanner di anomalie consuma questo metallo dopo la produzione. Il Pacchetto Metallo segue la produzione netta: prima di aprire i pacchetti, in OGame togli la conversione dal metallo.",
        chk_lithium_maybe: "Forse conversione del metallo in litio: apri in OGame le Impostazioni risorse di un pianeta con l'Exporter attivo per saperlo con certezza.",
        chk_lv_num: "dedotta dal numero",
        chk_lv_read: "letta dal gioco",
        chk_lv_unk: "da verificare",
        chk_mine: "Percentuale della miniera di metallo abbassata nelle Impostazioni risorse: {p}%.",
        chk_no: "no",
        chk_ok: "Coincide con OGame",
        chk_old: "Dati di oltre un giorno fa: se in OGame vedi un altro valore, aggiorna con l'Exporter.",
        chk_one_of: "Il numero è compatibile con più cause:",
        chk_other: "Resa della miniera {p}%, ma l'energia era sufficiente: controlla la percentuale della miniera e gli item attivi.",
        chk_per_day: "metallo al giorno",
        chk_read_at: "Lettura del {d}",
        chk_slow: "Resa della miniera {p}%: può essere energia negativa, una percentuale abbassata o la conversione in litio. Per saperlo con certezza apri le Impostazioni risorse di questo pianeta con l'Exporter attivo.",
        chk_stopped: "Produzione ferma: miniera allo 0% o energia assente.",
        chk_title_lithium: "Produzione corretta: parte del metallo diventa litio",
        chk_together: "Due cause insieme:",
        chk_unknown: "Causa non determinabile dai dati disponibili.",
        chk_vacation: "Produzione ferma su tutti i pianeti: di solito è la modalità vacanza.",
        chk_yes: "sì",
        lbl_ally_class: "Classe Alleanza",
        lbl_auto: "auto",
        lbl_crawlers: "Crawler Assegnati",
        lbl_geo: "Geologo (+10%)",
        lbl_item: "Item",
        lbl_item_additional: "Ampl. Risorse",
        lbl_lf_bonus: "Bonus LifeForms",
        lbl_lifeform: "Forma di Vita",
        lbl_plasma: "Livello Plasma",
        lbl_player_class: "Classe Giocatore",
        lbl_staff: "Staff di Comando (+2%)",
        opt_collector: "Collezionista (+25%)",
        opt_general: "Generale / Esploratore",
        opt_humans: "Umani",
        opt_kaelesh: "Kaelesh",
        opt_mecha: "Mecha",
        opt_none: "Nessuna",
        opt_rocktal: "Rock'Tal",
        opt_trader: "Classe Commercio (+5%)"
    },
    en: {
        chk_all_planets: "All planets",
        chk_amp_unknown: "Active resource amplifier the Exporter does not recognise: the numbers say {p}%.",
        chk_compare: "{k}: {a} in OValue, {b} in OGame",
        chk_crawler_cap: "Crawlers over the limit: OGame lets more of them work than OValue counts.",
        chk_diff: "Difference",
        chk_energy: "Not enough energy: mines run at {p}%. More energy is needed.",
        chk_everywhere: "on every planet",
        chk_lf_inactive: "Usually some selected LF research is not active yet, for example because of low population.",
        chk_lf_other: "another one",
        chk_lithium: "Lithium conversion: the Anomaly Scanner uses this metal after production. The Metal Package follows net production: before opening packages, stop converting metal in OGame.",
        chk_lithium_maybe: "Maybe metal being converted into lithium: open one planet's Resource Settings in OGame with the Exporter active to know for sure.",
        chk_lv_num: "worked out",
        chk_lv_read: "read from the game",
        chk_lv_unk: "to be checked",
        chk_mine: "Metal mine set to {p}% in the Resource Settings.",
        chk_no: "no",
        chk_ok: "Matches OGame",
        chk_old: "Data is over a day old: if OGame shows another value, refresh with the Exporter.",
        chk_one_of: "The number fits more than one cause:",
        chk_other: "The mine yields {p}%, but energy was sufficient: check the mine percentage and active items.",
        chk_per_day: "metal per day",
        chk_read_at: "Read on {d}",
        chk_slow: "The mine yields {p}%: it may be negative energy, a lowered percentage or lithium conversion. Open this planet's Resource Settings with the Exporter active to know for sure.",
        chk_stopped: "Production stopped: mine at 0% or no energy.",
        chk_title_lithium: "Production is correct: part of the metal becomes lithium",
        chk_together: "Two causes together:",
        chk_unknown: "Cause cannot be determined from the available data.",
        chk_vacation: "Production stopped on every planet: usually vacation mode.",
        chk_yes: "yes",
        lbl_ally_class: "Alliance Class",
        lbl_auto: "auto",
        lbl_crawlers: "Crawlers Assigned",
        lbl_geo: "Geologist (+10%)",
        lbl_item: "Item",
        lbl_item_additional: "Resource Amp.",
        lbl_lf_bonus: "LifeForms Bonus",
        lbl_lifeform: "Lifeform",
        lbl_plasma: "Plasma Level",
        lbl_player_class: "Player Class",
        lbl_staff: "Command Staff (+2%)",
        opt_collector: "Collector (+25%)",
        opt_general: "General / Explorer",
        opt_humans: "Humans",
        opt_kaelesh: "Kaelesh",
        opt_mecha: "Mecha",
        opt_none: "None",
        opt_rocktal: "Rock'tal",
        opt_trader: "Trader Class (+5%)"
    },
    de: {
        chk_all_planets: "Alle Planeten",
        chk_amp_unknown: "Aktiver Ressourcenverstärker, den der Exporter nicht erkennt: rechnerisch {p}%.",
        chk_compare: "{k}: {a} in OValue, {b} in OGame",
        chk_crawler_cap: "Crawler über dem Limit: OGame lässt mehr arbeiten, als OValue zählt.",
        chk_diff: "Differenz",
        chk_energy: "Zu wenig Energie: Die Minen laufen mit {p}%. Mehr Energie nötig.",
        chk_everywhere: "auf jedem Planeten",
        chk_lf_inactive: "Meist sind einige gewählte LF-Forschungen noch nicht aktiv, z. B. wegen geringer Bevölkerung.",
        chk_lf_other: "eine andere",
        chk_lithium: "Umwandlung in Lithium: Der Anomalie-Scanner verbraucht dieses Metall nach der Produktion. Das Metallpaket richtet sich nach der Nettoproduktion: Beende in OGame die Umwandlung von Metall, bevor du Pakete öffnest.",
        chk_lithium_maybe: "Vielleicht Umwandlung von Metall in Lithium: Öffne in OGame die Rohstoffeinstellungen eines Planeten mit aktivem Exporter, um es sicher zu wissen.",
        chk_lv_num: "rechnerisch",
        chk_lv_read: "aus dem Spiel gelesen",
        chk_lv_unk: "zu prüfen",
        chk_mine: "Metallmine in den Rohstoffeinstellungen auf {p}% gestellt.",
        chk_no: "nein",
        chk_ok: "Stimmt mit OGame überein",
        chk_old: "Daten älter als ein Tag: Zeigt OGame einen anderen Wert, aktualisiere mit dem Exporter.",
        chk_one_of: "Die Zahl passt zu mehreren Ursachen:",
        chk_other: "Die Mine liefert {p}%, aber die Energie reichte aus: Prüfe den Prozentwert der Mine und aktive Items.",
        chk_per_day: "Metall pro Tag",
        chk_read_at: "Gelesen am {d}",
        chk_slow: "Die Mine liefert {p}%: möglich sind negative Energie, ein gesenkter Prozentwert oder die Umwandlung in Lithium. Öffne die Rohstoffeinstellungen dieses Planeten mit aktivem Exporter, um es sicher zu wissen.",
        chk_stopped: "Produktion steht: Mine auf 0% oder keine Energie.",
        chk_title_lithium: "Produktion korrekt: Ein Teil des Metalls wird zu Lithium",
        chk_together: "Zwei Ursachen zusammen:",
        chk_unknown: "Ursache mit den vorhandenen Daten nicht bestimmbar.",
        chk_vacation: "Produktion auf allen Planeten gestoppt: meist der Urlaubsmodus.",
        chk_yes: "ja",
        lbl_ally_class: "Allianzklasse",
        lbl_auto: "auto",
        lbl_crawlers: "Zugewiesene Crawler",
        lbl_geo: "Geologe (+10%)",
        lbl_item: "Item",
        lbl_item_additional: "Ress.-Verstärker",
        lbl_lf_bonus: "Lebensform-Bonus",
        lbl_lifeform: "Lebensform",
        lbl_plasma: "Plasma-Level",
        lbl_player_class: "Spielerklasse",
        lbl_staff: "Kommandostab (+2%)",
        opt_collector: "Sammler (+25%)",
        opt_general: "Allgemein / Entdecker",
        opt_humans: "Menschen",
        opt_kaelesh: "Kaelesh",
        opt_mecha: "Mecha",
        opt_none: "Keiner",
        opt_rocktal: "Rock'tal",
        opt_trader: "Handelsklasse (+5%)"
    },
    fr: {
        chk_all_planets: "Toutes les planètes",
        chk_amp_unknown: "Amplificateur de ressources actif non reconnu par l'Exporter : d'après les calculs, {p}%.",
        chk_compare: "{k} : {a} dans OValue, {b} dans OGame",
        chk_crawler_cap: "Crawlers au-delà de la limite : OGame en fait travailler plus qu'OValue n'en compte.",
        chk_diff: "Différence",
        chk_energy: "Énergie insuffisante : les mines tournent à {p}%. Il faut plus d'énergie.",
        chk_everywhere: "sur chaque planète",
        chk_lf_inactive: "Souvent, certaines recherches FDV choisies ne sont pas encore actives, par exemple faute de population.",
        chk_lf_other: "une autre",
        chk_lithium: "Conversion en lithium : le Scanner d'anomalies consomme ce métal après la production. Le Paquet de métal suit la production nette : avant d'ouvrir des paquets, arrêtez la conversion du métal dans OGame.",
        chk_lithium_maybe: "Peut-être du métal converti en lithium : ouvrez les Paramètres de ressources d'une planète avec l'Exporter actif pour en être sûr.",
        chk_lv_num: "déduite du calcul",
        chk_lv_read: "lue dans le jeu",
        chk_lv_unk: "à vérifier",
        chk_mine: "Mine de métal réglée à {p}% dans les Paramètres de ressources.",
        chk_no: "non",
        chk_ok: "Identique à OGame",
        chk_old: "Données de plus d'un jour : si OGame affiche une autre valeur, actualisez avec l'Exporter.",
        chk_one_of: "Le chiffre correspond à plusieurs causes :",
        chk_other: "La mine produit à {p}%, mais l'énergie suffisait : vérifiez le pourcentage de la mine et les items actifs.",
        chk_per_day: "métal par jour",
        chk_read_at: "Lecture du {d}",
        chk_slow: "La mine produit à {p}% : cela peut être une énergie négative, un pourcentage réduit ou la conversion en lithium. Ouvrez les Paramètres de ressources de cette planète avec l'Exporter actif pour en être sûr.",
        chk_stopped: "Production arrêtée : mine à 0% ou aucune énergie.",
        chk_title_lithium: "Production correcte : une partie du métal devient du lithium",
        chk_together: "Deux causes à la fois :",
        chk_unknown: "Cause impossible à déterminer avec les données disponibles.",
        chk_vacation: "Production arrêtée sur toutes les planètes : généralement le mode vacances.",
        chk_yes: "oui",
        lbl_ally_class: "Classe d'alliance",
        lbl_auto: "auto",
        lbl_crawlers: "Crawlers assignés",
        lbl_geo: "Géologue (+10%)",
        lbl_item: "Item",
        lbl_item_additional: "Ampl. Ressources",
        lbl_lf_bonus: "Bonus Formes de vie",
        lbl_lifeform: "Forme de vie",
        lbl_plasma: "Niveau Plasma",
        lbl_player_class: "Classe du joueur",
        lbl_staff: "Personnel de commandement (+2%)",
        opt_collector: "Collecteur (+25%)",
        opt_general: "Général / Explorateur",
        opt_humans: "Humains",
        opt_kaelesh: "Kaelesh",
        opt_mecha: "Mecha",
        opt_none: "Aucun",
        opt_rocktal: "Rock'tal",
        opt_trader: "Commerce (+5%)"
    }
    };

    return { formatInt, calcPlanetMetalProduction, calcLFResearchBonus, calcDailyProduction, applyExportToProduction, explainGame, gameTotals, causeTexts, isOnlyLithium, signed, ALERT_TOL, TEXTS };
    })();
    // ── FINE CODICE CONDIVISO ──

    // Il profilo che OValue costruirebbe importando questi dati: { settings, planets, daily,
    // gameCheck }. Così pannello e sito mostrano per forza gli stessi numeri.
    const buildProductionModel = () => OV.applyExportToProduction({
        settings: {
            ecoSpeed: 1, playerClass: 'other', rocktalEnhancement: 0, allyClass: 'none',
            plasma: 0, geologist: false, staff: false, lfBonus: 0
        },
        planets: []
    }, d);

    // Produzione in 24 ore con una classe simulata: 'collector' | 'other' | null (quella reale)
    const computeProduction = (model, playerClass) => ({
        daily: playerClass ? OV.calcDailyProduction({ ...model.settings, playerClass }, model.planets) : model.daily
    });

    // ── STATO ──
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
    // Campi delle versioni precedenti, non più usati
    delete d.globalItems;
    delete d._itemsFromEmpireDom;

    const knownServers = savedServers();
    if (!knownServers.includes(SERVER_KEY)) {
        knownServers.push(SERVER_KEY);
        GM_setValue('ovalue_servers', knownServers);
    }

    // Classe attualmente selezionata nel simulatore di produzione (null = classe reale).
    // Valori: 'collector' | 'other' | null.
    let simClass = null;

    // ── HELPERS DOM ──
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

    // ── CLASSE ALLEANZA ──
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

    // ── SOVRACCARICO CRAWLER ──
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

    // ── ENERGIA E PERCENTUALE MINIERA ──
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

    // ── RACCOLTA DATI ──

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

    // ── COSTANTI EMPIRE API ──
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

    // ── ITEM: rilevamento amplificatori (condiviso DOM + buffs accountInfo) ──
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
    // (itemCustom), per-pianeta come nel DOM.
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

    // ── ACCOUNTINFO — OGame v13 External Data Export (fonte primaria) ──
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
        const lfPct = OV.calcLFResearchBonus(model.planets, model.settings);
        d.overloadCheck = {};
        d.crawlerFactorByPlanet = d.crawlerFactorByPlanet || {};
        d.planets.forEach((p, i) => {
            const real = d.realMetal[p.id];
            const mp = model.planets[i];
            if (!real || !mp || !(parseInt(mp.crawlers) > 0)) return;
            const h100 = OV.calcPlanetMetalProduction({ ...mp, overload: false }, model.settings, lfPct).total;
            const h150 = OV.calcPlanetMetalProduction({ ...mp, overload: true }, model.settings, lfPct).total;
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
        // si tengono quelli, così Impero e "Aggiorna dati" non si contraddicono.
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

    // ── ROUTING ──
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

    // ── UI ──
    // Il pannello risponde a tre domande, in quest'ordine: la produzione è a posto? cosa va
    // sistemato e dove? cosa manca da leggere? Il resto sta nei riquadri richiudibili.
    // CONFORMITÀ (AGENTS.md): mostra dati già raccolti; ogni link si apre solo con un clic
    // del giocatore; nessuna risorsa remota (logo e icona sono incorporati).
    const empireUrl = () => '?page=standalone&component=empire';
    const gameUrl = (component, planetId) => `?page=ingame&component=${component}${planetId ? `&cp=${planetId}` : ''}`;

    // public/ovalue.png a 192 px e public/favicon.png a 52 px, in WebP
    const LOGO = 'data:image/webp;base64,UklGRsAIAABXRUJQVlA4WAoAAAAQAAAAsQAAMwAAQUxQSNIEAAARb6AgbQMWzsJfRAQ0lZlzm7B97f/iSNHnF4W73/iksergHhxWM+uCu4xkWZecg48GdxjByZ7BXXLTjUOttWCpu7akfu9fU7+qZHNydm8j+j8B+p9504YxZe+PDxtPmz6BQ8dRcH8MlMfRPSSL48h+BET5caRaDGFuLDUcdMxYmgP2ahzXHRHNsTQNN/QuGkdBn6jw6vf+e5O3P/8LM2JPwN9UqwzLrlrlsbd+A5RGy/agLOWGY2975/O/X7tGCt50ABOjdTPsNRpy7WOSB9fpw/cf/hSojMiNxrMMGzXk4Ev8ncKm1arFUBoN29uYaDheMMN6nfQ9RlKPMDca99BKzMFJGnLDZaAi2T5NjaRdgZJUd4T5Yc2T9QWjuqOSFlSrOclWq6t9tlrNpd0E/E2ahguDnKoZV6fVXSY26gnCfNp0t1uRXul2/+a7u9utpC0BUSnoExWfKAbfdtO/mzZF9i1aYrPNpfSgKC1BmPMcgImUSx3A5lehaVeKNUf6RWkrAzTrjlKj4qs5XjAKYqA82Cz8xRH1oXwTw6m7ATa8SsvMbvEdgAulBsD3BqrFhPk5gL1maUgHyN6a7LMxiDvGMwsVaSqxd6BX4UJd6oBKw3k627dv3/7Qww8fnzKTLSq9yl7zBBQTtkdUkJYJV4jyAwR9ouKk5qGT+w+epgZdyrY56LNRCzCRqDtekIKY1hQcMsAT0LLX6iY4WTO+1kC9TGFhmpbRK7Al8QRcKN0EJzfgwmx2BTbe1JRdDvNDs3GmEy+No5J0KXSMpFk4VJqBchDzgsl0E7xg5pvSPRcqbe+Z1Wr1rGo1JXBZ9qyaZ3OQl+1DUbI9ory0QpjTMlEh0zycdKlrSjafIep6H0+pZekU7iUsvFaSZmFCqjv2SjVHS5qCSpZLHWF+mqa8KakvDOOEep8T63FJegKa0hPwPeluOFm6CbZkmYVfB/3RucF+yR4zR0mqOzpGs1CWZqAsBTEdk1aLiQo1N1jXmxbEKXtyTxEWb3YUJa1AyfaIclIPrrnqD7/vQzHtVdisLAu+vWd5j05Z1fe9UPiN48RajygvaQYm6o6WVHekT6TYHpQVOFq+JSjUHE1lb5RXPJ119T5/NR9CaCTdDc0n4GTpCTI2U+6BvUZBTMckbI8oX3O0BpgvLSTC9cFXvJC/F3hBkoKYcB7K0myWMOe77+H2Bkk92JC41NExgzX26BUgPD74mHDdpTGwJaFlcIQ52R7R594YyomTV3mNFmHvGin4EppKrPKbxNyEGtA5zn5EdHzwFcCEZwqgJV0KrVXVarW6egpOTrz/rvd6vQK8v2P7p8DJifBd/68k1bsFBfHBdcFHcIH9iGTR00icLL0CJ8vbgFYitalaTGpUTKQ3JU13jHRbPvgYrjdPk3zBeGwfKEmLUPLZPlE+m15L26yBbD+hy76Gv5j7nOe78i9CmJPtE+Z8WoJDBgg+9h3MD9YgWmsnH4jhL+aWmGRUTLm53b5OqrXb1yn1nnb7hEY7/ZeSgme/dXR3rZUUtDP+UpqC99vfQHS9uTHGu1kjfsaPf3K00RCX8Ea/MLfEeMPiqA192fP+cbo3xn+BxuQsEO1aK93rfNebcVF/592d5xhJuvUb4IvrjMamXaXUyd9t/+Mx+j8eVlA4IMgDAAAQFQCdASqyADQAPrFOoE0nJD+iKBFcA/AWCWIDGAEHgQu816L+bc4KT19aMhtx/MZ5u/pf3rfeYf8k6cafFBybjHwHoANKQQuqC29kfXBYyZ714JzlLkqW4RCFYenmb8GNsf5zF1DsCQiIKvr7gQHWtIEe+YMBErZcFZtIaVhu2lqN2y5D3J8UMRfh+Th8tp+/s9ZVnOn/blD8Mjv3YmzqSVGpWjclNMZOw3dLXlrlFDAA/vv9k3+Q4P//Xyr4negaSJysl8FPJfsC//zc0d+KyaTOObSUuHfSTOkdX0uc9S6vu29cdn8NwTXJHAsF2EGaiZax6HA9uRfKEJQE/KLqef/kBsUANc+/D8/lWU8eCFZ90H9YwmjeK5Q+bdIyUNl/ysP/XyPHFzx3cL9EuQjNnGaa966bjmW0xqWPbEHU9yTbpiFSFTaZRejGyIQohI3UYpB3Ih7D1BHNnRNh3A8/0Pgl91/5OBIvfPmmLbTk0weAZIQPO3XSdB7qf19wRJ5/HtER1UtDjiBqCP839J+5rBso/Fo3yMbaoruGVfGKm5QpxfjT9r0W9MTd+OL7L7tbCEmORY/6nlWhvUCzaXCfws2kaYzqdnjaV2J6ykL0HBWf5577SfC+ZH/yw+pSHhm1DRjZt3h/Tq2SGAU0SnIDeBZdM0d9kkbIZnT1VmTX+2bSa/gSZ7nnR3it4XN40FVSBfPwbgzLtMWPQEKq7q9qET7Bh0nnJIijFQFTMoq3+i9YRjhR1DTxLnv//SWIoeOym4JcvgMQnaaLcUWnJjoPkAF2tzDPGIj1UZu+Um2OjKe4utH4TivFBcOdR8qNzLqheSLWwRfpTW8UbhgjArnTzOfX/m2b2iwsdIdtbl6v7EGAa7hcbhIBSg76FHFe7TVP4Oie44wI99T4T0PIujscvaX/X/DnWtzb2i75OgNPeq/95N2iTYUDID/su/GP1dXZOwbJEulZ5yxiwudxTvrgonqJMqXj8P8Z+fWy0IbTfuc8jpn57TDbOQJB2kTa0MeoI2H/SxindzAZmKWWjR8eae5/0TbVLTmxqH78Cp3lGi6jQEuuojE7YrnSfRPpyUOmto6ZY6/3/bWiDvB113yT4fx3fWG7xbqQpyUMVsKyc2mm4aod5cKPCHYW5SoGn8hWV9aKN3PUip3h4TVwod9Ekfdg/QsOnVpTrzAGgkcTL6n/lKGKyX+iYnMe+fh6i9PvQhyt/1n//Wv9ESHrssv/cGzHClCWGx1oEYuQYo4Yp73SIsIKr8P2AsZDPUGtOS1B9ExlUq+AAA==';
    const ICON = 'data:image/webp;base64,UklGRlwEAABXRUJQVlA4WAoAAAAQAAAAMwAAMwAAQUxQSMICAAABkETb2rE3T5z8+V3btm3btm3btm0ztm2jNmPrx3sHP763nbWjiJgA+v9S2WLKzhP7h9v8CXGVOg3rVBIZKtfnoO+3MgbkLeOm7Lf7ecS7b+9CH23oLCYyabzOJ60M+u0s+ZSf55MNg5pfz4aLLHaEXF45b6UX07lhxsOku3MxjM+6Ul9a2ZyI2n0FUDSOOFrN/wThYT1It/F7AI4KDlZr88AztZ/OrDLga08SbjI7B3yT2hFV8gFK1ptx6PQWvJ+KzbarwG5ISbjkEXizO+IxaYBrbeI4MpeX1q5ml1dAcAviKHoAzuoHVdtHA5FtiWfzr5yKTys7RwPh7YnrjFI+WZvFQ1OBgFbE9wS4pkwSzf0B5tCA+Fo/56FybKPYk4Piy1WatOIjc+OQtqN848elyNombhOwnpO7IG3QENGYaODVJJvBcdjCR2Qn5NeBalUPZ0Hj0sZmxU9oVnExNTtvXJFDL+uBgVqk7ylf42IhUDKah2hJ80UqIzSxc+UNTqRBGzzcslcAA/ClGQfR3ogmLb8ZYK+31FIuTGTIOFZTufkbdN3kwmz2fBxDto/AGIPm1b7G4qHOxVD5DbPq9LIMupr1JNhqQ94+M6IJBUBJ9Kb64v4PsoB3myqV3/QJ+t80F2Q6P/dVAyJSPE+zm1ZVMvBBBpB+qYXNYE8V9Ku3mQnq/Q2PrYmIareR1Z7llAXkPu1r0/JyFgx7VSWhVXwAn8pEJK474lJKGZBjN9y21u4PMPJ9DxK8XM1YicP2LUccXhUBSHs0VFxjTbwWRn4dayJI7g3GGLQaACh7c7qnpNa6GDWMfTXKlATXfaXDGKBNd13eyEK8NUUFY4uetTMh4bbXVAC0xR9dtndTEJHtqrhSIwqD5iqIa8VZJ88fXTWsiZT0m9SYdjP8c25h9ufQ82Mq099rXrlFzwHdWlQ0pX/nVlA4IHQBAADwCQCdASo0ADQAPp0+l0k/o6IhM/gOq/ATiWYA0Ihaw6lCx4dHehfbY89jZNJEVKNhVTqTy3gP7+HQnQHaPIH9l8ixgPd/u/QB/0tmHt6XTTQ5BUGTXkQAAP76j///D9//hyP//CDjj/2ZAazXtqMh7v156qnFNkoZKY7/J3I0EmWbT+SSySZ7MU/lWxda5og8Jz3t6iARSMNRtxmQybLq11dLjAom3lJAKyBI6hySsoKBUVqCqD+O6HX0aaqoCxMezJ08Ed2POhCgJFxmHxi2QiP/mboyfokXWYUUv/bZyl1VpW+HVZjJJ/bo1IliTIwzkUNFuqqmqUR7ga1O00H5F+blzhSqEj6U8oCTAGJHpLQ1CaXnhS+mr84IHxmDBmKvcMBGTf/P5Z0PCJbNHvmGZqSqLCIa4E17TRY11ZmbqeSN9Su8g31KQCJIG0i/qDPiC3SvPheJcgEs7hG7lXik3OOCox0le8wv/IlR2ZKgAAAAAAA=';

    const DAY_MS = 24 * 60 * 60 * 1000;
    const T = (key) => OV.TEXTS[PANEL_LANG][key] ?? key;
    const texts = OV.causeTexts(T);

    // Nomi di pianeti e giocatori li scrivono gli utenti di OGame: mai come HTML
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const row = (l, r) => `<div class="ov_row"><span class="ov_lbl">${l}</span><span class="ov_val">${r}</span></div>`;
    const tag = (kind, text) => `<span class="ov_tag ov_t_${kind}">${text}</span>`;
    const link = (href, text) => `<a class="ov_go" href="${href}"${href === empireUrl() ? ' target="_blank" rel="noopener noreferrer"' : ''}>${text}</a>`;
    const planetLabel = (p) => `P${String(p.pos).padStart(2, '0')} · ${esc(p.name || p.coords || '—')}`;

    // ── Cosa va e cosa manca ──
    // Se il confronto con OGame è possibile, ciò che non torna è già fra le cause: chiedere
    // altre letture sarebbe un giro inutile dei pianeti. Le singole letture si chiedono solo
    // ai server che non comunicano la produzione reale.
    function findMissing(check, game) {
        const out = [];
        const add = (key, planets = [], page = null) => out.push({ title: L[key][0], why: L[key][1], planets, page });
        const sidebar = getSidebarPlanets();
        const known = new Set(d.planets.flatMap(p => [String(p.id), p.coords]));
        const unread = sidebar.filter(p => !known.has(String(p.id)) && !known.has(p.coords));
        if (unread.length) add('mPlanets', unread, d.empire_api ? null : [empireUrl(), L.goEmpire]);

        if (game) {
            if (!game.comparable) add('mStale');
            else if (check.at && Date.now() - check.at > DAY_MS) add('mOld');
            const noReal = check.planets.filter(c => c.real == null).map(c => c.data);
            if (noReal.length) add('mReal', noReal);
            return out;
        }
        if (!d.playerClass || d.playerClass === 'none') add('mClass', [], [gameUrl('overview'), L.goOverview]);
        if (!d.alliance_collected) add('mAlliance', [], [gameUrl('alliance'), L.goAlliance]);
        if (!d.lf_collected && !Object.keys(d.planetResearches || {}).length) add('mLf', [], [gameUrl('lfbonuses'), L.goBonuses]);
        const species = sidebar.filter(p => p.id && !d.planetLifeforms[p.id]);
        if (species.length) add('mSpecies', species.map(p => ({ ...p, href: gameUrl('overview', p.id) })));
        const overload = d.planets.filter(p => p.id != null && overloadOf(p.id).state === 'unknown' && p.crawlers > 0);
        if (d.playerClass === 'collector' && overload.length)
            add('mOverload', overload.map(p => ({ ...p, href: gameUrl('resourcesettings', p.id) })));
        const amps = d.planets.filter(p => p.ampUnknown);
        if (amps.length) add('mAmp', amps, [empireUrl(), L.goEmpire]);
        return out;
    }

    function overloadOf(id) {
        const factor = (d.crawlerFactorByPlanet || {})[id];
        const check = (d.overloadCheck || {})[id];
        if (factor !== undefined) return { state: 'read', factor, auto: check?.result === 'api' };
        return { state: check?.result === 'capped' ? 'capped' : 'unknown' };
    }

    // Tutto ciò che il pannello mostra, calcolato una volta per ogni aggiornamento dei dati
    function diagnose() {
        if (!d.empire_collected || !Array.isArray(d.planets) || !d.planets.length) return { state: 'empty', causes: [], missing: [] };
        const model = buildProductionModel();
        const check = model.gameCheck || null;
        const game = OV.explainGame(check);
        const causes = texts.listCauses(game);
        const missing = findMissing(check, game);
        const todo = causes.length + missing.length;
        const state = OV.isOnlyLithium(causes) && !missing.length ? 'lithium' : todo ? 'todo' : game ? 'ok' : 'nocompare';
        return { state, model, check, game, causes, missing, todo, real: OV.gameTotals(check).real };
    }

    // ── Disegno ──
    let view = null;            // risultato di diagnose()
    const drawn = new Map();    // ultimo HTML per riquadro: se non cambia, fuoco e scorrimento restano
    function draw(id, html) {
        const el = document.getElementById(id);
        if (!el || drawn.get(id) === html) return;
        drawn.set(id, html);
        el.innerHTML = html;
        el.hidden = !html;
    }

    function updatePanel() {
        if (!document.getElementById('ov_panel')) return;
        view = diagnose();
        const speed = document.getElementById('ov_speed');
        speed.textContent = `${SERVER_KEY.split('.')[0].toUpperCase()} · ${d.universeName || '?'} · x${d.universeSpeed}`;
        draw('ov_hero', heroHtml());
        draw('ov_issues', view.causes.length ? `<h3>${L.fix}</h3><ul>${view.causes.map(causeHtml).join('')}</ul>` : '');
        draw('ov_missing', view.missing.length ? `<h3>${L.missing}</h3><ul>${view.missing.map(missingHtml).join('')}</ul>` : '');
        const empty = view.state === 'empty';
        document.getElementById('ov_sim_box').hidden = empty;
        document.getElementById('ov_detail').hidden = empty;
        if (!empty) {
            renderSimulator();
            draw('ov_body_acc', accountHtml());
            draw('ov_body_lf', lifeformHtml());
            draw('ov_body_prod', planetsHtml());
            draw('ov_body_over', overloadHtml());
        }
        const dot = document.getElementById('ov_status_dot');
        if (dot) dot.className = `ov_dot_${view.state}`;
    }

    const STATE = {
        ok: () => ['ok', `✓ ${T('chk_ok')}`], lithium: () => ['info', T('chk_title_lithium')],
        todo: () => ['warn', L.todo(view.todo)], nocompare: () => ['mute', L.noCompare], empty: () => ['mute', L.noData]
    };

    function heroHtml() {
        const pc = d.playerClass;
        const [kind, title] = STATE[view.state]();
        let html = `<div class="ov_id"><span class="ov_hero_nick">${esc(d.playerName || '—')}</span>` +
            (pc && pc !== 'none' ? tag('mute', esc(CLASS_NAMES[pc] || pc)) : '') + '</div>' +
            `<p class="ov_state ov_s_${kind}" role="status">${title}</p>`;
        if (view.state === 'empty') return `${html}<p class="ov_text">${L.start}</p>`;

        const num = (label, value, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd>${value}</dd></div>`;
        if (view.real == null) {
            html += `<dl class="ov_nums">${num(L.estimatedOnly, OV.formatInt(view.model.daily), 'ov_wide')}</dl>`;
            if (!view.check) html += `<p class="ov_text">${L.noReal}</p>`;
            return html;
        }
        // Sotto lo scarto di arrotondamento la differenza è zero, come nel Production Core
        const diff = view.model.daily - view.real;
        const same = Math.abs(diff) <= Math.abs(view.real) * OV.ALERT_TOL;
        html += `<dl class="ov_nums">${num(L.real, OV.formatInt(view.real))}${num(L.estimated, OV.formatInt(view.model.daily))}` +
            `${same ? '' : num(T('chk_diff'), `${OV.signed(diff)} <small>${T('chk_per_day')}</small>`, 'ov_wide ov_diff')}</dl>`;
        if (view.check.at) {
            const at = new Date(view.check.at).toLocaleString(PANEL_LANG, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
            html += `<p class="ov_when">${texts.fill('chk_read_at', { d: at })}</p>`;
        }
        return html;
    }

    const LEVEL_TAG = { read: 'ok', num: 'warn', unk: 'mute' };
    function causeHtml(c) {
        // Le cause di tutto l'account si leggono su un pianeta qualsiasi: resta quello attivo
        const id = c.i != null ? view.model.planets[c.i]?.gid : getPlanetType() === 'moon' ? view.model.planets[0]?.gid : null;
        const page = {
            settings: [gameUrl('resourcesettings', id), L.goSettings], research: [gameUrl('lfresearch', id), L.goResearch],
            overview: [gameUrl('overview', id), L.goOverview], empire: [empireUrl(), L.goEmpire]
        }[c.page];
        return `<li><div class="ov_head"><b>${esc(c.title)}</b><span class="ov_amount">${OV.signed(c.daily)}</span></div>` +
            `${tag(LEVEL_TAG[c.level], T('chk_lv_' + c.level))}` +
            (c.intro ? `<p class="ov_text">${esc(c.intro)}</p>` : '') +
            c.lines.map(l => `<p class="ov_text${c.intro ? ' ov_opt' : ''}">${esc(l)}</p>`).join('') +
            (page ? link(...page) : '') + '</li>';
    }

    function missingHtml(m) {
        const planets = m.planets.map(p => p.href ? link(p.href, planetLabel(p)) : `<span class="ov_chip">${planetLabel(p)}</span>`).join('');
        return `<li><b>${m.title}</b><p class="ov_text">${m.why}</p>${planets ? `<div class="ov_chips">${planets}</div>` : ''}${m.page ? link(...m.page) : ''}</li>`;
    }

    // Simulatore di classe: Generale ed Esploratore danno la stessa produzione, un solo tasto.
    // Pura visualizzazione "what-if": non modifica nulla nel gioco (AGENTS.md).
    function renderSimulator() {
        const real = view.model.settings.playerClass, selected = simClass || real;
        const sim = computeProduction(view.model, selected).daily, delta = sim - view.model.daily;
        const pct = view.model.daily > 0 ? ` (${delta < 0 ? '−' : '+'}${Math.abs(delta / view.model.daily * 100).toFixed(1)}%)` : '';
        const button = (pc, label) => `<button type="button" data-pc="${pc}" aria-pressed="${pc === selected}">${label}</button>`;
        draw('ov_sim', `<div class="ov_seg">${button('collector', CLASS_NAMES.collector)}${button('other', L.otherClass)}</div>` +
            row(L.estimatedOnly + (selected === real ? '' : ` · ${L.simulated}`), `<b>${OV.formatInt(sim)}</b>`) +
            (selected === real ? '' : row(L.vsCurrent, `<span class="${delta < 0 ? 'ov_bad' : 'ov_good'}">${OV.signed(delta)}${pct}</span>`)));
    }

    function accountHtml() {
        const ally = d.allianceClass && d.allianceClass !== 'none' ? esc(ALLY_NAMES[d.allianceClass] || d.allianceClass) : L.none;
        return row(L.allyClass, ally) + row(L.plasma, esc(d.settings.plasma)) + row(L.planets, d.planets.length) +
            row(L.source, d.empire_api ? L.srcApi : L.srcDom);
    }

    const SPECIES_LABEL = { Humans: 'opt_humans', Rocktal: 'opt_rocktal', Mechas: 'opt_mecha', Kaelesh: 'opt_kaelesh' };
    const speciesName = (name) => SPECIES_LABEL[name] ? T(SPECIES_LABEL[name]) : esc(name);
    function lifeformHtml() {
        // Il totale vale solo se letto dalla pagina Bonus LF: altrimenti lo calcola OValue
        const read = [d.lfBonuses.metal, d.lfBonuses.classBonus].some(v => /[1-9]/.test(String(v)));
        const done = Object.keys(d.planetResearches || {}).length;
        let html = read ? row(L.bonusMetal, esc(d.lfBonuses.metal)) + row(L.bonusClass, esc(d.lfBonuses.classBonus))
            : done ? row(L.bonusMetal, L.lfAuto) : '';
        const levels = Object.entries(d.lfLevels || {}).map(([k, v]) => `${speciesName(LF_NUM_MAP[k] || k)} ${esc(v)}`).join(' · ');
        if (levels) html += row(L.levels, levels);
        html += row(L.research, `${done}/${Math.max(done, getSidebarPlanets().length)}`);
        const species = d.planets.map(p => ({ ...p, lifeform: d.planetLifeforms[p.id] || p.lifeform })).filter(p => p.lifeform && p.lifeform !== 'none');
        if (species.length) html += `<h4>${L.species} (${species.length})</h4>` + species.map(p => row(planetLabel(p), speciesName(p.lifeform))).join('');
        return html;
    }

    // Stima di OValue e, dove OGame la comunica, differenza con la produzione reale
    function planetsHtml() {
        const { settings, planets } = view.model;
        const lf = OV.calcLFResearchBonus(planets, settings);
        return planets.map((p, i) => {
            const daily = OV.calcPlanetMetalProduction(p, settings, lf).total * 24;
            const real = view.check?.planets[i]?.real;
            const diff = real == null ? null : daily - real * 24;
            const note = diff == null ? '' : Math.abs(diff) <= Math.abs(real * 24) * OV.ALERT_TOL ? '<small class="ov_good">✓</small>' : `<small class="ov_warn">${OV.signed(diff)}</small>`;
            return row(planetLabel(p), `${OV.formatInt(daily)} ${note}`);
        }).join('');
    }

    // Sovraccarico crawler, solo Collezionista: letto, dedotto dalla produzione reale o al tetto
    function overloadHtml() {
        const box = document.getElementById('ov_over_box');
        const show = d.playerClass === 'collector';
        if (box) box.hidden = !show;
        if (!show) return '';
        return d.planets.filter(p => p.id != null).map(p => {
            const o = overloadOf(p.id);
            return row(planetLabel(p), o.state === 'read' ? `${o.factor}%${o.auto ? ` · ${L.overloadAuto}` : ''}` : o.state === 'capped' ? L.overloadCapped : L.overloadUnknown);
        }).join('');
    }

    // ── STILE ──
    // Colori, etichette e pulsanti di OValue (tailwind.config.js, style.css). Ogni regola
    // parte da un id dello script: nessuna può toccare gli elementi di OGame.
    GM_addStyle(`
        #ov_panel { position:fixed; left:0; top:0; z-index:9999; box-sizing:border-box; width:320px; max-width:100vw;
            display:none; flex-direction:column; color:#e2e8f0; background:#070c18; border:1px solid #1e293b; border-radius:12px;
            box-shadow:0 8px 32px rgba(0,0,0,.6); overflow:hidden; text-align:left;
            font:400 13px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; }
        #ov_panel.ov_open { display:flex; }
        #ov_panel *, #ov_panel *::before, #ov_panel *::after { box-sizing:border-box; }
        #ov_panel [hidden] { display:none; }
        #ov_panel p, #ov_panel ul, #ov_panel li, #ov_panel dl, #ov_panel dt, #ov_panel dd, #ov_panel h3, #ov_panel h4, #ov_panel section {
            margin:0; padding:0; float:none; width:auto; height:auto; background:none; border:0; list-style:none; font-size:inherit; line-height:inherit; text-align:left; }
        #ov_panel span, #ov_panel small, #ov_panel b { float:none; line-height:inherit; }
        #ov_panel b { font-weight:600; color:#f1f5f9; }
        #ov_panel a { color:#7dd3fc; text-decoration:underline; text-underline-offset:2px; }
        #ov_panel button, #ov_panel a.ov_btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; float:none;
            width:auto; min-width:0; height:auto; min-height:34px; margin:0; padding:4px 10px; border:1px solid #1e293b; border-radius:6px;
            background:transparent; color:#cbd5e1; font:inherit; font-size:12px; font-weight:600; line-height:1.25; text-align:center; text-decoration:none; text-transform:none;
            text-shadow:none; box-shadow:none; cursor:pointer; transition:background-color 150ms,border-color 150ms,color 150ms; }
        #ov_panel button:hover, #ov_panel a.ov_btn:hover { border-color:#475569; color:#f1f5f9; }
        #ov_panel button:disabled { opacity:.5; cursor:wait; }
        #ov_panel :focus-visible { outline:2px solid #00f0ff; outline-offset:-2px; }
        #ov_panel button.ov_primary { background:#00f0ff; border-color:#00f0ff; color:#04121a; }
        #ov_panel button.ov_primary:hover { background:#5cf6ff; color:#04121a; }

        #ov_panel #ov_hdr { display:flex; align-items:center; gap:4px; padding:8px 8px 8px 14px; background:#0d1525;
            border-bottom:1px solid #1e293b; cursor:move; user-select:none; touch-action:none; flex:none; }
        #ov_panel #ov_logo { display:block; flex:none; line-height:0; color:#e2e8f0; font-weight:700; text-decoration:none; }
        #ov_panel #ov_logo img { display:block; width:89px; height:26px; border:0; font-size:15px; line-height:26px; }
        #ov_panel #ov_speed { flex:1; min-width:0; padding-left:8px; color:#94a3b8; font-size:11px; text-align:right;
            overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        #ov_panel #ov_hdr button { width:30px; min-height:30px; padding:0; border-color:transparent; color:#94a3b8; font-size:15px; }
        #ov_panel #ov_hdr button:hover { color:#f1f5f9; background:#131d31; }
        #ov_panel #ov_move { cursor:move; }

        #ov_panel #ov_content { flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:14px;
            scrollbar-width:thin; scrollbar-color:#334155 transparent; }
        #ov_panel .ov_id { display:flex; align-items:center; gap:8px; }
        #ov_panel .ov_hero_nick { flex:1; min-width:0; color:#cbd5e1; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        #ov_panel .ov_state { margin-top:8px; font-size:17px; font-weight:700; line-height:1.3; }
        #ov_panel .ov_s_ok { color:#00ff9d; } #ov_panel .ov_s_warn { color:#ffb800; }
        #ov_panel .ov_s_info { color:#7dd3fc; } #ov_panel .ov_s_mute { color:#cbd5e1; }
        #ov_panel .ov_nums { display:grid; grid-template-columns:1fr 1fr; gap:10px 12px; margin-top:12px; }
        #ov_panel .ov_nums > div { min-width:0; } #ov_panel .ov_nums > .ov_wide { grid-column:1 / -1; }
        #ov_panel .ov_nums dt { color:#94a3b8; font-size:11px; font-weight:500; }
        #ov_panel .ov_nums dd { color:#f1f5f9; font-size:15px; font-weight:700; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
        #ov_panel .ov_diff dd { color:#ffb800; } #ov_panel .ov_nums small { color:#94a3b8; font-size:11px; font-weight:400; }
        #ov_panel .ov_when { margin-top:8px; color:#94a3b8; font-size:11px; }
        #ov_panel #ov_actions { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:12px; }
        #ov_panel #ov_note { margin-top:8px; color:#94a3b8; font-size:12px; } #ov_panel #ov_note:empty { display:none; }

        #ov_panel h3 { margin:18px 0 2px; color:#f1f5f9; font-size:13px; font-weight:700; }
        #ov_panel h4 { margin:10px 0 2px; color:#94a3b8; font-size:11px; font-weight:600; }
        #ov_panel #ov_content li { padding:10px 0; border-top:1px solid #1e293b; overflow-wrap:anywhere; }
        #ov_panel #ov_content h3 + ul > li:first-child { border-top:0; }
        #ov_panel .ov_head { display:flex; align-items:baseline; gap:10px; } #ov_panel .ov_head b { flex:1; min-width:0; }
        #ov_panel .ov_amount { flex:none; color:#ffb800; font-weight:600; font-variant-numeric:tabular-nums; }
        #ov_panel .ov_text { margin-top:4px; color:#cbd5e1; font-size:12px; } #ov_panel .ov_opt { padding-left:12px; }
        #ov_panel a.ov_go { display:inline-flex; align-items:center; min-height:24px; margin-top:4px; font-size:12px; font-weight:600; }
        #ov_panel .ov_chips { display:flex; flex-wrap:wrap; gap:4px 12px; margin-top:4px; color:#94a3b8; font-size:12px; }
        #ov_panel .ov_tag { display:inline-block; flex:none; padding:1px 6px; border-radius:4px; font-size:11px; font-weight:600; }
        #ov_panel .ov_t_ok { color:#34d399; background:rgba(52,211,153,.1); } #ov_panel .ov_t_warn { color:#fbbf24; background:rgba(251,191,36,.1); }
        #ov_panel .ov_t_mute { color:#94a3b8; background:#131d31; }

        #ov_panel details { display:block; float:none; margin-top:10px; padding:0; background:#0d1525; border:1px solid #1e293b; border-radius:8px; }
        #ov_panel details details { margin:0; background:none; border:0; border-top:1px solid #1e293b; border-radius:0; }
        #ov_panel summary { display:flex; align-items:center; min-height:36px; padding:4px 12px; color:#e2e8f0; font-size:12px; font-weight:600; cursor:pointer; list-style:none; }
        #ov_panel summary::-webkit-details-marker { display:none; }
        #ov_panel summary::after { content:""; width:7px; height:7px; margin-left:auto; border:solid #94a3b8; border-width:0 1.5px 1.5px 0; transform:translateY(-2px) rotate(45deg); transition:transform 150ms; }
        #ov_panel details[open] > summary::after { transform:translateY(2px) rotate(225deg); }
        #ov_panel .ov_body { padding:0 12px 10px; }
        #ov_panel .ov_row { display:flex; justify-content:space-between; gap:12px; padding:4px 0; font-size:12px; }
        #ov_panel .ov_lbl { min-width:0; color:#94a3b8; overflow-wrap:anywhere; }
        #ov_panel .ov_val { flex:none; max-width:65%; color:#e2e8f0; text-align:right; font-variant-numeric:tabular-nums; }
        #ov_panel .ov_good { color:#00ff9d; } #ov_panel .ov_bad { color:#fb7185; } #ov_panel .ov_warn { color:#ffb800; }
        #ov_panel .ov_seg { display:grid; grid-template-columns:1fr 1fr; gap:2px; margin-bottom:6px; padding:2px; background:#0a101e; border:1px solid #1e293b; border-radius:7px; }
        #ov_panel .ov_seg button { border-color:transparent; color:#94a3b8; font-weight:500; }
        #ov_panel .ov_seg button[aria-pressed="true"] { background:#131d31; border-color:#334155; color:#f1f5f9; font-weight:600; }

        #ov_panel #ov_footer { display:grid; grid-template-columns:1fr 1fr; gap:6px; padding:10px 14px; background:#0d1525; border-top:1px solid #1e293b; flex:none; }
        #ov_panel #ov_kofi { color:#fcd34d; border-color:rgba(252,211,77,.3); } #ov_panel #ov_kofi:hover { border-color:rgba(252,211,77,.6); }
        #ov_panel #ov_kofi svg { width:14px; height:14px; flex:none; }
        #ov_panel #ov_reset:hover { color:#fb7185; border-color:rgba(251,113,133,.5); }
        @media (pointer:coarse) {
            #ov_panel button, #ov_panel a.ov_btn, #ov_panel summary, #ov_panel a.ov_go { min-height:44px; }
            #ov_panel #ov_hdr button { width:44px; min-height:44px; }
        }
        @media (prefers-reduced-motion:reduce) { #ov_panel * { transition:none; } }

        #ov_icon_btn { position:relative; display:block; width:26px; height:26px; line-height:0; }
        #ov_icon_btn img { display:block; width:26px; height:26px; border:0; border-radius:4px; }
        #ov_status_dot { position:absolute; right:-2px; bottom:-2px; width:9px; height:9px; border:2px solid #0b0e14; border-radius:50%; background:#64748b; }
        #ov_status_dot.ov_dot_ok { background:#00ff9d; } #ov_status_dot.ov_dot_lithium { background:#38bdf8; } #ov_status_dot.ov_dot_todo { background:#ffb800; }
    `);

    // ── PANNELLO ──
    // Parti di OGame da lasciare libere: menu e negozio, barra pianeti, pubblicità, note legali
    const KEEP_CLEAR = '#mmonetbar, #officers, #links, #menuTable, #planetList, #banner_skyscraper';
    const FOOTERS = '#siteFooter, #footer, footer, #legal';
    const NARROW = 700;   // sotto questa larghezza il pannello non si riapre da solo a ogni pagina

    function injectUI() {
        const collapsed = GM_getValue(PANEL_COL_KEY, {});
        const box = (id, title, body, openByDefault) =>
            `<details id="${id}" data-sec="${id}"${(collapsed[id] === undefined ? openByDefault : !collapsed[id]) ? ' open' : ''}><summary>${title}</summary>${body}</details>`;
        const inner = (id, title, bodyId) => box(id, title, `<div class="ov_body" id="${bodyId}"></div>`, false);
        const external = `target="_blank" rel="noopener noreferrer"`;

        const panel = document.createElement('div');
        panel.id = 'ov_panel';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', 'OValue Exporter');
        panel.innerHTML = `
            <div id="ov_hdr">
                <a id="ov_logo" href="https://ovalue.net/" ${external} title="${L.openOValue}"><img src="${LOGO}" alt="OValue" width="89" height="26" draggable="false"></a>
                <span id="ov_speed"></span>
                <button type="button" id="ov_move" aria-label="${L.move}" title="${L.move}">⠿</button>
                <button type="button" id="ov_close" aria-label="${L.close}" title="${L.close}">✕</button>
            </div>
            <div id="ov_content">
                <div id="ov_hero"></div>
                <div id="ov_actions">
                    <button type="button" id="ov_refresh" class="ov_primary">${L.refresh}</button>
                    <a id="ov_open_app" class="ov_btn" href="https://ovalue.net/" ${external}>${L.openOValue}</a>
                </div>
                <p id="ov_note" role="status"></p>
                <section id="ov_issues"></section>
                <section id="ov_missing"></section>
                ${box('ov_sim_box', L.sim, '<div class="ov_body" id="ov_sim"></div>', true)}
                ${box('ov_detail', L.detail, inner('ov_prod_box', L.planetsSec, 'ov_body_prod') + inner('ov_acc_box', L.account, 'ov_body_acc') +
                    inner('ov_lf_box', L.lifeform, 'ov_body_lf') + inner('ov_over_box', L.overload, 'ov_body_over'), false)}
            </div>
            <!-- Donazione facoltativa: nessuna funzione dipende da lei (AGENTS.md §1.8).
                 Segnalazione: solo un link, nessun dato parte da qui (AGENTS.md §1.9). -->
            <div id="ov_footer">
                <a id="ov_kofi" class="ov_btn" href="https://ko-fi.com/galax95" ${external} title="Ko-fi (${L.newTab})">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 010 8h-1M2 8h16v9a4 4 0 01-4 4H6a4 4 0 01-4-4V8zM6 1v3M10 1v3M14 1v3"/></svg>${L.donate}</a>
                <a id="ov_report" class="ov_btn" href="https://ovalue.net/settings#support" ${external}>${L.report}</a>
                <button type="button" id="ov_export">${L.exportData}</button>
                <button type="button" id="ov_reset">${L.reset}</button>
            </div>`;
        document.body.appendChild(panel);
        const byId = (id) => document.getElementById(id);

        // ── Posizione ──
        // Dove l'ha messo il giocatore; altrimenti il primo punto che lascia liberi menu,
        // pubblicità e barra pianeti (o quello che ne copre meno, se lo schermo è stretto).
        const footerTop = () => {
            for (const el of document.querySelectorAll(FOOTERS)) {
                const r = el.getBoundingClientRect();
                if (r.height > 0 && r.top > 0 && r.top < window.innerHeight) return r.top;
            }
            return window.innerHeight;
        };
        const autoPosition = (width) => {
            const rects = [...document.querySelectorAll(KEEP_CLEAR)].map(el => el.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
            const maxLeft = Math.max(0, window.innerWidth - width);
            const lefts = [0, maxLeft, ...rects.flatMap(r => [r.right + 4, r.left - width - 4])].filter(x => x >= 0 && x <= maxLeft);
            const tops = [0, ...rects.map(r => r.bottom + 4)].filter(y => y >= 0 && y < window.innerHeight * 0.4);
            let best = { left: 0, top: 0, covered: Infinity };
            for (const top of tops) for (const left of lefts) {
                const bottom = footerTop();
                const covered = rects.reduce((s, r) => s + Math.max(0, Math.min(r.right, left + width) - Math.max(r.left, left)) *
                    Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top)), 0);
                if (covered < best.covered) best = { left, top, covered };
            }
            return best;
        };
        const moveTo = (left, top) => {
            const x = Math.max(0, Math.min(window.innerWidth - panel.offsetWidth, left));
            const y = Math.max(0, Math.min(window.innerHeight - 120, top));
            panel.style.left = `${Math.round(x)}px`;
            panel.style.top = `${Math.round(y)}px`;
            panel.style.maxHeight = `${Math.max(200, Math.floor(footerTop() - y))}px`;
        };
        const place = () => {
            if (!panel.classList.contains('ov_open')) return;
            const saved = GM_getValue(PANEL_POS_KEY, null);
            const pos = saved && saved.left != null ? saved : autoPosition(panel.offsetWidth);
            moveTo(pos.left, pos.top);
        };
        const savePosition = () => GM_setValue(PANEL_POS_KEY, { left: parseInt(panel.style.left) || 0, top: parseInt(panel.style.top) || 0 });

        const setOpen = (open) => {
            panel.classList.toggle('ov_open', open);
            GM_setValue(PANEL_KEY, open);
            byId('ov_menu_btn')?.setAttribute('aria-expanded', String(open));
            place();
        };

        // ── Voce di menu ──
        const menuTable = document.getElementById('menuTable');
        const startOpen = !!GM_getValue(PANEL_KEY, false) && window.innerWidth >= NARROW;
        if (menuTable) {
            const li = document.createElement('li');
            li.innerHTML = `<span class="menu_icon"><a id="ov_icon_btn" href="#" tabindex="-1" aria-hidden="true"><img src="${ICON}" alt="" width="26" height="26"><span id="ov_status_dot"></span></a></span>
                <a class="menubutton" href="#" id="ov_menu_btn" role="button" aria-controls="ov_panel" aria-expanded="${startOpen}"><span class="textlabel">OValue</span></a>`;
            menuTable.appendChild(li);
            const toggle = (e) => {
                e.preventDefault();
                const open = !panel.classList.contains('ov_open');
                setOpen(open);
                if (open && e.detail === 0) byId('ov_close').focus();   // aperto da tastiera
            };
            byId('ov_menu_btn').addEventListener('click', toggle);
            byId('ov_icon_btn').addEventListener('click', toggle);
        }
        const close = () => { setOpen(false); byId('ov_menu_btn')?.focus(); };
        byId('ov_close').addEventListener('click', close);
        panel.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

        // ── Spostamento: mouse, tocco o frecce ──
        const hdr = byId('ov_hdr');
        let grab = null;
        hdr.addEventListener('pointerdown', e => {
            if (e.button !== 0 || e.target.closest('#ov_logo, #ov_close')) return;
            const r = panel.getBoundingClientRect();
            grab = { x: e.clientX - r.left, y: e.clientY - r.top, moved: false };
            hdr.setPointerCapture(e.pointerId);
        });
        hdr.addEventListener('pointermove', e => {
            if (!grab) return;
            grab.moved = true;
            moveTo(e.clientX - grab.x, e.clientY - grab.y);
        });
        const drop = () => { if (grab?.moved) savePosition(); grab = null; };
        hdr.addEventListener('pointerup', drop);
        hdr.addEventListener('pointercancel', drop);
        byId('ov_move').addEventListener('keydown', e => {
            const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
            if (!step && e.key !== 'Home') return;
            e.preventDefault();
            if (e.key === 'Home') { GM_deleteValue(PANEL_POS_KEY); place(); return; }
            moveTo((parseInt(panel.style.left) || 0) + step[0], (parseInt(panel.style.top) || 0) + step[1]);
            savePosition();
        });
        window.addEventListener('resize', place);

        // ── Comandi ──
        // `toggle` non risale: si ascolta in cattura
        panel.addEventListener('toggle', e => {
            const id = e.target.dataset?.sec;
            if (!id) return;
            const state = GM_getValue(PANEL_COL_KEY, {});
            if (state[id] === !e.target.open) return;
            GM_setValue(PANEL_COL_KEY, { ...state, [id]: !e.target.open });
        }, true);

        byId('ov_sim').addEventListener('click', e => {
            const pc = e.target.closest('button')?.dataset.pc;
            if (!pc) return;
            simClass = pc;
            renderSimulator();
            byId('ov_sim').querySelector(`[data-pc="${pc}"]`).focus();
        });

        const note = (text) => { byId('ov_note').textContent = text; };
        byId('ov_refresh').addEventListener('click', async () => {
            const btn = byId('ov_refresh'), before = d.planetsFrom?.at;
            btn.disabled = true;
            btn.textContent = L.refreshing;
            note('');
            try {
                await collectEmpireFromAPI(true); // 1 clic = 1 chiamata, senza limite dei 3 minuti
                note(d.planetsFrom?.at !== before ? L.refreshOk : L.refreshKo);
            } finally {
                btn.disabled = false;
                btn.textContent = L.refresh;
            }
        });

        byId('ov_export').addEventListener('click', () => {
            d.planets.forEach(p => {
                if (p.id != null && d.planetLifeforms[p.id])
                    p.lifeform = d.planetLifeforms[p.id];
            });
            save();
            GM_setClipboard(JSON.stringify(d, null, 2), 'text');
            note(L.exportOk);
        });

        byId('ov_reset').addEventListener('click', () => {
            if (!confirm(L.resetConfirm(SERVER_KEY))) return;
            GM_deleteValue(STORAGE_KEY);
            location.reload();
        });

        updatePanel();
        if (startOpen) setOpen(true);
        setTimeout(place, 1500);   // la pagina di OGame può spostarsi mentre finisce di caricarsi
    }

    setTimeout(injectUI, 500);

})();
