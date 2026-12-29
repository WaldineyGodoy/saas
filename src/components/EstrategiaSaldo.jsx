import React, { Fragment } from 'react';
import { ArrowRight, Check, TriangleAlert } from 'lucide-react';
import { rotuloMes } from '../lib/saldoUc';
import { ordenarPorPrioridade } from '../lib/capacidadeDispersao';

// Estratégia da UC saldo contra o overbook (regra em src/lib/estrategiaSaldo.js) e o
// saldo de energia de cada UC da usina. Só apresentação: recebe tudo pronto.
// Ordem de leitura: o que fazer e até quando → quanto melhora → como funciona mês a
// mês → em que passo está → a fila, com o saldo de cada UC.

const COR = {
    texto: '#0f172a', suave: '#475569', eixo: '#64748b', linha: '#f1f5f9', borda: '#e2e8f0',
    marinho: '#003366', verde: '#16a34a', vermelho: '#dc2626', neutro: '#94a3b8',
};
const ALTURA = 64; // px de cada lado da linha do zero

const num = (v) => Math.round(v || 0).toLocaleString('pt-BR');
const kwh = (v) => `${num(v)} kWh`;
const data = (d) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const mesAno = (m) => `${m.rotulo.toLowerCase()}/${m.ano}`;

const ESTILO = `
.est { margin-top: 2rem; padding-top: 1.75rem; border-top: 1px solid ${COR.borda}; color: ${COR.texto}; font-variant-numeric: tabular-nums; }
.est h4 { margin: 0; font-size: 1.05rem; font-weight: 800; }
.est h5 { margin: 2rem 0 0.75rem; font-size: 0.88rem; font-weight: 700; }
.est p { margin: 0; line-height: 1.55; }
.est-topo { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(280px, 1fr); gap: 1.5rem 3rem; margin-top: 1rem; align-items: start; }
.est-barra { display: grid; grid-template-columns: 8.5rem minmax(0, 1fr); gap: 0.75rem; align-items: center; font-size: 0.82rem; }
.est-rolagem { overflow-x: auto; }
.est-meses { display: grid; grid-template-columns: 9.5rem repeat(12, minmax(3.6rem, 1fr)); min-width: 860px; font-size: 0.78rem; }
.est-meses > div { text-align: center; }
.est-meses > .est-rot { text-align: left; color: ${COR.suave}; padding-right: 0.75rem; }
.est-passos { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 1rem 1.5rem; }
.est-passos li { display: flex; gap: 0.6rem; align-items: flex-start; font-size: 0.82rem; line-height: 1.45; }
.est-marca { flex: none; width: 1.5rem; height: 1.5rem; border-radius: 50%; display: grid; place-items: center; font-size: 0.75rem; font-weight: 700; }
.est-tabela { width: 100%; min-width: 640px; border-collapse: collapse; font-size: 0.82rem; }
.est-tabela th { text-align: left; font-size: 0.75rem; font-weight: 600; color: ${COR.eixo}; padding: 0 0.75rem 0.5rem; vertical-align: bottom; }
.est-tabela td { padding: 0.55rem 0.75rem; border-top: 1px solid ${COR.linha}; }
.est-tabela .est-num { text-align: right; white-space: nowrap; }
.est-tabela tr.est-alvo td { background: #eef3f9; }
.est details { margin-top: 1.5rem; font-size: 0.8rem; color: ${COR.suave}; }
.est summary { cursor: pointer; font-weight: 600; color: ${COR.marinho}; width: fit-content; }
.est summary:focus-visible { outline: 2px solid ${COR.marinho}; outline-offset: 3px; border-radius: 3px; }
.est details p { margin-top: 0.6rem; max-width: 75ch; }
@media (max-width: 900px) {
    .est-topo { grid-template-columns: minmax(0, 1fr); }
    .est-passos { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 520px) { .est-passos { grid-template-columns: minmax(0, 1fr); } }
`;

const ESTADO = {
    ajustar: { rotulo: 'A fazer', cor: '#92400e', fundo: '#fef3c7' },
    andamento: { rotulo: 'Aguardando a distribuidora', cor: COR.marinho, fundo: '#e8eef6' },
    em_vigor: { rotulo: 'Em vigor', cor: '#166534', fundo: '#dcfce7' },
};

function Nota({ children }) {
    return (
        <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', marginTop: '1rem', padding: '0.7rem 0.9rem', borderRadius: '10px', background: '#fffbeb', border: '1px solid #fde68a', color: '#78350f', fontSize: '0.82rem', lineHeight: 1.5 }}>
            <TriangleAlert size={16} aria-hidden="true" style={{ flex: 'none', marginTop: '0.15rem' }} />
            <div>{children}</div>
        </div>
    );
}

function Comparacao({ e }) {
    const maior = Math.max(e.hojeAno, e.ano1, e.ano2, 1);
    const linhas = [['Como está hoje', e.hojeAno, COR.vermelho], ['Próximos 12 meses', e.ano1, COR.marinho], ['Ano seguinte', e.ano2, COR.marinho]];
    return (
        <div>
            <p style={{ fontSize: '0.82rem', fontWeight: 700, marginBottom: '0.6rem' }}>Energia sem compensar por ano</p>
            <div style={{ display: 'grid', gap: '0.55rem' }}>
                {linhas.map(([rotulo, v, cor]) => (
                    <div key={rotulo} className="est-barra">
                        <span style={{ color: COR.suave }}>{rotulo}</span>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <span aria-hidden="true" style={{ height: '14px', width: `${Math.max(v > 0 ? 1 : 0, (v / maior) * 68)}%`, background: cor, borderRadius: '3px' }} />
                            <strong style={{ whiteSpace: 'nowrap', color: Math.round(v) === 0 ? COR.verde : COR.texto }}>{kwh(v)}</strong>
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
}

function Barra({ valor, escala, cor, paraCima, rotulo }) {
    if (!(Math.round(valor) > 0)) return null;
    return (
        <>
            {paraCima && <span style={{ color: cor, fontWeight: 700 }}>{rotulo}</span>}
            <span aria-hidden="true" style={{ width: '60%', height: `${Math.max(2, valor * escala)}px`, background: cor, flex: 'none' }} />
        </>
    );
}

function MesAMes({ e }) {
    const maior = Math.max(...e.meses.map((m) => Math.max(m.sobra, m.usado + m.descoberto)), 1);
    const escala = (ALTURA - 4) / maior;
    const inicioNova = e.meses.findIndex((m) => m.listaNova);
    const amostra = (cor, texto) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
            <span aria-hidden="true" style={{ width: 11, height: 11, borderRadius: 2, background: cor }} />{texto}
        </span>
    );
    const temOutra = e.meses.some((m) => m.sobra > 0 && !m.guardadoNaUc);
    const temDescoberto = e.meses.some((m) => Math.round(m.descoberto) > 0);
    // Linha tracejada onde a lista nova começa a valer.
    const borda = (k) => (inicioNova > 0 && k === inicioNova ? { borderLeft: `1px dashed ${COR.neutro}` } : null);
    return (
        <>
            <h5>Como o saldo trabalha nos próximos 12 meses</h5>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem 1.25rem', fontSize: '0.78rem', color: COR.suave, marginBottom: '0.75rem' }}>
                {amostra(COR.verde, 'Sobra guardada na UC saldo')}
                {amostra(COR.marinho, 'Falta coberta pelo saldo')}
                {temDescoberto && amostra(COR.vermelho, 'Falta sem compensar')}
                {temOutra && amostra(COR.neutro, 'Sobra que ainda vai para a UC saldo antiga')}
            </div>
            <div className="est-rolagem">
                <div className="est-meses">
                    {inicioNova > 0 && (
                        <>
                            <div style={{ gridColumn: `1 / span ${1 + inicioNova}` }} />
                            <div style={{ gridColumn: `span ${12 - inicioNova}`, textAlign: 'left', paddingLeft: '0.5rem', paddingBottom: '0.35rem', color: COR.suave, ...borda(inicioNova) }}>
                                Lista nova vale daqui em diante
                            </div>
                        </>
                    )}
                    <div className="est-rot" style={{ height: ALTURA + 18, display: 'flex', alignItems: 'flex-end', paddingBottom: 4 }}>Sobra (kWh)</div>
                    {e.meses.map((m, k) => (
                        <div key={m.mes} style={{ height: ALTURA + 18, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', borderBottom: `1px solid ${COR.neutro}`, ...borda(k) }}>
                            <Barra paraCima valor={m.sobra} escala={escala} cor={m.guardadoNaUc ? COR.verde : COR.eixo} rotulo={`+${num(m.sobra)}`} />
                        </div>
                    ))}
                    <div className="est-rot" style={{ height: ALTURA + 18, paddingTop: 4 }}>Falta (kWh)</div>
                    {e.meses.map((m, k) => {
                        const falta = m.usado + m.descoberto;
                        return (
                            <div key={m.mes} style={{ height: ALTURA + 18, display: 'flex', flexDirection: 'column', alignItems: 'center', ...borda(k) }}>
                                <Barra valor={m.usado} escala={escala} cor={COR.marinho} />
                                <Barra valor={m.descoberto} escala={escala} cor={COR.vermelho} />
                                {Math.round(falta) > 0 && <span style={{ fontWeight: 700, color: Math.round(m.descoberto) > 0 ? COR.vermelho : COR.marinho }}>−{num(falta)}</span>}
                            </div>
                        );
                    })}
                    <div className="est-rot" />
                    {e.meses.map((m, k) => <div key={m.mes} style={{ fontWeight: 700, padding: '0.35rem 0', ...borda(k) }}>{m.rotulo}/{String(m.ano).slice(2)}</div>)}
                    <div className="est-rot" style={{ borderTop: `1px solid ${COR.linha}`, padding: '0.45rem 0.75rem 0.45rem 0' }}>Saldo no fim do mês</div>
                    {e.meses.map((m, k) => (
                        <div key={m.mes} style={{ borderTop: `1px solid ${COR.linha}`, padding: '0.45rem 0', fontWeight: 700, ...borda(k) }}>{num(m.saldoFim)}</div>
                    ))}
                </div>
            </div>
        </>
    );
}

function Passos({ e }) {
    const { passos: p } = e;
    const itens = [
        [p.marcar, 'Marcar a UC saldo', e.marcada && !p.marcar ? `Tire a marca da UC ${e.marcada.numero} e ponha na ${e.ucSaldo.numero}` : `UC ${e.ucSaldo.numero}, em "Utilizar Saldo Remanescente"`],
        [p.gerar, 'Gerar a lista', 'Em "Processar lista agora". A UC saldo já sai no fim da fila'],
        [p.enviar, 'Enviar à distribuidora', p.enviar ? (e.protocolo ? `Protocolo ${e.protocolo}` : 'Enviada') : `Até ${data(e.envioAte)}`],
        [p.concluir, 'Distribuidora concluir', p.concluir ? 'Lista em vigor' : `Leva cerca de ${e.diasCosern} dias`],
    ];
    const atual = itens.findIndex(([feito]) => !feito);
    return (
        <>
            <h5>O que falta</h5>
            <ol className="est-passos">
                {itens.map(([feito, titulo, detalhe], k) => (
                    <li key={titulo} aria-current={k === atual ? 'step' : undefined}>
                        <span className="est-marca" style={feito ? { background: '#dcfce7', color: '#166534' } : k === atual ? { background: COR.marinho, color: '#fff' } : { background: '#f1f5f9', color: COR.suave }}>
                            {feito ? <Check size={14} aria-label="feito" /> : k + 1}
                        </span>
                        <span>
                            <strong style={{ display: 'block', color: COR.texto }}>{titulo}</strong>
                            <span style={{ color: COR.suave }}>{detalhe}</span>
                        </span>
                    </li>
                ))}
            </ol>
        </>
    );
}

/** Fila do rateio com o saldo de cada UC; com estratégia, a posição e a falta antes e depois. */
function FilaComSaldo({ ucs, saldos, e }) {
    const compara = !!e?.ucSaldo && e.situacao !== 'sem_ganho';
    const geradora = (uc) => uc.tipo_unidade === 'geradora';
    // Com estratégia, a fila de hoje é a da lista em vigor na distribuidora, não a do cadastro.
    const lugarHoje = (uc) => (compara ? e.porUc?.[uc.id]?.posicaoHoje : null) ?? (Number(uc.prioridade) > 0 ? Number(uc.prioridade) : null);
    const linhas = [...ucs.filter(geradora), ...ordenarPorPrioridade(ucs.filter((uc) => !geradora(uc)).map((uc) => ({ ...uc, prioridade: lugarHoje(uc) })))];
    if (!linhas.length) return null;
    const falta = (v, forte) => (Math.round(v) > 0
        ? <span style={{ color: COR.vermelho, fontWeight: 700 }}>{kwh(v)}</span>
        : <span style={{ color: forte ? COR.verde : COR.eixo, fontWeight: forte ? 700 : 400 }}>0</span>);
    return (
        <>
            <h5>{compara ? 'Fila do rateio e saldo de cada UC' : 'Saldo de cada UC'}</h5>
            <div className="est-rolagem">
                <table className="est-tabela">
                    <thead>
                        <tr>
                            <th scope="col">{compara ? 'Lugar na fila' : 'Prioridade'}</th>
                            <th scope="col">Unidade consumidora</th>
                            <th scope="col" className="est-num">Saldo acumulado</th>
                            {compara && <th scope="col" className="est-num">Sem compensar em<br />12 meses, hoje</th>}
                            {compara && <th scope="col" className="est-num">Com a<br />estratégia</th>}
                        </tr>
                    </thead>
                    <tbody>
                        {linhas.map((uc) => {
                            const linha = e?.porUc?.[uc.id];
                            const s = saldos[uc.id]?.[0];
                            const pos = Number(uc.prioridade) > 0 ? Number(uc.prioridade) : null;
                            const alvo = compara && e.ucSaldo.id === uc.id;
                            const muda = compara && linha?.posicao && linha.posicao !== pos;
                            return (
                                <tr key={uc.id} className={alvo ? 'est-alvo' : undefined}>
                                    <td style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>
                                        {geradora(uc) ? 'Geradora' : muda ? (
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                                                <span style={{ color: COR.eixo, fontWeight: 400 }}>{pos ?? '-'}</span>
                                                <ArrowRight size={13} aria-label="passa para" color={COR.eixo} />
                                                <span>{linha.posicao}</span>
                                            </span>
                                        ) : pos ?? '-'}
                                    </td>
                                    <td>
                                        <strong>{uc.numero_uc}</strong>
                                        {alvo && <span style={{ marginLeft: '0.5rem', fontSize: '0.72rem', fontWeight: 700, color: '#fff', background: COR.marinho, borderRadius: '999px', padding: '0.1rem 0.5rem', whiteSpace: 'nowrap' }}>UC saldo</span>}
                                        {!alvo && uc.saldo_remanescente && <span style={{ marginLeft: '0.5rem', fontSize: '0.72rem', fontWeight: 700, color: COR.suave, background: '#e2e8f0', borderRadius: '999px', padding: '0.1rem 0.5rem', whiteSpace: 'nowrap' }}>{compara ? 'UC saldo hoje' : 'UC saldo'}</span>}
                                        {!alvo && uc.saldo_anterior && <span title="Fica no fim da fila até gastar o saldo que guardou" style={{ marginLeft: '0.5rem', fontSize: '0.72rem', fontWeight: 700, color: COR.suave, background: '#e2e8f0', borderRadius: '999px', padding: '0.1rem 0.5rem', whiteSpace: 'nowrap' }}>Gastando o saldo antigo</span>}
                                        <div style={{ color: COR.suave, fontSize: '0.76rem' }}>{uc.titular_conta || uc.nome || ''}</div>
                                    </td>
                                    <td className="est-num">
                                        {s ? <strong>{kwh(s.kwh)}</strong> : <span style={{ color: COR.eixo }}>sem dado</span>}
                                        {s && <div style={{ color: COR.eixo, fontSize: '0.74rem' }}>conta de {rotuloMes(s.mes)}</div>}
                                    </td>
                                    {compara && <td className="est-num">{linha ? falta(linha.hoje) : ''}</td>}
                                    {compara && <td className="est-num">{linha ? falta(linha.novo, Math.round(linha.hoje) > 0) : ''}</td>}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </>
    );
}

/** Frase principal: o que fazer, ou por que não há o que fazer. */
function textoPrincipal(e) {
    const uc = e.ucSaldo && `UC ${e.ucSaldo.numero}`;
    if (e.situacao === 'em_vigor') return `A ${uc} está no fim da fila e guarda a sobra`;
    if (e.situacao === 'andamento') return `A ${uc} vai para o fim da fila quando a lista concluir`;
    if (e.passos?.marcar) return `Passe a ${uc} para o fim da fila`;
    return `Faça da ${uc} a UC saldo, no fim da fila`;
}

/**
 * @param {{ estrategia: ReturnType<import('../lib/estrategiaSaldo').estrategiaSaldo>,
 *   ucs: Array, saldos: Object<string, Array<{ mes: string, kwh: number }>> }} props
 */
export default function EstrategiaSaldo({ estrategia: e, ucs = [], saldos = {} }) {
    const estado = ESTADO[e?.situacao];
    const simples = {
        sem_overbook: 'Nenhum mês com overbook: a geração estimada cobre todas as UCs. Não é preciso mexer na fila nem na UC saldo.',
        sem_candidata: 'Há meses com overbook, mas nenhuma UC conectada e em dia pode ser a UC saldo desta usina.',
        sem_ganho: 'Há meses com overbook, mas mudar a fila ou a UC saldo não reduz a falta: a usina quase não tem sobra para guardar.',
    }[e?.situacao];
    const motivo = e?.motivo === 'porcentagem' && 'A estratégia da UC saldo vale para rateio por prioridade. Esta usina rateia por porcentagem.';

    return (
        <section className="est" aria-labelledby="est-titulo">
            <style>{ESTILO}</style>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <h4 id="est-titulo">{estado || simples ? 'Estratégia contra o overbook' : 'Saldo de energia das UCs'}</h4>
                {estado && <span style={{ fontSize: '0.75rem', fontWeight: 700, color: estado.cor, background: estado.fundo, borderRadius: '999px', padding: '0.2rem 0.65rem' }}>{estado.rotulo}</span>}
            </div>

            {(simples || motivo) && <p style={{ marginTop: '0.5rem', fontSize: '0.88rem', color: COR.suave, maxWidth: '75ch' }}>{simples || motivo}</p>}

            {estado && (
                <>
                    <div className="est-topo">
                        <div>
                            <p style={{ fontSize: '1.2rem', fontWeight: 800, lineHeight: 1.3, textWrap: 'balance' }}>{textoPrincipal(e)}</p>
                            {e.ucSaldo.nome && <p style={{ fontSize: '0.82rem', color: COR.eixo, marginTop: '0.15rem' }}>{e.ucSaldo.nome}</p>}
                            <p style={{ fontSize: '0.88rem', color: COR.suave, marginTop: '0.75rem', maxWidth: '62ch' }}>
                                Nos meses de sobra, ela guarda a energia que ninguém usou. Nos meses de falta, só ela fica sem a energia do mês, e cobre com o saldo guardado. As outras UCs continuam atendidas.
                            </p>
                            {e.envioAte && (
                                <p style={{ fontSize: '0.88rem', marginTop: '0.75rem' }}>
                                    Envie a lista até <strong>{data(e.envioAte)}</strong> para valer em {mesAno(e.valeEm)}.
                                </p>
                            )}
                            {e.situacao === 'andamento' && <p style={{ fontSize: '0.88rem', marginTop: '0.75rem' }}>Previsão: valer a partir de <strong>{mesAno(e.valeEm)}</strong>.</p>}
                        </div>
                        <Comparacao e={e} />
                    </div>
                    {e.listaAnterior && (
                        <Nota>A lista anterior{e.listaAnterior.protocolo ? ` (protocolo ${e.listaAnterior.protocolo})` : ''} ainda está na distribuidora. A nova só pode ser enviada depois que ela concluir.</Nota>
                    )}
                    {e.semDiaLeitura && <Nota>A geradora está sem dia de leitura no cadastro. O prazo usa o dia 1: confira antes de enviar.</Nota>}
                </>
            )}
            {e?.disponivel && e.faltaEnergia && (
                <Nota>Falta energia nesta usina: cerca de <strong>{kwh(e.ano2)} por ano</strong> ficam sem compensar em qualquer ordem da fila. O caminho é passar UC para outra usina.</Nota>
            )}
            {estado && (
                <Fragment>
                    <MesAMes e={e} />
                    {e.situacao !== 'em_vigor' && <Passos e={e} />}
                </Fragment>
            )}

            <FilaComSaldo ucs={ucs} saldos={saldos} e={e} />

            {estado && (
                <details>
                    <summary>Como isso é calculado</summary>
                    <p><strong>Previsão:</strong> usa a geração estimada e o consumo projetado de cada UC. Se a usina gerar menos, a UC saldo é a primeira a ficar descoberta.</p>
                    <p><strong>Escolha da UC:</strong> entre as conectadas e em dia, a que deixa menos energia sem compensar em 24 meses. No empate, a que tem consumo com mais folga sobre a falta do mês.{e.ucReserva ? ` Se ela sair do grupo, a próxima é a UC ${e.ucReserva.numero}.` : ''}</p>
                    <p><strong>Prazo:</strong> a data mais cedo entre a regra da ANEEL (REN 1.000, art. 655-H, § 1º: a mudança vale no ciclo seguinte ao do pedido) e os {e.diasCosern} dias que a Cosern tem levado para concluir a lista.</p>
                    <p><strong>Saldo guardado:</strong> não passa de uma UC para outra. A exceção é a saída de uma UC do grupo (encerramento ou troca de titularidade): aí o saldo dela vai para a UC que a Associação indicar.</p>
                </details>
            )}
        </section>
    );
}
