import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Receipt, Users } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { ROTULO_CARGO } from '../lib/planoOriginador';
import { carregarIndicacoes, ehLider, indicacoesPorOriginador } from '../lib/redeOriginador';
import {
    brl, carregarExtrato, carregarFaturasPagas, carregarUcsDasIndicacoes, creditosForaDasIndicacoes, dataBr, montarFaturasIndicacao,
} from '../lib/extratoOriginador';
import ListaIndicacoes, { Selo } from './ListaIndicacoes';
import ResumoGanhos from './ResumoGanhos';
import FaturasIndicacao from './FaturasIndicacao';
import PagamentoPixOriginador from './PagamentoPixOriginador';

const assinanteId = (item) => (item.tipo === 'Assinante' ? String(item.id).replace(/^s-/, '') : null);

const tituloSecao = (icone, titulo, sub) => (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.6rem', margin: '0 0 0.6rem', flexWrap: 'wrap' }}>
        <h5 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.98rem', color: '#0f172a' }}>{icone}{titulo}</h5>
        {sub && <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{sub}</span>}
    </div>
);
const caixa = { border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', background: 'white' };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/**
 * Aba Rede do modal do originador (dono, 02/12 e 11/12/2026):
 *   1. Extrato de ganhos: ganhos, pagos e a receber, com o pagamento PIX;
 *   2. Minhas indicações: cada assinante abre as faturas pagas, com o motivo
 *      do cálculo e o lançamento no razão;
 *   3. Líder: parceiros da equipe, cada um com as indicações em dropdown.
 */
export default function RedeOriginador({ originator }) {
    const lider = ehLider(originator);
    const [parceiros, setParceiros] = useState([]);
    const [indicacoes, setIndicacoes] = useState([]);
    const [extrato, setExtrato] = useState(null);
    const [ucsPorAssinante, setUcsPorAssinante] = useState(new Map());
    const [faturas, setFaturas] = useState([]);
    const [estado, setEstado] = useState('carregando'); // carregando | ok | erro
    const [abertos, setAbertos] = useState(() => new Set());
    const [pagarAberto, setPagarAberto] = useState(false);

    const recarregarExtrato = useCallback(async () => {
        setExtrato(await carregarExtrato(supabase, originator.id));
    }, [originator?.id]);

    useEffect(() => {
        if (!originator?.id) return undefined;
        let vivo = true;
        (async () => {
            try {
                let equipe = [];
                if (lider) {
                    const { data, error } = await supabase
                        .from('originators_v2')
                        .select('id, name, email, phone, cargo, ativo, created_at')
                        .eq('lider_id', originator.id)
                        .order('name');
                    if (error) throw error;
                    equipe = (data || []).filter((p) => p.id !== originator.id);
                }
                const [ind, ext] = await Promise.all([
                    carregarIndicacoes(supabase, lider ? [originator.id, ...equipe.map((p) => p.id)] : [originator.id]),
                    carregarExtrato(supabase, originator.id),
                ]);
                const meus = ind.filter((i) => i.originadorId === originator.id).map(assinanteId).filter(Boolean);
                const ucs = await carregarUcsDasIndicacoes(supabase, meus);
                const ucIds = [...ucs.values()].flat().map((u) => u.id);
                const fat = [];
                for (let k = 0; k < ucIds.length; k += 50) fat.push(...await carregarFaturasPagas(supabase, ucIds.slice(k, k + 50)));
                if (!vivo) return;
                setParceiros(equipe);
                setIndicacoes(ind);
                setExtrato(ext);
                setUcsPorAssinante(ucs);
                setFaturas(fat);
                setEstado('ok');
            } catch (e) {
                console.error('Erro ao carregar a rede do originador:', e);
                if (vivo) setEstado('erro');
            }
        })();
        return () => { vivo = false; };
    }, [originator?.id, lider]);

    const porOriginador = useMemo(() => indicacoesPorOriginador(indicacoes), [indicacoes]);
    const proprias = porOriginador.get(originator?.id) || [];

    // Faturas de cada assinante indicado, já com motivo e lançamento.
    const linhasPorAssinante = useMemo(() => {
        const m = new Map();
        if (!extrato) return m;
        for (const [sid, ucs] of ucsPorAssinante) {
            const numero = new Map(ucs.map((u) => [u.id, u.numero]));
            const daqui = faturas.filter((f) => numero.has(f.uc_id));
            m.set(sid, montarFaturasIndicacao(daqui, numero, extrato.creditos, originator.id));
        }
        return m;
    }, [extrato, ucsPorAssinante, faturas, originator?.id]);

    const foraDasIndicacoes = useMemo(() => {
        if (!extrato) return [];
        const numeros = new Set([...ucsPorAssinante.values()].flat().map((u) => u.numero));
        return creditosForaDasIndicacoes(extrato.creditos, numeros, new Set(faturas.map((f) => f.id)));
    }, [extrato, ucsPorAssinante, faturas]);

    const alternar = (id) => setAbertos((prev) => {
        const n = new Set(prev);
        if (n.has(id)) n.delete(id); else n.add(id);
        return n;
    });

    if (!originator?.id) return <p style={{ color: '#64748b' }}>Salve o originador para ver a rede.</p>;
    if (estado === 'carregando') return <p style={{ color: '#64748b' }}>Carregando a rede e o extrato…</p>;
    if (estado === 'erro') return <p style={{ color: '#b91c1c' }}>Não foi possível carregar a rede agora. Feche e abra o modal de novo.</p>;

    const ganhoDe = (item) => {
        const sid = assinanteId(item);
        if (!sid) return null;
        const linhas = linhasPorAssinante.get(sid) || [];
        return Math.round(linhas.reduce((s, l) => s + (l.valor || 0), 0) * 100) / 100;
    };
    const detalheDe = (item) => <FaturasIndicacao linhas={linhasPorAssinante.get(assinanteId(item)) || []} />;
    const totalEquipe = parceiros.reduce((s, p) => s + (porOriginador.get(p.id)?.length || 0), 0);

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
            <section>
                {tituloSecao(<Receipt size={18} color="#003366" aria-hidden />, 'Extrato de ganhos', 'Razão, conta de comissões a pagar')}
                <ResumoGanhos
                    resumo={extrato.resumo}
                    qtdCreditos={extrato.creditos.length}
                    pagarAberto={pagarAberto}
                    onPagar={() => setPagarAberto((v) => !v)}
                />
                {pagarAberto && (
                    <div style={{ marginTop: '0.75rem' }}>
                        <PagamentoPixOriginador
                            originator={originator}
                            saldo={extrato.resumo.saldo}
                            onPago={recarregarExtrato}
                            onFechar={() => setPagarAberto(false)}
                        />
                    </div>
                )}
            </section>

            <section>
                {tituloSecao(<Users size={18} color="#003366" aria-hidden />, lider ? 'Indicações diretas' : 'Minhas indicações',
                    `${plural(proprias.length, 'indicação', 'indicações')} · abra um assinante para ver as faturas que geraram ganhos`)}
                <div style={caixa}>
                    <ListaIndicacoes itens={proprias} detalhe={detalheDe} ganho={ganhoDe} />
                </div>
            </section>

            {foraDasIndicacoes.length > 0 && (
                <section>
                    {tituloSecao(null, 'Outros ganhos', 'Lançamentos de faturas fora das indicações diretas (ex.: nível 2 da rede)')}
                    <div style={caixa}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                            <tbody>
                                {foraDasIndicacoes.map((c) => (
                                    <tr key={c.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '0.5rem 0.75rem', whiteSpace: 'nowrap', color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>{dataBr(c.data)}</td>
                                        <td style={{ padding: '0.5rem 0.75rem', color: '#334155' }}>{c.descricao}</td>
                                        <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontWeight: 700, color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>{brl(c.valor)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}

            {lider && (
                <section>
                    {tituloSecao(<Users size={18} color="#003366" aria-hidden />, 'Rede do Líder',
                        `${plural(parceiros.length, 'parceiro', 'parceiros')} na equipe · ${plural(totalEquipe, 'indicação', 'indicações')} da equipe`)}
                    {parceiros.length === 0 ? (
                        <p style={{ color: '#64748b', fontSize: '0.88rem', margin: 0 }}>Nenhum parceiro na equipe deste Líder ainda.</p>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            {parceiros.map((p) => {
                                const itens = porOriginador.get(p.id) || [];
                                const aberto = abertos.has(p.id);
                                const cargo = String(p.cargo || 'ppf').toLowerCase();
                                return (
                                    <div key={p.id} style={caixa}>
                                        <button type="button" onClick={() => alternar(p.id)} aria-expanded={aberto}
                                            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.7rem 1rem', border: 'none', background: aberto ? '#f8fafc' : 'white', cursor: 'pointer', textAlign: 'left' }}>
                                            {aberto ? <ChevronDown size={16} color="#64748b" /> : <ChevronRight size={16} color="#64748b" />}
                                            <span style={{ flex: 1, minWidth: 0 }}>
                                                <span style={{ display: 'block', fontWeight: 700, color: '#0f172a', fontSize: '0.9rem' }}>{p.name || 'Sem nome'}</span>
                                                <span style={{ display: 'block', fontSize: '0.76rem', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[p.email, p.phone].filter(Boolean).join(' · ') || 'Sem contato'}</span>
                                            </span>
                                            <Selo texto={ROTULO_CARGO?.[cargo] || cargo.toUpperCase()} cor="#2563eb" />
                                            {p.ativo === false && <Selo texto="Inativo" cor="#64748b" />}
                                            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155', whiteSpace: 'nowrap' }}>{plural(itens.length, 'indicação', 'indicações')}</span>
                                        </button>
                                        {aberto && (
                                            <div style={{ borderTop: '1px solid #e2e8f0' }}>
                                                <ListaIndicacoes itens={itens} vazio="Este parceiro ainda não tem indicações." />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            )}
        </div>
    );
}
