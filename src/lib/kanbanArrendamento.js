import { situacaoBoleto } from './situacaoBoleto';

export const COLUNAS = [
    { id: 'sem_parcelamento', rotulo: 'Sem Parcelamento', cor: '#64748b' },
    { id: 'a_vencer', rotulo: 'A vencer', cor: '#1d4ed8' },
    { id: 'atrasado', rotulo: 'Atrasado', cor: '#b91c1c' },
    { id: 'enviado', rotulo: 'Enviado ao Asaas', cor: '#6d28d9' },
    { id: 'pago', rotulo: 'Pago', cor: '#166534' }
];

/**
 * Distribui as parcelas de arrendamento nas colunas do kanban.
 *
 * Parcela é o boleto guardado ou o repasse reconhecido. Os dois juntos são uma
 * só: o repasse que já tem boleto não vira segundo cartão.
 *
 * "Sem Parcelamento" é da área, não da parcela: não há nada em aberto nem de
 * onde a próxima venha. Usina em operação que já teve repasse fica de fora,
 * porque o fechamento do mês gera a parcela seguinte.
 */
export function montarKanban({ areas = [], boletos = [], repasses = [], usinas = [] }, hoje) {
    const colunas = Object.fromEntries(COLUNAS.map(c => [c.id, []]));
    const comBoleto = new Set(boletos.map(b => b.repasse?.id).filter(Boolean));

    const parcelas = [
        ...boletos.map(b => ({ tipo: 'boleto', dado: b, status: b.repasse?.status })),
        ...repasses.filter(r => !comBoleto.has(r.id)).map(r => ({ tipo: 'repasse', dado: r, status: r.status }))
    ].map(p => ({
        ...p,
        id: `${p.tipo}-${p.dado.id}`,
        areaId: p.dado.beneficiario?.leased_area_id,
        valor: Number(p.dado.valor || 0),
        vencimento: p.dado.vencimento,
        coluna: situacaoBoleto({ status: p.status, vencimento: p.dado.vencimento }, hoje).id
    }));

    const nomeArea = Object.fromEntries(areas.map(a => [a.id, a.nome]));
    for (const p of parcelas) colunas[p.coluna].push({ ...p, area: nomeArea[p.areaId] });

    for (const a of areas) {
        const minhas = parcelas.filter(p => p.areaId === a.id);
        const daArea = usinas.filter(u => u.leased_area_id === a.id);
        const pelaOperacao = minhas.length > 0 && daArea.some(u => ['gerando', 'manutencao'].includes(u.status));
        if (minhas.some(p => p.coluna !== 'pago') || pelaOperacao) continue;
        colunas.sem_parcelamento.push({
            id: `area-${a.id}`, tipo: 'area', area: a.nome, areaId: a.id,
            valor: Number(a.valor_aluguel || 0), usina: daArea.map(u => u.name).join(', ')
        });
    }

    const porVencimento = (x, y) => String(x.vencimento).localeCompare(String(y.vencimento));
    colunas.a_vencer.sort(porVencimento);
    colunas.atrasado.sort(porVencimento);
    colunas.enviado.sort(porVencimento);
    colunas.pago.sort((x, y) => porVencimento(y, x));
    return colunas;
}
