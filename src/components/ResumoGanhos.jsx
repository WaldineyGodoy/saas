import React from 'react';
import { brl, dataBr } from '../lib/extratoOriginador';

const cartao = { flex: '1 1 0', minWidth: '170px', padding: '0.85rem 1rem', borderRadius: '12px', border: '1px solid #e2e8f0', background: 'white', display: 'flex', flexDirection: 'column', gap: '0.15rem' };
const rotulo = { fontSize: '0.76rem', fontWeight: 600, color: '#64748b' };
const valorCss = { fontSize: '1.35rem', fontWeight: 800, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em', lineHeight: 1.25 };
const nota = { fontSize: '0.74rem', color: '#64748b' };

/** Três cartões do extrato: ganhos, pagos e a receber (com a ação de pagar). */
export default function ResumoGanhos({ resumo, qtdCreditos = 0, pagarAberto = false, onPagar }) {
    return (
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <div style={cartao}>
                <span style={rotulo}>Ganhos</span>
                <span style={{ ...valorCss, color: '#0f172a' }}>{brl(resumo.creditado)}</span>
                <span style={nota}>{qtdCreditos ? `${qtdCreditos} lançamento${qtdCreditos === 1 ? '' : 's'} no razão` : 'Nenhum ganho lançado'}</span>
            </div>
            <div style={cartao}>
                <span style={rotulo}>Pagos</span>
                <span style={{ ...valorCss, color: '#0f172a' }}>{brl(resumo.pago)}</span>
                <span style={nota}>{resumo.ultimoPagamento ? `Último em ${dataBr(resumo.ultimoPagamento)}` : 'Nenhum pagamento'}</span>
            </div>
            <div style={{ ...cartao, borderColor: resumo.saldo > 0 ? '#93c5fd' : '#e2e8f0', background: resumo.saldo > 0 ? '#eff6ff' : 'white', flexDirection: 'row', alignItems: 'center', gap: '0.75rem' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem', flex: 1 }}>
                    <span style={rotulo}>A receber</span>
                    <span style={{ ...valorCss, color: resumo.saldo > 0 ? '#1d4ed8' : resumo.saldo < 0 ? '#b91c1c' : '#0f172a' }}>{brl(resumo.saldo)}</span>
                    <span style={nota}>{resumo.saldo < 0 ? 'Pago a mais que o ganho' : 'Ganhos menos pagos'}</span>
                </div>
                {onPagar && (
                    <button type="button" onClick={onPagar} disabled={resumo.saldo <= 0} aria-expanded={pagarAberto}
                        style={{ alignSelf: 'center', padding: '0.55rem 0.9rem', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '0.84rem', whiteSpace: 'nowrap', color: 'white', background: resumo.saldo <= 0 ? '#94a3b8' : 'var(--color-blue, #003366)', cursor: resumo.saldo <= 0 ? 'not-allowed' : 'pointer' }}>
                        Pagar via PIX
                    </button>
                )}
            </div>
        </div>
    );
}
