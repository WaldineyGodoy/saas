import React from 'react';
import { brl, mesAno } from '../lib/extratoOriginador';

const th = { padding: '0.45rem 0.75rem', fontWeight: 600, textAlign: 'left', color: '#64748b', whiteSpace: 'nowrap' };
const td = { padding: '0.45rem 0.75rem', borderTop: '1px solid #f1f5f9', verticalAlign: 'top' };
const caixa = { border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'auto', background: 'white' };

function Cartao({ rotulo, valor, cor }) {
    return (
        <div style={{ flex: '1 1 160px', padding: '0.75rem 1rem', borderRadius: '12px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
            <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600 }}>{rotulo}</div>
            <div style={{ fontSize: '1.15rem', fontWeight: 800, color: cor, fontVariantNumeric: 'tabular-nums' }}>{valor}</div>
        </div>
    );
}

/** Parte visual do extrato (sem acesso ao banco: testável). */
export default function ExtratoOriginadorView({ razao, apuracao = [] }) {
    const zerados = apuracao.filter((a) => a.valor === 0).length;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <Cartao rotulo="Ganhos creditados" valor={brl(razao.creditado)} cor="#15803d" />
                <Cartao rotulo="Pagos ao parceiro" valor={brl(razao.pago)} cor="#334155" />
                <Cartao rotulo="Saldo a receber" valor={brl(razao.saldo)} cor="#2563eb" />
            </div>

            <div>
                <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#334155', marginBottom: '0.4rem' }}>Lançamentos no razão</div>
                <div style={caixa}>
                    {razao.linhas.length === 0 ? (
                        <div style={{ padding: '0.75rem 1rem', fontSize: '0.82rem', color: '#94a3b8' }}>Nenhum ganho lançado para este parceiro.</div>
                    ) : (
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                            <thead><tr><th style={th}>Data</th><th style={th}>Descrição</th><th style={{ ...th, textAlign: 'right' }}>Crédito</th><th style={{ ...th, textAlign: 'right' }}>Pagamento</th></tr></thead>
                            <tbody>
                                {razao.linhas.map((l) => (
                                    <tr key={l.id}>
                                        <td style={td}>{l.data ? new Date(l.data).toLocaleDateString('pt-BR') : '—'}</td>
                                        <td style={td}>{l.descricao}</td>
                                        <td style={{ ...td, textAlign: 'right', color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>{l.credito ? brl(l.credito) : ''}</td>
                                        <td style={{ ...td, textAlign: 'right', color: '#334155', fontVariantNumeric: 'tabular-nums' }}>{l.debito ? brl(l.debito) : ''}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>

            <div>
                <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#334155', marginBottom: '0.2rem' }}>Apuração por fatura</div>
                <div style={{ fontSize: '0.76rem', color: '#64748b', marginBottom: '0.4rem' }}>
                    O que o cálculo apurou para este parceiro em cada fatura paga dos clientes da rede{zerados ? `. ${zerados} sem valor: o motivo está na última coluna.` : '.'}
                </div>
                <div style={caixa}>
                    {apuracao.length === 0 ? (
                        <div style={{ padding: '0.75rem 1rem', fontSize: '0.82rem', color: '#94a3b8' }}>Nenhuma fatura apurada com este parceiro como beneficiário.</div>
                    ) : (
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                            <thead><tr><th style={th}>Mês</th><th style={th}>Cliente / UC</th><th style={th}>Papel</th><th style={{ ...th, textAlign: 'right' }}>Valor</th><th style={th}>Motivo</th></tr></thead>
                            <tbody>
                                {apuracao.map((a) => (
                                    <tr key={a.id}>
                                        <td style={{ ...td, whiteSpace: 'nowrap' }}>{mesAno(a.mes)}</td>
                                        <td style={td}>
                                            <div style={{ fontWeight: 600, color: '#0f172a' }}>{a.uc?.cliente || '—'}</div>
                                            <div style={{ fontSize: '0.74rem', color: '#64748b' }}>{a.uc?.numero ? `UC ${a.uc.numero}` : ''}</div>
                                        </td>
                                        <td style={{ ...td, textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{a.papel || '—'}{a.nivel ? ` · N${a.nivel}` : ''}</td>
                                        <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: a.valor > 0 ? '#15803d' : '#b45309', fontVariantNumeric: 'tabular-nums' }}>{brl(a.valor)}</td>
                                        <td style={{ ...td, color: '#475569' }}>{a.explicacao}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>
        </div>
    );
}
