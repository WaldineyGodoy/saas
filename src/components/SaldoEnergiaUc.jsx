import React from 'react';
import { BatteryCharging } from 'lucide-react';
import { rotuloMes } from '../lib/saldoUc';

// Saldo de energia da UC no modal da unidade consumidora: o crédito acumulado na
// distribuidora, lido da conta de energia. Selo no cabeçalho (visível em toda aba) e
// quadro na aba Técnico, com os últimos meses. Os dados vêm de hooks/useSaldoUc.

const num = (v) => Math.round(v || 0).toLocaleString('pt-BR');

export function SeloSaldoUc({ historico }) {
    const atual = historico?.[0];
    if (!atual) return null;
    return (
        <span className="uc-modal__badge" title={`Crédito acumulado na distribuidora, pela conta de ${rotuloMes(atual.mes)}`}
            style={{ background: '#f8fafc', color: '#003366', borderColor: '#cbd5e1', textTransform: 'none', fontVariantNumeric: 'tabular-nums' }}>
            <BatteryCharging size={14} aria-hidden="true" /> Saldo {num(atual.kwh)} kWh
        </span>
    );
}

export default function SaldoEnergiaUc({ historico, ucSaldo = false, geradora = false }) {
    if (historico === null) return <div style={{ height: '132px', borderRadius: '14px', background: '#f1f5f9' }} aria-busy="true" />;
    const [atual, anterior] = historico;
    const variacao = atual && anterior ? Math.round(atual.kwh - anterior.kwh) : null;
    const meses = historico.slice(0, 6).reverse();
    return (
        <section aria-labelledby="saldo-uc-titulo" style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '1.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <BatteryCharging size={18} color="#003366" aria-hidden="true" />
                <h4 id="saldo-uc-titulo" style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#0f172a' }}>Saldo de energia</h4>
                {ucSaldo && (
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#003366', background: '#e8eef6', borderRadius: '999px', padding: '0.15rem 0.6rem' }}>UC saldo da usina</span>
                )}
            </div>
            {!atual ? (
                <p style={{ margin: '0.6rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>Nenhuma conta desta UC trouxe o saldo ainda.</p>
            ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '1rem 2.5rem', marginTop: '0.75rem', fontVariantNumeric: 'tabular-nums' }}>
                    <div>
                        <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#0f172a', lineHeight: 1.2 }}>{num(atual.kwh)} kWh</div>
                        <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '0.2rem' }}>
                            conta de {rotuloMes(atual.mes)}
                            {variacao !== null && variacao !== 0 && (
                                <> · {variacao > 0 ? 'guardou' : 'usou'} <strong style={{ color: '#0f172a' }}>{num(Math.abs(variacao))} kWh</strong> desde {rotuloMes(anterior.mes)}</>
                            )}
                            {variacao === 0 && <> · sem mudança desde {rotuloMes(anterior.mes)}</>}
                        </div>
                    </div>
                    {meses.length > 1 && (
                        <table style={{ borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                            <caption style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>Saldo nas últimas contas</caption>
                            <thead><tr>{meses.map((m) => <th key={m.mes} scope="col" style={{ padding: '0 0.9rem 0.2rem 0', textAlign: 'right', fontWeight: 600, color: '#64748b' }}>{rotuloMes(m.mes)}</th>)}</tr></thead>
                            <tbody><tr>{meses.map((m) => <td key={m.mes} style={{ padding: '0 0.9rem 0 0', textAlign: 'right', fontWeight: 700, color: '#334155' }}>{num(m.kwh)}</td>)}</tr></tbody>
                        </table>
                    )}
                </div>
            )}
            <p style={{ margin: '0.85rem 0 0', fontSize: '0.8rem', color: '#64748b', lineHeight: 1.5, maxWidth: '75ch' }}>
                {geradora
                    ? 'Crédito que ficou na própria geradora, sem ir para nenhuma beneficiária.'
                    : 'Crédito guardado na distribuidora. Só esta UC pode usar, nos meses em que a energia da usina não cobre o consumo dela.'}
            </p>
        </section>
    );
}
