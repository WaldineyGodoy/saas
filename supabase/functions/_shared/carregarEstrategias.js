/**
 * Lê as usinas ativas e devolve a estratégia da UC saldo de cada uma. A mesma leitura
 * serve à tela Lista de Rateio e ao robô: os dois decidem sobre os mesmos dados.
 * Qualquer erro de leitura interrompe: decidir com dado faltando geraria lista errada.
 */
import { ucsOcupandoUsina } from './reservaUsina.js';
import { estrategiaSaldo, STATUS_LISTA_VALIDA, STATUS_USINA_COM_ESTRATEGIA } from './estrategiaSaldo.js';
import { carregarSaldos, saldosAtuais } from './saldoUc.js';

const CAMPOS_UC = 'id, numero_uc, titular_conta, tipo_unidade, status, franquia, prioridade, saldo_remanescente, saldo_anterior, data_desligamento, dia_leitura, historico_consumo, usina_id, usina_destino_id';

const ler = async (consulta) => {
    const { data, error } = await consulta;
    if (error) throw new Error(error.message);
    return data;
};

/** @returns {Promise<Array<{ usina: { id: string, name: string }, e: Object }>>} */
export async function carregarEstrategias(supabase, hoje = new Date(), opcoes = {}) {
    const usinas = await ler(supabase.from('usinas').select('id, name, status, geracao_estimada_kwh, rateio_type')
        .in('status', STATUS_USINA_COM_ESTRATEGIA).order('name')) || [];
    if (!usinas.length) return [];
    const ids = usinas.map((u) => u.id);
    const [vinculadas, emTT, listas] = await Promise.all([
        ler(supabase.from('consumer_units').select(CAMPOS_UC).in('usina_id', ids)),
        ler(supabase.from('consumer_units').select(CAMPOS_UC).in('usina_destino_id', ids).is('usina_id', null)),
        ler(supabase.from('rateio_lists').select('usina_id, protocolo, status, created_at, status_dates, ucs_snapshot, data_corte, liberada_em')
            .in('usina_id', ids).in('status', STATUS_LISTA_VALIDA)),
    ]);
    const benefIds = [...vinculadas, ...emTT].filter((u) => u.tipo_unidade !== 'geradora').map((u) => u.id);
    const desde = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth() - 4, 1)).toISOString().slice(0, 10);
    const [saldosPorUc, geracoes] = await Promise.all([
        carregarSaldos(supabase, benefIds, desde),
        Promise.all(ids.map((id) => ler(supabase.rpc('fn_geracao_estimada_mensal', { p_usina: id })))),
    ]);
    const saldos = saldosAtuais(saldosPorUc);

    return usinas.map((u, k) => ({
        usina: { id: u.id, name: u.name },
        e: estrategiaSaldo({
            usina: u, geracaoMensal: geracoes[k], saldos, hoje, ...opcoes,
            ucs: ucsOcupandoUsina(vinculadas.filter((uc) => uc.usina_id === u.id), emTT.filter((uc) => uc.usina_destino_id === u.id)),
            listas: listas.filter((l) => l.usina_id === u.id),
        }),
    }));
}
