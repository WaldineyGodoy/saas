import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useUI } from '../contexts/UIContext';
import { pedeAcao } from '../lib/estrategiaSaldo';
import { carregarEstrategias } from '../lib/carregarEstrategias';
import PainelRoboUcSaldo from './PainelRoboUcSaldo';
import FilaEnvioRateio from './FilaEnvioRateio';

// Aviso da tela Lista de Rateio: usinas em que a estratégia da UC saldo
// (src/lib/estrategiaSaldo.js, a mesma da aba Técnico do modal da usina) pede uma lista
// nova nos próximos 45 dias. Embaixo, o robô que cuida disso sozinho quando está ligado.

const JANELA_DIAS = 45;

const data = (d) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const num = (v) => Math.round(v).toLocaleString('pt-BR');

export default function AvisoEstrategiaSaldo({ atualizar = 0 }) {
    const { showAlert, showConfirm } = useUI();
    const [hoje] = useState(() => new Date());
    const [estrategias, setEstrategias] = useState([]);
    const [config, setConfig] = useState(null);
    const [salvando, setSalvando] = useState(false);
    // { ligado, itens }: null enquanto não leu ou se a leitura falhou.
    const [fila, setFila] = useState(null);
    const [salvandoEnvio, setSalvandoEnvio] = useState(false);
    useEffect(() => {
        let vivo = true;
        carregarEstrategias(supabase, hoje, { usarAnteriores: true })
            .then((r) => { if (vivo) setEstrategias(r); })
            .catch((err) => console.error('Estratégia da UC saldo:', err));
        supabase.from('robo_uc_saldo_config').select('ativo, antecedencia_dias').maybeSingle()
            .then(({ data: cfg }) => { if (vivo) setConfig(cfg); });
        Promise.all([
            supabase.rpc('fn_rateio_fila_envio'),
            supabase.from('rateio_envio_config').select('ativo').maybeSingle(),
        ]).then(([itens, cfg]) => {
            const erro = itens.error || cfg.error;
            if (erro) console.error('Fila de envio:', erro);
            if (vivo) setFila(erro || !cfg.data ? null : { ligado: cfg.data.ativo, itens: itens.data || [] });
        });
        return () => { vivo = false; };
    }, [atualizar, hoje]);

    const alternar = async () => {
        const ligar = !config.ativo;
        const ok = await showConfirm(
            ligar
                ? 'Ligar o robô da UC saldo? Todo dia de manhã ele confere as usinas ativas, troca a UC saldo quando preciso e gera a lista perto do prazo. O envio no portal continua com a equipe.'
                : 'Desligar o robô da UC saldo? A troca da UC saldo e a geração da lista voltam a ser manuais.',
            ligar ? 'Ligar robô' : 'Desligar robô', ligar ? 'Ligar' : 'Desligar', 'Cancelar');
        if (!ok) return;
        setSalvando(true);
        const { data: ativo, error } = await supabase.rpc('fn_robo_uc_saldo_ligar', { p_ativo: ligar });
        setSalvando(false);
        if (error) { showAlert('Erro ao mudar o robô: ' + error.message, 'error'); return; }
        setConfig((c) => ({ ...c, ativo }));
    };

    const alternarEnvio = async () => {
        const ligar = !fila.ligado;
        const ok = await showConfirm(
            ligar
                ? 'Ligar o envio à Cosern? Depois do login de uma pessoa no portal, a rotina envia as listas da fila e registra o protocolo. Se algo não bater com o CRM, ela para antes de enviar.'
                : 'Desligar o envio à Cosern? As listas ficam na fila e a rotina só consulta as que já foram enviadas.',
            ligar ? 'Ligar envio' : 'Desligar envio', ligar ? 'Ligar' : 'Desligar', 'Cancelar');
        if (!ok) return;
        setSalvandoEnvio(true);
        const { data: ativo, error } = await supabase.rpc('fn_rateio_envio_ligar', { p_ativo: ligar });
        setSalvandoEnvio(false);
        if (error) { showAlert('Erro ao mudar o envio: ' + error.message, 'error'); return; }
        setFila((f) => ({ ...f, ligado: ativo }));
    };

    const avisos = estrategias.filter(({ e }) => pedeAcao(e, hoje, JANELA_DIAS)).sort((a, b) => a.e.envioAte - b.e.envioAte);
    return (
        <>
        {avisos.length > 0 && <section aria-label="Listas para evitar overbook" style={{ marginBottom: '1.25rem', padding: '0.9rem 1.1rem', borderRadius: '12px', background: '#fffbeb', border: '1px solid #fde68a', color: '#78350f', fontSize: '0.85rem', lineHeight: 1.5 }}>
            <strong style={{ color: '#713f12' }}>Lista nova para evitar overbook</strong>
            {avisos.map(({ usina, e }) => (
                <p key={usina.id} style={{ margin: '0.45rem 0 0' }}>
                    <b>{usina.name}</b>: envie até <b>{data(e.envioAte)}</b> a lista com a <b>UC {e.ucSaldo.numero}</b> como UC saldo, no fim da fila.
                    {' '}A energia sem compensar cai de {num(e.hojeAno)} para {num(e.ano1)} kWh em 12 meses.
                    {e.listaAnterior && <> Antes, a lista em processamento{e.listaAnterior.protocolo ? ` (protocolo ${e.listaAnterior.protocolo})` : ''} precisa concluir.</>}
                </p>
            ))}
            <p style={{ margin: '0.55rem 0 0', fontSize: '0.8rem', color: '#92400e' }}>Os passos estão na aba Técnico de cada usina, embaixo do gráfico de capacidade.</p>
        </section>}
        {fila && <FilaEnvioRateio itens={fila.itens} estrategias={estrategias} ligado={fila.ligado} salvando={salvandoEnvio} aoAlternar={alternarEnvio} />}
        {config && estrategias.length > 0 && <PainelRoboUcSaldo estrategias={estrategias} config={config} hoje={hoje} salvando={salvando} aoAlternar={alternar} />}
        </>
    );
}
