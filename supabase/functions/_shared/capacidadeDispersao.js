/**
 * Dispersão das UCs sobre a capacidade mês a mês da usina.
 *
 * Mesma regra de src/lib/capacidade.js (quem ocupa: ocupaFranquia; quanto ocupa
 * no mês: franquiaDoMes, o perfil de 12 meses ou a franquia). As beneficiárias
 * são empilhadas na ordem de prioridade do rateio, depois do consumo da UG:
 * o ponto de cada UC fica no topo da pilha até ela. Se o topo passa da geração
 * do mês, a UC é das que ficam sem compensação no overbook (rateio por
 * prioridade: quem está no fim da lista é quem fica de fora).
 */
import { ocupaFranquia, franquiaDoMes, geracaoDoAno, MESES, ROTULOS_MES } from './capacidade.js';

const numero = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

/** Ordena pela prioridade do rateio (sem prioridade vai para o fim, na ordem recebida). */
export function ordenarPorPrioridade(ucs = []) {
    return (ucs || [])
        .map((uc, idx) => ({ uc, idx, p: Number(uc?.prioridade) > 0 ? Number(uc.prioridade) : Infinity }))
        .sort((a, b) => (a.p - b.p) || (a.idx - b.idx))
        .map((x) => x.uc);
}

/**
 * @returns {Array<{ mes: string, x: number, rotulo: string, ucId: any, ordem: number,
 *   prioridade: number|null, status: string, numero: string, nome: string,
 *   kwh: number, base: number, topo: number, geracao: number|null, descoberto: number,
 *   impacto: boolean }>}
 *   Um ponto por beneficiária ativa por mês. descoberto = parte da franquia acima da
 *   geração do mês (0 a kwh). impacto = descoberto > 0.
 */
export function pontosDispersao(usina, ucs = [], geracaoMensal = null) {
    const ativas = (ucs || []).filter(ocupaFranquia);
    const ug = ativas.filter((uc) => uc.tipo_unidade === 'geradora');
    const benef = ordenarPorPrioridade(ativas.filter((uc) => uc.tipo_unidade !== 'geradora'));
    const ano = geracaoDoAno(geracaoMensal, usina?.geracao_estimada_kwh);

    const pontos = [];
    MESES.forEach((mes, i) => {
        const geracao = ano ? ano[mes] : null;
        let acumulado = ug.reduce((acc, uc) => acc + franquiaDoMes(uc, mes), 0);
        benef.forEach((uc, ordem) => {
            const kwh = franquiaDoMes(uc, mes);
            const base = acumulado;
            const topo = base + kwh;
            acumulado = topo;
            const descoberto = geracao === null ? 0 : Math.min(kwh, Math.max(0, topo - geracao));
            pontos.push({
                mes,
                x: i + 1,
                rotulo: ROTULOS_MES[i],
                ucId: uc.id,
                ordem,
                prioridade: Number(uc.prioridade) > 0 ? Number(uc.prioridade) : null,
                status: uc.status,
                numero: String(uc.numero_uc ?? ''),
                nome: uc.titular_conta || uc.nome || uc.apelido || '',
                kwh,
                base,
                topo,
                geracao,
                descoberto,
                impacto: descoberto > 0,
            });
        });
    });
    return pontos;
}

/**
 * UCs que ficam descobertas em algum mês, na ordem de prioridade do rateio
 * (da primeira para a última).
 * @returns {Array<{ ucId, ordem, prioridade, numero, nome, meses: string[],
 *   porMes: Object<string, number>, descobertoTotal: number }>}
 *   porMes: {'01': kWh descoberto, ...} só dos meses com overbook.
 */
export function ucsImpactadas(pontos = []) {
    const porUc = new Map();
    (pontos || []).filter((p) => p.impacto).forEach((p) => {
        const atual = porUc.get(p.ucId) || {
            ucId: p.ucId, ordem: p.ordem, prioridade: p.prioridade, numero: p.numero, nome: p.nome,
            meses: [], porMes: {}, descobertoTotal: 0,
        };
        atual.meses.push(p.rotulo);
        atual.porMes[p.mes] = numero(p.descoberto);
        atual.descobertoTotal += numero(p.descoberto);
        porUc.set(p.ucId, atual);
    });
    return [...porUc.values()].sort((a, b) => a.ordem - b.ordem);
}
