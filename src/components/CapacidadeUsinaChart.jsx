import React from 'react';
import {
    ResponsiveContainer, ComposedChart, CartesianGrid, XAxis, YAxis,
    Tooltip, Area, Line, Scatter, ReferenceLine
} from 'recharts';
import { pontosDispersao, ucsImpactadas } from '../lib/capacidadeDispersao';
import { ROTULOS_MES } from '../lib/capacidade';

// Capacidade da usina mês a mês (regra de src/lib/capacidade.js, a mesma dos cards
// do Kanban) com a dispersão das UCs: cada beneficiária é um ponto no topo da pilha
// de franquias, na ordem de prioridade do rateio. Ponto verde (círculo) cabe na
// geração estimada; ponto vermelho (triângulo) fica descoberto no overbook.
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

// Figuras separadas por fio de 1px (sem cartões); rodapé em duas colunas que vira
// uma só em tela estreita.
const ESTILO = `
.cap-figuras { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 1rem 0; margin-bottom: 1.5rem; }
.cap-figura { padding: 0 1.25rem; border-left: 1px solid #e2e8f0; }
.cap-figura:first-child { padding-left: 0; border-left: 0; }
.cap-rodape { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 2rem; margin-top: 1.5rem; align-items: start; }
@media (max-width: 760px) {
  .cap-figura { padding: 0 0.75rem; }
  .cap-rodape { grid-template-columns: 1fr; }
}
`;

const kwh = (v) => `${Math.round(v || 0).toLocaleString('pt-BR')} kWh`;
const num = (v) => Math.round(v || 0).toLocaleString('pt-BR');

function Triangulo({ cx, cy }) {
    if (cx == null || cy == null) return null;
    const r = 5.5;
    return <path d={`M${cx},${cy - r} L${cx + r},${cy + r * 0.8} L${cx - r},${cy + r * 0.8} Z`} fill={COR.fora} stroke="#fff" strokeWidth={1} />;
}

function Circulo({ cx, cy }) {
    if (cx == null || cy == null) return null;
    return <circle cx={cx} cy={cy} r={4} fill={COR.dentro} stroke="#fff" strokeWidth={1} />;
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

function DicaMes({ active, payload, label, serie, pontos }) {
    if (!active || !payload?.length) return null;
    const x = Number(label ?? payload[0]?.payload?.x);
    const s = serie.find((l) => l.x === x);
    if (!s) return null;
    const afetadas = pontos.filter((p) => p.x === x && p.impacto);
    const linha = (rotulo, valor, cor) => (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1.5rem' }}>
            <span style={{ color: COR.suave }}>{rotulo}</span>
            <span style={{ fontWeight: 700, color: cor || COR.texto, fontVariantNumeric: 'tabular-nums' }}>{valor}</span>
        </div>
    );
    return (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 8px 20px -6px rgba(15,23,42,0.18)', padding: '0.7rem 0.85rem', fontSize: '0.78rem', minWidth: '240px' }}>
            <div style={{ fontWeight: 800, color: COR.texto, marginBottom: '0.4rem' }}>{ROTULOS_MES[x - 1]}</div>
            {linha('Geração estimada', s.geracao == null ? 'sem estimativa' : kwh(s.geracao))}
            {s.geracaoReal != null && linha('Geração real', kwh(s.geracaoReal))}
            {linha('Comprometido', kwh(s.comprometido))}
            {s.compensado != null && linha('Compensado nas UCs', kwh(s.compensado))}
            {s.livre != null && linha(s.livre < 0 ? 'Excedente (overbook)' : 'Disponível', kwh(Math.abs(s.livre)), s.livre < 0 ? COR.fora : COR.dentro)}
            {afetadas.length > 0 && (
                <div style={{ marginTop: '0.45rem', paddingTop: '0.45rem', borderTop: '1px solid #f1f5f9', color: COR.fora, fontWeight: 600 }}>
                    {afetadas.length} UC(s) descoberta(s): {afetadas.slice(0, 4).map((p) => p.numero).join(', ')}{afetadas.length > 4 ? '…' : ''}
                </div>
            )}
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

            <div style={{ height: '440px', width: '100%', marginTop: '0.75rem' }}>
                <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={serie} margin={{ top: 12, right: 16, left: 4, bottom: 0 }}>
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
                            tick={{ fill: COR.eixo, fontSize: 12 }} dy={8}
                        />
                        <YAxis
                            axisLine={false} tickLine={false} width={64}
                            tick={{ fill: COR.eixo, fontSize: 12 }} tickFormatter={num}
                        />
                        <Tooltip content={<DicaMes serie={serie} pontos={pontos} />} cursor={{ stroke: '#cbd5e1', strokeDasharray: '3 3' }} />
                        <ReferenceLine x={mesAtual} stroke="#94a3b8" strokeDasharray="2 4"
                            label={{ value: `hoje${ano ? ` · ${ano}` : ''}`, position: 'insideTopRight', fill: COR.eixo, fontSize: 11 }} />

                        <Area type="monotone" dataKey="geracao" name="Geração estimada" stroke={COR.geracao} strokeDasharray="5 4"
                            strokeWidth={1.5} fill="url(#capGeracao)" isAnimationActive={false} />
                        <Line type="step" dataKey="comprometido" name="Comprometimento" stroke={COR.comprometido} strokeWidth={2}
                            strokeDasharray="6 4" dot={false} isAnimationActive={false} />
                        {temCompensado && (
                            <Line type="monotone" dataKey="compensado" name="Compensado nas UCs" stroke={COR.compensado} strokeWidth={2}
                                dot={{ r: 3, fill: COR.compensado, strokeWidth: 0 }} connectNulls={false} isAnimationActive={false} />
                        )}
                        {temReal && (
                            <Line type="monotone" dataKey="geracaoReal" name="Geração real" stroke={COR.geracao} strokeWidth={3}
                                dot={{ r: 3.5, fill: COR.geracao, strokeWidth: 0 }} connectNulls={false} isAnimationActive={false} />
                        )}
                        <Scatter name="UC dentro" data={pontos.filter((p) => !p.impacto)} dataKey="topo" shape={<Circulo />} isAnimationActive={false} />
                        <Scatter name="UC descoberta" data={pontos.filter((p) => p.impacto)} dataKey="topo" shape={<Triangulo />} isAnimationActive={false} />
                    </ComposedChart>
                </ResponsiveContainer>
            </div>

            <div className="cap-rodape">
                <div>
                    <div style={{ fontSize: '0.85rem', fontWeight: 800, color: COR.texto, marginBottom: '0.6rem' }}>
                        {impactadas.length ? `UCs descobertas no overbook (${impactadas.length})` : 'UCs descobertas no overbook'}
                    </div>
                    {impactadas.length === 0 ? (
                        <p style={{ margin: 0, fontSize: '0.82rem', color: COR.suave, lineHeight: 1.5 }}>
                            Nenhuma. As franquias de todas as {nBenef} UC(s) cabem na geração estimada em todos os meses.
                        </p>
                    ) : (
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', fontVariantNumeric: 'tabular-nums' }}>
                            <thead>
                                <tr style={{ color: COR.eixo, textAlign: 'left' }}>
                                    <th style={{ padding: '0.35rem 0.5rem 0.35rem 0', fontWeight: 600 }}>UC</th>
                                    <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600 }}>Titular</th>
                                    <th style={{ padding: '0.35rem 0.5rem', fontWeight: 600 }}>Meses</th>
                                    <th style={{ padding: '0.35rem 0 0.35rem 0.5rem', fontWeight: 600, textAlign: 'right' }}>Sem compensar no ano</th>
                                </tr>
                            </thead>
                            <tbody>
                                {impactadas.map((u) => (
                                    <tr key={u.ucId} style={{ borderTop: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '0.4rem 0.5rem 0.4rem 0', fontWeight: 700, color: COR.texto, whiteSpace: 'nowrap' }}>{u.numero}</td>
                                        <td style={{ padding: '0.4rem 0.5rem', color: COR.suave, maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.nome || '-'}</td>
                                        <td style={{ padding: '0.4rem 0.5rem', color: COR.fora, fontWeight: 600 }}>{u.meses.length === 12 ? 'todos' : u.meses.join(', ')}</td>
                                        <td style={{ padding: '0.4rem 0 0.4rem 0.5rem', textAlign: 'right', fontWeight: 700, color: COR.fora }}>{kwh(u.descobertoTotal)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
                <p style={{ margin: 0, fontSize: '0.75rem', color: COR.eixo, lineHeight: 1.55 }}>
                    Mesma regra dos cards do Kanban. Geração: {resumo.geracaoSazonal ? 'distribuída pela irradiância da cidade' : 'a mesma em todos os meses'}.
                    {' '}Consumo projetado: {resumo.ucsComPerfil > 0 ? `perfil de 12 meses em ${resumo.ucsComPerfil} UC(s), franquia nas demais` : 'franquia cadastrada em todos os meses'}.
                    {' '}Cada ponto é uma UC, empilhada na ordem de prioridade do rateio depois do consumo da UG: as últimas da lista são as que ficam sem compensação quando a geração não alcança.
                    {temCompensado && ' A linha de compensado mostra o que as faturas do ano já registraram.'}
                    {resumo.temOverbook && ' Overbook é alerta: apure o consumo compensado antes de remanejar UCs.'}
                </p>
            </div>
        </div>
    );
}
