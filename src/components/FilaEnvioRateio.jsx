import React from 'react';
import { ordenarFila, prazoPorUsina } from '../lib/filaEnvio';

// Fila de envio na tela Lista de Rateio: o que o script leva ao portal da Cosern, em que
// ordem, e onde parou. O login no portal (captcha) é sempre de uma pessoa.

const data = (d) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

function situacaoDoEnvio(i) {
    const aberta = i.envio_protocolo ? `Solicitação ${i.envio_protocolo} aberta no portal` : '';
    if (i.lista_mudou) return { alerta: true, texto: `${aberta}, mas a lista mudou no CRM depois disso. É preciso decidir qual vale.` };
    if (i.envio_status === 'parado') return { alerta: true, texto: `Parou: ${i.envio_motivo}${aberta ? ` ${aberta}.` : ''}` };
    if (aberta) return { alerta: true, texto: `${aberta}, sem confirmação de envio. A rotina continua dela.` };
    if (i.envio_status === 'preparando') return { alerta: false, texto: 'Em preparação. Nada foi aberto no portal.' };
    return { alerta: false, texto: 'Pronta para enviar.' };
}

export default function FilaEnvioRateio({ itens, estrategias = [], ligado, salvando = false, aoAlternar }) {
    const fila = ordenarFila(itens, prazoPorUsina(estrategias));
    return (
        <section aria-label="Fila de envio à Cosern" style={{ marginBottom: '1.25rem', padding: '0.9rem 1.1rem', borderRadius: '12px', background: 'white', border: '1px solid #e2e8f0', color: '#334155', fontSize: '0.85rem', lineHeight: 1.5 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <strong style={{ color: '#1e293b' }}>Fila de envio à Cosern</strong>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, borderRadius: '999px', padding: '0.1rem 0.6rem', color: ligado ? '#166534' : '#475569', background: ligado ? '#dcfce7' : '#e2e8f0' }}>{ligado ? 'Envio ligado' : 'Envio desligado'}</span>
                <button type="button" onClick={aoAlternar} disabled={salvando} style={{ marginLeft: 'auto', padding: '0.45rem 0.9rem', borderRadius: '10px', border: '1px solid #cbd5e1', background: 'white', color: '#334155', fontSize: '0.82rem', fontWeight: 600, cursor: salvando ? 'default' : 'pointer', opacity: salvando ? 0.6 : 1 }}>
                    {ligado ? 'Desligar envio' : 'Ligar envio'}
                </button>
            </div>
            <p style={{ margin: '0.35rem 0 0', color: '#475569' }}>
                A rotina diária abre o portal, espera o login e envia as listas desta fila. O protocolo entra no card sozinho.
            </p>
            {fila.length === 0
                ? <p style={{ margin: '0.5rem 0 0', color: '#64748b' }}>Nenhuma lista esperando envio.</p>
                : <ol style={{ margin: '0.5rem 0 0', padding: 0, listStyle: 'none' }}>
                    {fila.map((i) => {
                        const s = situacaoDoEnvio(i);
                        return (
                            <li key={i.id} style={{ padding: '0.4rem 0', borderTop: '1px solid #f1f5f9' }}>
                                <b>{i.usina}</b> · {(i.ucs || []).length} UCs{i.envioAte ? <> · enviar até <b>{data(i.envioAte)}</b></> : null}
                                <div style={{ color: s.alerta ? '#b45309' : '#475569' }}>{s.texto}</div>
                            </li>
                        );
                    })}
                </ol>}
        </section>
    );
}
