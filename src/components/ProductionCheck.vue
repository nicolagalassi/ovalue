<script setup>
// Avviso del Production Core: dice se la produzione coincide con quella reale di OGame e,
// se no, perché. Il confronto sta in productionCheck.js; qui solo testi e layout.
import { computed, ref } from 'vue';
import { useLanguage } from '../composables/useLanguage';
import { formatInt, formatPct } from '../composables/numberFormat';
import { explainGame, listEdits, gameTotals } from '../composables/productionCheck';

const props = defineProps({
    check: { type: Object, default: null },   // production.gameCheck
    settings: { type: Object, required: true },
    planets: { type: Array, required: true },
    daily: { type: Number, required: true }
});
const emit = defineEmits(['restore']);
const { t, currentLang } = useLanguage();

const DAY = 86400000;
const LABEL = {
    playerClass: 'lbl_player_class', allyClass: 'lbl_ally_class', geologist: 'lbl_geo', staff: 'lbl_staff',
    plasma: 'lbl_plasma', ecoSpeed: 'lbl_eco_speed', rocktalEnhancement: 'lbl_rocktal_collector_bonus', lfBonus: 'lbl_lf_bonus',
    metal: 'lbl_mine_metal', crystal: 'lbl_mine_crystal', deuterium: 'lbl_mine_deuterium', pos: 'lbl_position',
    item: 'lbl_item', itemCustom: 'lbl_item_additional', lifeform: 'lbl_lifeform', magma: 'lbl_magma', human: 'lbl_human',
    crawlers: 'lbl_crawlers', crawlerPct: 'lbl_crawlers', overload: 'lbl_overload', lf: 'chk_lf_data'
};
const PERCENT = ['item', 'itemCustom', 'items', 'crawlerPct', 'lfBonus', 'rocktalEnhancement'];
const SENTENCE = { energy: 'chk_energy', mine: 'chk_mine', slow: 'chk_slow', mineOrOther: 'chk_other' };

const fill = (key, vars) => Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, () => v), t(key));
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatInt(Math.abs(Math.round(n)))}`;
const pct = (v) => formatPct(v, Number.isInteger(Math.round(v * 100) / 100) ? 0 : 1);

const value = (key, v) => {
    if (key === 'playerClass') return t(v === 'collector' ? 'opt_collector' : 'opt_general');
    if (key === 'allyClass') return t(v === 'trader' ? 'opt_trader' : 'opt_none');
    if (key === 'lifeform') return v ? t('opt_' + v) : t('chk_lf_other');
    if (typeof v === 'boolean') return t(v ? 'chk_yes' : 'chk_no');
    if (key === 'lfBonus') return v == null ? t('lbl_auto') : `${formatPct(v, 2)}%`;
    return PERCENT.includes(key) ? `${v}%` : formatInt(Number(v) || 0);
};
const label = (key) => key === 'items' ? `${t('lbl_item')} + ${t('lbl_item_additional')}` : t(LABEL[key]);
const causeText = (o) => {
    let s;
    if (SENTENCE[o.key]) s = fill(SENTENCE[o.key], { p: pct(o.b) });
    else if (o.key === 'ampUnknown') s = fill('chk_amp_unknown', { p: o.b });
    else if (o.key === 'lithium') s = t('chk_lithium');
    else if (o.key === 'lithiumMaybe') s = t('chk_lithium_maybe');
    else if (o.key === 'crawlerCap') s = t('chk_crawler_cap');
    else s = fill('chk_compare', { k: label(o.key), a: value(o.key, o.a), b: value(o.key, o.b) });
    return o.everywhere ? `${s} (${t('chk_everywhere')})` : s;
};
const editText = (e) => {
    if (e.key === 'added') return fill('chk_edit_added', { n: e.count });
    if (e.key === 'removed') return fill('chk_edit_removed', { n: e.count });
    if (e.key === 'lf' || e.count > 1) return fill('chk_edit_many', { k: label(e.key), n: e.count });
    const s = fill('chk_compare', { k: label(e.key), a: value(e.key, e.a), b: value(e.key, e.b) });
    return e.name ? `${e.name} · ${s}` : s;
};

// Solo una causa unica è una conclusione: con più cause compatibili va verificato
const conclusion = (options) => options.length === 1 ? options[0].level : 'unk';
const group = (title, options, daily, together = false) => ({
    title, daily, level: together ? 'read' : conclusion(options),
    intro: together ? t('chk_together') : options.length > 1 ? t('chk_one_of') : '',
    lines: options.length ? options.map(causeText) : [t('chk_unknown')]
});

const game = computed(() => explainGame(props.check));
const totals = computed(() => gameTotals(props.check));
const edits = computed(() => (game.value ? listEdits(props.check, props.settings, props.planets) : []));

const causes = computed(() => {
    const g = game.value;
    if (!g || !g.comparable) return [];
    const out = [];
    if (g.allStopped) {
        out.push({ title: t('chk_all_planets'), daily: g.stopped.reduce((s, x) => s + x.daily, 0), level: 'num', intro: '', lines: [t('chk_vacation')] });
        return out;
    }
    if (g.species.length) out.push({
        title: g.species.map(x => x.name).join(', '), daily: g.speciesDaily, level: 'read', intro: '',
        lines: g.species.map(x => `${g.species.length > 1 ? `${x.name} · ` : ''}${fill('chk_compare', { k: label('lifeform'), a: value('lifeform', x.a), b: value('lifeform', x.b) })}`)
    });
    if (g.lithium) out.push({
        key: 'lithium', title: g.lithium.all ? t('chk_all_planets') : g.lithium.names.join(', '),
        daily: g.lithium.daily, level: g.lithium.level, intro: '', lines: [t('chk_lithium')]
    });
    if (g.lfRead) out.push({
        title: t('chk_all_planets'), daily: g.lfRead.daily, level: 'read', intro: '',
        lines: [fill('chk_compare', { k: label('lfBonus'), a: value('lfBonus', g.lfRead.a), b: value('lfBonus', g.lfRead.b) }),
            ...(g.lfRead.b < g.lfRead.a ? [t('chk_lf_inactive')] : [])]
    });
    if (g.account) out.push(group(t('chk_all_planets'), g.account.options, g.account.daily));
    g.stopped.forEach(x => out.push({ title: x.name, daily: x.daily, level: 'num', intro: '', lines: [t('chk_stopped')] }));
    g.planets.forEach(x => out.push(group(x.name, x.options, x.daily, x.together)));
    return out.sort((a, b) => Math.abs(b.daily) - Math.abs(a.daily));
});

// Solo conversione in litio: OValue è giusto, il metallo viene speso dopo
const onlyLithium = computed(() => causes.value.length > 0 && causes.value.every(c => c.key === 'lithium'));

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
