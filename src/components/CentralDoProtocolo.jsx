import { useCallback, useEffect, useState } from 'react';
import { PhoneCall, ExternalLink, RotateCcw, Ban, Loader2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useUI } from '../contexts/UIContext';
import AcionarDistribuidoraModal from './AcionarDistribuidoraModal';
import {
    STATUS_TAREFA, TIPOS_PEDIDO, DESKCOMM_INBOX, tarefaEmAndamento,
    tarefasDosProtocolos, cancelarTarefa, devolverAoAgente,
} from '../lib/centralAtendimento';

/**
 * Atendimento com a distribuidora dentro do protocolo: o estado das tarefas do
 * agente da central (deste protocolo e dos sub-protocolos), o resumo, o link da
 * conversa no Deskcomm e as ações (acionar, acompanhar, devolver, cancelar).
 *
 * Props: protocol (linha de protocols), childIds (ids dos sub-protocolos),
 *        consumerUnitId e invoiceId resolvidos pelo ProtocolModal, onMudou().
 */
export default function CentralDoProtocolo({ protocol, childIds = [], consumerUnitId, invoiceId = null, onMudou }) {
    const { showAlert, showConfirm } = useUI();
    const [tarefas, setTarefas] = useState([]);
    const [carregando, setCarregando] = useState(true);
    const [acionar, setAcionar] = useState(null); // { tipos, tipoInicial, titulo }
    const [ocupado, setOcupado] = useState(null);

    const ids = [protocol?.id, ...childIds].filter(Boolean);
    const chave = ids.join(',');

    const carregar = useCallback(async () => {
        setCarregando(true);
        try {
            setTarefas(await tarefasDosProtocolos(supabase, chave ? chave.split(',') : []));
        } catch (e) {
            console.error('Erro ao ler tarefas da central:', e);
        } finally {
            setCarregando(false);
        }
    }, [chave]);

    useEffect(() => { carregar(); }, [carregar]);

    if (!protocol?.id || !consumerUnitId) return null;

    const emAndamento = tarefas.find(tarefaEmAndamento);
    const temNumero = !!protocol.protocol_number;

    const mudou = () => { carregar(); onMudou?.(); };

    const devolver = async (t) => {
        setOcupado(t.id);
        try {
            await devolverAoAgente(supabase, t.id);
            showAlert('Atendimento devolvido ao agente.', 'success');
            mudou();
        } catch (e) { showAlert(e.message, 'error'); } finally { setOcupado(null); }
    };

    const cancelar = async (t) => {
        const ok = await showConfirm('Cancelar este atendimento com a distribuidora? A conversa no Deskcomm continua visível, mas o agente para.', 'Cancelar atendimento');
        if (!ok) return;
        setOcupado(t.id);
        try {
            await cancelarTarefa(supabase, t.id, 'cancelado pela equipe no protocolo');
            showAlert('Atendimento cancelado.', 'success');
            mudou();
        } catch (e) { showAlert(e.message, 'error'); } finally { setOcupado(null); }
    };

    const rotuloTipo = (id) => TIPOS_PEDIDO.find((t) => t.id === id)?.label || id;

    return (
        <div style={{ border: '1px solid #bfdbfe', background: '#f8fbff', borderRadius: '12px', padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1e3a8a', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <PhoneCall size={16} /> Atendimento com a distribuidora
                </span>
                {!emAndamento && (
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        {temNumero ? (
                            <button type="button" onClick={() => setAcionar({ tipos: ['acompanhar'], tipoInicial: 'acompanhar', titulo: 'Acompanhar com a distribuidora' })}
                                style={botao('#2563eb')}>
                                <PhoneCall size={14} /> Acompanhar com a distribuidora
                            </button>
                        ) : (
                            <button type="button" onClick={() => setAcionar({ tipos: ['reclamacao', 'consulta'], tipoInicial: invoiceId ? 'reclamacao' : 'consulta', titulo: 'Acionar a distribuidora' })}
                                style={botao('#2563eb')}>
                                <PhoneCall size={14} /> Acionar a distribuidora
                            </button>
                        )}
                    </div>
                )}
            </div>

            {carregando ? (
                <span style={{ fontSize: '0.8rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <Loader2 size={14} className="animate-spin" /> Carregando…
                </span>
            ) : tarefas.length === 0 ? (
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                    Nenhum atendimento do agente da central neste protocolo.
                </span>
            ) : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    {tarefas.map((t) => {
                        const st = STATUS_TAREFA[t.status] || STATUS_TAREFA.encerrado;
                        return (
                            <li key={t.id} style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.65rem 0.8rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '0.15rem 0.5rem', borderRadius: '999px', color: st.color, background: st.bg }}>{st.label}</span>
                                    <span style={{ fontSize: '0.8rem', color: '#334155', fontWeight: 600 }}>{rotuloTipo(t.tipo)}</span>
                                    <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                        {new Date(t.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                    {t.protocolo_distribuidora && (
                                        <span style={{ fontSize: '0.75rem', color: '#166534' }}>
                                            Protocolo {t.protocolo_distribuidora}{t.prazo_dias ? ` · ${t.prazo_dias} dias` : ''}
                                        </span>
                                    )}
                                </div>
                                {t.status === 'precisa_equipe' && t.motivo_equipe && (
                                    <span style={{ fontSize: '0.8rem', color: '#991b1b' }}>{t.motivo_equipe}</span>
                                )}
                                {t.resumo && <span style={{ fontSize: '0.8rem', color: '#334155', whiteSpace: 'pre-wrap' }}>{t.resumo}</span>}
                                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                                    {t.conversation_id && (
                                        <a href={DESKCOMM_INBOX + t.conversation_id} target="_blank" rel="noopener noreferrer" style={{ ...botao('#475569', true), textDecoration: 'none' }}>
                                            <ExternalLink size={13} /> Ver conversa
                                        </a>
                                    )}
                                    {t.status === 'precisa_equipe' && (
                                        <button type="button" disabled={ocupado === t.id} onClick={() => devolver(t)} style={botao('#2563eb', true)}>
                                            <RotateCcw size={13} /> Devolver ao agente
                                        </button>
                                    )}
                                    {tarefaEmAndamento(t) && (
                                        <button type="button" disabled={ocupado === t.id} onClick={() => cancelar(t)} style={botao('#b91c1c', true)}>
                                            <Ban size={13} /> Cancelar
                                        </button>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}

            {acionar && (
                <AcionarDistribuidoraModal
                    consumerUnitId={consumerUnitId}
                    invoiceId={invoiceId}
                    protocolId={protocol.id}
                    tiposPermitidos={acionar.tipos}
                    tipoInicial={acionar.tipoInicial}
                    titulo={acionar.titulo}
                    contextoInicial={acionar.tipoInicial === 'acompanhar' ? '' : (protocol.description || '')}
                    onClose={() => setAcionar(null)}
                    onAcionado={mudou}
                />
            )}
        </div>
    );
}

function botao(cor, contorno = false) {
    return {
        display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.78rem', fontWeight: 600,
        padding: '0.35rem 0.7rem', borderRadius: '8px', cursor: 'pointer',
        border: `1px solid ${cor}`, background: contorno ? 'white' : cor, color: contorno ? cor : 'white',
    };
}
