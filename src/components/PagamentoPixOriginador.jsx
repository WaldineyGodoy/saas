import React, { useCallback, useEffect, useState } from 'react';
import { Send, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { brl } from '../lib/extratoOriginador';
import { valorPagamentoValido } from '../lib/pagamentoOriginador';

const ROTULO_STATUS = { pending: 'Aguardando autorização na Asaas', completed: 'Pago', failed: 'Falhou', reversed: 'Estornado' };

/**
 * Pagamento das comissões do originador por PIX pela Asaas (dono,
 * 11/12/2026). A chave é a SALVA no cadastro (a função ignora qualquer chave
 * vinda da tela) e o valor não passa do saldo a receber da 2.1.2.
 */
export default function PagamentoPixOriginador({ originator }) {
    const [saldo, setSaldo] = useState(null);
    const [transferencias, setTransferencias] = useState([]);
    const [valor, setValor] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [mensagem, setMensagem] = useState(null);

    const carregar = useCallback(async () => {
        const [s, t] = await Promise.all([
            supabase.from('view_originator_balances').select('balance').eq('originator_id', originator.id).maybeSingle(),
            supabase.from('financial_transfers').select('id, amount, status, created_at')
                .eq('destination_type', 'originator').eq('destination_id', originator.id)
                .order('created_at', { ascending: false }).limit(10),
        ]);
        const bruto = Math.round(Number(s.data?.balance || 0) * 100) / 100;
        const lista = t.data || [];
        const pendente = lista.filter((x) => x.status === 'pending').reduce((a, x) => a + Number(x.amount || 0), 0);
        const disponivel = Math.max(Math.round((bruto - pendente) * 100) / 100, 0);
        setSaldo({ bruto, pendente, disponivel });
        setTransferencias(lista);
        setValor((v) => (v === '' ? (disponivel > 0 ? disponivel.toFixed(2) : '') : v));
    }, [originator.id]);

    useEffect(() => { carregar(); }, [carregar]);

    const pagar = async () => {
        setMensagem(null);
        const v = Number(String(valor).replace(',', '.'));
        const erro = valorPagamentoValido(v, saldo?.disponivel ?? 0);
        if (erro) { setMensagem({ tipo: 'erro', texto: erro }); return; }
        if (!originator.pix_key) { setMensagem({ tipo: 'erro', texto: 'Originador sem chave PIX salva no cadastro.' }); return; }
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
                    ? 'Transferência criada na Asaas. Autorize no app da Asaas; o saldo baixa quando ela for confirmada.'
                    : 'PIX enviado. O saldo foi baixado.',
            });
            setValor('');
            await carregar();
        } catch (e) {
            setMensagem({ tipo: 'erro', texto: e.message });
        } finally {
            setEnviando(false);
        }
    };

    const caixa = { gridColumn: '1 / -1', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '1rem', background: 'white', display: 'flex', flexDirection: 'column', gap: '0.75rem' };

    return (
        <div style={caixa}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b' }}>Pagar comissões por PIX (Asaas)</h4>
                <button type="button" onClick={carregar} title="Atualizar" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#64748b' }}><RefreshCw size={16} /></button>
            </div>
            {saldo == null ? <span style={{ fontSize: '0.85rem', color: '#64748b' }}>Carregando saldo...</span> : (
                <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', fontSize: '0.85rem', color: '#475569' }}>
                    <span>Saldo a receber: <strong style={{ color: '#2563eb' }}>{brl(saldo.bruto)}</strong></span>
                    {saldo.pendente > 0 && <span>Em transferência: <strong style={{ color: '#b45309' }}>{brl(saldo.pendente)}</strong></span>}
                    <span>Disponível para pagar: <strong style={{ color: '#15803d' }}>{brl(saldo.disponivel)}</strong></span>
                </div>
            )}
            <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
                Chave salva no cadastro: <strong>{originator.pix_key || 'nenhuma'}</strong>{originator.pix_key ? ` (${originator.pix_key_type || 'cpf'})` : ''}. Alterou a chave acima? Salve antes de pagar.
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <span style={{ fontSize: '0.85rem', color: '#475569' }}>R$</span>
                <input
                    value={valor}
                    onChange={(e) => setValor(e.target.value)}
                    inputMode="decimal"
                    style={{ padding: '0.55rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: '8px', width: '140px' }}
                    aria-label="Valor do PIX"
                />
                <button
                    type="button"
                    onClick={pagar}
                    disabled={enviando || !saldo || saldo.disponivel <= 0 || !originator.pix_key}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.55rem 1rem', borderRadius: '8px', border: 'none', fontWeight: 700, color: 'white', background: enviando || !saldo || saldo.disponivel <= 0 || !originator.pix_key ? '#94a3b8' : '#16a34a', cursor: enviando ? 'wait' : 'pointer' }}
                >
                    <Send size={15} /> {enviando ? 'Enviando...' : 'Pagar via PIX'}
                </button>
            </div>
            {mensagem && <div style={{ fontSize: '0.84rem', color: mensagem.tipo === 'erro' ? '#b91c1c' : '#15803d' }}>{mensagem.texto}</div>}
            {transferencias.length > 0 && (
                <div style={{ fontSize: '0.8rem', color: '#475569' }}>
                    <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Últimas transferências</div>
                    {transferencias.map((t) => (
                        <div key={t.id} style={{ display: 'flex', gap: '1rem' }}>
                            <span>{new Date(t.created_at).toLocaleString('pt-BR')}</span>
                            <strong>{brl(t.amount)}</strong>
                            <span>{ROTULO_STATUS[t.status] || t.status}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
