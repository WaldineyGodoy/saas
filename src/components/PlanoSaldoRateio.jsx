import React from 'react';

// Plano da UC saldo (regra em src/lib/planoSaldoRateio.js): para cada mês de sobra
// dos próximos 12, qual UC deve ser a "saldo remanescente" da lista de rateio e até
// quando a lista tem de sair. Só apresentação: recebe o plano pronto.

const COR = {
    texto: '#0f172a', suave: '#475569', eixo: '#64748b', linha: '#f1f5f9', borda: '#e2e8f0',
    marinho: '#003366', verde: '#16a34a', vermelho: '#dc2626', ambar: '#b45309',
};

const num = (v) => Math.round(v || 0).toLocaleString('pt-BR');
const kwh = (v) => `${num(v)} kWh`;
const data = (d) => (d ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-');
const nomeUc = (u) => (u ? `${u.numero}${u.prioridade ? ` · prior. ${u.prioridade}` : ''}` : 'nenhuma');

const SITUACAO = {
    trocar: { rotulo: 'Trocar', cor: '#fff', fundo: COR.marinho, borda: COR.marinho },
    manter: { rotulo: 'Mantém', cor: COR.suave, fundo: '#f8fafc', borda: COR.borda },
    pequena: { rotulo: 'Sobra pequena', cor: COR.eixo, fundo: '#f8fafc', borda: COR.borda },
    perdido: { rotulo: 'Prazo passou', cor: COR.vermelho, fundo: '#fef2f2', borda: '#fecaca' },
};

const ESTILO = `
.psr-tabela { width: 100%; border-collapse: collapse; font-size: 0.8rem; font-variant-numeric: tabular-nums; }
.psr-tabela th { text-align: left; font-size: 0.7rem; font-weight: 700; color: ${COR.eixo}; padding: 0 0.6rem 0.45rem; white-space: nowrap; }
.psr-tabela td { padding: 0.6rem; border-top: 1px solid ${COR.linha}; vertical-align: top; color: ${COR.texto}; }
.psr-tabela .psr-num { text-align: right; white-space: nowrap; }
.psr-aviso { border-radius: 10px; padding: 0.7rem 0.85rem; font-size: 0.8rem; line-height: 1.5; }
`;

function Aviso({ tom = 'ambar', children }) {
    const tons = {
        ambar: { fundo: '#fffbeb', borda: '#fde68a', cor: '#78350f' },
        vermelho: { fundo: '#fef2f2', borda: '#fecaca', cor: '#7f1d1d' },
        neutro: { fundo: '#f8fafc', borda: COR.borda, cor: COR.suave },
    };
    const t = tons[tom] || tons.neutro;
    return <div className="psr-aviso" style={{ background: t.fundo, border: `1px solid ${t.borda}`, color: t.cor }}>{children}</div>;
}

function Chip({ situacao }) {
    const s = SITUACAO[situacao] || SITUACAO.manter;
    return (
        <span style={{ display: 'inline-block', padding: '0.12rem 0.5rem', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 700, color: s.cor, background: s.fundo, border: `1px solid ${s.borda}`, whiteSpace: 'nowrap' }}>
            {s.rotulo}
        </span>
    );
}

/**
 * @param {{ plano: ReturnType<import('../lib/planoSaldoRateio').planoSaldo>,
 *   listaAberta?: { protocolo?: string, status: string }|null }} props
 */
export default function PlanoSaldoRateio({ plano, listaAberta = null }) {
    if (!plano) return null;
    if (!plano.disponivel) {
        if (plano.motivo !== 'porcentagem') return null;
        return (
            <section style={{ marginTop: '1.5rem' }}>
                <Aviso tom="neutro">O plano da UC saldo vale para rateio por prioridade. Esta usina rateia por porcentagem.</Aviso>
            </section>
        );
    }

    const trocas = plano.eventos.filter((e) => e.situacao === 'trocar');
    const ganho = Math.max(0, plano.descobertoSem - plano.descobertoCom) + Math.max(0, plano.guardadoCom - plano.guardadoSem);
    const [saida1, saida2] = plano.receptoresSaida;

    return (
        <section style={{ marginTop: '1.75rem', paddingTop: '1.25rem', borderTop: `1px solid ${COR.borda}` }} aria-labelledby="psr-titulo">
            <style>{ESTILO}</style>
            <h4 id="psr-titulo" style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: COR.texto }}>Plano da UC saldo</h4>
            <p style={{ margin: '0.25rem 0 1rem', fontSize: '0.78rem', color: COR.suave, lineHeight: 1.55, maxWidth: '100ch' }}>
                A sobra do mês vira crédito na UC marcada como saldo remanescente da lista em vigor na leitura da UG
                {plano.diaLeituraUG ? ` (dia ${plano.diaLeituraUG})` : ''}. Esse crédito só serve para a própria UC, então a UC saldo deve ser a que fica descoberta depois.
            </p>

            <div style={{ display: 'grid', gap: '0.6rem', marginBottom: '1rem' }}>
                {plano.saldoParado && (
                    <Aviso>
                        A UC saldo de hoje, <strong>{nomeUc(plano.saldoParado.uc)}</strong>,
                        {plano.saldoParado.usoPrevisto > 0
                            ? <> tem <strong>{kwh(plano.saldoParado.kwh)}</strong> acumulados e deve usar só {kwh(plano.saldoParado.usoPrevisto)} nos próximos 12 meses.</>
                            : <> não fica descoberta nos próximos 12 meses{plano.saldoParado.kwh > 0 ? <>: os <strong>{kwh(plano.saldoParado.kwh)}</strong> acumulados nela ficam parados</> : ' e não usaria a sobra'}.</>}
                        {' '}Crédito acumulado não passa para outra UC.
                    </Aviso>
                )}
                {listaAberta && trocas.length > 0 && (
                    <Aviso tom="vermelho">
                        Há uma lista desta usina em processamento na distribuidora{listaAberta.protocolo ? ` (protocolo ${listaAberta.protocolo})` : ''}.
                        {' '}A troca só pode ser enviada depois que ela concluir.
                    </Aviso>
                )}
                {plano.semDiaLeitura && (
                    <Aviso tom="neutro">A UG está sem dia de leitura no cadastro. Os prazos abaixo usam o dia 1: confira antes de enviar.</Aviso>
                )}
            </div>

            {plano.eventos.length === 0 ? (
                <Aviso tom="neutro">Nenhum mês com sobra nos próximos 12 meses: não há saldo para direcionar.</Aviso>
            ) : (
                <div style={{ overflowX: 'auto' }}>
                    <table className="psr-tabela">
                        <thead>
                            <tr>
                                <th scope="col">Mês da sobra</th>
                                <th scope="col" className="psr-num">Sobra</th>
                                <th scope="col">UC saldo</th>
                                <th scope="col" className="psr-num">Cobre depois</th>
                                <th scope="col">Enviar a lista até</th>
                                <th scope="col">Situação</th>
                            </tr>
                        </thead>
                        <tbody>
                            {plano.eventos.map((e) => (
                                <tr key={`${e.ano}-${e.mes}`}>
                                    <td style={{ fontWeight: 700 }}>{e.rotulo}/{String(e.ano).slice(2)}</td>
                                    <td className="psr-num" style={{ fontWeight: 700, color: COR.verde }}>+{num(e.sobra)}</td>
                                    <td>
                                        <div style={{ fontWeight: 700 }}>{nomeUc(e.uc)}</div>
                                        {e.situacao === 'trocar' && e.ucAnterior && (
                                            <div style={{ fontSize: '0.72rem', color: COR.eixo }}>no lugar de {nomeUc(e.ucAnterior)}</div>
                                        )}
                                    </td>
                                    <td className="psr-num">{e.cobre > 0 ? kwh(e.cobre) : '-'}</td>
                                    <td>
                                        {e.situacao === 'trocar' ? <strong>{data(e.envioAte)}</strong> : <span style={{ color: COR.eixo }}>sem envio</span>}
                                        <div style={{ fontSize: '0.72rem', color: COR.eixo }}>leitura da UG {data(e.leitura)}</div>
                                    </td>
                                    <td><Chip situacao={e.situacao} /></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 2rem', marginTop: '1rem', fontSize: '0.8rem', color: COR.suave }}>
                <div>
                    Sem compensar nos próximos 12 meses: <strong style={{ color: COR.vermelho }}>{kwh(plano.descobertoSem)}</strong> sem o plano,
                    {' '}<strong style={{ color: plano.descobertoCom < plano.descobertoSem ? COR.verde : COR.vermelho }}>{kwh(plano.descobertoCom)}</strong> com o plano
                </div>
                {plano.guardadoCom > plano.guardadoSem && (
                    <div>Crédito guardado para os meses seguintes: <strong style={{ color: COR.texto }}>{kwh(plano.guardadoCom)}</strong></div>
                )}
                {ganho > 0 && <div>Total que passa a ser usado: <strong style={{ color: COR.verde }}>{kwh(ganho)}</strong></div>}
            </div>

            {saida1 && (
                <p style={{ margin: '1rem 0 0', fontSize: '0.78rem', color: COR.suave, lineHeight: 1.55, maxWidth: '100ch' }}>
                    <strong style={{ color: COR.texto }}>Se uma UC sair do grupo</strong> (encerramento ou troca de titularidade de volta ao assinante), o saldo dela vai para a UC que a Associação indicar.
                    {' '}Indique a <strong style={{ color: COR.texto }}>{nomeUc(saida1)}</strong> ({kwh(saida1.falta)} descobertos em 12 meses)
                    {saida2 ? <>; se for ela que sai, a <strong style={{ color: COR.texto }}>{nomeUc(saida2)}</strong></> : ''}.
                </p>
            )}

            <p style={{ margin: '0.75rem 0 0', fontSize: '0.75rem', color: COR.eixo, lineHeight: 1.6, maxWidth: '110ch' }}>
                <strong style={{ color: COR.suave }}>Como trocar:</strong> no cadastro da UC indicada, marque "Utilizar Saldo Remanescente" e desmarque na UC anterior; depois clique em "Processar lista agora" neste modal e envie a lista à distribuidora. O corte da quinzena não gera a lista só pela troca da UC saldo.
                {' '}<strong style={{ color: COR.suave }}>Prazo:</strong> a data mais cedo entre a regra da ANEEL (REN 1.000, art. 655-H, § 1º: a alteração vale no ciclo de faturamento seguinte ao do pedido) e os {plano.diasCosern} dias que a Cosern tem levado para concluir a lista.
                {' '}<strong style={{ color: COR.suave }}>Limite:</strong> no máximo {plano.maxTrocas} trocas em 12 meses, nas sobras que mais rendem.
                {' '}A previsão usa a geração estimada e o consumo projetado das UCs: confira antes de cada envio.
            </p>
        </section>
    );
}
