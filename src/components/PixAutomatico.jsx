import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode, Loader2, Copy, RotateCcw, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useUI } from '../contexts/UIContext';

const ROTULOS = {
    CREATED: ['Aguardando o assinante', '#fffbeb', '#92400e', '#fde68a'],
    ACTIVE: ['Ativo', '#dcfce7', '#15803d', '#bbf7d0'],
    CANCELLED: ['Cancelado', '#f1f5f9', '#475569', '#cbd5e1'],
    REFUSED: ['Recusado', '#fef2f2', '#b91c1c', '#fecaca'],
    EXPIRED: ['Expirado', '#f1f5f9', '#475569', '#cbd5e1'],
};
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataHora = (v) => new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const dia = (v) => String(v).slice(0, 10).split('-').reverse().join('/');

async function chamar(body) {
    const { data, error } = await supabase.functions.invoke('pix-automatico', { body });
    if (error) {
        const corpo = await error.context?.json?.().catch(() => null);
        throw new Error(corpo?.error || error.message);
    }
    return data;
}

/**
 * Pix Automático do assinante. A autorização é do assinante, não da UC: o
 * faturamento consolidado gera uma cobrança por mês. No modal da UC (origem
 * 'crm_uc') o mesmo painel aparece com esse aviso.
 */
export default function PixAutomatico({ subscriberId, origem = 'crm_assinante', podeEscrever = true }) {
    const { showAlert, showConfirm } = useUI();
    const [dados, setDados] = useState(null);
    const [erro, setErro] = useState(null);
    const [ocupado, setOcupado] = useState(null);
    const [qr, setQr] = useState(null);

    const carregar = useCallback(async () => {
        try {
            setErro(null);
            setDados(await chamar({ acao: 'status', subscriber_id: subscriberId }));
        } catch (e) {
            setErro(e.message);
        }
    }, [subscriberId]);

    useEffect(() => { if (subscriberId) carregar(); }, [subscriberId, carregar]);

    const aut = dados?.autorizacao;
    const payload = aut?.qr_payload;
    useEffect(() => {
        let vivo = true;
        setQr(null);
        if (payload) QRCode.toDataURL(payload, { width: 220, margin: 1 }).then((u) => { if (vivo) setQr(u); }).catch(() => {});
        return () => { vivo = false; };
    }, [payload]);

    if (!subscriberId || (dados && !dados.disponivel)) return null;

    const executar = async (acao) => {
        if (acao === 'cancelar' && !(await showConfirm(
            aut.status === 'ACTIVE'
                ? 'Cancelar o Pix Automático? As próximas faturas deixam de ser debitadas, e o assinante precisará autorizar de novo para voltar.'
                : 'Cancelar este QR Code? Ele deixa de valer.',
            'Cancelar Pix Automático'
        ))) return;
        setOcupado(acao);
        try {
            const r = await chamar({ acao, subscriber_id: subscriberId, origem });
            setDados(r);
            if (acao === 'sincronizar' && r.autorizacao?.status === 'CREATED') {
                showAlert('O assinante ainda não autorizou.', 'info');
            }
        } catch (e) {
            showAlert(`Pix Automático: ${e.message}`, 'error');
        } finally {
            setOcupado(null);
        }
    };

    const copiar = async () => {
        try {
            await navigator.clipboard.writeText(payload);
            showAlert('Código copiado.', 'success');
        } catch {
            showAlert('Não foi possível copiar. Selecione o código e copie manualmente.', 'warning');
        }
    };

    const viva = aut && ['CREATED', 'ACTIVE'].includes(aut.status);
    const [rotulo, fundo, cor, borda] = ROTULOS[aut?.status] || [];
    const vencido = aut?.status === 'CREATED' && aut.qr_expira_em && new Date(aut.qr_expira_em) < new Date();
    const botao = {
        display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.85rem', borderRadius: '8px',
        fontSize: '0.8rem', fontWeight: 700, border: '1px solid #cbd5e1', background: '#fff', color: '#475569',
        cursor: ocupado ? 'wait' : 'pointer', opacity: ocupado ? 0.7 : 1,
    };
    const principal = { ...botao, background: '#047857', borderColor: '#047857', color: '#fff' };
    const icone = (acao, normal) => (ocupado === acao ? <Loader2 size={15} className="animate-spin" /> : normal);
    const texto = { margin: 0, fontSize: '0.82rem', color: '#475569', lineHeight: 1.5, maxWidth: '65ch' };

    return (
        <section aria-label="Pix Automático" style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <QrCode size={18} color="#047857" />
                <h4 style={{ margin: 0, fontSize: '0.92rem', color: '#0f172a' }}>Pix Automático</h4>
                {rotulo && (
                    <span style={{ padding: '0.2rem 0.55rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: 700, background: fundo, color: cor, border: `1px solid ${borda}` }}>
                        {vencido ? 'QR Code vencido' : rotulo}
                    </span>
                )}
            </div>

            {dados?.ambiente === 'sandbox' && (
                <p style={{ ...texto, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', borderRadius: '8px', padding: '0.6rem 0.8rem' }}>
                    Ambiente de teste: o QR Code usa um cliente fictício e valor de teste. Não envie ao assinante; nenhuma fatura é cobrada ou baixada.
                </p>
            )}

            {erro ? (
                <p role="alert" style={{ ...texto, color: '#b91c1c' }}>Não foi possível carregar: {erro}</p>
            ) : !dados ? (
                <p style={texto}>Carregando...</p>
            ) : aut?.status === 'ACTIVE' ? (
                <p style={texto}>
                    <CheckCircle2 size={14} color="#15803d" style={{ verticalAlign: '-2px', marginRight: '0.3rem' }} />
                    Autorizado em {dataHora(aut.ativada_em)}. Débitos automáticos a partir de {dia(aut.inicio_vigencia)}.
                </p>
            ) : (
                <p style={texto}>
                    O assinante paga um QR Code uma vez e, no mesmo ato, autoriza no banco o débito das próximas faturas.
                    {origem === 'crm_uc' && ' A autorização é do assinante e vale para a fatura consolidada, com todas as UCs dele.'}
                </p>
            )}

            {payload && !vencido && (
                <div style={{ display: 'flex', gap: '1.1rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    {qr && <img src={qr} width={180} height={180} alt="QR Code do Pix Automático" style={{ border: '1px solid #e2e8f0', borderRadius: '8px' }} />}
                    <div style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.6rem', alignItems: 'flex-start' }}>
                        <strong style={{ fontSize: '1.15rem', color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{brl(aut.valor_primeira)}</strong>
                        <span style={{ fontSize: '0.8rem', color: '#475569' }}>Vale até {dataHora(aut.qr_expira_em)}</span>
                        <textarea readOnly value={payload} rows={3} aria-label="Código Pix copia e cola" onFocus={(e) => e.target.select()}
                            style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.74rem', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.5rem', resize: 'none' }} />
                        <button type="button" onClick={copiar} style={botao}><Copy size={15} /> Copiar código</button>
                    </div>
                </div>
            )}

            {podeEscrever && dados && (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {(!viva || vencido) && (
                        <button type="button" disabled={!!ocupado} onClick={() => executar('criar')} style={principal}>
                            {icone('criar', <QrCode size={15} />)} {vencido ? 'Gerar novo QR Code' : 'Ativar Pix Automático'}
                        </button>
                    )}
                    {viva && (
                        <>
                            <button type="button" disabled={!!ocupado} onClick={() => executar('sincronizar')} style={botao}>
                                {icone('sincronizar', <RotateCcw size={15} />)} Atualizar status
                            </button>
                            <button type="button" disabled={!!ocupado} onClick={() => executar('cancelar')} style={{ ...botao, color: '#b91c1c', borderColor: '#fecaca' }}>
                                {ocupado === 'cancelar' && <Loader2 size={15} className="animate-spin" />} Cancelar Pix Automático
                            </button>
                        </>
                    )}
                </div>
            )}
        </section>
    );
}
