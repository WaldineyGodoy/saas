import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Users } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { ROTULO_CARGO } from '../lib/planoOriginador';
import { carregarIndicacoes, ehLider, indicacoesPorOriginador } from '../lib/redeOriginador';
import ListaIndicacoes, { Selo } from './ListaIndicacoes';
import ExtratoOriginador from './ExtratoOriginador';

/**
 * Aba Rede do modal do originador (dono, 02/12/2026). Líder: parceiros da
 * equipe, cada um com as indicações num dropdown. Demais: as próprias
 * indicações.
 */
export default function RedeOriginador({ originator }) {
    const lider = ehLider(originator);
    const [parceiros, setParceiros] = useState([]);
    const [indicacoes, setIndicacoes] = useState([]);
    const [estado, setEstado] = useState('carregando'); // carregando | ok | erro
    const [abertos, setAbertos] = useState(() => new Set());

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
                const ind = await carregarIndicacoes(supabase, lider ? [originator.id, ...equipe.map((p) => p.id)] : [originator.id]);
                if (!vivo) return;
                setParceiros(equipe);
                setIndicacoes(ind);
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

    const alternar = (id) => setAbertos((prev) => {
        const n = new Set(prev);
        if (n.has(id)) n.delete(id); else n.add(id);
        return n;
    });

    if (!originator?.id) return <p style={{ color: '#64748b' }}>Salve o originador para ver a rede.</p>;
    if (estado === 'carregando') return <p style={{ color: '#64748b' }}>Carregando a rede...</p>;
    if (estado === 'erro') return <p style={{ color: '#b91c1c' }}>Não foi possível carregar a rede agora. Feche e abra o modal de novo.</p>;

    const cabecalho = (titulo, subtitulo) => (
        <div style={{ background: '#f8fafc', padding: '1rem', borderRadius: '12px', border: '1px solid #eff6ff', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <div style={{ padding: '0.75rem', background: 'white', borderRadius: '10px', color: '#3b82f6', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}><Users size={24} /></div>
            <div>
                <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b' }}>{titulo}</h4>
                <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748b' }}>{subtitulo}</p>
            </div>
        </div>
    );

    if (!lider) {
        return (
            <div>
                <ExtratoOriginador originadorId={originator.id} />
                {cabecalho('Minhas indicações', `${proprias.length} indicaç${proprias.length === 1 ? 'ão' : 'ões'} deste parceiro`)}
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                    <ListaIndicacoes itens={proprias} />
                </div>
            </div>
        );
    }

    const totalIndicacoes = parceiros.reduce((s, p) => s + (porOriginador.get(p.id)?.length || 0), 0);

    return (
        <div>
            <ExtratoOriginador originadorId={originator.id} />
            {cabecalho('Rede do Líder', `${parceiros.length} parceiro${parceiros.length === 1 ? '' : 's'} na equipe · ${totalIndicacoes} indicaç${totalIndicacoes === 1 ? 'ão' : 'ões'} da equipe`)}

            {parceiros.length === 0 ? (
                <p style={{ color: '#64748b', fontSize: '0.88rem' }}>Nenhum parceiro na equipe deste Líder ainda.</p>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {parceiros.map((p) => {
                        const itens = porOriginador.get(p.id) || [];
                        const aberto = abertos.has(p.id);
                        const cargo = String(p.cargo || 'ppf').toLowerCase();
                        return (
                            <div key={p.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', background: 'white' }}>
                                <button type="button" onClick={() => alternar(p.id)} aria-expanded={aberto}
                                    style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.7rem 1rem', border: 'none', background: aberto ? '#f8fafc' : 'white', cursor: 'pointer', textAlign: 'left' }}>
                                    {aberto ? <ChevronDown size={16} color="#64748b" /> : <ChevronRight size={16} color="#64748b" />}
                                    <span style={{ flex: 1, minWidth: 0 }}>
                                        <span style={{ display: 'block', fontWeight: 700, color: '#0f172a', fontSize: '0.9rem' }}>{p.name || 'Sem nome'}</span>
                                        <span style={{ display: 'block', fontSize: '0.76rem', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[p.email, p.phone].filter(Boolean).join(' · ') || 'Sem contato'}</span>
                                    </span>
                                    <Selo texto={ROTULO_CARGO?.[cargo] || cargo.toUpperCase()} cor="#2563eb" />
                                    {p.ativo === false && <Selo texto="Inativo" cor="#64748b" />}
                                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155', whiteSpace: 'nowrap' }}>{itens.length} indicaç{itens.length === 1 ? 'ão' : 'ões'}</span>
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

            {proprias.length > 0 && (
                <div style={{ marginTop: '1.25rem' }}>
                    <h5 style={{ margin: '0 0 0.5rem', fontSize: '0.88rem', color: '#334155' }}>Indicações diretas do Líder ({proprias.length})</h5>
                    <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                        <ListaIndicacoes itens={proprias} />
                    </div>
                </div>
            )}
        </div>
    );
}
