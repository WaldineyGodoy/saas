import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useUI } from '../contexts/UIContext';
import { dinheiro, competenciaLegivel } from '../lib/rateioArrendamento';
import { situacaoBoleto, ordenarBoletos, CONTA_ROTULO } from '../lib/situacaoBoleto';
import AcoesBoleto from './AcoesBoleto';
import { FileText, Trash2, AlertTriangle, ClipboardPaste } from 'lucide-react';

/**
 * Fila de boletos de um beneficiário.
 *
 * A imobiliária manda os 12 boletos do ano de uma vez, em janeiro, e a
 * competência de agosto só é reconhecida em setembro. Por isso o boleto tem
 * vida própria: ele CHEGA ANTES do pagamento existir. Guardá-los aqui troca
 * 12 digitações ao longo do ano por uma colagem só, e 12 chances de colar o
 * boleto do mês errado por zero.
 *
 * Valor e vencimento não se digitam: a linha digitável já os carrega, e o
 * banco os extrai ao salvar. Linha que ele não souber ler é recusada agora,
 * não no dia de pagar.
 */

const campo = { width: '100%', padding: '0.6rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.85rem', outline: 'none', boxSizing: 'border-box' };
const rotulo = { display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#475569', marginBottom: '0.35rem' };

const dia = (d) => new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR');

// Colunas fixas: cada dado e cada ação cai sempre na mesma vertical, tenha a
// linha botão ou não. Mede o próprio espaço, porque o modal é que limita.
const CSS = `
.boletos { container-type: inline-size; }
.boletos-tabela { background: white; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
.boletos-linha { display: grid; grid-template-columns: 5.4rem 4.8rem 5.4rem minmax(6.5rem, 1fr) 9.6rem 7.8rem 2rem; column-gap: 0.9rem; row-gap: 0.6rem;
    min-height: 2.1rem; align-items: center; padding: 0.6rem 1rem; font-size: 0.84rem; color: #334155; font-variant-numeric: tabular-nums; }
.boletos-linha + .boletos-linha { border-top: 1px solid #eef2f6; }
.boletos-cabeca { background: #f8fafc; color: #64748b; font-size: 0.75rem; font-weight: 600; padding-block: 0.5rem; }
.boletos-valor { text-align: right; }
.boletos-pago { grid-column: 4 / 6; }
.boletos .acao-pagar { grid-column: 5; grid-row: 1; }
.boletos .acao-status { grid-column: 6; grid-row: 1; }
.boletos .acao-remover { grid-column: 7; grid-row: 1; }
.boletos .acao-painel, .boletos-erro { grid-column: 1 / -1; }
.boletos button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
@container (max-width: 51rem) {
    .boletos-cabeca { display: none; }
    .boletos-linha { grid-template-columns: 1fr 1fr 2rem; }
    .boletos .boletos-situacao { text-align: right; grid-column: 2 / -1; grid-row: 1; }
    .boletos-aluguel::before { content: 'Aluguel de '; }
    .boletos-valor { grid-column: 2 / -1; }
    .boletos .acao-pagar { grid-column: 1; grid-row: 3; }
    .boletos .acao-status { grid-column: 2; grid-row: 3; }
    .boletos .acao-remover { grid-column: 3; grid-row: 3; }
}`;

/** A competência é o mês anterior ao vencimento, igual ao reconhecimento. */
const competenciaDoVencimento = (venc) => {
    if (!venc) return '';
    const d = new Date(venc + 'T12:00:00');
    d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};

export default function BoletosDoBeneficiario({ beneficiario, aoMudar, repasses }) {
    const { showAlert, showConfirm } = useUI();
    const [lista, setLista] = useState([]);
    const [colagem, setColagem] = useState('');
    const [previa, setPrevia] = useState(null);
    const [ocupado, setOcupado] = useState(false);

    const carregar = useCallback(async () => {
        if (!beneficiario?.id) { setLista([]); return; }
        const { data, error } = await supabase
            .from('arrendamento_boletos')
            .select('*, repasse:arrendamento_pagamentos(id, status, pago_via, pago_em, origem, observacoes, encargos)')
            .eq('beneficiary_id', beneficiario.id)
            .order('competencia');
        if (error) { console.error('Erro ao carregar boletos:', error); return; }
        setLista(data || []);
    }, [beneficiario?.id]);

    // `repasses` muda quando algo é pago fora desta lista.
    useEffect(() => { carregar(); }, [carregar, repasses]);

    // Repasse pago por boleto colado direto nele não tem linha na fila; entra
    // aqui para o histórico não ficar repartido em dois blocos.
    const naFila = new Set(lista.map(b => b.arrendamento_pagamento_id));
    const todos = ordenarBoletos([
        ...lista,
        ...(repasses || [])
            .filter(r => r.beneficiary_id === beneficiario?.id && r.forma_pagamento === 'boleto' && !naFila.has(r.id))
            .map(r => ({ ...r, arrendamento_pagamento_id: r.id, repasse: r }))
    ]);

    /**
     * Lê cada linha colada e monta a prévia. A conferência é do banco, pela
     * mesma função que valida no pagamento: duas implementações do mesmo
     * formato divergiriam com o tempo.
     */
    const conferir = async () => {
        const linhas = colagem.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
        if (!linhas.length) {
            showAlert('Cole as linhas digitáveis, uma por linha.', 'warning');
            return;
        }

        setOcupado(true);
        try {
            const lidas = [];
            for (const linha of linhas) {
                const { data: v, error } = await supabase.rpc('fn_validar_linha_digitavel', {
                    p_linha: linha, p_valor: null, p_vencimento: null
                });
                if (error) throw error;
                const legivel = v?.formato && v.formato !== 'desconhecido';
                lidas.push({
                    linha,
                    legivel,
                    valor: v?.valor_boleto ?? null,
                    vencimento: v?.vencimento_boleto ?? null,
                    competencia: competenciaDoVencimento(v?.vencimento_boleto),
                    erro: legivel ? null : (v?.divergencias || []).join(' ')
                });
            }
            setPrevia(lidas);
        } catch (e) {
            showAlert('Erro ao conferir os boletos: ' + e.message, 'error');
        } finally {
            setOcupado(false);
        }
    };

    const salvar = async () => {
        const bons = (previa || []).filter(p => p.legivel && p.competencia);
        if (!bons.length) {
            showAlert('Nenhum boleto legível com competência definida.', 'warning');
            return;
        }

        setOcupado(true);
        const falhas = [];
        for (const b of bons) {
            const { error } = await supabase.from('arrendamento_boletos').insert({
                beneficiary_id: beneficiario.id,
                competencia: b.competencia,
                linha_digitavel: b.linha
            });
            if (error) {
                // 23505 = já existe boleto deste beneficiário nesta competência.
                const motivo = error.code === '23505' ? 'já existe um boleto guardado para este mês' : error.message;
                const venc = b.vencimento ? `vence ${new Date(b.vencimento + 'T12:00:00').toLocaleDateString('pt-BR')}, ` : '';
                falhas.push(`Boleto (${venc}aluguel de ${competenciaLegivel(b.competencia)}): ${motivo}.`);
            }
        }
        setOcupado(false);

        if (falhas.length) {
            showAlert(`${bons.length - falhas.length} guardado(s). Não entraram:\n\n` + falhas.join('\n'), 'warning');
        } else {
            showAlert(`${bons.length} boleto(s) guardado(s).`, 'success');
        }
        setColagem('');
        setPrevia(null);
        carregar();
        aoMudar?.();
    };

    const mudou = () => { carregar(); aoMudar?.(); };

    const excluir = async (b) => {
        if (b.arrendamento_pagamento_id) {
            showAlert('Este boleto já está preso a um repasse. Não dá para removê-lo.', 'warning');
            return;
        }
        const ok = await showConfirm(`Remover o boleto que vence em ${dia(b.vencimento)}?`, 'Remover boleto');
        if (!ok) return;
        const { error } = await supabase.from('arrendamento_boletos').delete().eq('id', b.id);
        if (error) { showAlert('Erro ao remover: ' + error.message, 'error'); return; }
        carregar();
        aoMudar?.();
    };

    const setCompetencia = (i, valor) => setPrevia(prev => prev.map((p, j) => j === i ? { ...p, competencia: valor } : p));

    return (
        <div className="boletos" style={{ borderTop: '1px solid #e2e8f0', paddingTop: '1.1rem' }}>
            <style>{CSS}</style>
            <h5 style={{ margin: '0 0 0.7rem 0', display: 'flex', alignItems: 'center', gap: '0.45rem', color: '#1e293b', fontSize: '0.92rem' }}>
                <FileText size={16} color="#3b82f6" /> Boletos de {beneficiario?.nome || 'beneficiário'}
            </h5>

            {todos.length > 0 && (
                <div className="boletos-tabela" role="table" aria-label="Boletos por vencimento" style={{ marginBottom: '1.4rem' }}>
                    <div className="boletos-linha boletos-cabeca" role="row">
                        <span role="columnheader">Vencimento</span>
                        <span role="columnheader">Aluguel de</span>
                        <span role="columnheader" className="boletos-valor">Valor</span>
                        <span role="columnheader">Situação</span>
                    </div>
                    {todos.map(b => {
                        const sit = situacaoBoleto({ status: b.repasse?.status, vencimento: b.vencimento });
                        return (
                            <div key={b.id} className="boletos-linha" role="row">
                                <strong role="cell" style={{ color: '#1e293b' }}>{b.vencimento ? dia(b.vencimento) : 'Sem data'}</strong>
                                <span role="cell" className="boletos-aluguel">{competenciaLegivel(b.competencia)}</span>
                                <span role="cell" className="boletos-valor">{dinheiro(b.valor)}</span>
                                <span role="cell" className={`boletos-situacao${sit.id === 'pago' ? ' boletos-pago' : ''}`}>
                                    <span style={{ display: 'inline-block', padding: '0.15rem 0.6rem', borderRadius: '999px', background: sit.fundo, color: sit.cor, fontSize: '0.74rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                        {sit.rotulo}
                                    </span>
                                    {sit.id === 'pago' && b.repasse?.pago_em && (
                                        <span style={{ marginLeft: '0.5rem', fontSize: '0.76rem', color: '#64748b' }}>
                                            em {dia(b.repasse.pago_em)}, {CONTA_ROTULO[b.repasse.pago_via || 'asaas']}
                                            {Number(b.repasse.encargos) ? `, mais ${dinheiro(b.repasse.encargos)} de juros e multa` : ''}
                                        </span>
                                    )}
                                </span>
                                <AcoesBoleto boleto={b} nome={beneficiario.nome} aoConcluir={mudou} />
                                {!b.arrendamento_pagamento_id && (
                                    <button type="button" className="acao-remover" onClick={() => excluir(b)} title="Remover boleto" aria-label={`Remover boleto que vence em ${dia(b.vencimento)}`} style={{ display: 'grid', placeItems: 'center', width: '2rem', height: '2rem', padding: 0, border: 'none', borderRadius: '6px', background: 'none', color: '#b91c1c', cursor: 'pointer' }}>
                                        <Trash2 size={15} />
                                    </button>
                                )}
                                {b.repasse?.status === 'falhou' && b.repasse.observacoes && (
                                    <span className="boletos-erro" style={{ fontSize: '0.76rem', color: '#b91c1c' }}>Última tentativa: {b.repasse.observacoes}</span>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {!previa ? (
                <>
                    <label style={rotulo}>Adicionar boletos</label>
                    <p style={{ margin: '0 0 0.5rem 0', fontSize: '0.78rem', color: '#64748b', lineHeight: 1.45, maxWidth: '70ch' }}>
                        Cole as linhas digitáveis, uma por linha. Pode ser o ano inteiro de uma vez. O vencimento e o valor
                        são lidos do próprio boleto, e o mês do aluguel você ajusta antes de guardar.
                    </p>
                    <textarea
                        aria-label="Linhas digitáveis, uma por linha"
                        style={{ ...campo, minHeight: '90px', resize: 'vertical', fontFamily: 'monospace', fontSize: '0.78rem' }}
                        value={colagem}
                        onChange={e => setColagem(e.target.value)}
                        placeholder={'00190.00009 03123.456780 12345.678901 2 12340000060000\n00190.00009 03123.456780 12345.678901 2 12640000060000'}
                    />
                    <button
                        type="button"
                        disabled={ocupado}
                        onClick={conferir}
                        style={{ marginTop: '0.6rem', display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.5rem 1rem', border: '1px solid #bfdbfe', borderRadius: '10px', background: 'white', color: '#3b82f6', fontWeight: 600, cursor: ocupado ? 'not-allowed' : 'pointer', fontSize: '0.83rem' }}
                    >
                        <ClipboardPaste size={15} /> {ocupado ? 'Conferindo…' : 'Conferir boletos'}
                    </button>
                </>
            ) : (
                <>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginBottom: '0.8rem' }}>
                        {previa.map((p, i) => (
                            <div key={i} style={{ padding: '0.6rem 0.7rem', background: p.legivel ? 'white' : '#fef2f2', border: `1px solid ${p.legivel ? '#f1f5f9' : '#fecaca'}`, borderRadius: '8px' }}>
                                {p.legivel ? (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                                        <input
                                            type="month"
                                            style={{ ...campo, width: '150px' }}
                                            value={p.competencia ? p.competencia.slice(0, 7) : ''}
                                            onChange={e => setCompetencia(i, e.target.value ? `${e.target.value}-01` : '')}
                                        />
                                        <span style={{ fontSize: '0.82rem', color: '#334155' }}>
                                            {dinheiro(p.valor)}
                                            {p.vencimento ? ` · vence ${new Date(p.vencimento + 'T12:00:00').toLocaleDateString('pt-BR')}` : ''}
                                        </span>
                                    </div>
                                ) : (
                                    <span style={{ fontSize: '0.8rem', color: '#b91c1c', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                        <AlertTriangle size={14} /> {p.erro || 'linha não reconhecida'}
                                    </span>
                                )}
                            </div>
                        ))}
                    </div>
                    <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <button type="button" onClick={() => setPrevia(null)} style={{ padding: '0.5rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', background: 'white', color: '#64748b', fontWeight: 600, cursor: 'pointer', fontSize: '0.83rem' }}>
                            Voltar
                        </button>
                        <button type="button" disabled={ocupado} onClick={salvar} style={{ padding: '0.5rem 1rem', border: 'none', borderRadius: '10px', background: ocupado ? '#94a3b8' : '#16a34a', color: 'white', fontWeight: 700, cursor: ocupado ? 'not-allowed' : 'pointer', fontSize: '0.83rem' }}>
                            {ocupado ? 'Salvando…' : `Guardar ${previa.filter(p => p.legivel && p.competencia).length} boleto(s)`}
                        </button>
                    </div>
                </>
            )}
        </div>
    );
}
