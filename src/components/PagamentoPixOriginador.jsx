import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { brl } from '../lib/extratoOriginador';
import { valorPagamentoValido } from '../lib/pagamentoOriginador';

const ROTULO_STATUS = { pending: 'Aguardando autorização na Asaas', completed: 'Pago', failed: 'Falhou', reversed: 'Estornado' };

/**
 * Painel de pagamento PIX (Asaas) das comissões do originador, aberto pelo
 * card "A receber" da aba Rede (dono, 11/12/2026). A chave é a SALVA no
 * cadastro (a função ignora chave vinda da tela) e o valor não passa do saldo
 * menos o que já está em transferência.
 */
export default function PagamentoPixOriginador({ originator, saldo, onPago, onFechar }) {
    const [transferencias, setTransferencias] = useState([]);
    const [valor, setValor] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [mensagem, setMensagem] = useState(null);

    const pendente = transferencias.filter((t) => t.status === 'pending').reduce((a, t) => a + Number(t.amount || 0), 0);
    const disponivel = Math.max(Math.round((Number(saldo || 0) - pendente) * 100) / 100, 0);

    const carregar = useCallback(async () => {
        const { data } = await supabase.from('financial_transfers').select('id, amount, status, created_at')
            .eq('destination_type', 'originator').eq('destination_id', originator.id)
            .order('created_at', { ascending: false }).limit(5);
        setTransferencias(data || []);
    }, [originator.id]);

    useEffect(() => { carregar(); }, [carregar]);
    useEffect(() => { setValor((v) => (v === '' && disponivel > 0 ? disponivel.toFixed(2) : v)); }, [disponivel]);

    const pagar = async () => {
        setMensagem(null);
        const v = Number(String(valor).replace(',', '.'));
        const erro = valorPagamentoValido(v, disponivel);
        if (erro) { setMensagem({ tipo: 'erro', texto: erro }); return; }
        if (!originator.pix_key) { setMensagem({ tipo: 'erro', texto: 'Sem chave PIX salva no cadastro. Cadastre na aba Financeiro e salve.' }); return; }
        const ok = window.confirm(
            `Enviar PIX de ${brl(v)} para ${originator.name}?\n\nChave (${originator.pix_key_type || 'cpf'}): ${originator.pix_key}\n\nO dinheiro sai da conta Asaas da B2W.`
        );
        if (!ok) return;
        setEnviando(true);
        try {
            const { data, error } = await supabase.functions.invoke('transfer-asaas-pix', {
                body: { originatorId: originator.id, amount: v, description: 'Pagamento de comissão B2W Energia' },
            });
            if (error || data?.error) {
                let texto = data?.error || error?.message || 'Falha ao enviar o PIX.';
                try { const corpo = await error?.context?.json?.(); if (corpo?.error) texto = corpo.error; } catch { /* corpo já lido */ }
                throw new Error(texto);
            }
            setMensagem({
                tipo: 'ok',
                texto: data.status === 'PENDING'
                    ? 'Transferência criada. Autorize no app da Asaas; o saldo baixa quando ela for confirmada.'
                    : 'PIX enviado. O saldo foi baixado.',
            });
            setValor('');
            await carregar();
            onPago?.();
        } catch (e) {
            setMensagem({ tipo: 'erro', texto: e.message });
        } finally {
            setEnviando(false);
        }
    };

    const bloqueado = enviando || disponivel <= 0 || !originator.pix_key;

    return (
        <div style={{ border: '1px solid #cbd5e1', borderRadius: '12px', background: '#f8fafc', padding: '1rem 1.1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '1rem', flexWrap: 'wrap' }}>
                <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#0f172a' }}>Pagar via PIX pela Asaas</div>
                <div style={{ fontSize: '0.8rem', color: '#475569' }}>
                    Disponível <strong style={{ color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{brl(disponivel)}</strong>
                    {pendente > 0 && <> · em transferência <strong style={{ color: '#b45309', fontVariantNumeric: 'tabular-nums' }}>{brl(pendente)}</strong></>}
                </div>
            </div>

            <div style={{ fontSize: '0.8rem', color: '#475569' }}>
                {originator.pix_key
                    ? <>Chave do cadastro: <strong style={{ color: '#0f172a' }}>{originator.pix_key}</strong> ({originator.pix_key_type || 'cpf'})</>
                    : <span style={{ color: '#b91c1c' }}>Sem chave PIX salva. Cadastre na aba Financeiro e salve antes de pagar.</span>}
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <label htmlFor="pix-valor-originador" style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155' }}>Valor (R$)</label>
                <input
                    id="pix-valor-originador"
                    value={valor}
                    onChange={(e) => setValor(e.target.value)}
                    inputMode="decimal"
                    style={{ padding: '0.5rem 0.7rem', border: '1px solid #cbd5e1', borderRadius: '8px', width: '130px', fontVariantNumeric: 'tabular-nums', background: 'white' }}
                />
                <button type="button" onClick={pagar} disabled={bloqueado}
                    style={{ padding: '0.5rem 1rem', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '0.85rem', color: 'white', background: bloqueado ? '#94a3b8' : 'var(--color-blue, #003366)', cursor: bloqueado ? 'not-allowed' : 'pointer' }}>
                    {enviando ? 'Enviando…' : 'Confirmar PIX'}
                </button>
                <button type="button" onClick={onFechar}
                    style={{ padding: '0.5rem 0.8rem', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', color: '#334155', fontSize: '0.85rem', cursor: 'pointer' }}>
                    Cancelar
                </button>
            </div>

            {mensagem && <div role="status" style={{ fontSize: '0.82rem', fontWeight: 600, color: mensagem.tipo === 'erro' ? '#b91c1c' : '#15803d' }}>{mensagem.texto}</div>}

            {transferencias.length > 0 && (
                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '0.6rem', fontSize: '0.78rem', color: '#475569', display: 'grid', gridTemplateColumns: 'auto auto 1fr', columnGap: '1rem', rowGap: '0.2rem' }}>
                    <span style={{ gridColumn: '1 / -1', fontWeight: 700, color: '#334155' }}>Últimas transferências</span>
                    {transferencias.map((t) => (
                        <React.Fragment key={t.id}>
                            <span>{new Date(t.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
                            <strong style={{ fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{brl(t.amount)}</strong>
                            <span>{ROTULO_STATUS[t.status] || t.status}</span>
                        </React.Fragment>
                    ))}
                </div>
            )}
        </div>
    );
}
