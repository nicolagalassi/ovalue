<script setup>
import { computed, defineAsyncComponent } from 'vue';
import { useRoute } from 'vue-router';
import { toolByPath } from './data/tools';
import Header from './components/Header.vue';
import AppToast from './components/AppToast.vue';

// ── MANUTENZIONE ─────────────────────────────────────────────────────────────
// Imposta su true per mostrare la pagina di manutenzione a tutti gli utenti.
// Cambia in false per ripristinare il sito normale.
const MAINTENANCE_MODE = false;
// ─────────────────────────────────────────────────────────────────────────────

// Compare solo dopo un attimo e solo a chi non ha lo script: non pesa sull'avvio
const ExporterBanner = defineAsyncComponent(() => import('./components/ExporterBanner.vue'));
const MaintenanceView = MAINTENANCE_MODE ? defineAsyncComponent(() => import('./views/MaintenanceView.vue')) : null;

// Strumento della pagina corrente: il suo colore (--tool) guida header, titolo e barre
const route = useRoute();
const tool = computed(() => toolByPath(route.path));
</script>

<template>
  <!-- ── MANUTENZIONE ── -->
  <MaintenanceView v-if="MAINTENANCE_MODE" />

  <!-- ── SITO NORMALE ── -->
  <div v-else class="ov-app min-h-screen min-h-dvh flex flex-col font-sans antialiased text-slate-200 selection:bg-sky-500/20"
       :data-tool="tool?.id" :style="tool ? { '--tool': tool.color } : null">
    <Header />
    <ExporterBanner />

    <main class="flex-grow flex flex-col relative w-full">
      <router-view />
    </main>
  </div>

  <AppToast />
</template>
