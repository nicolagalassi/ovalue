// Le cause trovate da productionCheck.js come elenco pronto da mostrare: titolo, testo,
// metallo al giorno, certezza e pagina di OGame in cui intervenire. Stesso elenco nel
// Production Core e nel pannello dell'exporter (copia generata: npm run exporter:sync).
import { formatInt, formatPct } from './numberFormat';

const LABEL = {
    playerClass: 'lbl_player_class', allyClass: 'lbl_ally_class', geologist: 'lbl_geo', staff: 'lbl_staff',
    plasma: 'lbl_plasma', lfBonus: 'lbl_lf_bonus', item: 'lbl_item', itemCustom: 'lbl_item_additional',
    lifeform: 'lbl_lifeform', crawlerPct: 'lbl_crawlers'
};
const PERCENT = ['item', 'itemCustom', 'items', 'crawlerPct', 'lfBonus', 'rocktalEnhancement'];
const SENTENCE = { energy: 'chk_energy', mine: 'chk_mine', slow: 'chk_slow', mineOrOther: 'chk_other' };
const ITEM_KEYS = ['item', 'itemCustom', 'items', 'ampUnknown'];

export const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatInt(Math.abs(Math.round(n)))}`;

// t = traduzione di una chiave nella lingua in uso; labels = etichette di altri campi
export const causeTexts = (t, labels = {}) => {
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
export const isOnlyLithium = (causes) => causes.length > 0 && causes.every(c => c.key === 'lithium');
