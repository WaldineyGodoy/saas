/**
 * Energia que a B2W não compensou, em R$ — mesma conta da fn_calcular_fatura.
 *
 * A geração própria (usina do assinante no imóvel) sai do kWh cobrado; fica só
 * o Fio B que a concessionária cobra sobre ela, sem desconto.
 */
const num = (v) => Number(v) || 0;

export const naoCompensado = (fatura, tarifa) => {
    const proprioKwh = num(fatura?.compensado_proprio_kwh);
    const kwh = Math.max(0, num(fatura?.consumo_kwh) - num(fatura?.consumo_compensado) - proprioKwh);
    const tusd = num(fatura?.tusd_consumo_unit) || num(fatura?.tusd_apurado);
    const tusdProprio = num(fatura?.tusd_compensado_proprio_unit);
    const fioB = tusd > 0 && tusdProprio > 0 ? Math.max(0, tusd - tusdProprio) : 0;
    return { proprioKwh, kwh, reais: kwh * num(tarifa) + proprioKwh * fioB };
};
