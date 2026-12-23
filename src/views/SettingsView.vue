<script setup>
import { ref, computed } from 'vue';
import { useLanguage } from '../composables/useLanguage';
import { useOverlay } from '../composables/useOverlay';
import { useProfiles } from '../composables/useProfiles';
import { useToast } from '../composables/useToast';
import { useSyncDiagnostics } from '../composables/syncDiagnostics';
import { generateDiagnosticReport } from '../composables/syncReport';

const { syncLog, exporterPing, exporterSeen, clearSyncLog } = useSyncDiagnostics();
const { currentLang, setLanguage, t } = useLanguage();
const { show: showToast } = useToast();
const {
    profiles, activeProfileId, activeProfile, knownServers, blockedServers, forgetPending,
    createProfile, renameProfile, deleteProfile,
    switchProfile, exportProfiles, importProfiles,
    toggleAutoSync, setSyncServer, linkServerToProfile, forgetServers, duplicateProfile, importManual,
    setPlayerName
} = useProfiles();

const buildDiagnosticReport = () => generateDiagnosticReport({
    profiles: profiles.value,
    activeProfileId: activeProfileId.value,
    blockedServers: blockedServers.value,
    knownServers: knownServers.value
});

const copyDiagnosticReport = async () => {
    const report = buildDiagnosticReport();
    try {
        await navigator.clipboard.writeText(report);
        showToast(t('diag_report_copied'), 'success');
    } catch (_) {
        showToast(t('diag_copy_failed'), 'error');
    }
};

// ── Server bloccati → ricollegamento a un profilo esistente ─────────────────
// Candidati: solo profili senza server. Un profilo già agganciato a un ALTRO
// server verrebbe riassegnato in silenzio, interrompendo la sync del suo
// universo; per spostarlo di proposito c'è "Server OGame associato" nel profilo.
const relinkTarget = ref({});
const relinkCandidates = computed(() => profiles.value.filter(p => !p.syncServer));
const suggestedProfileId = () => {
    const c = relinkCandidates.value;
    return (c.find(p => p.id === activeProfileId.value) || c[0])?.id || '';
};
const relinkChoice = (srv) => {
    const chosen = relinkTarget.value[srv];
    return relinkCandidates.value.some(p => p.id === chosen) ? chosen : suggestedProfileId();
};
const relinkServer = (srv) => {
    const id = relinkChoice(srv);
    if (!id || !linkServerToProfile(srv, id)) return;
    // I dati del server erano stati scartati: l'exporter li rimanda al caricamento
    // della pagina di OValue, quindi si ricarica per importarli subito.
    window.location.reload();
};

// ── Server bloccati → eliminazione dei dati dall'exporter ───────────────────
// Per universi che non si giocano più: i dati salvati in Tampermonkey vengono
// cancellati dall'exporter; il server sparisce dall'elenco quando lo conferma.
const deletableBlocked = computed(() => blockedServers.value.filter(s => !forgetPending.value[s]));
const forgetBlocked = (servers) => {
    if (!servers.length) return;
    const msg = servers.length === 1
        ? t('diag_blocked_forget_confirm_one').replace('{server}', servers[0])
        : t('diag_blocked_forget_confirm_many').replace('{n}', servers.length);
    if (!confirm(msg)) return;
    forgetServers(servers);
};

// ── CONTACT FORM ─────────────────────────────────────────────────────────────
// Chiave API Web3Forms — registrati su https://web3forms.com con la tua email
// e sostituisci questa stringa con la chiave che ti inviano.
const WEB3FORMS_KEY = '63093af6-9658-4006-b5f2-75578e816f1f';

const contactType    = ref('bug');
const contactMessage = ref('');
const contactEmail   = ref('');
const contactStatus  = ref('idle'); // idle | sending | success | error
// Diagnostica allegata solo se l'utente la sceglie, con anteprima di quello che parte
// (dati di gioco fuori dal browser solo con consenso esplicito — AGENTS.md §1.9).
const contactAttachDiag = ref(false);
const contactDiagPreview = computed(() => contactAttachDiag.value ? buildDiagnosticReport() : '');

async function sendContact() {
    if (!contactMessage.value.trim()) return;
    contactStatus.value = 'sending';
    try {
        const res = await fetch('https://api.web3forms.com/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                access_key: WEB3FORMS_KEY,
                subject: `[OValue] ${t('contact_type_' + contactType.value)} — ${contactType.value}`,
                from_name: 'OValue App',
                replyto: contactEmail.value || undefined,
                // Diagnostica: esattamente il testo mostrato nell'anteprima, il consenso è su quello
                message: `Tipo: ${t('contact_type_' + contactType.value)}\n\n${contactMessage.value}`
                    + (contactAttachDiag.value ? `\n\n${contactDiagPreview.value}` : ''),
                email: contactEmail.value || 'noreply@ovalue.net',
                botcheck: ''
            })
        });
        const data = await res.json();
        contactStatus.value = data.success ? 'success' : 'error';
        if (data.success) { contactMessage.value = ''; contactEmail.value = ''; contactAttachDiag.value = false; }
    } catch {
        contactStatus.value = 'error';
    }
}
// ─────────────────────────────────────────────────────────────────────────────

const lastSyncFormatted = computed(() => {
    const ts = activeProfile.value?.lastSync;
    if (!ts) return null;
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
});

// ── Modal profilo ──────────────────────────────────────────────────────────
const modalOpen = ref(false);
useOverlay(modalOpen);
const modalTitle = ref('');
const modalInput = ref('');
const modalAction = ref('create');
const editingProfileId = ref('');

const openCreate = () => {
    modalTitle.value = t('prompt_new_profile');
    modalInput.value = '';
    modalAction.value = 'create';
    modalOpen.value = true;
};

const openRename = (id, name) => {
    modalTitle.value = t('prompt_rename');
    modalInput.value = name;
    modalAction.value = 'rename';
    editingProfileId.value = id;
    modalOpen.value = true;
};

const confirmModal = () => {
    if (!modalInput.value.trim()) return;
    if (modalAction.value === 'create') createProfile(modalInput.value.trim());
    else renameProfile(editingProfileId.value, modalInput.value.trim());
    modalOpen.value = false;
};

// ── Confirm dialog ─────────────────────────────────────────────────────────
const confirmDialogOpen = ref(false);
useOverlay(confirmDialogOpen);
const confirmDialogMsg = ref('');
const confirmDialogCb = ref(null);

const showConfirm = (msg, cb) => {
    confirmDialogMsg.value = msg;
    confirmDialogCb.value = cb;
    confirmDialogOpen.value = true;
};
const onConfirmOk = () => {
    confirmDialogCb.value?.();
    confirmDialogOpen.value = false;
};

const handleDelete = (id) => {
    showConfirm(t('confirm_delete_profile'), () => deleteProfile(id));
};

// ── Backup Import/Export ───────────────────────────────────────────────────
const handleBackupImport = (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        const ok = importProfiles(e.target.result);
        showToast(ok ? t('msg_import_success') : t('msg_import_error'), ok ? 'success' : 'error');
    };
    reader.readAsText(file);
    event.target.value = '';
};

// ── Import manuale OGame ───────────────────────────────────────────────────
const importText = ref('');
const importModalOpen = ref(false);
useOverlay(importModalOpen);

const confirmImportOGame = async () => {
    const text = importText.value.trim();
    if (!text) return;
    try {
        const start = text.indexOf('{');
        const end = text.lastIndexOf('}');
        if (start === -1 || end < start) throw new Error(t('msg_invalid_data'));
        const data = JSON.parse(text.substring(start, end + 1));
        const ok = await importManual(data);
        if (ok) {
            showToast(t('settings_import_success'), 'success');
            importText.value = '';
            importModalOpen.value = false;
        } else {
            showToast(t('settings_import_error') + t('msg_invalid_data'), 'error');
        }
    } catch (e) {
        showToast(t('settings_import_error') + e.message, 'error');
    }
};
</script>

<template>
  <div class="w-full min-w-0 max-w-7xl mx-auto px-4 md:px-6 pt-6 pb-16">

    <!-- Titolo compatto -->
    <div class="mb-5">
      <h1 class="ov-title">{{ t('settings_title') }}</h1>
      <p class="ov-sub">{{ t('settings_subtitle') }}</p>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">

    <!-- ═══ COLONNA SINISTRA ═══ -->
    <div class="space-y-5">

    <!-- ── PROFILI ──────────────────────────────────────────────────────── -->
    <section>
      <h2 class="ov-sh mb-3" style="--tc:#38bdf8">{{ t('settings_section_profiles') }} <span class="text-slate-100">· {{ profiles.length }}</span></h2>

      <div class="ov-panel overflow-hidden divide-y divide-ogame-line mb-3">
        <div
          v-for="p in profiles" :key="p.id"
          class="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors duration-150 group"
          :class="activeProfileId === p.id ? 'bg-ogame-raised' : 'hover:bg-white/[0.02]'"
        >
          <div class="w-2 h-2 rounded-full flex-shrink-0 transition-colors duration-150"
               :class="activeProfileId === p.id ? 'bg-sky-400' : 'bg-slate-700'">
          </div>

          <button @click="switchProfile(p.id)" class="flex-grow text-left min-w-0">
            <div class="text-sm font-bold truncate" :class="activeProfileId === p.id ? 'text-slate-100' : 'text-slate-300 hover:text-white'">
              {{ p.name }}
            </div>
            <div class="text-[11px] text-slate-400 truncate">
              {{ p.syncServer ? p.syncServer.split('.')[0] : t('settings_no_server') }}
            </div>
          </button>

          <span v-if="activeProfileId === p.id" class="ov-tag flex-shrink-0 text-sky-300 bg-sky-400/10 order-last sm:order-none ml-5 sm:ml-0">
            {{ t('settings_active') }}
          </span>

          <span class="ov-tag flex-shrink-0 order-last sm:order-none"
                :class="p.autoSync ? 'ov-tag-ok' : 'ov-tag-mute'">
            {{ p.autoSync ? t('sync_auto') : t('sync_manual') }}
          </span>

          <div class="flex items-center gap-1 flex-shrink-0">
            <button @click="openRename(p.id, p.name)" class="w-10 h-10 sm:w-8 sm:h-8 inline-flex items-center justify-center text-slate-400 hover:text-slate-100 transition-colors rounded-md" :title="t('btn_rename')" :aria-label="t('btn_rename')">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
            </button>
            <button @click="duplicateProfile(p.id)" class="w-10 h-10 sm:w-8 sm:h-8 inline-flex items-center justify-center text-slate-400 hover:text-slate-100 transition-colors rounded-md" :title="t('btn_duplicate')" :aria-label="t('btn_duplicate')">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>
            </button>
            <button v-if="profiles.length > 1" @click="handleDelete(p.id)" class="w-10 h-10 sm:w-8 sm:h-8 inline-flex items-center justify-center text-slate-400 hover:text-slate-100 transition-colors rounded-md" :title="t('btn_delete')" :aria-label="t('btn_delete')">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
            </button>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap gap-2">
        <button @click="openCreate"
          class="ov-btn ov-btn-primary ov-btn-sm">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>
          {{ t('btn_new_profile') }}
        </button>
        <button @click="exportProfiles"
          class="ov-btn ov-btn-tint ov-btn-sm">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
          {{ t('profile_export_all') }}
        </button>
        <label class="ov-btn ov-btn-tint ov-btn-sm cursor-pointer">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/></svg>
          {{ t('profile_import_all') }}
          <input type="file" accept=".json" @change="handleBackupImport" class="hidden">
        </label>
      </div>
    </section>

    <!-- ── SINCRONIZZAZIONE ────────────────────────────────────────────── -->
    <section v-if="activeProfile">
      <h2 class="ov-sh mb-3" style="--tc:#38bdf8">{{ t('settings_section_sync') }} <span class="text-slate-100 normal-case tracking-normal font-sans font-semibold">· {{ activeProfile.name }}</span></h2>

      <div class="ov-panel divide-y divide-ogame-line">
        <!-- Toggle AutoSync -->
        <div class="flex items-center justify-between px-5 py-4">
          <div>
            <div class="text-sm font-semibold text-slate-100">{{ t('settings_sync_auto_title') }}</div>
            <div class="text-[11px] text-slate-400 mt-0.5">{{ t('settings_sync_auto_desc') }}</div>
          </div>
          <button @click="toggleAutoSync"
            role="switch"
            :aria-checked="activeProfile.autoSync"
            :aria-label="t('settings_sync_auto_title')"
            class="ov-hit relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 focus-visible:ring-offset-ogame-bg flex-shrink-0 ml-4"
            :class="activeProfile.autoSync ? 'bg-emerald-500' : 'bg-slate-700'"
          >
            <span class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
                  :class="activeProfile.autoSync ? 'translate-x-6' : 'translate-x-1'"></span>
          </button>
        </div>

        <!-- Server selector -->
        <div class="px-5 py-4">
          <label for="sync-server" class="block text-sm font-semibold text-slate-100 mb-1">{{ t('settings_server_title') }}</label>
          <div class="text-[11px] text-slate-400 mb-3">{{ t('settings_server_desc') }}</div>
          <div v-if="knownServers.length > 0">
            <select id="sync-server"
              :value="activeProfile.syncServer ?? ''"
              @change="setSyncServer($event.target.value)"
              class="input-glass w-full h-10 px-3 text-sm cursor-pointer"
            >
              <option value="">{{ t('settings_server_none') }}</option>
              <!-- v-memo: come sopra, evita che il re-render riscriva gli attributi delle
                   option e chiuda la tendina nativa mentre è aperta. -->
              <option v-for="srv in knownServers" :key="srv" v-memo="[srv]" :value="srv">
                {{ srv.split('.')[0] }} ({{ srv }})
              </option>
            </select>
          </div>
          <div v-else class="text-[11px] text-slate-400 italic">{{ t('settings_no_server_hint') }}</div>
        </div>

        <!-- Last sync -->
        <div class="flex items-center justify-between px-5 py-4">
          <div class="text-sm font-semibold text-slate-100">{{ t('settings_last_sync') }}</div>
          <span class="text-[11px] font-mono" :class="lastSyncFormatted ? 'text-slate-400' : 'text-slate-400'">
            {{ lastSyncFormatted ?? t('sync_never') }}
          </span>
        </div>

        <!-- Nickname in-game -->
        <div class="px-5 py-4">
          <label for="settings-nickname" class="block text-sm font-semibold text-slate-100 mb-0.5">{{ t('settings_nickname') }}</label>
          <div class="text-[11px] text-slate-400 mb-3">{{ t('settings_nickname_desc') }}</div>
          <input id="settings-nickname" type="text"
                 :value="activeProfile.playerName || ''"
                 @input="setPlayerName($event.target.value)"
                 :placeholder="t('settings_nickname_placeholder')"
                 class="input-glass w-full px-3 py-2 text-sm" />
        </div>
      </div>
    </section>

    <!-- ── IMPORTA DA OGAME ────────────────────────────────────────────── -->
    <section v-if="activeProfile">
      <h2 class="ov-sh mb-3" style="--tc:#38bdf8">{{ t('settings_section_import') }}</h2>

      <div class="ov-panel p-5 space-y-4">
        <p class="text-[11px] text-slate-400 italic">{{ t('settings_import_desc') }}</p>
        <textarea
          v-model="importText"
          class="input-glass w-full h-36 p-3 font-mono text-xs resize-none"
          placeholder='{"planets": [...], "settings": {...}}'></textarea>
        <div class="flex justify-end gap-3">
          <button @click="importText = ''" class="ov-btn ov-btn-ghost ov-btn-sm">
            {{ t('btn_cancel') }}
          </button>
          <button @click="confirmImportOGame"
            class="ov-btn ov-btn-primary ov-btn-sm">
            {{ t('btn_import_now') }}
          </button>
        </div>
      </div>
    </section>

    <!-- ── DIAGNOSTICA SINCRONIZZAZIONE ─────────────────────────────────── -->
    <section>
      <h2 class="ov-sh mb-3" style="--tc:#fbbf24">{{ t('settings_section_diag') }}</h2>

      <div class="ov-panel p-5 space-y-4">
        <!-- Stato Exporter -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-white/[0.02] border border-white/5">
          <div class="flex items-start gap-3">
            <span class="w-2.5 h-2.5 rounded-full mt-1.5 flex-shrink-0"
              :class="exporterPing ? (exporterPing.serversCount > 0 ? 'bg-emerald-400' : 'bg-amber-400') : (exporterSeen ? 'bg-emerald-400/80' : 'bg-red-400/60')"></span>
            <div>
              <div class="text-xs font-bold text-white flex items-center gap-2">
                {{ t('diag_exporter_status') }}:
                <span v-if="exporterPing" class="font-mono text-emerald-400">
                  v{{ exporterPing.version || '?' }} ({{ t('diag_active') }})
                </span>
                <span v-else-if="exporterSeen" class="font-mono text-emerald-400">
                  v{{ exporterSeen.version || '?' }} ({{ t('diag_seen') }})
                </span>
                <span v-else class="text-red-400 font-normal">
                  {{ t('diag_exporter_not_detected') }}
                </span>
              </div>
              <div class="text-[11px] text-slate-400 mt-0.5">
                <template v-if="exporterPing">
                  <span v-if="exporterPing.serversCount > 0">
                    {{ exporterPing.serversCount }} {{ t('diag_servers_in_memory') }}: {{ (exporterPing.servers || []).join(', ') }}
                  </span>
                  <span v-else class="text-amber-400/80">
                    {{ t('diag_exporter_no_data_hint') }}
                  </span>
                </template>
                <template v-else-if="exporterSeen">
                  {{ t('diag_seen') }}
                </template>
                <template v-else>
                  {{ t('diag_exporter_not_detected_hint') }}
                </template>
              </div>
            </div>
          </div>
          <button @click="copyDiagnosticReport"
            class="ov-btn ov-btn-tint ov-btn-sm self-start sm:self-auto">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"/></svg>
            {{ t('diag_copy_report') }}
          </button>
        </div>

        <!-- Server bloccati: i dati in arrivo vengono ignorati finché non si ricollegano -->
        <div v-if="blockedServers.length > 0" class="p-3.5 rounded-xl bg-amber-500/[0.06] border border-amber-500/25 space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <div class="text-xs font-bold text-amber-200">{{ t('diag_blocked_title') }}</div>
              <div class="text-[11px] text-amber-400/70 mt-0.5 leading-snug">{{ t('diag_blocked_hint') }}</div>
            </div>
            <button v-if="deletableBlocked.length > 1" @click="forgetBlocked(deletableBlocked)"
                    class="shrink-0 ov-btn ov-btn-tint ov-btn-sm" style="--tc:#fb7185">
              {{ t('diag_blocked_forget_all') }}
            </button>
          </div>
          <div v-for="srv in blockedServers" :key="srv"
               class="p-2 rounded-lg bg-black/25 border border-white/5 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-[11px] text-white font-bold truncate" :title="srv">{{ srv }}</span>
              <span v-if="forgetPending[srv]" class="shrink-0 text-[11px] text-slate-400 italic">{{ t('diag_blocked_forget_pending') }}</span>
              <button v-else @click="forgetBlocked([srv])"
                      class="shrink-0 ov-btn ov-btn-tint ov-btn-sm" style="--tc:#fb7185">
                {{ t('diag_blocked_forget') }}
              </button>
            </div>
            <template v-if="!forgetPending[srv]">
              <div v-if="relinkCandidates.length > 0" class="flex items-center gap-2">
                <label class="sr-only" :for="'relink-' + srv">{{ t('diag_blocked_link_to') }}</label>
                <select :id="'relink-' + srv"
                        :value="relinkChoice(srv)"
                        @change="relinkTarget = { ...relinkTarget, [srv]: $event.target.value }"
                        class="input-glass flex-1 min-w-0 h-8 px-2 text-xs cursor-pointer">
                  <option v-for="p in relinkCandidates" :key="p.id" v-memo="[p.id, p.name]" :value="p.id">
                    {{ p.name }}
                  </option>
                </select>
                <button @click="relinkServer(srv)"
                        class="ov-btn ov-btn-tint ov-btn-sm" style="--tc:#fbbf24">
                  {{ t('diag_blocked_relink') }}
                </button>
              </div>
              <!-- Tutti i profili sono già collegati ad altri server: nessuno si sovrascrive da qui -->
              <div v-else class="text-[11px] text-amber-400/80 leading-snug">{{ t('diag_blocked_no_free_profile') }}</div>
            </template>
            <!-- In attesa della conferma dell'exporter: il server resta bloccato finché
                 i dati non risultano davvero eliminati da Tampermonkey. -->
            <div v-else class="text-[11px] text-slate-400 leading-snug">{{ t('diag_blocked_forget_pending_hint') }}</div>
          </div>
        </div>

        <!-- Registro sincronizzazioni recenti -->
        <div>
          <div class="flex items-center justify-between mb-2">
            <span class="ov-label">
              {{ t('diag_history_title') }}
            </span>
            <button v-if="syncLog.length > 0" @click="clearSyncLog"
              class="ov-hit text-[11px] text-slate-400 hover:text-red-400 transition-colors cursor-pointer">
              {{ t('diag_clear_log') }}
            </button>
          </div>

          <div v-if="syncLog.length === 0" class="p-4 text-center text-xs text-slate-400 bg-black/20 rounded-xl border border-white/5">
            {{ t('diag_history_empty') }}
          </div>
          <div v-else class="space-y-2 max-h-60 overflow-y-auto custom-scrollbar pr-1">
            <div v-for="(entry, idx) in syncLog" :key="idx"
              class="p-2.5 rounded-lg bg-black/30 border border-white/5 text-xs space-y-1.5">
              <div class="flex items-center justify-between text-[11px] text-slate-400">
                <span class="font-mono">
                  {{ new Date(entry.at).toLocaleString() }}
                  <span v-if="entry.count > 1" class="ml-1 text-slate-400" :title="t('diag_repeated_since') + ' ' + new Date(entry.firstAt).toLocaleString()">×{{ entry.count }}</span>
                </span>
                <span class="uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/5 text-slate-400">
                  {{ entry.source === 'live' ? t('diag_source_live') : t('diag_source_load') }}
                </span>
              </div>
              <div class="space-y-1">
                <div v-for="(r, ridx) in entry.results" :key="ridx"
                  class="flex flex-col text-[11px] font-mono p-1.5 rounded"
                  :class="r.outcome === 'error' ? 'bg-red-500/10 border border-red-500/20' : 'bg-white/[0.01]'">
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span class="text-white font-bold">{{ r.server || 'Server' }}</span>
                    <span class="px-1.5 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider"
                      :class="{
                        'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30': r.outcome === 'imported' || r.outcome === 'created',
                        'bg-red-500/20 text-red-300 border border-red-500/30': r.outcome === 'error',
                        'bg-amber-500/20 text-amber-300 border border-amber-500/30': r.outcome === 'autosync_off' || r.outcome === 'blocked',
                        'bg-gray-500/20 text-slate-300 border border-gray-500/30': r.outcome === 'empty'
                      }">
                      {{ t('diag_outcome_' + r.outcome) || r.outcome }}
                    </span>
                  </div>
                  <div v-if="r.error" class="text-red-400 text-[11px] break-all mt-1">
                    {{ r.error }}
                  </div>
                  <div v-else-if="r.profile" class="text-slate-400 text-[11px] mt-0.5">
                    {{ r.profile }} <span v-if="r.planets">({{ r.planets }} {{ t('lbl_planets') }})</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ── LINGUA ──────────────────────────────────────────────────────── -->
    <section>
      <h2 class="ov-sh mb-3" style="--tc:#94a3b8">{{ t('settings_section_lang') }}</h2>

      <div class="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
        <button v-for="[code, flag, label, partial] in [['it','🇮🇹','Italiano',false],['en','🇬🇧','English',false],['de','🇩🇪','Deutsch',true],['fr','🇫🇷','Français',true]]"
          :key="code" @click="setLanguage(code)"
          class="flex items-center gap-3 px-4 py-2.5 rounded-lg border transition-colors text-sm font-medium relative"
          :class="currentLang === code ? 'bg-ogame-raised border-slate-600 text-slate-100 font-semibold' : 'bg-ogame-panel border-ogame-line text-slate-400 hover:border-slate-600 hover:text-slate-200'"
        >
          <span class="text-xl leading-none">{{ flag }}</span>
          <span>{{ label }}</span>
          <span v-if="partial" class="ml-auto ov-tag ov-tag-mute">beta</span>
        </button>
      </div>
    </section>

    </div><!-- fine colonna sinistra -->

    <!-- ═══ COLONNA DESTRA ═══ -->
    <div class="space-y-5">

    <!-- ── SUPPORTACI ─────────────────────────────────────────────────────── -->
    <section>
      <h2 class="ov-sh mb-3" style="--tc:#fbbf24">{{ t('support_banner_link') }}</h2>
      <a href="https://ko-fi.com/galax95" target="_blank" rel="noopener noreferrer"
         class="ov-panel flex items-center gap-4 p-4 hover:border-amber-500/40 transition-colors group">
        <div class="w-10 h-10 flex-shrink-0 rounded-lg border border-ogame-line flex items-center justify-center text-amber-400">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.75">
            <path stroke-linecap="round" stroke-linejoin="round" d="M18 8h1a4 4 0 010 8h-1"/>
            <path stroke-linecap="round" stroke-linejoin="round" d="M2 8h16v9a4 4 0 01-4 4H6a4 4 0 01-4-4V8z"/>
            <line x1="6" y1="1" x2="6" y2="4" stroke-linecap="round"/>
            <line x1="10" y1="1" x2="10" y2="4" stroke-linecap="round"/>
            <line x1="14" y1="1" x2="14" y2="4" stroke-linecap="round"/>
          </svg>
        </div>
        <div class="flex-1 min-w-0">
          <div class="text-sm font-semibold text-slate-100">{{ t('support_banner_link') }}</div>
          <div class="text-[11px] text-slate-400 mt-0.5">{{ t('support_banner_text') }}</div>
        </div>
        <svg class="w-4 h-4 text-amber-500/30 group-hover:text-amber-400/60 flex-shrink-0 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
      </a>
    </section>

    <!-- ── SEGNALAZIONI ───────────────────────────────────────────────────── -->
    <section id="support" class="scroll-mt-20">
      <h2 class="ov-sh mb-3" style="--tc:#fb7185">{{ t('settings_section_contact') }}</h2>

      <div class="ov-panel p-5 space-y-4">

        <!-- Tipo richiesta + email reply -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="contact-type" class="ov-label mb-1.5">
              {{ t('contact_type_label') }}
            </label>
            <select id="contact-type" v-model="contactType" class="input-glass w-full px-3 py-2 text-sm">
              <option value="bug">{{ t('contact_type_bug') }}</option>
              <option value="feature">{{ t('contact_type_feature') }}</option>
              <option value="question">{{ t('contact_type_question') }}</option>
              <option value="other">{{ t('contact_type_other') }}</option>
            </select>
          </div>
          <div>
            <label for="contact-email" class="ov-label mb-1.5">
              {{ t('contact_email_label') }}
            </label>
            <input id="contact-email" type="email" v-model="contactEmail"
                   :placeholder="t('contact_email_placeholder')"
                   class="input-glass w-full px-3 py-2 text-sm" />
          </div>
        </div>

        <!-- Messaggio -->
        <div>
          <label for="contact-message" class="ov-label mb-1.5">
            {{ t('contact_message_label') }}
          </label>
          <textarea id="contact-message" v-model="contactMessage"
                    :placeholder="t('contact_message_placeholder')"
                    rows="4"
                    class="input-glass w-full px-3 py-2 text-sm resize-none leading-relaxed"
                    :disabled="contactStatus === 'sending' || contactStatus === 'success'"></textarea>
        </div>

        <!-- Diagnostica allegata (opt-in, con anteprima) -->
        <div>
          <label class="flex items-start gap-2 cursor-pointer group">
            <input type="checkbox" v-model="contactAttachDiag"
                   :disabled="contactStatus === 'sending' || contactStatus === 'success'"
                   class="w-4 h-4 mt-0.5 accent-cyan-400 rounded cursor-pointer flex-shrink-0">
            <span>
              <span class="block text-sm text-slate-300 group-hover:text-slate-200 transition-colors">{{ t('contact_attach_diag') }}</span>
              <span class="block text-[11px] text-slate-400 mt-0.5">{{ t('contact_attach_diag_hint') }}</span>
            </span>
          </label>
          <details v-if="contactAttachDiag" class="ov-acc mt-2">
            <summary>{{ t('contact_attach_diag_preview') }}</summary>
            <pre class="mt-2 max-h-64 overflow-auto text-[10px] leading-snug text-slate-400 whitespace-pre-wrap break-all bg-black/20 rounded p-2">{{ contactDiagPreview }}</pre>
          </details>
        </div>

        <!-- Footer: feedback + bottone -->
        <div class="flex items-center justify-between gap-4 flex-wrap">
          <!-- Feedback invio -->
          <div class="text-sm font-medium min-h-[1.25rem]">
            <span v-if="contactStatus === 'success'" class="text-emerald-400">{{ t('contact_success') }}</span>
            <span v-else-if="contactStatus === 'error'" class="text-rose-400">{{ t('contact_error') }}<template v-if="contactAttachDiag"> {{ t('contact_error_diag') }}</template></span>
            <a v-else
               href="https://github.com/nicolagalassi/ovalue/issues" target="_blank" rel="noopener noreferrer"
               class="ov-hit text-slate-400 hover:text-slate-400 text-[11px] transition-colors">
              {{ t('contact_hint') }}
            </a>
          </div>

          <!-- Bottone -->
          <button @click="sendContact"
                  :disabled="!contactMessage.trim() || contactStatus === 'sending' || contactStatus === 'success'"
                  class="ov-btn flex-shrink-0"
                  :class="contactStatus === 'success' ? 'ov-btn-tint cursor-default' : 'ov-btn-primary'">
            <svg v-if="contactStatus === 'sending'" class="w-4 h-4 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
            </svg>
            <svg v-else-if="contactStatus === 'success'" class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/>
            </svg>
            <svg v-else class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/>
            </svg>
            {{ contactStatus === 'sending' ? t('contact_sending') : contactStatus === 'success' ? t('contact_success') : t('contact_send') }}
          </button>
        </div>

      </div>
    </section>

    </div><!-- fine colonna destra -->
    </div><!-- fine grid -->

  </div>

  <!-- Modal profilo -->
  <Transition name="fade">
    <div v-if="modalOpen" class="fixed inset-0 z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true" :aria-label="modalTitle">
      <div class="absolute inset-0 bg-black/70" @click="modalOpen = false"></div>
      <div class="ov-dialog bg-ogame-panel border border-slate-700 rounded-xl w-full max-w-md p-6 relative z-10 shadow-[0_16px_48px_rgba(0,0,0,0.6)]">
        <div class="flex items-center justify-between mb-6">
          <div class="flex items-center gap-3">
            <h2 class="text-base font-semibold text-slate-100">{{ modalTitle }}</h2>
          </div>
          <button @click="modalOpen = false" class="text-slate-400 hover:text-white transition-colors">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>
        <input
          v-model="modalInput"
          @keyup.enter="confirmModal"
          autofocus
          class="input-glass w-full h-10 px-3 font-semibold mb-5"
          :placeholder="t('prompt_new_profile')"
        >
        <div class="flex justify-end gap-3">
          <button @click="modalOpen = false" class="ov-btn ov-btn-ghost">
            {{ t('btn_cancel') }}
          </button>
          <button @click="confirmModal" class="ov-btn ov-btn-primary">
            OK
          </button>
        </div>
      </div>
    </div>
  </Transition>

  <!-- Confirm dialog -->
  <Transition name="fade">
    <div v-if="confirmDialogOpen" class="fixed inset-0 z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true" :aria-label="confirmDialogMsg">
      <div class="absolute inset-0 bg-black/70" @click="confirmDialogOpen = false"></div>
      <div class="ov-dialog bg-ogame-panel border border-slate-700 rounded-xl w-full max-w-sm p-6 relative z-10 shadow-[0_16px_48px_rgba(0,0,0,0.6)]">
        <p class="text-white font-semibold text-base mb-7 leading-snug">{{ confirmDialogMsg }}</p>
        <div class="flex justify-end gap-3">
          <button @click="confirmDialogOpen = false" class="ov-btn ov-btn-ghost">
            {{ t('btn_cancel') }}
          </button>
          <button @click="onConfirmOk" class="ov-btn ov-btn-danger">
            {{ t('btn_confirm') || 'Conferma' }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
</style>
