import { ocupaFranquia } from './capacidade.js';

/**
 * Reserva da usina: franquia de UC que já ocupa a usina mas ainda não compensa.
 *
 * - Em troca de titularidade (TT): a UC sai da usina (usina_id nulo) e só volta
 *   na conclusão; o destino fica em usina_destino_id. Sem contá-la, a vaga seria
 *   oferecida duas vezes.
 * - Aguardando Conexão / Lista de Rateio: UC já vinculada que ainda vai entrar.
 *
 * A UG não reserva (o consumo dela é autoconsumo) e UC que libera a franquia
 * (desconectada, cancelada, desligada por TT) também não.
 */

/** Status da UC vinculada que ainda vai entrar no rateio (Aguardando Conexão, Lista de Rateio). */
export const STATUS_A_ENTRAR = ['em_ativacao', 'aguardando_conexao'];

export const emTrocaDeTitularidade = (uc) => !uc?.usina_id && !!uc?.usina_destino_id;

/** Usina que a franquia da UC ocupa: a vinculada ou, em TT, a de destino. */
export const usinaOcupada = (uc) => uc?.usina_id || uc?.usina_destino_id || null;

const numero = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

export const reservaVazia = () => ({ tt: { qtd: 0, kwh: 0 }, rateio: { qtd: 0, kwh: 0 }, total: 0 });

/** 'tt' | 'rateio' | null */
export function tipoReserva(uc) {
    if (uc?.tipo_unidade === 'geradora' || !ocupaFranquia(uc)) return null;
    if (emTrocaDeTitularidade(uc)) return 'tt';
    if (STATUS_A_ENTRAR.includes(uc?.status)) return 'rateio';
    return null;
}

/** Soma a reserva de uma lista de UCs (todas da mesma usina). */
export function resumoReserva(ucs = []) {
    const r = reservaVazia();
    for (const uc of ucs || []) {
        const tipo = tipoReserva(uc);
        if (!tipo) continue;
        r[tipo].qtd += 1;
        r[tipo].kwh += numero(uc.franquia);
        r.total += numero(uc.franquia);
    }
    return r;
}

/**
 * UCs que ocupam a usina: as vinculadas mais as em TT com ela como destino
 * (sem repetir; uma UC em TT que já voltou a ter usina_id fica só como vinculada).
 */
export function ucsOcupandoUsina(vinculadas = [], destinoTT = []) {
    const ids = new Set((vinculadas || []).map((u) => u?.id));
    return [...(vinculadas || []), ...(destinoTT || []).filter((u) => emTrocaDeTitularidade(u) && !ids.has(u?.id))];
}

/** Texto curto da reserva, ou '' quando não há. */
export function textoReserva(r) {
    if (!r?.total) return '';
    const kwh = (v) => `${Math.round(v).toLocaleString('pt-BR')} kWh`;
    const partes = [
        r.tt.qtd > 0 && `${r.tt.qtd} em TT (${kwh(r.tt.kwh)})`,
        r.rateio.qtd > 0 && `${r.rateio.qtd} aguardando conexão/rateio (${kwh(r.rateio.kwh)})`,
    ].filter(Boolean).join(' · ');
    return `Reservado: ${kwh(r.total)} — ${partes}`;
}
