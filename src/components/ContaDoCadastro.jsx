import React, { useEffect, useState } from 'react';
import { ExternalLink, FileText } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { abrirDocumentoAssinante } from '../lib/documentosAssinante';
import './ContaDoCadastro.css';

const fmtData = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const formato = (mime) => (String(mime || '').includes('pdf') ? 'PDF' : String(mime || '').startsWith('image/') ? 'Imagem' : '');

/**
 * Linhas da conta de energia anexada no cadastro, sem rede: renderiza no
 * teste SSR. Lista vazia não ocupa espaço no bloco.
 */
export function LinhasContaCadastro({ contas = [], abrindo = null, erro = '', links = {}, onAbrir }) {
    if (!contas.length) return null;
    return (
        <div className="conta-cadastro" aria-label="Conta de energia enviada no cadastro">
            {contas.map(c => (
                <div key={c.id} className="conta-cadastro__linha">
                    <span className="conta-cadastro__icone" aria-hidden="true"><FileText size={16} /></span>
                    <div className="conta-cadastro__texto">
                        <span className="conta-cadastro__titulo">Conta enviada no cadastro</span>
                        <span className="conta-cadastro__meta">
                            {fmtData(c.criado_em)}{formato(c.mime) ? ` · ${formato(c.mime)}` : ''} · origem do histórico abaixo
                        </span>
                    </div>
                    {links[c.id] ? (
                        <a className="conta-cadastro__abrir" href={links[c.id]} target="_blank" rel="noopener noreferrer">
                            Abrir conta <ExternalLink size={13} aria-hidden="true" />
                        </a>
                    ) : (
                        <button type="button" className="conta-cadastro__abrir" disabled={abrindo === c.id} onClick={() => onAbrir?.(c)}>
                            {abrindo === c.id ? 'Abrindo...' : 'Abrir conta'} <ExternalLink size={13} aria-hidden="true" />
                        </button>
                    )}
                </div>
            ))}
            {erro && <p role="alert" className="conta-cadastro__erro">Não foi possível abrir a conta: {erro}</p>}
        </div>
    );
}

/**
 * Conta de energia que o assinante enviou no cadastro (subscriber_documents,
 * tipo conta_energia), aberta a partir da UC. Mora no Histórico de consumo
 * porque é dela que saíram os 12 meses do perfil.
 */
export default function ContaDoCadastro({ ucId }) {
    const [contas, setContas] = useState([]);
    const [abrindo, setAbrindo] = useState(null);
    const [erro, setErro] = useState('');
    const [links, setLinks] = useState({});

    useEffect(() => {
        if (!ucId) return;
        let vivo = true;
        supabase.from('subscriber_documents')
            .select('id, storage_path, mime, criado_em')
            .eq('consumer_unit_id', ucId)
            .eq('tipo', 'conta_energia')
            .order('criado_em', { ascending: false })
            .then(({ data, error }) => {
                if (!vivo) return;
                if (error) console.error('Conta do cadastro:', error);
                setContas(data || []);
            });
        return () => { vivo = false; };
    }, [ucId]);

    const abrir = async (conta) => {
        setErro('');
        setAbrindo(conta.id);
        try {
            const { url } = await abrirDocumentoAssinante(supabase, conta.storage_path);
            if (url) setLinks(prev => ({ ...prev, [conta.id]: url }));
        } catch (e) {
            setErro(e.message);
        } finally {
            setAbrindo(null);
        }
    };

    return <LinhasContaCadastro contas={contas} abrindo={abrindo} erro={erro} links={links} onAbrir={abrir} />;
}
