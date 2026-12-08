import { useState } from 'react';
import { X, PhoneCall, Loader2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useUI } from '../contexts/UIContext';
import { acionarDistribuidora, TIPOS_PEDIDO } from '../lib/centralAtendimento';

/**
 * Pede ao agente da central que acione a distribuidora (consulta, reclamação ou
 * acompanhamento). A RPC cria o protocolo quando não há um, põe a tarefa na fila e
 * escreve no histórico da UC, do protocolo e da conta.
 *
 * Props:
 *  - consumerUnitId (obrigatório), invoiceId, protocolId
 *  - tiposPermitidos: subconjunto de ['consulta','reclamacao','acompanhar']
 *  - tipoInicial, contextoInicial, titulo
 *  - onClose(), onAcionado(tarefa)
 */
export default function AcionarDistribuidoraModal({
    consumerUnitId,
    invoiceId = null,
    protocolId = null,
    tiposPermitidos = ['consulta', 'reclamacao'],
    tipoInicial,
    contextoInicial = '',
    titulo = 'Acionar a distribuidora',
    onClose,
    onAcionado,
}) {
    const { showAlert } = useUI();
    const tipos = TIPOS_PEDIDO.filter((t) => tiposPermitidos.includes(t.id));
    const [tipo, setTipo] = useState(tipoInicial && tiposPermitidos.includes(tipoInicial) ? tipoInicial : tipos[0]?.id);
    const [contexto, setContexto] = useState(contextoInicial);
    const [enviando, setEnviando] = useState(false);

    const valido = contexto.trim().length >= 5 && !!tipo;

    const enviar = async () => {
        if (!valido || enviando) return;
        setEnviando(true);
        try {
            const tarefa = await acionarDistribuidora(supabase, {
                consumerUnitId, tipo, contexto: contexto.trim(), protocolId, invoiceId,
            });
            showAlert('Pedido enviado ao agente da central. Ele entra na fila da distribuidora e o andamento aparece no protocolo e no histórico da UC.', 'success');
            onAcionado?.(tarefa);
            onClose?.();
        } catch (e) {
            showAlert(e.message, 'error');
        } finally {
            setEnviando(false);
        }
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="acionar-distribuidora-titulo"
            style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000, padding: '1rem' }}
            onClick={(e) => { if (e.target === e.currentTarget && !enviando) onClose?.(); }}
        >
            <div style={{ background: 'white', borderRadius: '14px', width: '100%', maxWidth: '520px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem 1.25rem', borderBottom: '1px solid #e2e8f0' }}>
                    <h3 id="acionar-distribuidora-titulo" style={{ margin: 0, fontSize: '1.05rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <PhoneCall size={18} color="#2563eb" /> {titulo}
                    </h3>
                    <button type="button" onClick={onClose} disabled={enviando} aria-label="Fechar" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                        <X size={20} />
                    </button>
                </div>

                <div style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <p style={{ margin: 0, fontSize: '0.85rem', color: '#475569' }}>
                        O agente da central conversa com a distribuidora pelo WhatsApp, como B2W procuradora do titular, e registra o protocolo aqui no CRM.
                    </p>

                    {tipos.length > 1 && (
                        <fieldset style={{ border: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <legend style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155', marginBottom: '0.35rem' }}>O que pedir</legend>
                            {tipos.map((t) => (
                                <label key={t.id} style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', padding: '0.6rem 0.75rem', borderRadius: '10px', cursor: 'pointer', border: `1px solid ${tipo === t.id ? '#93c5fd' : '#e2e8f0'}`, background: tipo === t.id ? '#eff6ff' : 'white' }}>
                                    <input type="radio" name="tipo-pedido" value={t.id} checked={tipo === t.id} onChange={() => setTipo(t.id)} style={{ marginTop: '0.2rem' }} />
                                    <span>
                                        <span style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, color: '#0f172a' }}>{t.label}</span>
                                        <span style={{ display: 'block', fontSize: '0.78rem', color: '#64748b' }}>{t.ajuda}</span>
                                    </span>
                                </label>
                            ))}
                        </fieldset>
                    )}

                    <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155' }}>Contexto para o agente</span>
                        <textarea
                            value={contexto}
                            onChange={(e) => setContexto(e.target.value)}
                            rows={4}
                            maxLength={2000}
                            placeholder="Ex.: a leitura de outubro veio 30% acima da média e os créditos da usina não foram compensados."
                            style={{ resize: 'vertical', padding: '0.6rem 0.75rem', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.875rem', fontFamily: 'inherit' }}
                        />
                        <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Em uma ou duas frases: o que está errado e o que a distribuidora precisa fazer.</span>
                    </label>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', padding: '0.9rem 1.25rem', borderTop: '1px solid #e2e8f0', background: '#f8fafc' }}>
                    <button type="button" onClick={onClose} disabled={enviando} style={{ padding: '0.55rem 1rem', borderRadius: '8px', border: '1px solid #cbd5e1', background: 'white', cursor: 'pointer', fontSize: '0.875rem' }}>
                        Agora não
                    </button>
                    <button type="button" onClick={enviar} disabled={!valido || enviando} style={{ padding: '0.55rem 1rem', borderRadius: '8px', border: 'none', background: valido ? '#2563eb' : '#93c5fd', color: 'white', cursor: valido ? 'pointer' : 'not-allowed', fontSize: '0.875rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        {enviando ? <Loader2 size={16} className="animate-spin" /> : <PhoneCall size={16} />}
                        Enviar ao agente
                    </button>
                </div>
            </div>
        </div>
    );
}
