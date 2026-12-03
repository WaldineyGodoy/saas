import React, { useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { filtrarLideres } from '../lib/redeOriginador';

/**
 * Filtro de Líder com busca digitável (dono, 02/12/2026): a pessoa digita o
 * nome ou o e-mail e escolhe. Valor: '' = todos, 'sem' = sem Líder, ou o id.
 */
export default function FiltroLiderBusca({ lideres = [], value = '', onChange, style = {} }) {
    const [termo, setTermo] = useState('');
    const [aberto, setAberto] = useState(false);
    const [ativo, setAtivo] = useState(0);
    const fecharRef = useRef(null);

    const opcoes = useMemo(() => {
        const fixas = termo.trim() ? [] : [{ id: '', name: 'Todos os Líderes' }, { id: 'sem', name: 'Sem Líder' }];
        return [...fixas, ...filtrarLideres(lideres, termo)];
    }, [lideres, termo]);

    const rotulo = value === 'sem' ? 'Sem Líder' : (lideres.find((l) => l.id === value)?.name || '');

    const escolher = (o) => {
        onChange?.(o.id);
        setTermo('');
        setAberto(false);
        setAtivo(0);
    };

    const aoTeclar = (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setAberto(true); setAtivo((i) => Math.min(i + 1, opcoes.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setAtivo((i) => Math.max(i - 1, 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); if (opcoes[ativo]) escolher(opcoes[ativo]); }
        else if (e.key === 'Escape') { setAberto(false); }
    };

    return (
        <div style={{ position: 'relative', minWidth: '240px', ...style }}>
            <Search size={16} aria-hidden style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            <input
                className="input"
                role="combobox"
                aria-expanded={aberto}
                aria-label="Filtrar por Líder"
                value={aberto ? termo : rotulo}
                placeholder={value ? rotulo : 'Todos os Líderes (digite para buscar)'}
                onFocus={() => { clearTimeout(fecharRef.current); setAberto(true); setTermo(''); setAtivo(0); }}
                onBlur={() => { fecharRef.current = setTimeout(() => setAberto(false), 150); }}
                onChange={(e) => { setTermo(e.target.value); setAberto(true); setAtivo(0); }}
                onKeyDown={aoTeclar}
                style={{ paddingLeft: '2.1rem', paddingRight: value ? '2rem' : undefined, width: '100%' }}
            />
            {value && !aberto && (
                <button type="button" aria-label="Limpar filtro de Líder" onClick={() => onChange?.('')}
                    style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: '#64748b', padding: 2 }}>
                    <X size={16} />
                </button>
            )}
            {aberto && (
                <ul role="listbox" style={{ position: 'absolute', zIndex: 30, top: 'calc(100% + 4px)', left: 0, right: 0, margin: 0, padding: '0.25rem', listStyle: 'none', background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 10px 24px -8px rgba(15,23,42,0.2)', maxHeight: '280px', overflowY: 'auto' }}>
                    {opcoes.length === 0 ? (
                        <li style={{ padding: '0.5rem 0.75rem', color: '#94a3b8', fontSize: '0.85rem' }}>Nenhum Líder encontrado</li>
                    ) : opcoes.map((o, i) => (
                        <li key={o.id || 'todos'} role="option" aria-selected={value === o.id}
                            onMouseDown={(e) => { e.preventDefault(); escolher(o); }}
                            onMouseEnter={() => setAtivo(i)}
                            style={{ padding: '0.5rem 0.75rem', borderRadius: '8px', cursor: 'pointer', fontSize: '0.86rem', background: i === ativo ? '#eff6ff' : 'transparent', color: '#0f172a', fontWeight: value === o.id ? 700 : 400 }}>
                            {o.name}
                            {o.email && <span style={{ display: 'block', fontSize: '0.74rem', color: '#64748b' }}>{o.email}</span>}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
