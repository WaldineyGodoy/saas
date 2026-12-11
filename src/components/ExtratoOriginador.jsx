import React, { useEffect, useState } from 'react';
import { Receipt } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { carregarExtrato } from '../lib/extratoOriginador';
import ExtratoOriginadorView from './ExtratoOriginadorView';

/**
 * Extrato do originador (aba Rede, dono 11/12/2026): ganhos e pagamentos do
 * razão (2.1.2) e a apuração de cada fatura, com o motivo quando deu zero.
 */
export default function ExtratoOriginador({ originadorId }) {
    const [dados, setDados] = useState(null);
    const [estado, setEstado] = useState('carregando');

    useEffect(() => {
        if (!originadorId) return undefined;
        let vivo = true;
        carregarExtrato(supabase, originadorId)
            .then((d) => { if (vivo) { setDados(d); setEstado('ok'); } })
            .catch((e) => {
                console.error('Erro ao carregar o extrato do originador:', e);
                if (vivo) setEstado('erro');
            });
        return () => { vivo = false; };
    }, [originadorId]);

    return (
        <section style={{ marginBottom: '1.5rem' }}>
            <h5 style={{ margin: '0 0 0.6rem', display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.95rem', color: '#1e293b' }}>
                <Receipt size={18} color="#3b82f6" /> Extrato de ganhos
            </h5>
            {estado === 'carregando' && <p style={{ color: '#64748b', fontSize: '0.85rem' }}>Carregando o extrato...</p>}
            {estado === 'erro' && <p style={{ color: '#b91c1c', fontSize: '0.85rem' }}>Não foi possível carregar o extrato agora.</p>}
            {estado === 'ok' && <ExtratoOriginadorView razao={dados.razao} apuracao={dados.apuracao} />}
        </section>
    );
}
