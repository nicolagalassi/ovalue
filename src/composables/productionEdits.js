import { hourly } from './productionCheck';

// Etichette dei campi che si possono modificare in OValue ma non sono mai una causa
export const EDIT_LABELS = {
    ecoSpeed: 'lbl_eco_speed', rocktalEnhancement: 'lbl_rocktal_collector_bonus',
    metal: 'lbl_mine_metal', crystal: 'lbl_mine_crystal', deuterium: 'lbl_mine_deuterium', pos: 'lbl_position',
    magma: 'lbl_magma', human: 'lbl_human', crawlers: 'lbl_crawlers', overload: 'lbl_overload', lf: 'chk_lf_data'
};

// ── Modifiche fatte in OValue rispetto ai dati letti dal gioco ─────────────
const SETTING_FIELDS = ['playerClass', 'allyClass', 'geologist', 'staff', 'plasma', 'ecoSpeed', 'rocktalEnhancement', 'lfBonus'];
const PLANET_FIELDS = ['metal', 'crystal', 'deuterium', 'pos', 'item', 'itemCustom', 'lifeform', 'magma', 'human', 'crawlers', 'overload'];
const LF_FIELDS = ['lifeformLevel', 'lfResearch', 'lfActive', 'lfBuildings'];

// Oggetti {id: livello}: 0, false e assente sono la stessa cosa
const sameMap = (x = {}, y = {}) => [...new Set([...Object.keys(x || {}), ...Object.keys(y || {})])]
    .every(k => Number(x?.[k] || 0) === Number(y?.[k] || 0));
const sameValue = (f, x, y) => typeof (x ?? y) === 'object' && (x ?? y) !== null ? sameMap(x, y)
    : f === 'lifeform' || f === 'playerClass' || f === 'allyClass' ? x === y : Number(x || 0) === Number(y || 0);

export const listEdits = (check, settings, planets) => {
    if (!check) return [];
    const now = hourly(settings, planets);
    const out = [];
    const add = (key, s, pl, extra) => {
        const daily = (now - hourly(s, pl)) * 24;
        if (Math.abs(daily) >= 24) out.push({ key, daily, ...extra });
    };
    for (const f of SETTING_FIELDS) {
        const lfEdit = f === 'lfBonus' && !!settings.lfBonusManual;
        if (sameValue(f, settings[f], check.settings[f]) && !lfEdit) continue;
        add(f, { ...settings, [f]: check.settings[f], ...(f === 'lfBonus' ? { lfBonusManual: false } : {}) }, planets,
            { a: settings[f], b: lfEdit ? null : check.settings[f] });
    }
    const game = new Map(check.planets.map(c => [String(c.data.gid), c.data]));
    const linked = planets.map(p => (p.gid != null && game.get(String(p.gid))) || null);
    for (const f of [...PLANET_FIELDS, 'lf']) {
        const fields = f === 'lf' ? LF_FIELDS : [f];
        const hit = planets.map((p, i) => i).filter(i => linked[i] && fields.some(k => !sameValue(k, planets[i][k], linked[i][k])));
        if (!hit.length) continue;
        const reverted = planets.map((p, i) => hit.includes(i) ? { ...p, ...Object.fromEntries(fields.map(k => [k, linked[i][k]])) } : p);
        add(f, settings, reverted, { count: hit.length, name: planets[hit[0]].name, a: f === 'lf' ? null : planets[hit[0]][f], b: f === 'lf' ? null : linked[hit[0]][f] });
    }
    const extra = planets.filter((p, i) => !linked[i]);
    if (extra.length) add('added', settings, planets.filter((p, i) => linked[i]), { count: extra.length });
    const have = new Set(planets.map(p => String(p.gid)));
    const missing = check.planets.map(c => c.data).filter(p => !have.has(String(p.gid)));
    if (missing.length) add('removed', settings, [...planets, ...missing], { count: missing.length });
    return out;
};
