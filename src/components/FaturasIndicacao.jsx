import React, { useState } from 'react';
import { brl, mesAno } from '../lib/extratoOriginador';

const th = { padding: '0.45rem 0.75rem', fontWeight: 600, textAlign: 'left', color: '#64748b', whiteSpace: 'nowrap', fontSize: '0.74rem' };
const td = { padding: '0.5rem 0.75rem', borderTop: '1px solid #eef2f7', verticalAlign: 'top' };

/**
 * Faturas pagas de uma indicação: mês, UC, ganho lançado e, na coluna
 * Motivo, o cálculo (1ª linha) e o lançamento no razão (2ª). Faturas sem
 * energia compensada e sem lançamento ficam atrás de um botão.
 */
export default function FaturasIndicacao({ linhas = [] }) {
    const [todas, setTodas] = useState(false);
    if (!linhas.length) return <div style={{ padding: '0.75rem 1rem 0.75rem 2.1rem', fontSize: '0.8rem', color: '#64748b' }}>Nenhuma fatura paga desta indicação ainda.</div>;
    const ocultas = linhas.filter((l) => l.semCompensacao && !l.lancado);
    const visiveis = todas ? linhas : linhas.filter((l) => !(l.semCompensacao && !l.lancado));
    return (
        <div style={{ background: '#f8fafc', padding: '0.25rem 0 0.5rem 1.35rem' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                    <tr><th style={th}>Mês</th><th style={th}>UC</th><th style={{ ...th, textAlign: 'right' }}>Ganho</th><th style={th}>Motivo</th></tr>
                </thead>
                <tbody>
                    {visiveis.map((l) => (
                        <tr key={l.id}>
                            <td style={{ ...td, whiteSpace: 'nowrap', color: '#334155', fontVariantNumeric: 'tabular-nums' }}>{mesAno(l.mes)}</td>
                            <td style={{ ...td, whiteSpace: 'nowrap', color: '#334155', fontVariantNumeric: 'tabular-nums' }}>{l.uc || '—'}</td>
                            <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: l.valor > 0 ? '#15803d' : '#64748b' }}>
                                {l.valor == null ? 'incluída' : brl(l.valor)}
                            </td>
                            <td style={td}>
                                <div style={{ color: '#334155' }}>{l.motivo}</div>
                                <div style={{ marginTop: '0.15rem', fontSize: '0.74rem', fontWeight: l.lancado ? 600 : 400, color: l.lancado ? '#15803d' : '#64748b' }}>{l.lancamento}</div>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {ocultas.length > 0 && (
                <button type="button" onClick={() => setTodas((v) => !v)}
                    style={{ margin: '0.4rem 0.75rem 0', border: 'none', background: 'none', padding: 0, fontSize: '0.78rem', fontWeight: 600, color: '#1d4ed8', cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: '2px' }}>
                    {todas ? 'Ocultar faturas sem energia compensada' : `Mostrar ${ocultas.length} fatura${ocultas.length === 1 ? '' : 's'} sem energia compensada`}
                </button>
            )}
        </div>
    );
}
