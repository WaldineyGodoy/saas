import React, { useState } from 'react';
import {
    ResponsiveContainer, ComposedChart, CartesianGrid, XAxis, YAxis,
    Tooltip, Area, Line, Scatter, ReferenceLine
} from 'recharts';
import { pontosDispersao, ucsImpactadas } from '../lib/capacidadeDispersao';
import { MESES, ROTULOS_MES } from '../lib/capacidade';

// Capacidade da usina mês a mês (regra de src/lib/capacidade.js, a mesma dos cards
// do Kanban) com a dispersão das UCs: cada beneficiária é um ponto no topo da pilha
// de franquias, na ordem de prioridade do rateio. Ponto verde (círculo) cabe na
// geração estimada; ponto vermelho (triângulo) fica descoberto no overbook.
// Abaixo do eixo, a grade das UCs descobertas usa as mesmas colunas dos meses do
// gráfico, com o total do ano depois de dezembro.
// Componente só de apresentação: recebe tudo pronto, sem Supabase.

const COR = {
    geracao: '#FF6600',
    comprometido: '#003366',
    compensado: '#0f766e',
    dentro: '#16a34a',
    fora: '#dc2626',
    eixo: '#64748b',
    grade: '#eef2f6',
    texto: '#0f172a',
    suave: '#475569',
};

// Colunas compartilhadas entre o gráfico e a grade: o gráfico desenha os 12 meses
// entre as duas calhas, e a grade usa as mesmas larguras, então cada mês da grade
// fica exatamente abaixo do rótulo do mês no eixo.
const CALHA_ESQ = 220;
const CALHA_DIR = 112;
const LARGURA_EIXO_Y = 56;
const COLUNAS = `${CALHA_ESQ}px repeat(12, minmax(0, 1fr)) ${CALHA_DIR}px`;

const ESTILO = `
.cap-figuras { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 1rem 0; margin-bottom: 1.5rem; }
.cap-figura { padding: 0 1.25rem; border-left: 1px solid #e2e8f0; }
.cap-figura:first-child { padding-left: 0; border-left: 0; }
.cap-rolagem { overflow-x: auto; }
.cap-area { min-width: 980px; }
.cap-grade { display: grid; grid-template-columns: ${COLUNAS}; align-items: center; font-variant-numeric: tabular-nums; }
.cap-grade > div { padding: 0.45rem 0.25rem; border-top: 1px solid #f1f5f9; }
.cap-grade .cap-cab { border-top: 0; padding-bottom: 0.3rem; }
.cap-grade > .cap-total { border-top: 1px solid #e2e8f0; }
@media (max-width: 760px) { .cap-figura { padding: 0 0.75rem; } }
`;

const kwh = (v) => `${Math.round(v || 0).toLocaleString('pt-BR')} kWh`;
const num = (v) => Math.round(v || 0).toLocaleString('pt-BR');
// Com sinal: "+1.234" / "−532" (sinal de menos tipográfico).
const comSinal = (v) => { const r = Math.round(v || 0); return r === 0 ? '0' : `${r > 0 ? '+' : '−'}${Math.abs(r).toLocaleString('pt-BR')}`; };
const corSaldo = (v) => (v == null ? '#cbd5e1' : v < 0 ? COR.fora : COR.dentro);

// Ponto de uma UC. A área de toque (raio 9) é maior que o desenho para o mouse
// pegar o ponto sem precisão; ao passar, o gráfico mostra o cartão daquela UC.
function Ponto({ cx, cy, payload, aoEntrar, aoSair, ativo }) {
    if (cx == null || cy == null) return null;
    const fora = payload?.impacto;
    const r = ativo ? 1.35 : 1;
    return (
        <g onMouseEnter={() => aoEntrar({ p: payload, cx, cy })} onMouseLeave={aoSair} style={{ cursor: 'default' }}>
            <circle cx={cx} cy={cy} r={9} fill="transparent" />
            {fora
                ? <path d={`M${cx},${cy - 5.5 * r} L${cx + 5.5 * r},${cy + 4.4 * r} L${cx - 5.5 * r},${cy + 4.4 * r} Z`} fill={COR.fora} stroke="#fff" strokeWidth={1} />
                : <circle cx={cx} cy={cy} r={4 * r} fill={COR.dentro} stroke="#fff" strokeWidth={1} />}
        </g>
    );
}

function Legenda({ temReal, temCompensado }) {
    const item = (amostra, texto) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' }}>
            {amostra}{texto}
        </span>
    );
    const traco = (cor, tracejado, grossura = 2) => (
        <svg width="22" height="10" aria-hidden="true">
            <line x1="1" y1="5" x2="21" y2="5" stroke={cor} strokeWidth={grossura} strokeDasharray={tracejado ? '5 3' : undefined} />
        </svg>
    );
    return (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1.25rem', fontSize: '0.75rem', fontWeight: 600, color: COR.suave }}>
            {item(<svg width="22" height="10" aria-hidden="true"><rect x="1" y="1" width="20" height="8" rx="2" fill="#ffedd5" stroke={COR.geracao} strokeDasharray="4 2" /></svg>, 'Geração estimada')}
            {temReal && item(traco(COR.geracao, false, 3), 'Geração real')}
            {item(traco(COR.comprometido, true), 'Comprometimento (UG + franquias)')}
            {temCompensado && item(traco(COR.compensado, false), 'Compensado nas UCs')}
            {item(<svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill={COR.dentro} /></svg>, 'UC dentro da geração')}
            {item(<svg width="12" height="11" aria-hidden="true"><path d="M6,1 L11,10 L1,10 Z" fill={COR.fora} /></svg>, 'UC descoberta (overbook)')}
        </div>
    );
}

function linhaDica(rotulo, valor, cor) {
    return (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1.5rem' }}>
            <span style={{ color: COR.suave }}>{rotulo}</span>
            <span style={{ fontWeight: 700, color: cor || COR.texto, fontVariantNumeric: 'tabular-nums' }}>{valor}</span>
        </div>
    );
}

const caixaDica = {
    background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px',
    boxShadow: '0 8px 20px -6px rgba(15,23,42,0.18)', padding: '0.7rem 0.85rem', fontSize: '0.78rem',
};

// Resumo do mês, quando o mouse está no gráfico mas fora de um ponto.
function DicaMes({ active, payload, label, serie, pontoAtivo }) {
    if (pontoAtivo || !active || !payload?.length) return null;
    const x = Number(label ?? payload[0]?.payload?.x);
    const s = serie.find((l) => l.x === x);
    if (!s) return null;
    return (
        <div style={{ ...caixaDica, minWidth: '230px' }}>
            <div style={{ fontWeight: 800, color: COR.texto, marginBottom: '0.4rem' }}>{ROTULOS_MES[x - 1]}</div>
            {linhaDica('Geração estimada', s.geracao == null ? 'sem estimativa' : kwh(s.geracao))}
            {s.geracaoReal != null && linhaDica('Geração real', kwh(s.geracaoReal))}
            {linhaDica('Comprometido', kwh(s.comprometido))}
            {s.compensado != null && linhaDica('Compensado nas UCs', kwh(s.compensado))}
            {s.livre != null && linhaDica(s.livre < 0 ? 'Excedente (overbook)' : 'Disponível', kwh(Math.abs(s.livre)), s.livre < 0 ? COR.fora : COR.dentro)}
        </div>
    );
}

// Cartão da UC sob o mouse.
function CartaoUc({ ativo, largura }) {
    if (!ativo) return null;
    const { p, cx, cy } = ativo;
    const esquerda = cx + 260 > largura ? cx - 252 : cx + 14;
    return (
        <div role="status" style={{ ...caixaDica, position: 'absolute', left: esquerda, top: Math.max(0, cy - 20), width: '238px', pointerEvents: 'none', zIndex: 2 }}>
            <div style={{ fontWeight: 800, color: COR.texto }}>UC {p.numero}</div>
            {p.nome && <div style={{ color: COR.suave, marginTop: '0.1rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.nome}</div>}
            <div style={{ color: COR.eixo, marginTop: '0.1rem', marginBottom: '0.45rem' }}>
                {p.prioridade ? `Prioridade ${p.prioridade} no rateio` : `Posição ${p.ordem + 1} no rateio`} · {ROTULOS_MES[p.x - 1]}
            </div>
            {linhaDica('Consumo projetado', kwh(p.kwh))}
            {linhaDica('Acumulado até ela', kwh(p.topo))}
            {p.geracao != null && linhaDica('Geração estimada', kwh(p.geracao))}
            <div style={{ marginTop: '0.45rem', paddingTop: '0.45rem', borderTop: '1px solid #f1f5f9', fontWeight: 700, color: p.impacto ? COR.fora : COR.dentro }}>
                {p.impacto
                    ? (p.descoberto >= p.kwh ? `Descoberta: ${kwh(p.descoberto)} sem compensar` : `Parcial: ${kwh(p.descoberto)} de ${kwh(p.kwh)} sem compensar`)
                    : 'Cabe na geração do mês'}
            </div>
        </div>
    );
}

/**
 * @param {{
 *   resumo: ReturnType<import('../lib/capacidade').resumoCapacidadeMensal>,
 *   usina: { geracao_estimada_kwh?: number },
 *   ucs: Array, geracaoMensal: Object|null,
 *   historico?: { geracaoReal?: Object, compensado?: Object },  // {"01": kwh, ...} do ano corrente
 *   ano?: number, hoje?: Date
 * }} props
 */
export default function CapacidadeUsinaChart({ resumo, usina, ucs, geracaoMensal, historico = {}, ano, hoje = new Date() }) {
    const [pontoAtivo, setPontoAtivo] = useState(null);
    const [largura, setLargura] = useState(980);
    const linhas = resumo?.linhas || [];
    const temGeracao = linhas.some((l) => l.geracao !== null);
    const pontos = pontosDispersao(usina, ucs, geracaoMensal);
    const impactadas = ucsImpactadas(pontos);

    const serie = linhas.map((l, i) => ({
        x: i + 1,
        geracao: l.geracao,
        comprometido: l.consumoUG + l.ocupado,
        livre: l.livre,
        geracaoReal: historico.geracaoReal?.[l.mes] ?? null,
        compensado: historico.compensado?.[l.mes] ?? null,
    }));
    const temReal = serie.some((s) => s.geracaoReal != null);
    const temCompensado = serie.some((s) => s.compensado != null);
    const mesAtual = hoje.getMonth() + 1;
    const corrente = resumo?.corrente;
    const pior = resumo?.pior;
    const maiorSobra = linhas.filter((l) => l.livre !== null && l.livre > 0)
        .reduce((m, l) => (!m || l.livre > m.livre ? l : m), null);
    const mediaGeracao = temGeracao ? linhas.reduce((a, l) => a + (l.geracao || 0), 0) / 12 : null;
    const nBenef = new Set(pontos.map((p) => p.ucId)).size;
    // Saldo do mês = geração estimada − comprometido: negativo no overbook, positivo na sobra.
    const saldoAno = linhas.reduce((a, l) => a + (l.livre || 0), 0);

    if (!temGeracao) {
        return (
            <div style={{ padding: '1.5rem', border: '1px dashed #cbd5e1', borderRadius: '12px', color: COR.suave, fontSize: '0.85rem', lineHeight: 1.5 }}>
                Sem geração estimada para esta usina. Informe a potência (kWp) e a cidade em Dados Técnicos para calcular a capacidade e o overbook mês a mês.
            </div>
        );
    }

    const figura = (rotulo, valor, detalhe, cor) => (
        <div key={rotulo} className="cap-figura" style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 600, color: COR.eixo }}>{rotulo}</div>
            <div style={{ fontSize: '1.15rem', fontWeight: 800, color: cor || COR.texto, fontVariantNumeric: 'tabular-nums', marginTop: '0.15rem' }}>{valor}</div>
            {detalhe && <div style={{ fontSize: '0.72rem', color: COR.eixo, marginTop: '0.1rem' }}>{detalhe}</div>}
        </div>
    );

    const sairDoPonto = () => setPontoAtivo(null);
    const formaPonto = (props) => (
        <Ponto {...props} aoEntrar={setPontoAtivo} aoSair={sairDoPonto}
            ativo={pontoAtivo?.p?.ucId === props.payload?.ucId && pontoAtivo?.p?.x === props.payload?.x} />
    );

    return (
        <div>
            <style>{ESTILO}</style>
            <div className="cap-figuras">
                {figura('Geração estimada', kwh(mediaGeracao), 'média por mês')}
                {corrente && figura(`Comprometido em ${corrente.rotulo}`, kwh(corrente.consumoUG + corrente.ocupado), `${nBenef} UC(s) + consumo da UG`)}
                {corrente && (corrente.overbook
                    ? figura(`Excedente em ${corrente.rotulo}`, kwh(corrente.excedente), 'acima da geração do mês', COR.fora)
                    : figura(`Disponível em ${corrente.rotulo}`, kwh(corrente.disponivel), maiorSobra ? `maior sobra em ${maiorSobra.rotulo}: ${kwh(maiorSobra.disponivel)}` : null, COR.dentro))}
                {resumo.temOverbook
                    ? figura('Overbook', `${resumo.mesesEmExcedente.length} ${resumo.mesesEmExcedente.length === 1 ? 'mês' : 'meses'}`, `pior em ${pior.rotulo}: +${kwh(pior.excedente)}`, COR.fora)
                    : figura('Overbook', 'nenhum mês', pior ? `mais apertado: ${pior.rotulo} (${Math.round(pior.pct)}%)` : null, COR.dentro)}
            </div>

            <Legenda temReal={temReal} temCompensado={temCompensado} />

            <div className="cap-rolagem" style={{ marginTop: '0.75rem' }}>
                <div className="cap-area">
                    {/* overflow-x clip: o Recharts arredonda a largura para cima (1313 px numa área de
                        1312,67) e essa fração ligava a barra de rolagem à toa. clip não corta na vertical. */}
                    <div style={{ position: 'relative', height: '440px', width: '100%', overflowX: 'clip' }} onMouseLeave={sairDoPonto}>
                        <ResponsiveContainer width="100%" height="100%" onResize={(w) => setLargura(w)}>
                            <ComposedChart data={serie} margin={{ top: 28, right: CALHA_DIR, left: CALHA_ESQ - LARGURA_EIXO_Y, bottom: 0 }}>
                                <defs>
                                    <linearGradient id="capGeracao" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor={COR.geracao} stopOpacity={0.18} />
                                        <stop offset="100%" stopColor={COR.geracao} stopOpacity={0.03} />
                                    </linearGradient>
                                </defs>
                                <CartesianGrid vertical={false} stroke={COR.grade} />
                                <XAxis
                                    type="number" dataKey="x" domain={[0.5, 12.5]} ticks={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]}
                                    tickFormatter={(v) => ROTULOS_MES[v - 1]} axisLine={false} tickLine={false}
                                    tick={{ fill: COR.texto, fontSize: 12, fontWeight: 700 }} dy={8}
                                />
                                <YAxis
                                    axisLine={false} tickLine={false} width={LARGURA_EIXO_Y}
                                    tick={{ fill: COR.eixo, fontSize: 12 }} tickFormatter={num}
                                    label={{ value: 'kWh', position: 'top', offset: 14, fill: COR.eixo, fontSize: 11 }}
                                />
                                <Tooltip content={<DicaMes serie={serie} pontoAtivo={pontoAtivo} />} cursor={{ stroke: '#cbd5e1', strokeDasharray: '3 3' }} />
                                <ReferenceLine x={mesAtual} stroke="#94a3b8" strokeDasharray="2 4"
                                    label={{ value: `hoje${ano ? ` · ${ano}` : ''}`, position: 'insideTopRight', fill: COR.eixo, fontSize: 11 }} />

                                <Area type="monotone" dataKey="geracao" name="Geração estimada" stroke={COR.geracao} strokeDasharray="5 4"
                                    strokeWidth={1.5} fill="url(#capGeracao)" isAnimationActive={false} />
                                <Line type="step" dataKey="comprometido" name="Comprometimento" stroke={COR.comprometido} strokeWidth={2}
                                    strokeDasharray="6 4" dot={false} activeDot={false} isAnimationActive={false} />
                                {temCompensado && (
                                    <Line type="monotone" dataKey="compensado" name="Compensado nas UCs" stroke={COR.compensado} strokeWidth={2}
                                        dot={{ r: 3, fill: COR.compensado, strokeWidth: 0 }} connectNulls={false} isAnimationActive={false} />
                                )}
                                {temReal && (
                                    <Line type="monotone" dataKey="geracaoReal" name="Geração real" stroke={COR.geracao} strokeWidth={3}
                                        dot={{ r: 3.5, fill: COR.geracao, strokeWidth: 0 }} connectNulls={false} isAnimationActive={false} />
                                )}
                                <Scatter name="UCs" data={pontos} dataKey="topo" shape={formaPonto} isAnimationActive={false} />
                            </ComposedChart>
                        </ResponsiveContainer>
                        <CartaoUc ativo={pontoAtivo} largura={largura} />
                    </div>

                    {/* Grade das UCs descobertas: mesmas colunas dos meses do gráfico. */}
                    <div className="cap-grade" style={{ marginTop: '0.75rem', fontSize: '0.78rem' }}>
                        <div className="cap-cab" style={{ fontWeight: 800, color: COR.texto, fontSize: '0.85rem' }}>
                            UCs descobertas{impactadas.length ? ` (${impactadas.length})` : ''}
                        </div>
                        {MESES.map((m) => <div key={m} className="cap-cab" />)}
                        <div className="cap-cab" style={{ textAlign: 'right', fontWeight: 700, color: COR.eixo, fontSize: '0.72rem' }}>Total no ano</div>

                        {impactadas.length === 0 && (
                            <div style={{ gridColumn: '1 / -1', color: COR.suave }}>
                                Nenhuma. As franquias das {nBenef} UC(s) cabem na geração estimada em todos os meses.
                            </div>
                        )}

                        {impactadas.map((u) => (
                            <React.Fragment key={u.ucId}>
                                <div style={{ minWidth: 0, paddingRight: '0.75rem' }} title={u.nome}>
                                    <div style={{ fontWeight: 700, color: COR.texto }}>
                                        {u.numero}
                                        <span style={{ fontWeight: 600, color: COR.eixo, marginLeft: '0.4rem', fontSize: '0.7rem' }}>
                                            {u.prioridade ? `prior. ${u.prioridade}` : `pos. ${u.ordem + 1}`}
                                        </span>
                                    </div>
                                    <div style={{ color: COR.suave, fontSize: '0.72rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.nome || '-'}</div>
                                </div>
                                {MESES.map((m) => (
                                    <div key={m} style={{ textAlign: 'center', color: u.porMes[m] ? COR.fora : '#cbd5e1', fontWeight: u.porMes[m] ? 700 : 400 }}>
                                        {u.porMes[m] ? num(u.porMes[m]) : '·'}
                                    </div>
                                ))}
                                <div style={{ textAlign: 'right', fontWeight: 800, color: COR.fora }}>{kwh(u.descobertoTotal)}</div>
                            </React.Fragment>
                        ))}

                        <div className="cap-total" style={{ fontWeight: 700, color: COR.texto }}>
                            Saldo do mês
                            <div style={{ fontWeight: 500, color: COR.eixo, fontSize: '0.7rem' }}>sobra (+) ou overbook (−)</div>
                        </div>
                        {linhas.map((l) => (
                            <div key={l.mes} className="cap-total" style={{ textAlign: 'center', fontWeight: 700, color: corSaldo(l.livre) }}>
                                {l.livre == null ? '·' : comSinal(l.livre)}
                            </div>
                        ))}
                        <div className="cap-total" style={{ textAlign: 'right', fontWeight: 800, color: corSaldo(saldoAno) }}>{comSinal(saldoAno)} kWh</div>
                    </div>
                </div>
            </div>

            <p style={{ margin: '1.25rem 0 0', paddingTop: '1rem', borderTop: '1px solid #f1f5f9', fontSize: '0.75rem', color: COR.eixo, lineHeight: 1.6, maxWidth: '110ch' }}>
                <strong style={{ color: COR.suave }}>Como ler:</strong> a faixa laranja é a geração estimada de cada mês e a linha tracejada azul, o que está comprometido (consumo da UG mais o consumo projetado das UCs).
                {' '}Cada ponto é uma UC, empilhada na ordem de prioridade do rateio: o ponto fica na altura do consumo acumulado até ela. Círculo verde cabe na geração; triângulo vermelho passa da geração e fica sem compensar.
                {temCompensado && ' A linha verde-escura é o que as faturas já compensaram no ano'}
                {temCompensado && temReal && ', e a laranja cheia, a geração real.'}
                {temCompensado && !temReal && '.'}
                {!temCompensado && temReal && ' A linha laranja cheia é a geração real.'}
                {' '}Na grade, os kWh sem compensar de cada UC em cada mês e o total do ano; na última linha, o saldo do mês (geração estimada menos comprometido): positivo é sobra, negativo é overbook.
            </p>
        </div>
    );
}
