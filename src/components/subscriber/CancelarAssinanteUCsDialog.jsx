import { UC_STATUS_LABEL } from '../../lib/etapaAtivacao';

// Pergunta o que fazer com as UCs de um assinante que está sendo cancelado.
export default function CancelarAssinanteUCsDialog({ assinante, ucs, ocupado, onCancelar, onTransferir, onVoltar }) {
    const botao = (cor, preenchido) => ({
        padding: '0.65rem 1rem', borderRadius: '10px', fontWeight: 700, fontSize: '0.85rem',
        cursor: ocupado ? 'default' : 'pointer', opacity: ocupado ? 0.6 : 1,
        border: `1px solid ${cor}`, background: preenchido ? cor : 'white', color: preenchido ? 'white' : cor,
    });
    return (
        <div style={{
            position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 3000,
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem'
        }}>
            <div role="dialog" aria-modal="true" style={{
                background: 'white', borderRadius: '16px', maxWidth: '520px', width: '100%',
                padding: '1.5rem', boxShadow: '0 20px 40px rgba(0,0,0,0.25)'
            }}>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: '#1e293b' }}>
                    Cancelar {assinante || 'assinante'}
                </h3>
                <p style={{ margin: '0.75rem 0', fontSize: '0.9rem', color: '#475569', lineHeight: 1.5 }}>
                    Há uma ou mais UCs vinculadas a esse assinante. Deseja cancelar as UCs também ou transferir para outro assinante?
                </p>
                <ul style={{ margin: '0 0 1rem', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    {ucs.map(uc => (
                        <li key={uc.id} style={{
                            display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.82rem',
                            background: '#f8fafc', borderRadius: '8px', padding: '0.4rem 0.6rem', color: '#334155'
                        }}>
                            <b>UC {uc.numero_uc}</b>
                            <span>{UC_STATUS_LABEL[uc.status] || uc.status}{uc.usina ? ` · ${uc.usina}` : ''}</span>
                        </li>
                    ))}
                </ul>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <button type="button" disabled={ocupado} onClick={onCancelar} style={botao('#dc2626', true)}>
                        {ocupado ? 'Cancelando…' : 'Cancelar as UCs e desvincular das usinas'}
                    </button>
                    <button type="button" disabled={ocupado} onClick={onTransferir} style={botao('#1d4ed8', false)}>
                        Transferir para outro assinante
                    </button>
                    <button type="button" disabled={ocupado} onClick={onVoltar} style={botao('#64748b', false)}>
                        Voltar sem cancelar o assinante
                    </button>
                </div>
            </div>
        </div>
    );
}
