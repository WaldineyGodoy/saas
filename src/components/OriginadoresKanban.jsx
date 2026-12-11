import React, { useMemo, useState } from 'react';
import { Mail, Phone, UserPlus, MessageCircle, Clock, ChevronDown, ChevronRight } from 'lucide-react';
import { buildRecrutamentoUrl } from '../lib/originador';
import { ROTULO_CARGO } from '../lib/planoOriginador';
import { COLUNAS_FUNIL, foneFunil, textoReenvioConvite, whatsappConvite } from '../lib/funilOriginador';

const ROTULO_LICENCA = { pendente: 'Licença não paga', vencida: 'Licença vencida', ativa: 'Licença ativa', isenta: 'Isento' };

const selo = (texto, cor) => (
    <span style={{
        fontSize: '0.68rem', fontWeight: 700, padding: '0.1rem 0.45rem', borderRadius: '999px', whiteSpace: 'nowrap',
        color: cor, background: `color-mix(in srgb, ${cor} 12%, #ffffff)`, border: `1px solid color-mix(in srgb, ${cor} 30%, transparent)`,
    }}>{texto}</span>
);

function CardFunil({ card, onAbrir, onCadastrar, saldo }) {
    const ehConvite = card.tipo === 'convite';
    const lider = ehConvite ? { id: card.liderId } : null;
    const link = ehConvite ? buildRecrutamentoUrl(lider) : '';
    const zap = ehConvite && card.coluna === 'convidado'
        ? whatsappConvite(card.telefone, textoReenvioConvite(card.nome, card.lider, link))
        : '';
    const cargo = !ehConvite ? (card.registro.cargo || 'ppf').toLowerCase() : null;

    return (
        <div
            className="kanban-card"
            role={ehConvite ? undefined : 'button'}
            tabIndex={ehConvite ? undefined : 0}
            onClick={ehConvite ? undefined : () => onAbrir(card.registro)}
            onKeyDown={ehConvite ? undefined : (e) => { if (e.key === 'Enter') onAbrir(card.registro); }}
            style={{ cursor: ehConvite ? 'default' : 'pointer', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'flex-start' }}>
                <span style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.9rem', overflow: 'hidden', textOverflow: 'ellipsis' }}>{card.nome}</span>
                <span style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {card.convite && selo('Convite do Líder', '#7c3aed')}
                    {cargo && selo(ROTULO_CARGO?.[cargo] || cargo.toUpperCase(), '#2563eb')}
                </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: '0.78rem', color: '#475569' }}>
                {card.email && <span style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', overflow: 'hidden' }}><Mail size={12} aria-hidden /> <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{card.email}</span></span>}
                {card.telefone && <span style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}><Phone size={12} aria-hidden /> {foneFunil(card.telefone)}</span>}
                {!card.email && !card.telefone && <span>Sem dados de contato</span>}
            </div>

            {!ehConvite && card.coluna === 'licenca' && selo(ROTULO_LICENCA[card.licenca] || 'Licença pendente', '#dc2626')}
            {!ehConvite && card.coluna === 'incompleto' && (
                <span style={{ fontSize: '0.74rem', color: '#b45309' }}>
                    Falta {[!String(card.registro.cpf_cnpj || '').replace(/\D/g, '') && 'CPF/CNPJ', !String(card.registro.pix_key || '').trim() && 'chave Pix'].filter(Boolean).join(' e ') || 'CPF/CNPJ válido'}
                </span>
            )}

            {!ehConvite && saldo != null && (
                <div title="Saldo de comissões a receber (razão 2.1.2)" style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: '#475569' }}>
                    <span>Saldo a receber</span>
                    <strong style={{ color: saldo > 0 ? '#15803d' : saldo < 0 ? '#b91c1c' : '#64748b', fontVariantNumeric: 'tabular-nums' }}>
                        {Number(saldo).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </strong>
                </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.74rem', color: '#64748b', borderTop: '1px solid #f1f5f9', paddingTop: '0.4rem' }}>
                <span title="Líder">{card.lider ? `Líder: ${card.lider.split(' ')[0]}` : 'Sem Líder'}</span>
                {ehConvite ? (
                    <span style={{ display: 'flex', gap: '0.25rem', alignItems: 'center', color: card.parado ? '#b45309' : '#64748b', fontWeight: card.parado ? 700 : 400 }}>
                        <Clock size={12} aria-hidden /> {card.criadoEm ? new Date(card.criadoEm).toLocaleDateString('pt-BR') : ''} · {card.dias === 0 ? 'hoje' : `há ${card.dias} dia${card.dias === 1 ? '' : 's'}`}
                    </span>
                ) : (
                    <span>{card.criadoEm ? new Date(card.criadoEm).toLocaleDateString('pt-BR') : ''}</span>
                )}
            </div>

            {ehConvite && card.coluna === 'convidado' && (
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button type="button" className="btn btn-secondary" style={{ flex: 1, padding: '0.35rem', fontSize: '0.76rem' }}
                        disabled={!zap} title={zap ? 'Abre o WhatsApp com o link do Líder' : 'Telefone inválido'}
                        onClick={() => zap && window.open(zap, '_blank', 'noopener')}>
                        <MessageCircle size={14} /> Reenviar
                    </button>
                    <button type="button" className="btn btn-accent" style={{ flex: 1, padding: '0.35rem', fontSize: '0.76rem' }}
                        onClick={() => onCadastrar(card.registro)}>
                        <UserPlus size={14} /> Cadastrar
                    </button>
                </div>
            )}
        </div>
    );
}

export default function OriginadoresKanban({ cards, onAbrir, onCadastrar, saldos }) {
    const [encerradoAberto, setEncerradoAberto] = useState(false);
    const porColuna = useMemo(() => {
        const m = Object.fromEntries(COLUNAS_FUNIL.map((c) => [c.id, []]));
        cards.forEach((c) => m[c.coluna]?.push(c));
        return m;
    }, [cards]);

    return (
        <div className="kanban-box">
            <div className="kanban-board">
                {COLUNAS_FUNIL.map(({ id, rotulo, cor }) => {
                    const lista = porColuna[id] || [];
                    const recolhida = id === 'encerrado' && !encerradoAberto;
                    return (
                        <div key={id} className="kanban-column" style={{ borderTop: `3px solid ${cor}`, ...(recolhida ? { minWidth: 'auto', width: 'auto', maxWidth: '200px' } : {}) }}>
                            <div className="kanban-column-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                                {id === 'encerrado' ? (
                                    <button type="button" onClick={() => setEncerradoAberto((v) => !v)}
                                        style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 700, color: '#334155' }}
                                        aria-expanded={encerradoAberto}>
                                        {encerradoAberto ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {rotulo}
                                    </button>
                                ) : (
                                    <span style={{ fontWeight: 700, color: '#334155' }}>{rotulo}</span>
                                )}
                                <span style={{ fontSize: '0.74rem', fontWeight: 700, padding: '0.1rem 0.5rem', borderRadius: '999px', color: cor, background: `color-mix(in srgb, ${cor} 14%, #ffffff)` }}>{lista.length}</span>
                            </div>
                            {!recolhida && (
                                <div className="kanban-column-content">
                                    {lista.length === 0 ? (
                                        <div style={{ padding: '1rem', textAlign: 'center', fontSize: '0.8rem', color: '#94a3b8' }}>Nenhum parceiro nesta etapa</div>
                                    ) : lista.map((card) => (
                                        <CardFunil key={card.id} card={card} onAbrir={onAbrir} onCadastrar={onCadastrar} saldo={card.tipo === 'convite' ? null : (saldos?.[card.registro?.id] ?? (saldos ? 0 : null))} />
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
