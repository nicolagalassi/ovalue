// Amplificatori dai buff accountInfo (parseBuffs nello userscript): uuid del catalogo
// Shop (varianti 7/30/90 giorni) e nomi inglesi "Booster" riconosciuti.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { userscriptPath } from './helpers';

const src = readFileSync(userscriptPath, 'utf8');
const a = src.indexOf('// ── COSTANTI EMPIRE API'), b = src.indexOf("// Chiama l'API empire (LEGACY", a);
const parseBuffs = new Function('d', `${src.slice(a, b)}\nreturn parseBuffs;`)({});
const buff = (name, itemUuid) => ({ name, itemUuid });

describe('amplificatori dai buff accountInfo', () => {
    it('riconosce per uuid le varianti a 7 giorni prima mancanti', () => {
        // Amplificatore di risorse 25% 7g: accountInfo non mette la % nel nome
        const r = parseBuffs([buff('Amplificatore di risorse (#amount# %) Bronzo', '921d52e3c3fbfaec9962a0c58978c8549b75efe4')]);
        expect(r).toMatchObject({ itemCustom: 25, itemCustomUnknown: false });
        expect(parseBuffs([buff('x', 'b1ce85c1e70c6cb3ea1ed6974fe4140638ceb6d2')]).item).toBe(20);
        expect(parseBuffs([buff('x', 'A31648D2FBAA981F8756FA27E92322371A594E8D')]).item).toBe(40);
    });

    it('nomi inglesi e tagli con la % nel nome', () => {
        expect(parseBuffs([buff('Resource Booster (30%) Bronze', null)]).itemCustom).toBe(30);
        expect(parseBuffs([buff('Expedition Resource Booster (30%) Bronze', null)])).toMatchObject({ itemCustom: 0, itemCustomUnknown: false });
        expect(parseBuffs([buff('Bronze Metal Booster', null)]).item).toBe(10);
        expect(parseBuffs([buff('Metal Booster 60% (7 days)', null)]).item).toBe(60);
        expect(parseBuffs([buff('Crystal Booster 60% (7 days)', null)]).item).toBe(0);
    });

    it('amplificatore di risorse senza uuid noto né %: resta segnalato come ignoto', () => {
        const r = parseBuffs([buff('Amplificatore di risorse (#amount# %) Bronzo', '0000000000000000000000000000000000000000')]);
        expect(r).toMatchObject({ itemCustom: 0, itemCustomUnknown: true });
    });
});
