import React from 'react';
import { decidirAcao, textoDaAcao } from '../lib/roboUcSaldo';

// Robô da UC saldo na tela Lista de Rateio: liga/desliga e o que ele faz em cada usina,
// pela mesma regra que roda no servidor (robo-uc-saldo).

const ORDEM = ['agir', 'avisar', 'esperar', 'sincronizar', 'nada'];

export default function PainelRoboUcSaldo({ estrategias, config, hoje, salvando = false, aoAlternar }) {
    const linhas = estrategias
        .map(({ usina, e }) => {
            const d = decidirAcao(e, { hoje, antecedencia: config.antecedencia_dias });
            return { usina, d, texto: textoDaAcao(d, e) };
        })
        .sort((a, b) => ORDEM.indexOf(a.d.acao) - ORDEM.indexOf(b.d.acao));
    const comTarefa = linhas.filter((l) => l.d.acao !== 'nada').length;

    return (
        <section aria-label="Robô da UC saldo" style={{ marginBottom: '1.25rem', padding: '0.9rem 1.1rem', borderRadius: '12px', background: 'white', border: '1px solid #e2e8f0', color: '#334155', fontSize: '0.85rem', lineHeight: 1.5 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <strong style={{ color: '#1e293b' }}>Robô da UC saldo</strong>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, borderRadius: '999px', padding: '0.1rem 0.6rem', color: config.ativo ? '#166534' : '#475569', background: config.ativo ? '#dcfce7' : '#e2e8f0' }}>{config.ativo ? 'Ligado' : 'Desligado'}</span>
                <button type="button" onClick={aoAlternar} disabled={salvando} style={{ marginLeft: 'auto', padding: '0.45rem 0.9rem', borderRadius: '10px', border: '1px solid #cbd5e1', background: 'white', color: '#334155', fontSize: '0.82rem', fontWeight: 600, cursor: salvando ? 'default' : 'pointer', opacity: salvando ? 0.6 : 1 }}>
                    {config.ativo ? 'Desligar' : 'Ligar'}
                </button>
            </div>
            <p style={{ margin: '0.35rem 0 0', color: '#475569' }}>
                Troca a UC saldo e gera a lista {config.antecedencia_dias} dias antes do prazo de envio. O envio no portal é da equipe.
            </p>
            <details style={{ marginTop: '0.5rem' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                    {config.ativo ? 'O que ele vai fazer' : 'O que ele faria'}: {comTarefa === 0 ? 'nada por enquanto' : `${comTarefa} ${comTarefa === 1 ? 'usina' : 'usinas'} com tarefa`}
                </summary>
                <ul style={{ margin: '0.4rem 0 0', padding: 0, listStyle: 'none' }}>
                    {linhas.map(({ usina, d, texto }) => (
                        <li key={usina.id} style={{ padding: '0.4rem 0', borderTop: '1px solid #f1f5f9', color: d.urgente ? '#b45309' : d.acao === 'nada' ? '#64748b' : '#334155' }}>
                            <b>{usina.name}</b>: {texto}
                        </li>
                    ))}
                </ul>
            </details>
        </section>
    );
}
