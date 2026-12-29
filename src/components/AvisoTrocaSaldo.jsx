import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { carregarGeracaoMensal } from '../lib/capacidade';
import { ucsOcupandoUsina } from '../lib/reservaUsina';
import { planoSaldo, trocasAFazer, STATUS_USINA_COM_PLANO } from '../lib/planoSaldoRateio';

// Aviso da tela Lista de Rateio: trocas de UC saldo que o plano de cada usina
// (src/lib/planoSaldoRateio.js, o mesmo da aba Técnico do modal da usina) pede
// para os próximos 45 dias. Fase 1: só avisa; a troca é feita na UC.

const JANELA_DIAS = 45;
const CAMPOS_UC = 'id, numero_uc, titular_conta, tipo_unidade, status, franquia, prioridade, saldo_remanescente, dia_leitura, historico_consumo, usina_id, usina_destino_id';

const data = (d) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const nomeUc = (u) => (u ? `UC ${u.numero}${u.prioridade ? ` (prior. ${u.prioridade})` : ''}` : '');

async function carregarAvisos(hoje) {
    const { data: usinas } = await supabase.from('usinas').select('id, name, status, geracao_estimada_kwh, rateio_type')
        .in('status', STATUS_USINA_COM_PLANO);
    const alvo = (usinas || []).filter((u) => (u.rateio_type || 'prioridade') === 'prioridade' && Number(u.geracao_estimada_kwh) > 0);
    if (!alvo.length) return [];
    const ids = alvo.map((u) => u.id);

    const desde = new Date(hoje.getFullYear(), hoje.getMonth() - 4, 1).toISOString().slice(0, 10);
    const [vinc, emTT, listas] = await Promise.all([
        supabase.from('consumer_units').select(CAMPOS_UC).in('usina_id', ids),
        supabase.from('consumer_units').select(CAMPOS_UC).in('usina_destino_id', ids).is('usina_id', null),
        supabase.from('rateio_lists').select('usina_id, protocolo').in('usina_id', ids).eq('status', 'processando'),
    ]);
    const todas = [...(vinc.data || []), ...(emTT.data || [])];
    const ucIds = todas.filter((u) => u.tipo_unidade !== 'geradora').map((u) => u.id);
    const { data: creditos } = ucIds.length
        ? await supabase.from('invoices').select('uc_id, mes_referencia, saldo_kwh')
            .in('uc_id', ucIds).not('saldo_kwh', 'is', null).gte('mes_referencia', desde)
            .order('mes_referencia', { ascending: false })
        : { data: [] };
    const saldos = {};
    (creditos || []).forEach((r) => { if (!(r.uc_id in saldos)) saldos[r.uc_id] = Number(r.saldo_kwh) || 0; });

    const geracoes = await Promise.all(alvo.map((u) => carregarGeracaoMensal(supabase, u.id)));
    const avisos = [];
    alvo.forEach((u, k) => {
        const ucs = ucsOcupandoUsina(
            (vinc.data || []).filter((uc) => uc.usina_id === u.id),
            (emTT.data || []).filter((uc) => uc.usina_destino_id === u.id),
        );
        const plano = planoSaldo({ usina: u, ucs, geracaoMensal: geracoes[k], saldos, hoje });
        const lista = (listas.data || []).find((l) => l.usina_id === u.id) || null;
        trocasAFazer(plano, hoje, JANELA_DIAS).forEach((e) => avisos.push({ usina: u.name, evento: e, lista }));
    });
    return avisos.sort((a, b) => a.evento.envioAte - b.evento.envioAte);
}

export default function AvisoTrocaSaldo({ atualizar = 0 }) {
    const [avisos, setAvisos] = useState([]);
    useEffect(() => {
        let vivo = true;
        carregarAvisos(new Date())
            .then((r) => { if (vivo) setAvisos(r); })
            .catch((e) => console.error('Plano da UC saldo:', e));
        return () => { vivo = false; };
    }, [atualizar]);

    if (!avisos.length) return null;
    return (
        <section aria-label="Trocas de UC saldo" style={{ marginBottom: '1.25rem', padding: '0.85rem 1rem', borderRadius: '12px', background: '#fffbeb', border: '1px solid #fde68a', color: '#78350f', fontSize: '0.82rem', lineHeight: 1.5 }}>
            <div style={{ fontWeight: 800, color: '#713f12', marginBottom: '0.35rem' }}>
                Troca de UC saldo para evitar overbook ({avisos.length})
            </div>
            {avisos.map(({ usina, evento: e, lista }) => (
                <div key={`${usina}-${e.ano}-${e.mes}`} style={{ padding: '0.3rem 0', borderTop: '1px solid #fde68a' }}>
                    <b>{usina}</b>: até <b>{data(e.envioAte)}</b>, marque a <b>{nomeUc(e.uc)}</b> como saldo remanescente
                    {e.ucAnterior ? <> no lugar da {nomeUc(e.ucAnterior)}</> : ''}, gere o card em "Processar lista agora" no modal da usina e envie a lista.
                    {' '}A sobra de {e.rotulo}/{String(e.ano).slice(2)} (+{Math.round(e.sobra).toLocaleString('pt-BR')} kWh) passa a cobrir {Math.round(e.cobre).toLocaleString('pt-BR')} kWh descobertos.
                    {lista && <span style={{ color: '#b91c1c' }}> Antes, a lista em processamento{lista.protocolo ? ` (protocolo ${lista.protocolo})` : ''} precisa concluir.</span>}
                </div>
            ))}
            <div style={{ marginTop: '0.35rem', fontSize: '0.75rem', color: '#92400e' }}>
                O plano completo de cada usina fica na aba Técnico do modal da usina, embaixo do gráfico de capacidade.
            </div>
        </section>
    );
}
