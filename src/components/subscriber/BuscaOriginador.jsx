import React, { useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { filtrarOriginadores, detalheDoOriginador, MINIMO_CARACTERES } from '../../lib/buscaOriginador';

const ROTULO_CARGO = { lider: 'Líder', ppe: 'PPE', ppp: 'PPP', ppf: 'PPF' };

/**
 * Campo de busca do Originador Comercial no cadastro do assinante. Substitui a
 * lista suspensa com todos os originadores: a pessoa digita nome, e-mail,
 * telefone ou CPF e escolhe numa lista curta.
 *
 * Com originador escolhido, mostra o nome num cartão com o botão de remover
 * ("sem originador"). O Enter dentro do campo nunca envia o formulário: o
 * cadastro do assinante não pode ser salvo por quem só estava procurando.
 */
export default function BuscaOriginador({ originadores = [], value = '', onChange, inputStyle = {} }) {
    const [termo, setTermo] = useState('');
    const [aberto, setAberto] = useState(false);
    const [ativo, setAtivo] = useState(0);
    const inputRef = useRef(null);

    const selecionado = useMemo(() => originadores.find((o) => o.id === value) || null, [originadores, value]);
    const { itens, restantes } = useMemo(() => filtrarOriginadores(originadores, termo), [originadores, termo]);
    const buscando = termo.trim().length >= MINIMO_CARACTERES;

    const escolher = (o) => {
        onChange?.(o.id);
        setTermo('');
        setAberto(false);
        setAtivo(0);
    };

    const remover = () => {
        onChange?.('');
        setTermo('');
        // O campo reaparece vazio; o foco volta nele para buscar outro de uma vez.
        setTimeout(() => inputRef.current?.focus(), 0);
    };

    const aoTeclar = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (aberto && itens[ativo]) escolher(itens[ativo]);
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setAberto(true);
            setAtivo((i) => Math.min(i + 1, Math.max(itens.length - 1, 0)));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setAtivo((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Escape') {
            setAberto(false);
        }
    };

    if (value && selecionado) {
        const cargo = ROTULO_CARGO[selecionado.cargo];
        return (
            <div style={{ ...inputStyle, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', background: '#f0fdf4', borderColor: '#bbf7d0' }}>
                <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: '#14532d', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {selecionado.name}{cargo ? ` · ${cargo}` : ''}
                    </div>
                </div>
                <button
                    type="button"
                    onClick={remover}
                    title="Remover o originador deste assinante"
                    aria-label="Remover originador"
                    style={{ display: 'flex', alignItems: 'center', background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '0.15rem' }}
                >
                    <X size={16} />
                </button>
            </div>
        );
    }

    return (
        <div style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: '0.7rem', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', pointerEvents: 'none' }} />
            <input
                ref={inputRef}
                className="sub-modal-input"
                type="text"
                role="combobox"
                aria-expanded={aberto}
                aria-autocomplete="list"
                autoComplete="off"
                value={termo}
                placeholder={value ? 'Originador não encontrado na lista...' : 'Buscar por nome, e-mail, telefone ou CPF...'}
                onChange={(e) => { setTermo(e.target.value); setAberto(true); setAtivo(0); }}
                onFocus={() => setAberto(true)}
                onBlur={() => setAberto(false)}
                onKeyDown={aoTeclar}
                style={{ ...inputStyle, paddingLeft: '2.1rem' }}
            />
            {aberto && termo !== '' && (
                <div
                    role="listbox"
                    style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, top: 'calc(100% + 4px)', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 8px 24px rgba(15,23,42,0.12)', maxHeight: '300px', overflowY: 'auto' }}
                >
                    {!buscando && (
                        <div style={{ padding: '0.65rem 0.8rem', fontSize: '0.78rem', color: '#64748b' }}>
                            Digite ao menos {MINIMO_CARACTERES} caracteres do nome, e-mail, telefone ou CPF.
                        </div>
                    )}
                    {buscando && itens.length === 0 && (
                        <div style={{ padding: '0.65rem 0.8rem', fontSize: '0.8rem', color: '#64748b' }}>Nenhum originador encontrado.</div>
                    )}
                    {itens.map((o, i) => {
                        const detalhe = detalheDoOriginador(o, termo);
                        const cargo = ROTULO_CARGO[o.cargo];
                        return (
                            <div
                                key={o.id}
                                role="option"
                                aria-selected={i === ativo}
                                // onMouseDown (e nao onClick): o blur do campo fecharia a lista antes do clique.
                                onMouseDown={(e) => { e.preventDefault(); escolher(o); }}
                                onMouseEnter={() => setAtivo(i)}
                                style={{ padding: '0.55rem 0.8rem', cursor: 'pointer', background: i === ativo ? '#eff6ff' : 'transparent', borderBottom: '1px solid #f1f5f9' }}
                            >
                                <div style={{ fontSize: '0.86rem', fontWeight: 600, color: '#0f172a' }}>
                                    {o.name}{cargo ? <span style={{ marginLeft: '0.4rem', fontSize: '0.7rem', fontWeight: 700, color: '#1d4ed8' }}>{cargo}</span> : null}
                                </div>
                                {detalhe && <div style={{ fontSize: '0.74rem', color: '#64748b' }}>{detalhe}</div>}
                            </div>
                        );
                    })}
                    {restantes > 0 && (
                        <div style={{ padding: '0.5rem 0.8rem', fontSize: '0.74rem', color: '#92400e' }}>
                            + {restantes} resultado{restantes > 1 ? 's' : ''}. Refine a busca.
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
