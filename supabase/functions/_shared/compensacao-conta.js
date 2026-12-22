/**
 * Energia compensada impressa na conta da Neoenergia, separada pela origem.
 *
 *   G2Comp.oUC-nM-TE    kWh 1.200,00- 0,39 ...   crédito de OUTRA UC (a usina)
 *   G2Comp.mUC-nM-TE    kWh   300,00- 0,39 ...   gerado na MESMA UC (telhado)
 *
 * Só na UC marcada com geração própria a mUC fica fora da cobrança e do
 * repasse. Sem a marca, as duas continuam somadas (decisão do dono), e quem
 * grava decide com separarCompensacao().
 *
 * Fonte única: usado pela Edge Function parse-invoice (Deno) e pela tela.
 */
const LINHA = /G[12]Comp\.([mo])UC-[a-z]M-(TUSD|TE)\s*kWh\s*([\d.,]+)-?\s+([\d.,]+)/gi;

const numero = (bruto) => {
    const s = String(bruto ?? '');
    const v = parseFloat(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
    return Number.isFinite(v) ? v : 0;
};

const temValor = (v) => v !== undefined && v !== null && v !== '';

/** null = a conta não traz linhas de compensação que digam a origem. */
export const compensacaoDaConta = (texto) => {
    const linhas = [...String(texto || '').matchAll(LINHA)].map((m) => ({
        propria: m[1].toLowerCase() === 'm',
        item: m[2].toUpperCase(),
        kwh: numero(m[3]),
        unitario: numero(m[4]),
    }));
    if (linhas.length === 0) return null;

    // TE e TUSD repetem os mesmos kWh; soma-se um só dos dois.
    const item = linhas.some((l) => l.item === 'TE') ? 'TE' : 'TUSD';
    const kwh = (propria) => Math.trunc(linhas
        .filter((l) => l.item === item && l.propria === propria)
        .reduce((s, l) => s + l.kwh, 0));
    // Reajuste no meio do ciclo imprime duas linhas: média ponderada.
    const tusd = (propria) => {
        const doItem = linhas.filter((l) => l.item === 'TUSD' && l.propria === propria && l.kwh > 0 && l.unitario > 0);
        const qtd = doItem.reduce((s, l) => s + l.kwh, 0);
        return qtd > 0 ? Number((doItem.reduce((s, l) => s + l.kwh * l.unitario, 0) / qtd).toFixed(8)) : null;
    };

    return {
        compensado_usina_kwh: kwh(false),
        compensado_proprio_kwh: kwh(true),
        tusd_compensado_usina_unit: tusd(false),
        tusd_compensado_proprio_unit: tusd(true),
    };
};

/**
 * Colunas de `invoices` a partir dos campos lidos.
 *
 * UC marcada: consumo_compensado é só a energia da usina.
 * UC sem a marca: o total, como sempre foi. O próprio fica 0 quando a conta não
 * traz mUC e nulo quando traz (ou quando a origem não foi lida): zero afirma
 * que toda a compensação veio da usina.
 */
export const separarCompensacao = (campos, tipoUnidade, geracaoPropria = false) => {
    const total = Number(campos.consumo_compensado) || 0;
    const tusdTotal = Number(campos.tusd_compensado_unit) || null;
    if (tipoUnidade === 'geradora') {
        return { consumo_compensado: total, tusd_compensado_unit: tusdTotal, compensado_proprio_kwh: 0, tusd_compensado_proprio_unit: null };
    }
    if (!temValor(campos.compensado_proprio_kwh)) {
        return { consumo_compensado: total, tusd_compensado_unit: tusdTotal };
    }
    if (!geracaoPropria) {
        const proprio = Number(campos.compensado_proprio_kwh) > 0 ? null : 0;
        return { consumo_compensado: total, tusd_compensado_unit: tusdTotal, compensado_proprio_kwh: proprio, tusd_compensado_proprio_unit: null };
    }
    return {
        consumo_compensado: Number(campos.compensado_usina_kwh) || 0,
        tusd_compensado_unit: Number(campos.tusd_compensado_usina_unit) || null,
        compensado_proprio_kwh: Number(campos.compensado_proprio_kwh) || 0,
        tusd_compensado_proprio_unit: Number(campos.tusd_compensado_proprio_unit) || null,
    };
};
