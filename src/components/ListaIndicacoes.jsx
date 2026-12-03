import React from 'react';
import { rotuloStatusIndicacao, tomStatusIndicacao } from '../lib/redeOriginador';

const COR_TOM = { ok: '#15803d', ruim: '#b91c1c', meio: '#b45309' };

export const Selo = ({ texto, cor }) => (
    <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '0.1rem 0.5rem', borderRadius: '999px', whiteSpace: 'nowrap', color: cor, background: `color-mix(in srgb, ${cor} 12%, #ffffff)` }}>{texto}</span>
);

/** Tabela de indicações (assinantes e leads) de um originador. */
export default function ListaIndicacoes({ itens, vazio = 'Nenhuma indicação ainda.' }) {
    if (!itens?.length) return <div style={{ padding: '0.75rem 1rem', fontSize: '0.82rem', color: '#94a3b8' }}>{vazio}</div>;
    return (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
            <thead>
                <tr style={{ textAlign: 'left', color: '#64748b' }}>
                    <th style={{ padding: '0.4rem 0.75rem', fontWeight: 600 }}>Nome</th>
                    <th style={{ padding: '0.4rem 0.75rem', fontWeight: 600 }}>Tipo</th>
                    <th style={{ padding: '0.4rem 0.75rem', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '0.4rem 0.75rem', fontWeight: 600 }}>Desde</th>
                </tr>
            </thead>
            <tbody>
                {itens.map((i) => (
                    <tr key={i.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '0.4rem 0.75rem', color: '#0f172a', fontWeight: 600 }}>{i.nome}</td>
                        <td style={{ padding: '0.4rem 0.75rem', color: '#475569' }}>{i.tipo}</td>
                        <td style={{ padding: '0.4rem 0.75rem' }}><Selo texto={rotuloStatusIndicacao(i.status)} cor={COR_TOM[tomStatusIndicacao(i.status)]} /></td>
                        <td style={{ padding: '0.4rem 0.75rem', color: '#64748b' }}>{i.criadoEm ? new Date(i.criadoEm).toLocaleDateString('pt-BR') : '—'}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

