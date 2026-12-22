import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { rotuloStatusIndicacao, tomStatusIndicacao } from '../lib/redeOriginador';
import { brl } from '../lib/extratoOriginador';

const COR_TOM = { ok: '#15803d', ruim: '#b91c1c', meio: '#b45309' };
const th = { padding: '0.45rem 0.75rem', fontWeight: 600, fontSize: '0.76rem' };
const td = { padding: '0.55rem 0.75rem' };

export const Selo = ({ texto, cor }) => (
    <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '0.1rem 0.5rem', borderRadius: '999px', whiteSpace: 'nowrap', color: cor, background: `color-mix(in srgb, ${cor} 12%, #ffffff)` }}>{texto}</span>
);

/**
 * Tabela de indicações (assinantes e leads) de um originador. Com
 * `detalhe(item)`, a linha que tiver detalhe abre um dropdown abaixo dela;
 * com `ganho(item)`, mostra a coluna Ganhos.
 */
export default function ListaIndicacoes({ itens, vazio = 'Nenhuma indicação ainda.', detalhe, ganho }) {
    const [abertos, setAbertos] = useState(() => new Set());
    if (!itens?.length) return <div style={{ padding: '0.75rem 1rem', fontSize: '0.82rem', color: '#64748b' }}>{vazio}</div>;
    const colunas = 4 + (ganho ? 1 : 0);
    const alternar = (id) => setAbertos((prev) => {
        const n = new Set(prev);
        if (n.has(id)) n.delete(id); else n.add(id);
        return n;
    });
    return (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
            <thead>
                <tr style={{ textAlign: 'left', color: '#64748b' }}>
                    <th style={th}>Nome</th>
                    <th style={th}>Tipo</th>
                    <th style={th}>Status</th>
                    <th style={th}>Desde</th>
                    {ganho && <th style={{ ...th, textAlign: 'right' }}>Ganhos</th>}
                </tr>
            </thead>
            <tbody>
                {itens.map((i) => {
                    const temDetalhe = Boolean(detalhe) && i.tipo === 'Assinante';
                    const aberto = temDetalhe && abertos.has(i.id);
                    const g = ganho ? ganho(i) : null;
                    return (
                        <React.Fragment key={i.id}>
                            <tr style={{ borderTop: '1px solid #f1f5f9', background: aberto ? '#f8fafc' : undefined }}>
                                <td style={{ ...td, color: '#0f172a', fontWeight: 600 }}>
                                    {temDetalhe ? (
                                        <button type="button" onClick={() => alternar(i.id)} aria-expanded={aberto}
                                            style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', border: 'none', background: 'none', padding: 0, font: 'inherit', fontWeight: 600, color: '#0f172a', cursor: 'pointer', textAlign: 'left' }}>
                                            {aberto ? <ChevronDown size={15} color="#475569" aria-hidden /> : <ChevronRight size={15} color="#475569" aria-hidden />}
                                            {i.nome}
                                        </button>
                                    ) : <span style={{ paddingLeft: detalhe ? '1.3rem' : 0, display: 'inline-block' }}>{i.nome}</span>}
                                </td>
                                <td style={{ ...td, color: '#475569' }}>{i.tipo}</td>
                                <td style={td}><Selo texto={rotuloStatusIndicacao(i.status)} cor={COR_TOM[tomStatusIndicacao(i.status)]} /></td>
                                <td style={{ ...td, color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>{i.criadoEm ? new Date(i.criadoEm).toLocaleDateString('pt-BR') : '—'}</td>
                                {ganho && (
                                    <td style={{ ...td, textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: g > 0 ? '#15803d' : '#94a3b8' }}>
                                        {g == null ? '—' : brl(g)}
                                    </td>
                                )}
                            </tr>
                            {aberto && (
                                <tr>
                                    <td colSpan={colunas} style={{ padding: 0, borderTop: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0' }}>
                                        {detalhe(i)}
                                    </td>
                                </tr>
                            )}
                        </React.Fragment>
                    );
                })}
            </tbody>
        </table>
    );
}
