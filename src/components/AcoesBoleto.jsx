import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useUI } from '../contexts/UIContext';
import { situacaoBoleto } from '../lib/situacaoBoleto';
import { pagarBoletoRepasse } from '../lib/pagarBoletoRepasse';
import StatusManualRepasse from './StatusManualRepasse';
import { Send } from 'lucide-react';

/** Pagar e alterar status de um boleto guardado. Usado na lista da área e no kanban. */
export default function AcoesBoleto({ boleto: b, nome, aoConcluir }) {
    const { showAlert, showConfirm } = useUI();
    const [ocupado, setOcupado] = useState(false);
    const sit = situacaoBoleto({ status: b.repasse?.status, vencimento: b.vencimento });

    // Boleto da pré-operação ainda não tem repasse: ele nasce aqui, na hora.
    const obterRepasseId = async () => {
        if (b.repasse?.id) return b.repasse.id;
        const { data, error } = await supabase.rpc('fn_boleto_arrendamento_preparar', { p_boleto_id: b.id });
        if (error) throw error;
        return data;
    };

    const pagar = async () => {
        setOcupado(true);
        const mudou = await pagarBoletoRepasse({
            linhaDigitavel: b.linha_digitavel, valor: b.valor, competencia: b.competencia,
            vencimento: b.vencimento, nome, obterRepasseId, showAlert, showConfirm
        });
        setOcupado(false);
        if (mudou) aoConcluir?.();
    };

    return (
        <>
            {(sit.id === 'atrasado' || sit.id === 'a_vencer') && (
                <button type="button" className="acao-pagar" disabled={ocupado} onClick={pagar} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem', padding: '0.45rem 0.8rem', borderRadius: '8px',
                    // Cheio só no que está atrasado: doze botões cheios não destacam nenhum.
                    border: '1px solid #15803d', background: sit.id === 'atrasado' ? '#15803d' : 'white', color: sit.id === 'atrasado' ? 'white' : '#15803d',
                    opacity: ocupado ? 0.5 : 1, fontWeight: 700, fontSize: '0.78rem', whiteSpace: 'nowrap', cursor: ocupado ? 'not-allowed' : 'pointer'
                }}>
                    <Send size={13} /> Pagar pelo Asaas
                </button>
            )}
            <StatusManualRepasse
                boleto
                status={b.repasse?.status} pagoVia={b.repasse?.pago_via} origem={b.repasse?.origem}
                obterRepasseId={obterRepasseId} aoConcluir={aoConcluir}
            />
        </>
    );
}
