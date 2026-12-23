import React from 'react';

/**
 * Tabela "Unidades Consumidoras" do modal da Lista de Rateio. Só apresentação:
 * o modal busca os assinantes e passa em `assinantes`
 * (null = carregando; { erro, porUc: { [idDaUC]: { subscriber, titular_fatura } } }).
 */

const STATUS_UC = {
    ativo: { bg: '#dcfce7', color: '#166534', label: 'Ativo' },
    ativacao: { bg: '#dbeafe', color: '#1d4ed8', label: 'Aguardando Conexão' },
    em_ativacao: { bg: '#dbeafe', color: '#1d4ed8', label: 'Aguardando Conexão' },
    vinculado: { bg: '#ede9fe', color: '#6d28d9', label: 'Vinculado' },
    aguardando_conexao: { bg: '#fef9c3', color: '#92400e', label: 'Lista de Rateio' },
    desconectado: { bg: '#fee2e2', color: '#991b1b', label: 'Desconectado' },
    desligado_por_tt: { bg: '#ede9fe', color: '#5b21b6', label: 'Desligado por TT' },
    cancelado: { bg: '#f1f5f9', color: '#64748b', label: 'Cancelado' },
    cancelado_inadimplente: { bg: '#fee2e2', color: '#991b1b', label: 'Canc. Inadim.' },
};
const badgeDoStatus = (status) =>
    STATUS_UC[status] || { bg: '#f1f5f9', color: '#64748b', label: status || '-' };

const cel = { padding: '0.8rem 1rem' };
const semQuebra = { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };

/** Nome do assinante; a UG costuma não ter assinante, aí vale o titular da conta. */
function NomeAssinante({ uc, assinantes }) {
    const discreto = { color: '#64748b', fontWeight: 400 };
    if (!assinantes) return <span style={discreto}>Carregando…</span>;
    if (assinantes.erro) return <span style={discreto}>Não foi possível carregar</span>;
    const cadastro = assinantes.porUc?.[uc.id];
    if (cadastro?.subscriber?.name) return cadastro.subscriber.name;
    if (uc.tipo_unidade === 'geradora' && cadastro?.titular_fatura?.name) {
        return (
            <>
                {cadastro.titular_fatura.name}
                <span style={{ ...discreto, display: 'block', fontSize: '0.75rem' }}>Titular da conta</span>
            </>
        );
    }
    return <span style={discreto}>Sem assinante</span>;
}

export default function RateioUCsTable({ ucs, assinantes, isPorcentagem, primaryColor }) {
    const colunas = [
        { titulo: 'Nº UC', alinhar: 'left' },
        { titulo: 'Assinante', alinhar: 'left' },
        { titulo: 'CPF/CNPJ', alinhar: 'left' },
        { titulo: 'Tipo', alinhar: 'left' },
        { titulo: isPorcentagem ? 'Percentual' : 'Prioridade', alinhar: 'center' },
        { titulo: 'Status', alinhar: 'center' },
        { titulo: 'Franquia', alinhar: 'right' },
    ];

    return (
        <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: '960px', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                <thead>
                    <tr style={{ background: '#f8fafc' }}>
                        {colunas.map(({ titulo, alinhar }) => (
                            <th key={titulo} scope="col" style={{
                                padding: '0.75rem 1rem', textAlign: alinhar,
                                color: '#64748b', fontWeight: 700, fontSize: '0.72rem',
                                textTransform: 'uppercase', letterSpacing: '0.04em',
                                borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap'
                            }}>{titulo}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {ucs.map((uc, idx) => {
                        const badge = badgeDoStatus(uc.status);
                        const isGeradora = uc.tipo_unidade === 'geradora';
                        return (
                            <tr key={uc.id || idx} className="rml-row" style={{ borderBottom: '1px solid #f1f5f9', transition: 'background 0.15s' }}>
                                <td style={{ ...cel, ...semQuebra, fontWeight: 700, color: '#1e293b' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                        {isGeradora && (
                                            <span style={{ fontSize: '0.62rem', background: '#fef9c3', color: '#92400e', padding: '0.1rem 0.4rem', borderRadius: '4px', fontWeight: 800 }}>UG</span>
                                        )}
                                        {uc.numero_uc || '-'}
                                    </div>
                                </td>
                                <td style={{ ...cel, minWidth: '220px', fontWeight: 600, color: '#1e293b', lineHeight: 1.35 }}>
                                    <NomeAssinante uc={uc} assinantes={assinantes} />
                                </td>
                                <td style={{ ...cel, ...semQuebra, color: '#475569' }}>{uc.cpf_cnpj || '-'}</td>
                                <td style={{ ...cel, whiteSpace: 'nowrap', color: '#475569' }}>{isGeradora ? 'Principal (Geradora)' : 'Compensação'}</td>
                                <td style={{ ...cel, ...semQuebra, textAlign: 'center', fontWeight: 700, color: primaryColor }}>
                                    {isPorcentagem ? `${Number(uc.calculatedPercentage || 0).toFixed(2)}%` : (uc.prioridade || idx + 1)}
                                    {uc.saldo_remanescente && <span style={{ fontSize: '0.62rem', color: '#10b981', marginLeft: '0.3rem', fontWeight: 800 }}>SR</span>}
                                </td>
                                <td style={{ ...cel, textAlign: 'center' }}>
                                    <span style={{
                                        display: 'inline-block', padding: '0.22rem 0.65rem', whiteSpace: 'nowrap',
                                        borderRadius: '99px', fontSize: '0.7rem', fontWeight: 700,
                                        background: badge.bg, color: badge.color
                                    }}>{badge.label}</span>
                                </td>
                                <td style={{ ...cel, ...semQuebra, textAlign: 'right', fontWeight: 700, color: '#059669' }}>
                                    {uc.franquia ? `${Math.round(uc.franquia)} kWh` : '-'}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
