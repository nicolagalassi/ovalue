<script setup>
// Avviso del Production Core: dice se la produzione coincide con quella reale di OGame e,
// se no, perché. Confronto in productionCheck.js, testi in productionCauses.js; qui il layout.
import { computed, ref } from 'vue';
import { useLanguage } from '../composables/useLanguage';
import { formatInt } from '../composables/numberFormat';
import { explainGame, gameTotals } from '../composables/productionCheck';
import { listEdits, EDIT_LABELS } from '../composables/productionEdits';
import { causeTexts, isOnlyLithium, signed } from '../composables/productionCauses';

const props = defineProps({
    check: { type: Object, default: null },   // production.gameCheck
    settings: { type: Object, required: true },
    planets: { type: Array, required: true },
    daily: { type: Number, required: true }
});
const emit = defineEmits(['restore']);
const { t, currentLang } = useLanguage();

const DAY = 86400000;
const texts = causeTexts(t, EDIT_LABELS);
const { fill, label, compare } = texts;
const editText = (e) => {
    if (e.key === 'added') return fill('chk_edit_added', { n: e.count });
    if (e.key === 'removed') return fill('chk_edit_removed', { n: e.count });
    if (e.key === 'lf' || e.count > 1) return fill('chk_edit_many', { k: label(e.key), n: e.count });
    const s = compare(e.key, e.a, e.b);
    return e.name ? `${e.name} · ${s}` : s;
};

const game = computed(() => explainGame(props.check));
const totals = computed(() => gameTotals(props.check));
const edits = computed(() => (game.value ? listEdits(props.check, props.settings, props.planets) : []));
const causes = computed(() => texts.listCauses(game.value));
const onlyLithium = computed(() => isOnlyLithium(causes.value));

const when = computed(() => {
    if (!props.check?.at) return '';
    const d = new Date(props.check.at).toLocaleString(currentLang.value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return fill('chk_read_at', { d });
});
const old = computed(() => !!props.check?.at && Date.now() - props.check.at > DAY);
const LEVEL_TAG = { read: 'ov-tag-ok', num: 'ov-tag-warn', unk: 'ov-tag-mute' };

const open = ref(true);
const confirming = ref(false);
const restore = () => {
    if (!confirming.value) { confirming.value = true; return; }
    confirming.value = false;
    emit('restore');
};
</script>

<template>
  <section v-if="game" class="mb-4" :aria-label="t('chk_title')">
    <!-- Tutto coincide, o confronto impossibile: una riga sola -->
    <p v-if="!causes.length && !edits.length" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-400">
      <template v-if="!game.comparable">{{ t('chk_not_comparable') }}</template>
      <template v-else>
        <span v-if="totals.real != null" class="font-semibold text-emerald-300">✓ {{ t('chk_ok') }}</span>
        <span v-else>{{ t('chk_no_total') }}</span>
        <span>{{ when }}</span>
        <span v-if="old" class="basis-full text-amber-300">{{ t('chk_old') }}</span>
      </template>
    </p>

    <div v-else class="ov-panel p-4 md:p-5" role="status">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 class="text-[15px] font-semibold" :class="causes.length && !onlyLithium ? 'text-amber-300' : 'text-slate-100'">
          {{ onlyLithium ? t('chk_title_lithium') : causes.length ? t('chk_title') : t('chk_title_edited') }}
        </h2>
        <span class="text-xs text-slate-400">{{ when }}</span>
        <button type="button" class="ov-btn ov-btn-ghost ov-btn-sm ml-auto" :aria-expanded="open" aria-controls="pc-check" @click="open = !open">
          {{ open ? t('pc_close') : t('chk_details') }}
        </button>
      </div>

      <dl v-if="totals.real != null" class="mt-3 flex flex-wrap gap-x-8 gap-y-2 tabular-nums">
        <div><dt class="text-xs text-slate-400">OGame</dt><dd class="font-semibold text-slate-100">{{ formatInt(totals.real) }}</dd></div>
        <div><dt class="text-xs text-slate-400">OValue</dt><dd class="font-semibold text-slate-100">{{ formatInt(daily) }}</dd></div>
        <div><dt class="text-xs text-slate-400">{{ t('chk_diff') }}</dt>
          <dd class="font-semibold text-amber-300">{{ signed(daily - totals.real) }} <span class="text-xs font-normal text-slate-400">{{ t('chk_per_day') }}</span></dd></div>
      </dl>
      <p v-else class="mt-2 text-[13px] text-slate-400">{{ t('chk_no_total') }}</p>
      <p v-if="old" class="mt-2 text-[13px] text-amber-300">{{ t('chk_old') }}</p>
      <p v-if="!game.comparable" class="mt-2 text-[13px] text-slate-400">{{ t('chk_not_comparable') }}</p>

      <div v-show="open" id="pc-check">
        <ul v-if="causes.length" class="mt-4 divide-y divide-ogame-line border-t border-ogame-line max-h-[26rem] overflow-y-auto">
          <li v-for="(c, i) in causes" :key="i" class="py-3">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span class="font-semibold text-slate-100 break-words min-w-0">{{ c.title }}</span>
              <span class="ov-tag" :class="LEVEL_TAG[c.level]">{{ t('chk_lv_' + c.level) }}</span>
              <span class="ml-auto tabular-nums text-[13px] text-amber-300">{{ signed(c.daily) }}</span>
            </div>
            <p v-if="c.intro" class="mt-1 text-[13px] text-slate-400">{{ c.intro }}</p>
            <p v-for="(line, k) in c.lines" :key="k" class="mt-1 text-[13px] text-slate-300 break-words" :class="c.intro && 'pl-3'">{{ line }}</p>
          </li>
        </ul>

        <div v-if="edits.length" class="mt-4 border-t border-ogame-line pt-3">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="ov-label">{{ t('chk_edits') }}</h3>
            <button type="button" class="ov-btn ov-btn-sm ml-auto" :class="confirming ? 'ov-btn-danger' : 'ov-btn-ghost'"
                    @click="restore" @blur="confirming = false">{{ confirming ? t('btn_confirm') : t('btn_restore_game') }}</button>
          </div>
          <ul>
            <li v-for="e in edits" :key="e.key" class="flex items-baseline gap-3 py-1.5 text-[13px] text-slate-300">
              <span class="min-w-0 break-words">{{ editText(e) }}</span>
              <span class="ml-auto tabular-nums text-slate-400">{{ signed(e.daily) }}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </section>
</template>
