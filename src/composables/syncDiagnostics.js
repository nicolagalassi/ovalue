// Diagnostica della sincronizzazione con l'OValue Exporter.
// Tiene un piccolo log locale (localStorage) di cosa è arrivato dall'exporter e
// cosa ne ha fatto OValue, server per server, così chi ha problemi può vederlo
// nelle Impostazioni e copiarlo. Il report e le foto dei dati grezzi stanno in
// syncReport.js, caricato solo quando serve. Nulla lascia il browser da solo: il report
// esce solo se l'utente lo copia, o lo allega di sua scelta a una segnalazione
// (Impostazioni → Contatti, con anteprima di ciò che viene inviato — AGENTS.md §1.9).
import { ref } from 'vue';

const LOG_KEY = 'ovalue_sync_log';
const PING_KEY = 'ovalue_exporter_ping';
const LOG_MAX = 30;

const readLog = () => {
    try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch { return []; }
};

const readPing = () => {
    try { return JSON.parse(localStorage.getItem(PING_KEY)) || null; } catch { return null; }
};

const syncLog = ref(readLog());
const exporterPing = ref(readPing());
// Exporter visto in questa pagina (evento o dati in attesa al caricamento)
const exporterSeen = ref(null);   // { at, version }

if (typeof window !== 'undefined') {
    window.addEventListener('ovalue-exporter-ping', (e) => {
        if (e && e.detail) {
            exporterPing.value = e.detail;
            markExporterSeen(e.detail.version);
        }
    });
}

// Esiti possibili per un server:
//   imported | created | blocked | autosync_off | empty | error
//
// Ogni apertura di ovalue.net produce un sync. Senza compressione 30 refresh
// identici spingerebbero fuori dal registro l'errore che serve diagnosticare;
// quindi un evento con lo stesso esito del precedente (stessi server, stessi esiti,
// stessi errori) aggiorna la voce in cima invece di aggiungerne una: `count` dice
// quante volte si è ripetuto, `firstAt` da quando.
const signature = (results) => (results || [])
    .map(r => `${r.server || ''}|${r.outcome || ''}|${r.error || ''}`)
    .sort()
    .join(';');

const logSync = (source, results) => {
    const now = Date.now();
    const top = syncLog.value[0];
    if (top && signature(top.results) === signature(results)) {
        const merged = {
            ...top,
            at: now,
            source,
            results,                                   // dettagli più recenti (pianeti, produzione)
            firstAt: top.firstAt || top.at,
            count: (top.count || 1) + 1
        };
        syncLog.value = [merged, ...syncLog.value.slice(1)];
    } else {
        syncLog.value = [{ at: now, source, results }, ...syncLog.value].slice(0, LOG_MAX);
    }
    try { localStorage.setItem(LOG_KEY, JSON.stringify(syncLog.value)); } catch { /* quota: il log è accessorio */ }
};

const markExporterSeen = (version) => {
    exporterSeen.value = { at: Date.now(), version: version || null };
};

const clearSyncLog = () => {
    syncLog.value = [];
    try { localStorage.removeItem(LOG_KEY); } catch { /* */ }
};

// Momento in cui l'exporter ha raccolto i dati nel gioco (exporter ≥4.5.0 lo invia;
// per le versioni precedenti si ripiega sull'ultima lettura dell'API impero).
export const exporterDataTime = (raw) =>
    Number(raw?._savedAt) || Number(raw?._lastEmpireAPIFetch) || null;

export function useSyncDiagnostics() {
    return {
        syncLog,
        exporterPing,
        exporterSeen,
        logSync,
        markExporterSeen,
        clearSyncLog
    };
}
