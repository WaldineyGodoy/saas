import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useUI } from '../contexts/UIContext';
import { FileText, Send, Eye, FlaskConical, AlertTriangle, CheckCircle2 } from 'lucide-react';

/**
 * Informe de rendimentos ao fornecedor, por usina e ciclo (20261210m).
 *
 * O banco faz a conta e monta a mensagem (fn_informe_repasse): esta tela só
 * escolhe o pagamento, mostra a prévia e chama o envio. O envio real sai uma
 * vez por usina e ciclo (fn_enviar_informe_repasse); o de teste vai só para o
 * número digitado e não trava o real. O texto é o modelo "Informe de
 * rendimentos" da Central de Notificações (grupo Repasse ao fornecedor).
 */

const campo = { width: '100%', padding: '0.6rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: '10px', fontSize: '0.9rem', outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' };
const rotulo = { display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: '0.35rem' };
const botao = (cor, fundo) => ({ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', padding: '0.6rem 1rem', borderRadius: '10px', border: 'none', background: fundo, color: cor, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer' });

const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const mesLegivel = (iso) => { if (!iso) return '—'; const [a, m] = iso.split('-'); return `${MESES[Number(m) - 1]}/${a}`; };

// "7.728,53" | "7728.53" | "" -> número ou null
function lerValor(txt) {
    const t = String(txt || '').trim();
    if (!t) return null;
    const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
    return Number.isFinite(n) ? n : NaN;
}

function dia10Padrao() {
    const hoje = new Date();
    const d = new Date(hoje.getFullYear(), hoje.getMonth(), 10);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-10`;
}

async function motivo(error) {
    return error?.message || 'Erro desconhecido';
}

async function buscarBase(usinaId) {
    const [{ data: u }, { data: envios }] = await Promise.all([
        supabase.from('usinas').select('repasse_defasagem_meses').eq('id', usinaId).single(),
        supabase.from('informe_repasse_envios')
            .select('id, ref_mes, pagamento_em, saldo, ajuste, destinatario, teste, created_at')
            .eq('usina_id', usinaId).order('created_at', { ascending: false }).limit(12)
    ]);
    return { defasagem: u?.repasse_defasagem_meses ?? 2, historico: envios || [] };
}

export default function InformeRepasseUsina({ usinaId }) {
    const { showAlert, showConfirm } = useUI();
    const [defasagem, setDefasagem] = useState(null);
    const [pagamento, setPagamento] = useState(dia10Padrao());
    const [valorPix, setValorPix] = useState('');
    const [previa, setPrevia] = useState(null);
    const [erroPrevia, setErroPrevia] = useState('');
    const [carregando, setCarregando] = useState(false);
    const [enviando, setEnviando] = useState(false);
    const [telefoneTeste, setTelefoneTeste] = useState('');
    const [historico, setHistorico] = useState([]);

    const aplicarBase = useCallback(({ defasagem: d, historico: h }) => {
        setDefasagem(d);
        setHistorico(h);
    }, []);

    const carregarBase = useCallback(async () => {
        if (usinaId) aplicarBase(await buscarBase(usinaId));
    }, [usinaId, aplicarBase]);

    useEffect(() => {
        if (!usinaId) return undefined;
        let viva = true;
        buscarBase(usinaId).then(base => { if (viva) aplicarBase(base); });
        return () => { viva = false; };
    }, [usinaId, aplicarBase]);

    const mudarDefasagem = async (valor) => {
        const anterior = defasagem;
        setDefasagem(valor);
        setPrevia(null);
        const { error } = await supabase.from('usinas').update({ repasse_defasagem_meses: valor }).eq('id', usinaId);
        if (error) {
            setDefasagem(anterior);
            showAlert('Não foi possível salvar o ciclo: ' + error.message, 'error');
        }
    };

    const gerarPrevia = async () => {
        const pix = lerValor(valorPix);
        if (Number.isNaN(pix)) { showAlert('Valor do PIX inválido.', 'error'); return; }
        setCarregando(true);
        setErroPrevia('');
        setPrevia(null);
        const { data, error } = await supabase.rpc('fn_informe_repasse', {
            p_usina: usinaId, p_pagamento: pagamento, p_valor_pix: pix, p_despesas: null
        });
        setCarregando(false);
        if (error) { setErroPrevia(await motivo(error)); return; }
        setPrevia(data);
    };

    const enviar = async (teste) => {
        if (!previa) return;
        const pix = lerValor(valorPix);
        if (teste) {
            // send-whatsapp só põe o 55 em número de 10 ou 11 dígitos; com 12
            // dígitos sem 55 o WhatsApp lê outro país (ex.: 33 = França).
            const digitos = String(telefoneTeste).replace(/\D/g, '');
            const ok = digitos.length === 10 || digitos.length === 11
                || ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith('55'));
            if (!ok) {
                showAlert('Número de teste inválido: use DDD + número (10 ou 11 dígitos), com ou sem 55 na frente.', 'error');
                return;
            }
        } else {
            const ok = await showConfirm(
                `Enviar o informe de ${mesLegivel(previa.ref_mes)} (saldo ${reais(previa.valores?.saldo)}) para ${previa.fornecedor} no WhatsApp ${previa.telefone}? Ele só pode ser enviado uma vez por ciclo.`,
                'Enviar informe ao fornecedor', 'Enviar'
            );
            if (!ok) return;
        }
        setEnviando(true);
        const { data, error } = await supabase.rpc('fn_enviar_informe_repasse', {
            p_usina: usinaId, p_pagamento: pagamento, p_valor_pix: pix, p_despesas: null,
            p_telefone_teste: teste ? telefoneTeste : null
        });
        setEnviando(false);
        if (error) { showAlert('Envio recusado: ' + await motivo(error), 'error'); return; }
        showAlert(teste ? `Teste enviado para ${data.destinatario}.` : `Informe enviado para ${data.destinatario}.`, 'success');
        await carregarBase();
        if (!teste) await gerarPrevia();
    };

    const v = previa?.valores;

    return (
        <div style={{ background: 'white', padding: '2rem', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
            <h4 style={{ margin: '0 0 0.4rem 0', display: 'flex', alignItems: 'center', gap: '0.75rem', color: '#1e293b', fontSize: '1.1rem' }}>
                <FileText size={20} color="#0284c7" />
                Informe de rendimentos ao fornecedor
            </h4>
            <p style={{ margin: '0 0 1.25rem 0', color: '#64748b', fontSize: '0.85rem' }}>
                Monta o informe do ciclo pago na data escolhida e manda pelo WhatsApp do fornecedor. O texto é o modelo
                "Informe de rendimentos" em Configurações &gt; Central de Notificações &gt; Repasse ao fornecedor.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', alignItems: 'end' }}>
                <div>
                    <label style={rotulo}>Ciclo do pagamento</label>
                    <select value={defasagem ?? ''} onChange={e => mudarDefasagem(Number(e.target.value))} style={campo} disabled={defasagem === null}>
                        <option value={1}>Mês seguinte à leitura da UG (M+1)</option>
                        <option value={2}>2º mês após a leitura da UG (M+2)</option>
                        <option value={3}>3º mês após a leitura da UG (M+3)</option>
                    </select>
                </div>
                <div>
                    <label style={rotulo}>Data do PIX</label>
                    <input type="date" value={pagamento} onChange={e => { setPagamento(e.target.value); setPrevia(null); }} style={campo} />
                </div>
                <div>
                    <label style={rotulo}>Valor do PIX (opcional)</label>
                    <input value={valorPix} onChange={e => { setValorPix(e.target.value); setPrevia(null); }} placeholder="Ex.: 7.728,53" style={campo} />
                </div>
                <button type="button" onClick={gerarPrevia} disabled={carregando || !pagamento} style={{ ...botao('white', '#0284c7'), justifyContent: 'center' }}>
                    <Eye size={16} /> {carregando ? 'Calculando…' : 'Gerar prévia'}
                </button>
            </div>
            <p style={{ margin: '0.5rem 0 0 0', color: '#94a3b8', fontSize: '0.75rem' }}>
                Se o valor do PIX for diferente do saldo calculado, a mensagem ganha a linha "Ajuste" e o saldo passa a ser o valor do PIX.
                Despesas: as do mês anterior ao pagamento (energia pela conta da UG; o resto pelo cadastro da usina).
            </p>

            {erroPrevia && (
                <div style={{ marginTop: '1rem', padding: '0.85rem 1rem', borderRadius: '10px', background: '#fef2f2', color: '#b91c1c', fontSize: '0.85rem', display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                    <AlertTriangle size={16} /> {erroPrevia}
                </div>
            )}

            {previa && (
                <div style={{ marginTop: '1.5rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.5rem' }}>
                    <div style={{ fontSize: '0.85rem', color: '#334155' }}>
                        <div style={{ fontWeight: 800, marginBottom: '0.6rem' }}>
                            Ciclo: injeção de {mesLegivel(previa.ref_mes)} · despesas de {mesLegivel(previa.mes_despesas)}
                        </div>
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                            <tbody>
                                {[
                                    ['UG', previa.ug],
                                    ['Injetado', `${Number(v.injetado).toLocaleString('pt-BR')} kWh`],
                                    ['Tarifa / Fio B', `R$ ${Number(v.tarifa).toFixed(4).replace('.', ',')} / R$ ${Number(v.fio_b).toFixed(4).replace('.', ',')}`],
                                    ['Receita bruta', reais(v.bruta)],
                                    [`Desconto (${v.desconto_pct}%)`, reais(v.desconto)],
                                    ['Fio B', reais(v.fio_b_total)],
                                    [`Honorários (${v.honorarios_pct}%)`, reais(v.honorarios)],
                                    ['Subtotal', reais(v.subtotal)],
                                    [`Energia (${v.energia_origem})`, reais(v.energia)],
                                    ['Total despesas', reais(v.total_despesas)],
                                    ['Saldo calculado', reais(v.saldo_calculado)],
                                    ...(Number(v.ajuste) !== 0 ? [['Ajuste', reais(v.ajuste)]] : []),
                                    ['Saldo da mensagem', reais(v.saldo)]
                                ].map(([k, val]) => (
                                    <tr key={k} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '0.35rem 0', color: '#64748b' }}>{k}</td>
                                        <td style={{ padding: '0.35rem 0', textAlign: 'right', fontWeight: 700 }}>{val}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        {(previa.avisos || []).map(a => (
                            <div key={a} style={{ marginTop: '0.6rem', padding: '0.6rem 0.8rem', borderRadius: '8px', background: '#fffbeb', color: '#92400e', fontSize: '0.8rem', display: 'flex', gap: '0.4rem' }}>
                                <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} /> {a}
                            </div>
                        ))}

                        <div style={{ marginTop: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                <input value={telefoneTeste} onChange={e => setTelefoneTeste(e.target.value)} placeholder="Nº de teste (DDD + número)" style={{ ...campo, flex: 1 }} />
                                <button type="button" onClick={() => enviar(true)} disabled={enviando} style={botao('#0369a1', '#e0f2fe')}>
                                    <FlaskConical size={16} /> Enviar teste
                                </button>
                            </div>
                            {previa.ja_enviado ? (
                                <div style={{ padding: '0.7rem 0.9rem', borderRadius: '10px', background: '#f0fdf4', color: '#166534', fontSize: '0.85rem', display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                    <CheckCircle2 size={16} /> Já enviado ao fornecedor em {new Date(previa.enviado_em).toLocaleString('pt-BR')}.
                                </div>
                            ) : (
                                <button type="button" onClick={() => enviar(false)} disabled={enviando || !previa.telefone || !previa.modelo_ativo}
                                    style={{ ...botao('white', '#25D366'), justifyContent: 'center', opacity: (!previa.telefone || !previa.modelo_ativo) ? 0.5 : 1 }}>
                                    <Send size={16} /> {enviando ? 'Enviando…' : `Enviar ao fornecedor (${previa.fornecedor || 'sem nome'})`}
                                </button>
                            )}
                            {!previa.modelo_ativo && (
                                <div style={{ fontSize: '0.75rem', color: '#b45309' }}>O modelo está desligado na Central de Notificações.</div>
                            )}
                        </div>
                    </div>

                    <div>
                        <label style={rotulo}>Prévia da mensagem</label>
                        <div style={{ background: '#e7f8e3', border: '1px solid #c7ebc0', borderRadius: '12px', padding: '1rem', whiteSpace: 'pre-wrap', fontSize: '0.85rem', lineHeight: 1.35, color: '#0f172a', maxHeight: '520px', overflowY: 'auto', fontFamily: 'inherit' }}>
                            {previa.mensagem}
                        </div>
                    </div>
                </div>
            )}

            {historico.length > 0 && (
                <div style={{ marginTop: '1.75rem' }}>
                    <label style={rotulo}>Envios</label>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                        <thead>
                            <tr style={{ color: '#64748b', textAlign: 'left' }}>
                                <th style={{ padding: '0.4rem 0' }}>Quando</th>
                                <th>Ciclo</th>
                                <th>PIX</th>
                                <th style={{ textAlign: 'right' }}>Saldo</th>
                                <th>Para</th>
                            </tr>
                        </thead>
                        <tbody>
                            {historico.map(h => (
                                <tr key={h.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                    <td style={{ padding: '0.4rem 0' }}>{new Date(h.created_at).toLocaleString('pt-BR')}</td>
                                    <td>{mesLegivel(h.ref_mes)}</td>
                                    <td>{h.pagamento_em?.split('-').reverse().join('/')}</td>
                                    <td style={{ textAlign: 'right' }}>{reais(h.saldo)}{Number(h.ajuste) !== 0 ? ` (ajuste ${reais(h.ajuste)})` : ''}</td>
                                    <td>{h.destinatario}{h.teste && <span style={{ marginLeft: 6, fontSize: '0.7rem', background: '#e0f2fe', color: '#0369a1', padding: '0.1rem 0.4rem', borderRadius: 4, fontWeight: 700 }}>teste</span>}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
