import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useUI } from '../../contexts/UIContext';
import { PenLine, Save } from 'lucide-react';
import IntegrationSettings from './IntegrationSettings';

/**
 * Configurações > Assinatura Eletrônica (18/12/2026).
 *
 * Dois provedores lado a lado: Autentique (o de sempre) e Documenso
 * (auto-hospedado em docs.b2wenergia.com.br, alternativa). O cartão do topo
 * escolhe qual provedor cada fluxo usa; as abas guardam as credenciais.
 * A escolha mora em integrations_config 'assinatura_eletronica'.variables e é
 * lida no servidor por create-autentique-document (_shared/documenso.ts).
 */

const PROVEDORES = [
    { id: 'autentique', label: 'Autentique' },
    { id: 'documenso', label: 'Documenso' },
];

const FLUXOS = [
    {
        chave: 'provedor_crm',
        titulo: 'Envios pelo CRM',
        texto: 'Contratos, procurações, NDA, termos de TT e de usina enviados pela equipe.',
    },
    {
        chave: 'provedor_adesao',
        titulo: 'Adesão do assinante',
        texto: 'Site, app (Home Connect e Energia por Assinatura) e WhatsApp, e o termo aditivo de nova UC pelo app. Com o Documenso, o app abre a assinatura dentro dele.',
    },
];

const ABAS = [
    { id: 'autentique', label: 'Autentique', serviceName: 'autentique_api', descricao: 'Configuração da API Autentique (GraphQL)' },
    { id: 'documenso', label: 'Documenso', serviceName: 'documenso_api', descricao: 'Documenso auto-hospedado em docs.b2wenergia.com.br (API v2)' },
];

export default function AssinaturaEletronicaSettings() {
    const { showAlert } = useUI();
    const [aba, setAba] = useState('autentique');
    const [escolha, setEscolha] = useState({ provedor_crm: 'autentique', provedor_adesao: 'autentique' });
    const [variaveis, setVariaveis] = useState({});
    const [documensoPronto, setDocumensoPronto] = useState(false);
    const [salvando, setSalvando] = useState(false);
    const [carregando, setCarregando] = useState(true);

    const carregar = async () => {
        setCarregando(true);
        const { data } = await supabase
            .from('integrations_config')
            .select('service_name, variables, api_key, secret_key')
            .in('service_name', ['assinatura_eletronica', 'documenso_api']);
        const cfg = (data || []).find(r => r.service_name === 'assinatura_eletronica');
        const doc = (data || []).find(r => r.service_name === 'documenso_api');
        const vars = cfg?.variables || {};
        setVariaveis(vars);
        setEscolha({
            provedor_crm: vars.provedor_crm === 'documenso' ? 'documenso' : 'autentique',
            provedor_adesao: vars.provedor_adesao === 'documenso' ? 'documenso' : 'autentique',
        });
        setDocumensoPronto(!!doc?.api_key && !!doc?.secret_key);
        setCarregando(false);
    };

    useEffect(() => { carregar(); }, []);

    const salvar = async () => {
        const usaDocumenso = Object.values(escolha).includes('documenso');
        if (usaDocumenso && !documensoPronto) {
            showAlert('Antes de usar o Documenso, salve o token de API e o segredo do webhook na aba Documenso.', 'error');
            return;
        }
        setSalvando(true);
        const { error } = await supabase
            .from('integrations_config')
            .upsert({
                service_name: 'assinatura_eletronica',
                environment: 'production',
                is_active: true,
                variables: { ...variaveis, ...escolha },
                updated_at: new Date().toISOString(),
            }, { onConflict: 'service_name' });
        setSalvando(false);
        if (error) {
            showAlert('Erro ao salvar: ' + error.message, 'error');
        } else {
            setVariaveis(v => ({ ...v, ...escolha }));
            showAlert('Provedores de assinatura salvos.', 'success');
        }
    };

    const mudou = escolha.provedor_crm !== (variaveis.provedor_crm || 'autentique')
        || escolha.provedor_adesao !== (variaveis.provedor_adesao || 'autentique');

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div style={{ background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
                <div style={{ padding: '1.5rem', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <div style={{ padding: '0.5rem', background: '#fff', borderRadius: '6px', border: '1px solid #cbd5e1' }}>
                        <PenLine size={20} color="#475569" />
                    </div>
                    <div>
                        <h3 style={{ margin: 0, fontSize: '1.1rem', color: '#1e293b' }}>Provedor em uso</h3>
                        <p style={{ margin: 0, fontSize: '0.9rem', color: '#64748b' }}>
                            Qual serviço gera os documentos de cada fluxo. Contratos já enviados continuam no provedor em que foram criados.
                        </p>
                    </div>
                </div>

                <div style={{ padding: '1.5rem 2rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                    {FLUXOS.map(f => (
                        <div key={f.chave} style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '1rem 1.25rem' }}>
                            <div style={{ fontWeight: 700, color: '#1e293b', marginBottom: '0.25rem' }}>{f.titulo}</div>
                            <p style={{ margin: '0 0 0.9rem 0', fontSize: '0.8rem', color: '#64748b', lineHeight: 1.5 }}>{f.texto}</p>
                            <div style={{ display: 'flex', background: '#e2e8f0', padding: '4px', borderRadius: '8px' }}>
                                {PROVEDORES.map(p => {
                                    const ativo = escolha[f.chave] === p.id;
                                    return (
                                        <button
                                            key={p.id}
                                            type="button"
                                            disabled={carregando}
                                            onClick={() => setEscolha(e => ({ ...e, [f.chave]: p.id }))}
                                            style={{
                                                flex: 1, padding: '8px 12px', borderRadius: '6px', border: 'none',
                                                fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer',
                                                background: ativo ? '#3b82f6' : 'transparent',
                                                color: ativo ? 'white' : '#64748b',
                                            }}
                                        >
                                            {p.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>

                <div style={{ padding: '0 2rem 1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
                    <span style={{ fontSize: '0.8rem', color: documensoPronto ? '#15803d' : '#b45309' }}>
                        {carregando ? '' : documensoPronto
                            ? 'Documenso configurado (token e segredo do webhook salvos).'
                            : 'Documenso ainda sem token ou segredo do webhook: configure na aba Documenso antes de escolher.'}
                    </span>
                    <button
                        type="button"
                        onClick={salvar}
                        disabled={salvando || carregando || !mudou}
                        style={{
                            display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.7rem 1.5rem',
                            background: salvando || !mudou ? '#94a3b8' : '#2563eb', color: 'white', border: 'none',
                            borderRadius: '6px', cursor: salvando || !mudou ? 'default' : 'pointer', fontWeight: 600,
                        }}
                    >
                        <Save size={16} /> {salvando ? 'Salvando...' : 'Salvar provedores'}
                    </button>
                </div>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid #e2e8f0' }}>
                {ABAS.map(a => (
                    <button
                        key={a.id}
                        type="button"
                        onClick={() => setAba(a.id)}
                        style={{
                            padding: '0.7rem 1.25rem', background: 'none', border: 'none', cursor: 'pointer',
                            fontWeight: 600, fontSize: '0.95rem',
                            color: aba === a.id ? '#2563eb' : '#64748b',
                            borderBottom: aba === a.id ? '2px solid #2563eb' : '2px solid transparent',
                            marginBottom: '-1px',
                        }}
                    >
                        {a.label}
                        {(escolha.provedor_crm === a.id || escolha.provedor_adesao === a.id) && (
                            <span style={{ marginLeft: '0.5rem', fontSize: '0.7rem', background: '#dcfce7', color: '#15803d', padding: '2px 8px', borderRadius: '999px' }}>em uso</span>
                        )}
                    </button>
                ))}
            </div>

            {ABAS.filter(a => a.id === aba).map(a => (
                // key: troca de aba recarrega o formulário do provedor certo.
                <div key={a.id} onSubmitCapture={() => setTimeout(carregar, 800)}>
                    <IntegrationSettings serviceName={a.serviceName} title={a.label} description={a.descricao} />
                </div>
            ))}
        </div>
    );
}
