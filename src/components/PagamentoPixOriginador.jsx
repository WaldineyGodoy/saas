import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { brl } from '../lib/extratoOriginador';
import { valorPagamentoValido } from '../lib/pagamentoOriginador';

const botaoPrimario = (bloqueado) => ({ padding: '0.5rem 1rem', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '0.85rem', color: 'white', background: bloqueado ? '#94a3b8' : 'var(--color-blue, #003366)', cursor: bloqueado ? 'not-allowed' : 'pointer' });
const botaoSecundario = { padding: '0.5rem 0.8rem', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', color: '#334155', fontSize: '0.85rem', cursor: 'pointer' };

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
    const [revisao, setRevisao] = useState(null); // valor em revisão antes de enviar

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

    // 1º passo: valida e abre a revisão dentro do painel (sem popup do navegador).
    const revisar = () => {
        setMensagem(null);
        const v = Number(String(valor).replace(',', '.'));
        const erro = valorPagamentoValido(v, disponivel);
        if (erro) { setMensagem({ tipo: 'erro', texto: erro }); return; }
        if (!originator.pix_key) { setMensagem({ tipo: 'erro', texto: 'Sem chave PIX salva no cadastro. Cadastre na aba Financeiro e salve.' }); return; }
        setRevisao(v);
    };

    // 2º passo: envia o valor revisado.
    const pagar = async () => {
        const v = revisao;
        if (v == null) return;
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
            setRevisao(null);
            await carregar();
            onPago?.();
        } catch (e) {
            setMensagem({ tipo: 'erro', texto: e.message });
            setRevisao(null);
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

            {revisao == null ? (
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                    <label htmlFor="pix-valor-originador" style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155' }}>Valor (R$)</label>
                    <input
                        id="pix-valor-originador"
                        value={valor}
                        onChange={(e) => setValor(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') revisar(); }}
                        inputMode="decimal"
                        style={{ padding: '0.5rem 0.7rem', border: '1px solid #cbd5e1', borderRadius: '8px', width: '130px', fontVariantNumeric: 'tabular-nums', background: 'white' }}
                    />
                    <button type="button" onClick={revisar} disabled={bloqueado} style={botaoPrimario(bloqueado)}>Revisar pagamento</button>
                    <button type="button" onClick={onFechar} style={botaoSecundario}>Cancelar</button>
                </div>
            ) : (
                <div role="group" aria-label="Revisão do PIX" style={{ background: 'white', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <div style={{ fontSize: '0.9rem', fontWeight: 700, color: '#0f172a' }}>Confira antes de enviar</div>
                    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: '1.25rem', rowGap: '0.35rem', fontSize: '0.84rem' }}>
                        <dt style={{ color: '#64748b' }}>Valor</dt>
                        <dd style={{ margin: 0, fontWeight: 800, fontSize: '1.05rem', color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{brl(revisao)}</dd>
                        <dt style={{ color: '#64748b' }}>Para</dt>
                        <dd style={{ margin: 0, fontWeight: 600, color: '#0f172a' }}>{originator.name}</dd>
                        <dt style={{ color: '#64748b' }}>Chave PIX</dt>
                        <dd style={{ margin: 0, color: '#0f172a' }}>{originator.pix_key} <span style={{ color: '#64748b' }}>({String(originator.pix_key_type || 'cpf').toUpperCase()})</span></dd>
                        <dt style={{ color: '#64748b' }}>Sai de</dt>
                        <dd style={{ margin: 0, color: '#0f172a' }}>Conta Asaas da B2W</dd>
                    </dl>
                    <div style={{ fontSize: '0.76rem', color: '#64748b' }}>A Asaas pode pedir autorização no app dela. O saldo baixa quando a transferência for confirmada.</div>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button type="button" onClick={pagar} disabled={enviando} style={botaoPrimario(enviando)} autoFocus>
                            {enviando ? 'Enviando…' : `Enviar PIX de ${brl(revisao)}`}
                        </button>
                        <button type="button" onClick={() => setRevisao(null)} disabled={enviando} style={botaoSecundario}>Voltar</button>
                    </div>
                </div>
            )}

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
