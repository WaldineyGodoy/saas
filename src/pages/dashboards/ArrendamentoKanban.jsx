import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../../lib/supabase';
import { useUI } from '../../contexts/UIContext';
import { dinheiro, competenciaLegivel } from '../../lib/rateioArrendamento';
import { CONTA_ROTULO } from '../../lib/situacaoBoleto';
import { COLUNAS, montarKanban } from '../../lib/kanbanArrendamento';
import AcoesBoleto from '../../components/AcoesBoleto';
import RepasseAcoes from '../../components/RepasseAcoes';
import { Plus, RefreshCw } from 'lucide-react';

/**
 * Kanban das parcelas de arrendamento por situação de pagamento.
 *
 * Sem arrastar: a coluna é consequência do dinheiro, não escolha de quem olha.
 * Mudar de coluna passa pelos mesmos botões da lista, que registram no razão.
 */

const BENEF = 'beneficiario:leased_area_beneficiaries(id, nome, tipo, forma_pagamento, pix_key, pix_key_type, leased_area_id)';
const dia = (d) => new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR');

export default function ArrendamentoKanban({ aoCadastrar }) {
    const { showAlert } = useUI();
    const [dados, setDados] = useState(null);

    const buscar = useCallback(async () => {
        const rs = await Promise.all([
            supabase.from('leased_areas').select('id, nome, valor_aluguel').order('nome'),
            supabase.from('arrendamento_boletos').select(`*, repasse:arrendamento_pagamentos(id, status, pago_via, pago_em, origem, observacoes, encargos), ${BENEF}`),
            supabase.from('arrendamento_pagamentos').select(`*, ${BENEF}, usina:usinas(id, name)`),
            supabase.from('usinas').select('id, name, status, leased_area_id').not('leased_area_id', 'is', null)
        ]);
        const erro = rs.find(r => r.error)?.error;
        if (erro) { showAlert('Erro ao carregar o kanban: ' + erro.message, 'error'); return null; }
        const [areas, boletos, repasses, usinas] = rs.map(r => r.data || []);
        return { areas, boletos, repasses, usinas };
    }, [showAlert]);

    // Falha mantém o que já estava na tela; o alerta diz o que houve.
    const carregar = () => buscar().then(d => { if (d) setDados(d); });
    useEffect(() => { buscar().then(d => { if (d) setDados(d); }); }, [buscar]);

    const colunas = useMemo(() => dados && montarKanban(dados), [dados]);
    if (!colunas) return <p style={{ color: '#94a3b8' }}>Carregando…</p>;

    return (
        <div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.8rem' }}>
                <button type="button" onClick={carregar} style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.55rem 0.9rem', border: '1px solid #e2e8f0', borderRadius: '10px', background: 'white', color: '#475569', fontWeight: 600, cursor: 'pointer' }}>
                    <RefreshCw size={15} /> Atualizar
                </button>
            </div>
            <div style={{ display: 'flex', gap: '0.9rem', overflowX: 'auto', alignItems: 'flex-start', paddingBottom: '0.8rem' }}>
                {COLUNAS.map(c => {
                    const itens = colunas[c.id];
                    const total = itens.reduce((s, i) => s + i.valor, 0);
                    return (
                        <section key={c.id} aria-label={c.rotulo} style={{ flex: '1 0 265px', maxWidth: '340px', background: '#f1f5f9', borderRadius: '14px', padding: '0.8rem', boxSizing: 'border-box' }}>
                            <header style={{ marginBottom: '0.7rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: '0.88rem', color: c.cor }}>
                                    <span>{c.rotulo}</span><span>{itens.length}</span>
                                </div>
                                <div style={{ fontSize: '0.76rem', color: '#64748b' }}>
                                    {dinheiro(total)}{c.id === 'sem_parcelamento' ? ' por mês' : ''}
                                </div>
                            </header>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', maxHeight: '68vh', overflowY: 'auto' }}>
                                {itens.length === 0 && <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748b' }}>Nenhum.</p>}
                                {itens.map(i => <Cartao key={i.id} item={i} aoConcluir={carregar} aoCadastrar={aoCadastrar} />)}
                            </div>
                        </section>
                    );
                })}
            </div>
        </div>
    );
}

function Cartao({ item: i, aoConcluir, aoCadastrar }) {
    const d = i.dado;
    const repasse = i.tipo === 'boleto' ? d.repasse : d;
    return (
        <article style={{ background: 'white', borderRadius: '10px', padding: '0.8rem', border: '1px solid #e2e8f0', fontSize: '0.8rem', color: '#475569' }}>
            <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '0.86rem' }}>{i.area || 'Área removida'}</div>
            {i.tipo === 'area' ? (
                <>
                    <div>{i.usina || 'Sem usina vinculada'} · {dinheiro(i.valor)} por mês</div>
                    <button type="button" onClick={() => aoCadastrar?.(i.area)} style={{ marginTop: '0.6rem', display: 'flex', alignItems: 'center', gap: '0.35rem', padding: '0.45rem 0.8rem', border: '1px solid #bfdbfe', borderRadius: '8px', background: 'white', color: '#2563eb', fontWeight: 600, fontSize: '0.78rem', cursor: 'pointer' }}>
                        <Plus size={13} /> Abrir área e cadastrar
                    </button>
                </>
            ) : (
                <>
                    <div>{d.beneficiario?.nome || 'Beneficiário removido'}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', margin: '0.35rem 0', color: '#1e293b' }}>
                        <strong>{i.vencimento ? `Vence ${dia(i.vencimento)}` : 'Sem vencimento'}</strong><strong>{dinheiro(i.valor)}</strong>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: '#64748b' }}>
                        Aluguel de {competenciaLegivel(d.competencia)}
                        {i.coluna === 'pago' && repasse?.pago_em ? ` · pago em ${dia(repasse.pago_em)}, ${CONTA_ROTULO[repasse.pago_via || 'asaas']}` : ''}
                        {i.coluna === 'pago' && Number(repasse?.encargos) ? `, mais ${dinheiro(repasse.encargos)} de juros e multa` : ''}
                    </div>
                    {repasse?.status === 'falhou' && repasse.observacoes && (
                        <div style={{ marginTop: '0.35rem', fontSize: '0.75rem', color: '#b91c1c' }}>Última tentativa: {repasse.observacoes}</div>
                    )}
                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
                        {i.tipo === 'boleto'
                            ? <AcoesBoleto boleto={d} nome={d.beneficiario?.nome} aoConcluir={aoConcluir} />
                            : <RepasseAcoes linha={d} beneficiario={d.beneficiario} usinaNome={d.usina?.name} aoConcluir={aoConcluir} />}
                    </div>
                </>
            )}
        </article>
    );
}
