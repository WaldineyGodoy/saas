import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import CapacidadeUsinaChart from './CapacidadeUsinaChart';
import EstrategiaSaldo from './EstrategiaSaldo';
import { estrategiaSaldo, STATUS_LISTA_VALIDA } from '../lib/estrategiaSaldo';
import { agruparSaldos, saldosAtuais } from '../lib/saldoUc';

// Aba Técnico do modal da usina. Duas coisas:
// 1. Estimativa de geração pela irradiância da cidade × kWp, devolvida ao modal por
//    onCalculate (média mensal → geracao_estimada_kwh, e os 12 meses).
// 2. Histórico do ano corrente para o gráfico de capacidade: geração real
//    (generation_production, com a energia injetada da UG como reserva) e energia
//    compensada nas beneficiárias (faturas por mês de referência).
// O gráfico em si é CapacidadeUsinaChart, com a regra de src/lib/capacidade.js.
// 3. Estratégia da UC saldo (src/lib/estrategiaSaldo.js) e o saldo de energia de cada UC
//    (saldo_kwh da última conta), com o andamento pelas listas de rateio da usina.

const MESES_IRR = [
    { mes: '01', name: 'Jan', key: 'jan.khw' }, { mes: '02', name: 'Fev', key: 'fev.khw' },
    { mes: '03', name: 'Mar', key: 'mar.kwh' }, { mes: '04', name: 'Abr', key: 'abr.kwh' },
    { mes: '05', name: 'Mai', key: 'mai.kwh' }, { mes: '06', name: 'Jun', key: 'jun.kwh' },
    { mes: '07', name: 'Jul', key: 'jul.kwh' }, { mes: '08', name: 'Ago', key: 'ago.kwh' },
    { mes: '09', name: 'Set', key: 'set.kwh' }, { mes: '10', name: 'Out', key: 'out.kwh' },
    { mes: '11', name: 'Nov', key: 'nov.kwh' }, { mes: '12', name: 'Dez', key: 'dez.khw' },
];

const mesDe = (data) => String(data || '').slice(5, 7);

export default function IrradianceChart({
    ibgeCode, potenciaKwp, usinaId, selectedUCs, onCalculate,
    resumoCapacidade, geracaoEstimada, ucsOcupando, geracaoMensal, rateioType, statusUsina,
}) {
    const [historico, setHistorico] = useState({});
    const [saldos, setSaldos] = useState({});
    const [listas, setListas] = useState([]);
    const [carregando, setCarregando] = useState(true);
    const ano = new Date().getFullYear();
    const idsUcs = (selectedUCs || []).map((uc) => `${uc.id}:${uc.tipo_unidade}`).join(',');

    // 1. Estimativa pela irradiância (alimenta a geração estimada do formulário).
    useEffect(() => {
        if (!ibgeCode || !(potenciaKwp > 0)) return undefined;
        let vivo = true;
        (async () => {
            const { data: irr, error } = await supabase
                .from('irradiancia').select('*').eq('"cod.ibge"', ibgeCode).single();
            if (!vivo || error || !irr) {
                if (error) console.error('Erro ao buscar irradiância:', error);
                return;
            }
            const meses = MESES_IRR.map((m) => ({ name: m.name, estimativa: Math.round((Number(irr[m.key]) || 0) * potenciaKwp) }));
            const media = Math.round(meses.reduce((a, m) => a + m.estimativa, 0) / 12);
            if (onCalculate) onCalculate(media, meses);
        })();
        return () => { vivo = false; };
    }, [ibgeCode, potenciaKwp, onCalculate]);

    // 2. Histórico do ano corrente.
    useEffect(() => {
        let vivo = true;
        (async () => {
            setCarregando(true);
            const ini = `${ano}-01-01`;
            const fim = `${ano}-12-01`;
            const ug = (selectedUCs || []).find((uc) => uc.tipo_unidade === 'geradora');
            const benefIds = (selectedUCs || []).filter((uc) => uc.tipo_unidade !== 'geradora').map((uc) => uc.id);

            const [prod, injetada, compensada, creditos, listasUsina] = await Promise.all([
                usinaId
                    ? supabase.from('generation_production').select('mes_referencia, geracao_mensal_kwh')
                        .eq('usina_id', usinaId).gte('mes_referencia', ini).lte('mes_referencia', fim)
                    : Promise.resolve({ data: [] }),
                ug
                    ? supabase.from('invoices').select('mes_referencia, energia_injetada')
                        // A fatura da UG fica 'cancelado' (UG não cobra assinante); a injetada vale igual.
                        .eq('uc_id', ug.id).gte('mes_referencia', ini).lte('mes_referencia', fim)
                    : Promise.resolve({ data: [] }),
                benefIds.length
                    ? supabase.from('invoices').select('mes_referencia, consumo_compensado')
                        .in('uc_id', benefIds).neq('status', 'cancelado').gte('mes_referencia', ini).lte('mes_referencia', fim)
                    : Promise.resolve({ data: [] }),
                (selectedUCs || []).length
                    ? supabase.from('invoices').select('uc_id, mes_referencia, saldo_kwh')
                        .in('uc_id', selectedUCs.map((uc) => uc.id)).not('saldo_kwh', 'is', null).order('mes_referencia', { ascending: false })
                    : Promise.resolve({ data: [] }),
                usinaId
                    ? supabase.from('rateio_lists').select('protocolo, status, created_at, status_dates, ucs_snapshot')
                        .eq('usina_id', usinaId).in('status', STATUS_LISTA_VALIDA)
                    : Promise.resolve({ data: [] }),
            ]);
            if (!vivo) return;

            setSaldos(agruparSaldos(creditos.data));
            setListas(listasUsina.data || []);

            // Geração real: generation_production primeiro; sem ela, a injetada da UG.
            const geracaoReal = {};
            (injetada.data || []).forEach((r) => {
                const v = Number(r.energia_injetada);
                if (v > 0) geracaoReal[mesDe(r.mes_referencia)] = v;
            });
            (prod.data || []).forEach((r) => {
                const v = Number(r.geracao_mensal_kwh);
                if (v > 0) geracaoReal[mesDe(r.mes_referencia)] = v;
            });
            const compensado = {};
            (compensada.data || []).forEach((r) => {
                const m = mesDe(r.mes_referencia);
                compensado[m] = (compensado[m] || 0) + (Number(r.consumo_compensado) || 0);
            });
            Object.keys(compensado).forEach((m) => { if (!(compensado[m] > 0)) delete compensado[m]; });

            setHistorico({ geracaoReal, compensado });
            setCarregando(false);
        })();
        return () => { vivo = false; };
        // idsUcs resume selectedUCs (id e tipo): refaz a busca só quando a lista muda.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [usinaId, idsUcs, ano]);

    if (carregando && !resumoCapacidade?.linhas?.some((l) => l.geracao !== null)) {
        return <div style={{ height: '440px', borderRadius: '12px', background: 'linear-gradient(90deg, #f1f5f9, #f8fafc, #f1f5f9)' }} aria-busy="true" />;
    }

    const estrategia = estrategiaSaldo({
        usina: { geracao_estimada_kwh: geracaoEstimada, rateio_type: rateioType, status: statusUsina },
        ucs: ucsOcupando, geracaoMensal, saldos: saldosAtuais(saldos), listas,
    });

    return (
        <>
            <CapacidadeUsinaChart
                resumo={resumoCapacidade}
                usina={{ geracao_estimada_kwh: geracaoEstimada }}
                ucs={ucsOcupando}
                geracaoMensal={geracaoMensal}
                historico={historico}
                ano={ano}
            />
            <EstrategiaSaldo estrategia={estrategia} ucs={ucsOcupando} saldos={saldos} />
        </>
    );
}
