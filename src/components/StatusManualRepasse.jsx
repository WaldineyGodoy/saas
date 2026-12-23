import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useUI } from '../contexts/UIContext';
import { conferirBoletosNoAsaas } from '../lib/pagarBoletoRepasse';
import { hojeEmBrasilia, CONTA_ROTULO } from '../lib/situacaoBoleto';

const campo = { padding: '0.5rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.82rem', background: 'white' };
const botao = { padding: '0.45rem 0.8rem', border: '1px solid #cbd5e1', borderRadius: '8px', background: 'white', color: '#475569', fontWeight: 600, fontSize: '0.78rem', whiteSpace: 'nowrap', cursor: 'pointer' };

/**
 * Muda a situação do repasse quando o pagamento não passou por aqui.
 *
 * A conta importa mais que o status: é ela que diz ao razão de onde o dinheiro
 * saiu. Baixar como Asaas algo pago por outro banco derruba um saldo que não
 * se mexeu.
 */
export default function StatusManualRepasse({ status, pagoVia, boleto = false, origem = 'b2w_pre_operacao', obterRepasseId, aoConcluir }) {
    const { showAlert, showConfirm } = useUI();
    const [aberto, setAberto] = useState(false);
    const [via, setVia] = useState('');
    const [data, setData] = useState(hojeEmBrasilia());
    const [ocupado, setOcupado] = useState(false);

    const enviado = status === 'enfileirado';
    const pago = status === 'pago';

    const definir = async (novo, conta = null, dia = null) => {
        setOcupado(true);
        try {
            const id = await obterRepasseId();
            const { error } = await supabase.rpc('fn_repasse_arrendamento_definir_status', {
                p_pagamento_id: id, p_status: novo, p_via: conta, p_pago_em: dia
            });
            if (error) throw error;
            setAberto(false);
            aoConcluir?.();
        } catch (e) {
            showAlert('Não foi possível alterar o status: ' + e.message, 'error');
        } finally {
            setOcupado(false);
        }
    };

    const voltar = async () => {
        const ok = await showConfirm(
            enviado
                ? 'Voltar para "a pagar"? Só faça isso se o pagamento foi recusado ou cancelado no Asaas, senão ele pode sair duas vezes.'
                : 'Desfazer a baixa? O repasse volta para "a pagar" e o lançamento é estornado no razão.',
            'Alterar status'
        );
        if (ok) definir('a_pagar');
    };

    // Pago pelo Asaas não se desfaz à mão: o dinheiro saiu de lá de verdade.
    if (pago) {
        if (!pagoVia || pagoVia === 'asaas') return null;
        return <button type="button" className="acao-status" style={botao} disabled={ocupado} onClick={voltar} title={`Pago por ${CONTA_ROTULO[pagoVia]}`}>Desfazer baixa</button>;
    }

    if (!aberto) {
        return <button type="button" className="acao-status" style={botao} onClick={() => { setVia(enviado ? 'asaas' : ''); setAberto(true); }}>Alterar status</button>;
    }

    return (
        <div className="acao-painel" style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', width: '100%', boxSizing: 'border-box', padding: '0.7rem', background: '#f1f5f9', borderRadius: '10px' }}>
            <label style={{ fontSize: '0.8rem', color: '#475569' }}>Pago pela conta{' '}
                <select style={campo} value={via} onChange={e => setVia(e.target.value)}>
                    <option value="">Escolha…</option>
                    {!enviado && <option value="btg">Banco BTG da B2W</option>}
                    {!enviado && origem === 'b2w_pre_operacao' && <option value="externa">Conta de terceiro (não é da B2W)</option>}
                    <option value="asaas">Asaas (o pagamento já saiu)</option>
                </select>
            </label>
            <label style={{ fontSize: '0.8rem', color: '#475569' }}>em{' '}
                <input type="date" style={campo} value={data} max={hojeEmBrasilia()} onChange={e => setData(e.target.value)} />
            </label>
            <button type="button" disabled={ocupado || !via || !data} onClick={() => definir('pago', via, data)}
                style={{ ...botao, border: 'none', color: 'white', background: ocupado || !via || !data ? '#94a3b8' : '#16a34a' }}>
                Marcar como pago
            </button>
            {enviado && boleto && (
                <button type="button" style={botao} disabled={ocupado} onClick={async () => {
                    setOcupado(true);
                    const ok = await conferirBoletosNoAsaas(showAlert);
                    setOcupado(false);
                    if (ok) { setAberto(false); aoConcluir?.(); }
                }}>{ocupado ? 'Conferindo…' : 'Conferir no Asaas'}</button>
            )}
            {enviado && <button type="button" style={botao} disabled={ocupado} onClick={voltar}>Voltar para a pagar</button>}
            <button type="button" style={botao} disabled={ocupado} onClick={() => setAberto(false)}>Cancelar</button>
            {via === 'externa' && (
                <span style={{ width: '100%', fontSize: '0.74rem', color: '#64748b' }}>
                    Fica como pago, sem saída de nenhum banco da B2W e sem despesa no razão.
                </span>
            )}
        </div>
    );
}
