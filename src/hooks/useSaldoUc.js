import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { carregarSaldos } from '../lib/saldoUc';

/** Histórico de saldo da UC: null enquanto carrega; [] quando nenhuma conta trouxe saldo. */
export function useSaldoUc(ucId, atualizar = 0) {
    const [resultado, setResultado] = useState({ ucId: null, historico: null });
    useEffect(() => {
        if (!ucId) return undefined;
        let vivo = true;
        carregarSaldos(supabase, [ucId])
            .then((r) => { if (vivo) setResultado({ ucId, historico: r[ucId] || [] }); })
            .catch((e) => { console.error('Saldo de energia da UC:', e); if (vivo) setResultado({ ucId, historico: [] }); });
        return () => { vivo = false; };
    }, [ucId, atualizar]);
    return resultado.ucId === ucId ? resultado.historico : null;
}
