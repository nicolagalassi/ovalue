// Diagnostica della sincronizzazione con l'OValue Exporter.
// Tiene un piccolo log locale (localStorage) di cosa è arrivato dall'exporter e
// cosa ne ha fatto OValue, server per server, così chi ha problemi può vederlo
// nelle Impostazioni e copiarlo. Conserva anche le ultime foto dei dati grezzi
// dell'exporter (EXPORTER SNAPSHOT, sotto). Nulla lascia il browser da solo: il report
// esce solo se l'utente lo copia, o lo allega di sua scelta a una segnalazione
// (Impostazioni → Contatti, con anteprima di ciò che viene inviato — AGENTS.md §1.9).
import { ref } from 'vue';
import { useOgameFormulas } from './useOgameFormulas';

const LOG_KEY = 'ovalue_sync_log';
const PING_KEY = 'ovalue_exporter_ping';
const LOG_MAX = 30;
// Oltre questa età i dati raccolti nel gioco si considerano vecchi (spia ambra)
export const STALE_DATA_MS = 24 * 60 * 60 * 1000;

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

// Genera un report testuale completo da copiare e incollare per il supporto
export const generateDiagnosticReport = ({ profiles = [], activeProfileId = '', blockedServers = [], knownServers = [] } = {}) => {
    const now = new Date().toISOString();
    const lines = [
        '=== OVALUE REPORT DIAGNOSTICA SYNC ===',
        `Data/Ora ISO: ${now}`,
        `Data/Ora locale: ${new Date().toLocaleString()}`,
        `URL: ${typeof window !== 'undefined' ? window.location.href : 'n/a'}`,
        `User Agent: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'n/a'}`,
        '',
        '--- STATO EXPORTER ---'
    ];

    const ping = exporterPing.value;
    const seen = exporterSeen.value;
    if (ping) {
        lines.push(`Rilevato: SI (ping attivo v${ping.version || 'sconosciuta'})`);
        lines.push(`Ultimo ping: ${new Date(ping.at).toLocaleTimeString()}`);
        lines.push(`Universi in Tampermonkey (${ping.serversCount ?? 0}): ${(ping.servers || []).join(', ') || 'Nessuno'}`);
    } else if (seen) {
        lines.push(`Rilevato: SI (visto durante il caricamento v${seen.version || 'sconosciuta'})`);
        lines.push(`Visto alle: ${new Date(seen.at).toLocaleTimeString()}`);
    } else {
        lines.push('Rilevato: NO (nessun segnale dallo userscript in questa pagina)');
        lines.push('Nota: assicurati che Tampermonkey sia attivo e che lo script sia abilitato su questo dominio.');
    }

    lines.push('');
    lines.push(`--- SERVER NOTI (${knownServers.length}) ---`);
    lines.push(knownServers.join(', ') || 'Nessuno');

    lines.push('');
    lines.push(`--- SERVER BLOCCATI (${blockedServers.length}) ---`);
    lines.push(blockedServers.join(', ') || 'Nessuno');

    lines.push('');
    lines.push(`--- PROFILI OVALUE (${profiles.length}) ---`);
    if (profiles.length === 0) {
        lines.push('Nessun profilo presente');
    } else {
        profiles.forEach(p => {
            const isActive = p.id === activeProfileId ? '[ATTIVO] ' : '';
            const lastSyncStr = p.lastSync ? new Date(p.lastSync).toLocaleString() : 'Mai';
            const dataAtStr = p.syncDataAt ? new Date(p.syncDataAt).toLocaleString() : 'N/D';
            const planetsCount = p.production?.planets?.length ?? 0;
            lines.push(`* ${isActive}"${p.name}" (ID: ${p.id})`);
            lines.push(`  Server: ${p.syncServer || 'Nessuno'} | AutoSync: ${p.autoSync ? 'ATTIVO' : 'DISATTIVATO'}`);
            lines.push(`  Ultimo sync: ${lastSyncStr} | Dati gioco raccolti il: ${dataAtStr}`);
            lines.push(`  Pianeti: ${planetsCount} | Metallo giornaliero: ${p.production?.daily ?? 0}`);
        });
    }

    lines.push('');
    lines.push(`--- REGISTRO EVENTI SYNC (ultimi ${syncLog.value.length}) ---`);
    if (syncLog.value.length === 0) {
        lines.push('Nessun evento registrato.');
    } else {
        syncLog.value.slice(0, 15).forEach((entry, i) => {
            const timeStr = new Date(entry.at).toLocaleString();
            const rep = entry.count > 1
                ? ` ×${entry.count} dal ${new Date(entry.firstAt).toLocaleString()}`
                : '';
            lines.push(`[${i + 1}] ${timeStr}${rep} (Origine: ${entry.source || 'sconosciuta'})`);
            (entry.results || []).forEach(r => {
                if (r.outcome === 'error') {
                    lines.push(`    - ${r.server || 'Globale'}: ERRORE -> ${r.error || 'Errore sconosciuto'}`);
                } else if (r.outcome === 'imported' || r.outcome === 'created') {
                    lines.push(`    - ${r.server}: ${r.outcome.toUpperCase()} -> Profilo "${r.profile}", ${r.planets} pianeti, prod: ${r.daily}`);
                } else {
                    lines.push(`    - ${r.server || 'Server'}: ${r.outcome?.toUpperCase()} ${r.profile ? `(Profilo "${r.profile}")` : ''}`);
                }
            });
        });
    }

    // Dati exporter: solo il server del profilo attivo (o tutti se non ne ha uno), per
    // tenere il report compatto.
    const activeServer = profiles.find(p => p.id === activeProfileId)?.syncServer;
    const snapServers = activeServer ? [activeServer] : Object.keys(exporterSnapshots.value);
    lines.push(...exporterDataLines(snapServers));

    lines.push('=== FINE REPORT ===');
    return lines.join('\n');
};

// ── EXPORTER SNAPSHOT ───────────────────────────────────────────────────────
// Dopo l'import l'app scarta i dati grezzi dell'exporter; qui se ne tiene una copia
// ridotta (le ultime SNAP_MAX per server) con ciò che serve a capire un valore sbagliato:
// livelli e item per pianeta, produzione reale di OGame (accountInfo) accanto a quella
// calcolata da OValue, nomi/uuid degli item attivi, confronto accountInfo ↔ pagina Impero.
// Niente nome giocatore, nomi pianeta né coordinate: dei pianeti basta l'id (chiave dei
// dati exporter) e la posizione, che incide sulla produzione.
const SNAP_KEY = 'ovalue_exporter_snapshots';
const SNAP_MAX = 2;

const readSnapshots = () => {
    try { return JSON.parse(localStorage.getItem(SNAP_KEY)) || {}; } catch { return {}; }
};
const exporterSnapshots = ref(readSnapshots());

const activeOf = (pp) => {
    const out = {};
    Object.keys(pp.lfActive || {}).forEach(k => {
        if (pp.lfActive[k] && pp.lfResearch?.[k]) out[k] = pp.lfResearch[k];
    });
    return out;
};

// raw = dati di un server come li manda l'exporter; production = production del
// profilo DOPO applyExportToProduction (stesso ordine dei pianeti di raw.planets).
export const buildExporterSnapshot = (raw, production) => {
    const settings = production?.settings || {};
    const appPlanets = Array.isArray(production?.planets) ? production.planets : [];
    const { calcLFResearchBonus, calcPlanetMetalProduction } = useOgameFormulas();
    const lfPct = calcLFResearchBonus(appPlanets, settings);
    const officers = Object.entries(raw.officers || {})
        .filter(([, v]) => v?.active === true).map(([k]) => k);

    const planets = (Array.isArray(raw.planets) ? raw.planets : []).map((p, i) => {
        const pp = appPlanets[i] || null;
        const real = Number(raw.realMetal?.[p.id]) || null;
        return {
            id: p.id ?? null, pos: p.pos ?? null, lf: pp?.lifeform ?? p.lifeform ?? null,
            metal: p.metal ?? 0, crystal: p.crystal ?? 0, deuterium: p.deuterium ?? 0,
            crawlers: p.crawlers ?? 0, overload: !!p.overload,
            human: p.human ?? 0, magma: p.magma ?? 0,
            item: p.item ?? 0, itemCustom: p.itemCustom ?? 0, ampUnknown: !!p.ampUnknown,
            lfBuildings: p.lfBuildings || {},
            lfActive: pp ? activeOf(pp) : {},
            calcH: pp ? Math.round(calcPlanetMetalProduction(pp, settings, lfPct).total) : null,
            realH: real ? Math.round(real) : null,
            overloadCheck: raw.overloadCheck?.[p.id] || null,
            buffs: (raw.buffNames?.[p.id] || []).map(b => ({ name: b.name || '', uuid: b.uuid || null })),
            empireDiff: raw.empireDomCheck?.planets?.[p.id] || null
        };
    });

    return {
        exporterVersion: raw._exporterVersion || null,
        savedAt: Number(raw._savedAt) || null,
        apiAt: Number(raw._lastEmpireAPIFetch) || null,
        source: raw.empire_source || null,
        planetsFrom: raw.planetsFrom || null,
        empireCheckAt: raw.empireDomCheck?.at || null,
        account: {
            playerClass: raw.playerClass || null, allianceClass: raw.allianceClass || null,
            ecoSpeed: settings.ecoSpeed ?? null, plasma: settings.plasma ?? null,
            geologist: !!settings.geologist, staff: !!settings.staff, officers,
            lfLevels: raw.lfLevels || {}, lfBonusPage: raw.lfBonuses?.metal ?? null,
            lfFromApi: !!raw.lf_from_api
        },
        lfPct: { metal: lfPct.metal || 0, collectorBonus: lfPct.collectorBonus || 0, fromResearch: !!lfPct.fromResearch },
        daily: production?.daily ?? null,
        planets
    };
};

// Il contenuto senza i momenti di raccolta: la stessa foto rimandata a ogni apertura di
// ovalue.net (o a ogni salvataggio nella scheda di OGame) non deve spingere fuori quella
// precedente, che è spesso la più utile (es. pagina Impero contro "↻ Aggiorna Dati").
const snapSignature = (snap) => {
    const { savedAt, apiAt, empireCheckAt, planetsFrom, receivedAt, firstAt, count, ...rest } = snap;
    return JSON.stringify({ ...rest, planetsFrom: planetsFrom ? { ...planetsFrom, at: null } : null });
};

export const recordExporterSnapshot = (server, raw, production) => {
    if (!server || !raw) return;
    const snap = buildExporterSnapshot(raw, production);
    const now = Date.now();
    const list = exporterSnapshots.value[server] || [];
    const top = list[0];
    let next;
    if (top && snapSignature(top) === snapSignature(snap)) {
        next = [{ ...snap, receivedAt: now, firstAt: top.firstAt || top.receivedAt, count: (top.count || 1) + 1 }, ...list.slice(1)];
    } else {
        next = [{ ...snap, receivedAt: now }, ...list].slice(0, SNAP_MAX);
    }
    exporterSnapshots.value = { ...exporterSnapshots.value, [server]: next };
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(exporterSnapshots.value)); } catch { /* quota: accessorio */ }
};

const fmtN = (n) => (n == null ? '—' : Math.round(n).toLocaleString('it-IT'));
const fmtT = (ts) => (ts ? new Date(ts).toLocaleString() : 'n/d');
const kv = (o) => Object.entries(o || {}).map(([k, v]) => `${k}:${v}`).join(' ') || '—';

const snapshotLines = (snap, idx, total) => {
    const L = [];
    const rep = snap.count > 1 ? ` ×${snap.count} dal ${fmtT(snap.firstAt)}` : '';
    const pf = snap.planetsFrom;
    L.push(`[Foto ${idx + 1}/${total}${idx === 0 ? ', più recente' : ''}] ricevuta ${fmtT(snap.receivedAt)}${rep}`);
    L.push(`  Exporter v${snap.exporterVersion || '?'} | salvati nel gioco: ${fmtT(snap.savedAt)} | ultima API: ${fmtT(snap.apiAt)} | fonte API: ${snap.source || 'n/d'}`);
    L.push(`  Pianeti scritti da: ${pf ? `${pf.via} (${pf.source}) ${fmtT(pf.at)}` : 'n/d (exporter < 4.8.0)'}`);
    const a = snap.account;
    L.push(`  Account: classe ${a.playerClass} | alleanza ${a.allianceClass} | vel. ${a.ecoSpeed} | plasma ${a.plasma} | geologo ${a.geologist ? 'SI' : 'NO'} | staff ${a.staff ? 'SI' : 'NO'}`);
    L.push(`  LF: livelli ${kv(a.lfLevels)} | bonus da ricerche ${snap.lfPct.fromResearch ? 'SI' : 'NO'} metallo ${snap.lfPct.metal}% collez. ${snap.lfPct.collectorBonus}% | pagina Bonus LF ${a.lfBonusPage ?? '—'} | ricerche da API ${a.lfFromApi ? 'SI' : 'NO'}`);
    L.push(`  Produzione OValue: ${fmtN(snap.daily)}/giorno`);
    L.push('  Pianeti (id pos LF | miniere M/C/D | crawler | ampl. metallo/risorse | edifici LF → OValue vs OGame /h):');
    snap.planets.forEach(p => {
        const delta = p.calcH && p.realH ? ` Δ${(((p.calcH - p.realH) / p.realH) * 100).toFixed(2)}%` : '';
        const amp = `${p.item}/${p.itemCustom}${p.ampUnknown ? '(%?)' : ''}`;
        const lfB = [p.human ? `umani:${p.human}` : '', p.magma ? `magma:${p.magma}` : '', kv(p.lfBuildings) !== '—' ? kv(p.lfBuildings) : ''].filter(Boolean).join(' ') || '—';
        L.push(`  - #${p.id} p${p.pos} ${p.lf} | ${p.metal}/${p.crystal}/${p.deuterium} | ${p.crawlers}${p.overload ? ' sovracc.' : ''} | ${amp} | ${lfB} → ${fmtN(p.calcH)} vs ${fmtN(p.realH)}${delta}`);
        if (Object.keys(p.lfActive).length) L.push(`      ricerche LF attive: ${kv(p.lfActive)}`);
        if (p.buffs.length) L.push(`      item: ${p.buffs.map(b => `${b.name}${b.uuid ? ` [${b.uuid}]` : ''}`).join(' ; ')}`);
        if (p.overloadCheck) L.push(`      sovracc. dedotto: reale ${p.overloadCheck.real} | 100% ${p.overloadCheck.calc100} | 150% ${p.overloadCheck.calc150} → ${p.overloadCheck.result}`);
        if (p.empireDiff) L.push(`      accountInfo≠Impero: ${Object.entries(p.empireDiff).map(([f, v]) => `${f} ${v.accountInfo}→${v.empire}`).join(', ')}`);
    });
    if (snap.empireCheckAt) L.push(`  Confronto con pagina Impero del ${fmtT(snap.empireCheckAt)}${snap.planets.some(p => p.empireDiff) ? '' : ': nessuna differenza'}`);
    return L;
};

const exporterDataLines = (servers) => {
    const L = [];
    servers.forEach(srv => {
        const list = exporterSnapshots.value[srv] || [];
        L.push('');
        L.push(`--- DATI EXPORTER: ${srv} (${list.length} foto) ---`);
        if (!list.length) { L.push('Nessuna foto: dati non ancora ricevuti da questa versione di OValue.'); return; }
        list.forEach((snap, i) => L.push(...snapshotLines(snap, i, list.length)));
    });
    return L;
};

export function useSyncDiagnostics() {
    return {
        syncLog,
        exporterPing,
        exporterSeen,
        logSync,
        markExporterSeen,
        clearSyncLog,
        recordExporterSnapshot,
        generateDiagnosticReport
    };
}
