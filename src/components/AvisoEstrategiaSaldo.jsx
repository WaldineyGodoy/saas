import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { carregarGeracaoMensal } from '../lib/capacidade';
import { ucsOcupandoUsina } from '../lib/reservaUsina';
import { estrategiaSaldo, pedeAcao, STATUS_LISTA_VALIDA, STATUS_USINA_COM_ESTRATEGIA } from '../lib/estrategiaSaldo';
import { carregarSaldos, saldosAtuais } from '../lib/saldoUc';

// Aviso da tela Lista de Rateio: usinas em que a estratégia da UC saldo
// (src/lib/estrategiaSaldo.js, a mesma da aba Técnico do modal da usina) pede uma lista
// nova nos próximos 45 dias. Só avisa.

const JANELA_DIAS = 45;
const CAMPOS_UC = 'id, numero_uc, titular_conta, tipo_unidade, status, franquia, prioridade, saldo_remanescente, dia_leitura, historico_consumo, usina_id, usina_destino_id';

const data = (d) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const num = (v) => Math.round(v).toLocaleString('pt-BR');

async function carregarAvisos(hoje) {
    const { data: usinas } = await supabase.from('usinas').select('id, name, status, geracao_estimada_kwh, rateio_type')
        .in('status', STATUS_USINA_COM_ESTRATEGIA);
    const alvo = (usinas || []).filter((u) => (u.rateio_type || 'prioridade') === 'prioridade' && Number(u.geracao_estimada_kwh) > 0);
    if (!alvo.length) return [];
    const ids = alvo.map((u) => u.id);

    const desde = new Date(hoje.getFullYear(), hoje.getMonth() - 4, 1).toISOString().slice(0, 10);
    const [vinc, emTT, listas] = await Promise.all([
        supabase.from('consumer_units').select(CAMPOS_UC).in('usina_id', ids),
        supabase.from('consumer_units').select(CAMPOS_UC).in('usina_destino_id', ids).is('usina_id', null),
        supabase.from('rateio_lists').select('usina_id, protocolo, status, created_at, status_dates, ucs_snapshot')
            .in('usina_id', ids).in('status', STATUS_LISTA_VALIDA),
    ]);
    const benefIds = [...(vinc.data || []), ...(emTT.data || [])].filter((u) => u.tipo_unidade !== 'geradora').map((u) => u.id);
    const saldos = saldosAtuais(await carregarSaldos(supabase, benefIds, desde));
    const geracoes = await Promise.all(alvo.map((u) => carregarGeracaoMensal(supabase, u.id)));

    return alvo.map((u, k) => ({
        usina: u.name,
        e: estrategiaSaldo({
            usina: u,
            ucs: ucsOcupandoUsina(
                (vinc.data || []).filter((uc) => uc.usina_id === u.id),
                (emTT.data || []).filter((uc) => uc.usina_destino_id === u.id),
            ),
            geracaoMensal: geracoes[k], saldos, hoje,
            listas: (listas.data || []).filter((l) => l.usina_id === u.id),
        }),
    })).filter(({ e }) => pedeAcao(e, hoje, JANELA_DIAS)).sort((a, b) => a.e.envioAte - b.e.envioAte);
}

export default function AvisoEstrategiaSaldo({ atualizar = 0 }) {
    const [avisos, setAvisos] = useState([]);
    useEffect(() => {
        let vivo = true;
        carregarAvisos(new Date())
            .then((r) => { if (vivo) setAvisos(r); })
            .catch((err) => console.error('Estratégia da UC saldo:', err));
        return () => { vivo = false; };
    }, [atualizar]);

    if (!avisos.length) return null;
    return (
        <section aria-label="Listas para evitar overbook" style={{ marginBottom: '1.25rem', padding: '0.9rem 1.1rem', borderRadius: '12px', background: '#fffbeb', border: '1px solid #fde68a', color: '#78350f', fontSize: '0.85rem', lineHeight: 1.5 }}>
            <strong style={{ color: '#713f12' }}>Lista nova para evitar overbook</strong>
            {avisos.map(({ usina, e }) => (
                <p key={usina} style={{ margin: '0.45rem 0 0' }}>
                    <b>{usina}</b>: envie até <b>{data(e.envioAte)}</b> a lista com a <b>UC {e.ucSaldo.numero}</b> como UC saldo, no fim da fila.
                    {' '}A energia sem compensar cai de {num(e.hojeAno)} para {num(e.ano1)} kWh em 12 meses.
                    {e.listaAnterior && <> Antes, a lista em processamento{e.listaAnterior.protocolo ? ` (protocolo ${e.listaAnterior.protocolo})` : ''} precisa concluir.</>}
                </p>
            ))}
            <p style={{ margin: '0.55rem 0 0', fontSize: '0.8rem', color: '#92400e' }}>Os passos estão na aba Técnico de cada usina, embaixo do gráfico de capacidade.</p>
        </section>
    );
}
