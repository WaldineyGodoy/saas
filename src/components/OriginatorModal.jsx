import { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { fetchAddressByCep, fetchCpfCnpjData } from '../lib/api';
import { maskCpfCnpj, maskPhone, validateDocument, validatePhone, cleanDigits } from '../lib/validators';
import { documentoEhCnpj, validarRepresentante, representanteParaGravar, cpfConfereComReceita } from '../lib/representanteLegal';
import { normalizarEndereco, normalizarPixKeyType, PIX_KEY_TYPES } from '../lib/originador';
import { listarPlanosOriginador, planoOriginadorAusente, planoPadraoDe, resumoPlanoOriginador, ROTULO_CARGO } from '../lib/planoOriginador';
import { 
    History, User, Users, MapPin, Wallet, Link as LinkIcon, FileSignature,
    X, Save, Trash2, CheckCircle, AlertCircle 
} from 'lucide-react';
import HistoryTimeline, { CollapsibleSection } from './HistoryTimeline';
import ContratoOriginacao from './ContratoOriginacao';
import LinkIndicacaoOriginador from './LinkIndicacaoOriginador';
import LicencaOriginador from './LicencaOriginador';
import RedeOriginador from './RedeOriginador';
import PagamentoPixOriginador from './PagamentoPixOriginador';

// `inicial` (so quando `originator` e nulo): nome, e-mail, telefone e Lider
// de um convite do Lider, para a equipe cadastrar o parceiro pelo CRM. O
// gatilho trg_originador_h_convite marca o convite como aceito ao salvar.
export default function OriginatorModal({ originator, inicial = null, onClose, onSave, onDelete }) {
    const { profile } = useAuth();
    const [loading, setLoading] = useState(false);
    const [searchingCep, setSearchingCep] = useState(false);
    const [searchingDoc, setSearchingDoc] = useState(false);
    const [avisoDoc, setAvisoDoc] = useState('');
    const [representanteReceita, setRepresentanteReceita] = useState(null);
    // CNPJ ja consultado NESTA abertura do modal: sair do campo de novo sem
    // mudar o numero nao repete a consulta. O CNPJ ja salvo consulta sim
    // (dono, 01/12/2026): abrir o parceiro e sair do campo atualiza os dados.
    const ultimoCnpj = useRef('');
    const [showHistory, setShowHistory] = useState(false);
    const [activeTab, setActiveTab] = useState('geral');

    const [formData, setFormData] = useState({
        name: '',
        cpf_cnpj: '',
        representante_nome: '',
        representante_cpf: '',
        email: '',
        phone: '',
        pix_key: '',
        pix_key_type: 'cpf', // Default
        // Vazio = Plano Padrão. A remuneração não mora mais em
        // `split_commission` (que o motor nunca leu): vem do Plano do
        // Originador, e a exceção escolhida aqui vence o plano de cada UC.
        plano_originador_id: '',
        // Cargo, Líder e licença anual (dono, 13/11/2026): o preço vem do
        // plano; aqui entram só o voucher e a data do pagamento.
        cargo: 'ppf',
        lider_id: null,
        licenca_paga_em: '',
        licenca_voucher_id: null,
        cep: '',
        rua: '',
        numero: '',
        complemento: '',
        bairro: '',
        cidade: '',
        uf: ''
    });

    useEffect(() => {
        if (originator) {
            // Sem normalizar, o endereço de quem se cadastrou pelo site (que
            // vinha com chaves em inglês) aparecia em branco aqui e era
            // sobrescrito com vazio no primeiro save.
            const endereco = normalizarEndereco(originator.address);
            setFormData({
                name: originator.name || '',
                cpf_cnpj: originator.cpf_cnpj || '',
                representante_nome: originator.representante_nome || '',
                representante_cpf: originator.representante_cpf ? maskCpfCnpj(originator.representante_cpf) : '',
                email: originator.email || '',
                phone: originator.phone || '',
                pix_key: originator.pix_key || '',
                pix_key_type: normalizarPixKeyType(originator.pix_key_type),
                plano_originador_id: originator.plano_originador_id || '',
                cargo: (originator.cargo || 'ppf').toLowerCase(),
                lider_id: originator.lider_id || null,
                licenca_paga_em: originator.licenca_paga_em || '',
                licenca_voucher_id: originator.licenca_voucher_id || null,
                ...endereco
            });
        } else if (inicial) {
            setFormData(prev => ({
                ...prev,
                name: inicial.name || prev.name,
                email: inicial.email || prev.email,
                phone: inicial.phone ? maskPhone(inicial.phone) : prev.phone,
                lider_id: inicial.lider_id || prev.lider_id
            }));
        }
    }, [originator, inicial]);

    // Planos do Originador. Enquanto a migração não estiver no banco, a
    // tabela não existe: o campo vira um aviso e o save não envia a coluna.
    const [planos, setPlanos] = useState([]);
    const [planosStatus, setPlanosStatus] = useState('carregando'); // carregando | ok | ausente | erro
    useEffect(() => {
        let cancelado = false;
        listarPlanosOriginador(supabase)
            .then(lista => { if (!cancelado) { setPlanos(lista); setPlanosStatus('ok'); } })
            .catch(error => {
                if (cancelado) return;
                const ausente = planoOriginadorAusente(error);
                if (!ausente) console.error('Erro ao carregar Planos do Originador:', error);
                setPlanosStatus(ausente ? 'ausente' : 'erro');
            });
        return () => { cancelado = true; };
    }, []);

    const planoPadrao = planoPadraoDe(planos);
    const planoSelecionado = planos.find(p => p.id === formData.plano_originador_id) || planoPadrao;
    // Ativos, mais o atual mesmo que tenha sido inativado — senão o select
    // mostraria outro plano e o save trocaria o originador sem ninguém pedir.
    const planosNoSelect = planos.filter(p => p.status === 'ativo' || p.id === formData.plano_originador_id);
    const cargo = formData.cargo || 'ppf';

    const handleCepBlur = async () => {
        const rawCep = formData.cep.replace(/\D/g, '');
        if (rawCep.length === 8) {
            setSearchingCep(true);
            try {
                const addr = await fetchAddressByCep(rawCep);
                setFormData(prev => ({
                    ...prev,
                    rua: addr.rua || '',
                    bairro: addr.bairro || '',
                    cidade: addr.cidade || '',
                    uf: addr.uf || ''
                }));
            } catch (error) {
                console.error('Erro CEP', error);
                alert('Erro ao buscar CEP');
            } finally {
                setSearchingCep(false);
            }
        }
    };

    // CNPJ: busca a empresa na Receita, como no cadastro do assinante. Razao
    // social e endereco vem da Receita; e-mail e telefone so entram se
    // estiverem vazios, porque o e-mail do parceiro e o login dele no app.
    const handleDocBlur = async () => {
        const doc = cleanDigits(formData.cpf_cnpj);
        setAvisoDoc('');
        if (doc.length !== 14 || doc === ultimoCnpj.current) return;
        if (!validateDocument(formData.cpf_cnpj)) { setAvisoDoc('CNPJ inválido. Confira os números.'); return; }
        setSearchingDoc(true);
        try {
            const data = await fetchCpfCnpjData(doc);
            ultimoCnpj.current = doc;
            setRepresentanteReceita(data?.representante || null);
            if (!data?.nome) {
                setAvisoDoc('CNPJ não encontrado na Receita. Preencha os dados manualmente.');
                return;
            }
            setFormData(prev => ({
                ...prev,
                name: data.nome || prev.name,
                representante_nome: prev.representante_nome?.trim() ? prev.representante_nome : (data.representante?.nome || prev.representante_nome),
                email: prev.email?.trim() ? prev.email : (data.email || prev.email),
                phone: prev.phone?.trim() ? prev.phone : (data.telefone ? maskPhone(data.telefone) : prev.phone),
                pix_key_type: prev.pix_key_type === 'cpf' ? 'cnpj' : prev.pix_key_type,
                cep: data.address?.cep || prev.cep,
                rua: data.address?.logradouro || prev.rua,
                numero: data.address?.numero || prev.numero,
                complemento: data.address?.complemento || prev.complemento,
                bairro: data.address?.bairro || prev.bairro,
                cidade: data.address?.municipio || prev.cidade,
                uf: data.address?.uf || prev.uf
            }));
            setAvisoDoc('Dados da empresa preenchidos pela Receita. O endereço está na aba Endereço.');
        } catch (error) {
            console.error('Erro ao buscar CNPJ', error);
            setAvisoDoc('Não foi possível consultar este CNPJ agora (a consulta tem limite por minuto). Confira o número, tente de novo em instantes ou preencha manualmente.');
        } finally {
            setSearchingDoc(false);
        }
    };

    // Auto-sync Pix Key
    useEffect(() => {
        if (formData.pix_key_type === 'aleatoria') return; // Don't overwrite if random

        let newVal = '';
        if (formData.pix_key_type === 'cpf') newVal = formData.cpf_cnpj;
        else if (formData.pix_key_type === 'cnpj') newVal = formData.cpf_cnpj; // Assuming same field
        else if (formData.pix_key_type === 'email') newVal = formData.email;
        else if (formData.pix_key_type === 'telefone') newVal = formData.phone;

        if (newVal !== formData.pix_key) {
            setFormData(prev => ({ ...prev, pix_key: newVal }));
        }
    }, [formData.pix_key_type, formData.cpf_cnpj, formData.email, formData.phone]);

    const addHistory = async (type, id, action, details = {}, customContent = null) => {
        if (!id) return;
        try {
            await supabase.from('crm_history').insert({
                entity_type: type,
                entity_id: id,
                content: customContent || `${action}: ${details.type || ''}`,
                metadata: details,
                created_by: profile?.id
            });
        } catch (error) {
            console.error('Error adding history:', error);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();

        // Validations
        if (!validateDocument(formData.cpf_cnpj)) {
            alert('CPF ou CNPJ inválido! Verifique o número digitado.');
            return;
        }

        if (!validatePhone(formData.phone)) {
            alert('Telefone inválido! Digite o DDD + 9 dígitos. Ex: (11) 99999-9999');
            return;
        }

        const erroRepresentante = validarRepresentante(formData);
        if (erroRepresentante) { alert(erroRepresentante); return; }

        setLoading(true);

        const payload = {
            name: formData.name,
            cpf_cnpj: formData.cpf_cnpj,
            ...representanteParaGravar(formData),
            email: formData.email,
            phone: formData.phone.replace(/\D/g, ''),
            pix_key: formData.pix_key,
            pix_key_type: formData.pix_key_type,
            cargo: formData.cargo,
            lider_id: formData.cargo === 'lider' ? null : (formData.lider_id || null),
            licenca_paga_em: formData.licenca_paga_em || null,
            licenca_voucher_id: formData.licenca_voucher_id || null,
            address: {
                cep: formData.cep,
                rua: formData.rua,
                numero: formData.numero,
                complemento: formData.complemento,
                bairro: formData.bairro,
                cidade: formData.cidade,
                uf: formData.uf
            }
        };

        // `split_commission` deixou de ser gravado (a coluna fica no banco,
        // sem uso). Sem plano escolhido vai o Padrão; sem a tabela no banco,
        // a coluna não é enviada.
        if (planosStatus === 'ok') {
            const planoId = formData.plano_originador_id || planoPadrao?.id;
            if (planoId) payload.plano_originador_id = planoId;
        }

        try {
            const gravar = (dados) => (originator?.id
                ? supabase.from('originators_v2').update(dados).eq('id', originator.id).select().single()
                : supabase.from('originators_v2').insert(dados).select().single());

            let result = await gravar(payload);
            // Tabela de planos criada, mas a coluna ainda não: grava o resto.
            if (result.error && 'plano_originador_id' in payload && planoOriginadorAusente(result.error)) {
                const semPlano = { ...payload };
                delete semPlano.plano_originador_id;
                result = await gravar(semPlano);
            }

            if (originator?.id) {
                if (!result.error) {
                    await addHistory('originator', originator.id, 'originator_updated', {
                        name: formData.name,
                        status: 'updated'
                    }, 'Dados do originador atualizados');
                }
            } else {
                if (!result.error && result.data) {
                    await addHistory('originator', result.data.id, 'originator_created', {
                        name: formData.name,
                        status: 'created'
                    }, 'Novo originador cadastrado');
                }
            }

            if (result.error) throw result.error;
            onSave(result.data);
            onClose();
        } catch (error) {
            alert('Erro ao salvar originador: ' + error.message);
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async () => {
        setLoading(true);
        try {
            // Apagar originador com comissão lançada deixa órfão o crédito no
            // razão: o lançamento em 2.1.2 aponta para um id que não existe
            // mais, e o valor fica devido a ninguém. Já aconteceu — há
            // R$ 207,34 em 2.1.2 apontando para um originador excluído.
            const { count, error: erroExtrato } = await supabase
                .from('ledger_entries')
                .select('id', { count: 'exact', head: true })
                .eq('reference_type', 'originator')
                .eq('reference_id', originator.id);

            if (erroExtrato) throw erroExtrato;

            if (count > 0) {
                alert(
                    `Este originador tem ${count} lançamento(s) de comissão no razão e não pode ser excluído.\n\n` +
                    'Excluir apagaria o vínculo de um valor já devido. Se ele não deve mais operar, ' +
                    'mantenha o cadastro e trate o desligamento com o administrador.'
                );
                return;
            }

            if (!confirm('Excluir este originador?')) return;

            const { error } = await supabase.from('originators_v2').delete().eq('id', originator.id);
            if (error) throw error;
            if (onDelete) onDelete(originator.id);
            onClose();
        } catch (error) {
            alert('Erro ao excluir: ' + error.message);
        } finally {
            setLoading(false);
        }
    };


    const inputStyle = {
        width: '100%',
        padding: '0.8rem 1rem',
        border: '1px solid #e2e8f0',
        borderRadius: '12px',
        fontSize: '1rem',
        outline: 'none',
        transition: 'all 0.2s',
        background: 'white'
    };

    const labelStyle = {
        display: 'block',
        fontSize: '0.85rem',
        marginBottom: '0.5rem',
        color: '#475569',
        fontWeight: 600
    };

    return (
        <div className="modal-overlay" style={{ background: 'rgba(15, 23, 42, 0.7)', backdropFilter: 'blur(8px)' }}>
            <div className="modal-content" style={{ maxWidth: '1180px', width: 'calc(100% - 2rem)', maxHeight: 'calc(100dvh - 2rem)', display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden', border: 'none', borderRadius: '24px', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)' }}>
                {/* Header Premium */}
                <div style={{ background: 'linear-gradient(135deg, #1e293b 0%, #334155 100%)', padding: `1.25rem 3.75rem 1.25rem clamp(1rem, 4vw, 2rem)`, position: 'relative', flexShrink: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
                        <div style={{ background: 'rgba(59, 130, 246, 0.2)', padding: '0.75rem', borderRadius: '16px', color: '#60a5fa' }}>
                            <User size={28} />
                        </div>
                        <div>
                            <h2 style={{ margin: 0, fontSize: '1.25rem', color: 'white', fontWeight: 800 }}>
                                {originator ? 'Perfil do Originador' : 'Novo Originador'}
                            </h2>
                            <p style={{ margin: 0, fontSize: '0.85rem', color: '#94a3b8' }}>
                                {originator ? `Gerenciando dados de ${originator.name}` : 'Cadastre um novo parceiro de negócios'}
                            </p>
                        </div>
                    </div>
                    <button type="button" aria-label="Fechar" onClick={onClose} style={{ position: 'absolute', top: '1.25rem', right: '1rem', background: 'rgba(255,255,255,0.1)', border: 'none', color: 'white', borderRadius: '12px', padding: '0.5rem', cursor: 'pointer' }}>
                        <X size={20} />
                    </button>
                </div>

                {/* Sub-menu Horizontal */}
                <div role="tablist" style={{ display: 'flex', gap: '0.5rem', padding: `0.75rem clamp(1rem, 4vw, 2rem)`, background: '#f8fafc', borderBottom: '1px solid #e2e8f0', flexShrink: 0, overflowX: 'auto', scrollbarWidth: 'thin' }}>
                    {[
                        { id: 'geral', label: 'Dados Gerais', icon: User },
                        { id: 'endereco', label: 'Endereço', icon: MapPin },
                        { id: 'financeiro', label: 'Financeiro', icon: Wallet },
                        { id: 'indicacao', label: 'Indicação', icon: LinkIcon },
                        { id: 'rede', label: 'Rede', icon: Users },
                        { id: 'contrato', label: 'Contrato', icon: FileSignature },
                        { id: 'historico', label: 'Histórico', icon: History }
                    ].map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={activeTab === tab.id}
                            onClick={() => setActiveTab(tab.id)}
                            style={{
                                display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1rem',
                                whiteSpace: 'nowrap', flexShrink: 0,
                                border: 'none', background: activeTab === tab.id ? 'white' : 'transparent',
                                color: activeTab === tab.id ? '#3b82f6' : '#64748b',
                                borderRadius: '12px', cursor: 'pointer', fontWeight: 700, fontSize: '0.85rem',
                                transition: 'all 0.2s',
                                boxShadow: activeTab === tab.id ? '0 4px 6px -1px rgba(0,0,0,0.1)' : 'none'
                            }}
                        >
                            <tab.icon size={16} />
                            {tab.label}
                        </button>
                    ))}
                </div>

                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: `1.5rem clamp(1rem, 4vw, 2rem)`, overscrollBehavior: 'contain' }}>
                        {/* Tab Content: Geral */}
                        {activeTab === 'geral' && (
                            <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                                    <div style={{ gridColumn: '1 / -1', background: '#f8fafc', padding: '1rem', borderRadius: '12px', border: '1px solid #eff6ff', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                                        <div style={{ padding: '0.75rem', background: 'white', borderRadius: '10px', color: '#3b82f6', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                                            <User size={24} />
                                        </div>
                                        <div>
                                            <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b' }}>Dados de Identificação</h4>
                                            <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748b' }}>Informações pessoais e de contato do parceiro</p>
                                        </div>
                                    </div>

                                    <div style={{ gridColumn: '1 / -1' }}>
                                        <label style={labelStyle}>Nome Completo</label>
                                        <input
                                            value={formData.name}
                                            onChange={e => setFormData({ ...formData, name: e.target.value })}
                                            style={inputStyle}
                                            required
                                            placeholder="Ex: João da Silva"
                                        />
                                    </div>

                                    <div>
                                        <label style={labelStyle}>CPF/CNPJ (CNPJ com busca automática)</label>
                                        <input
                                            value={formData.cpf_cnpj}
                                            onChange={e => setFormData({ ...formData, cpf_cnpj: maskCpfCnpj(e.target.value) })}
                                            onBlur={handleDocBlur}
                                            placeholder="000.000.000-00 ou 00.000.000/0000-00"
                                            style={{ ...inputStyle, fontVariantNumeric: 'tabular-nums', background: searchingDoc ? '#eff6ff' : inputStyle.background }}
                                        />
                                        {searchingDoc && (
                                            <div style={{ marginTop: '0.3rem', fontSize: '0.74rem', fontWeight: 700, color: '#2563eb' }}>Consultando CNPJ na Receita...</div>
                                        )}
                                        {!searchingDoc && avisoDoc && (
                                            <div role="status" style={{ marginTop: '0.3rem', fontSize: '0.74rem', fontWeight: 600, color: avisoDoc.startsWith('Dados') ? '#15803d' : '#b45309' }}>{avisoDoc}</div>
                                        )}
                                    </div>

                                    {documentoEhCnpj(formData.cpf_cnpj) && (
                                        <>
                                            <div>
                                                <label style={labelStyle}>Representante Legal (nome completo)</label>
                                                <input
                                                    value={formData.representante_nome}
                                                    onChange={e => setFormData({ ...formData, representante_nome: e.target.value })}
                                                    style={inputStyle}
                                                    placeholder="Quem assina pela empresa"
                                                />
                                            </div>
                                            <div>
                                                <label style={labelStyle}>CPF do Representante</label>
                                                <input
                                                    inputMode="numeric"
                                                    value={formData.representante_cpf}
                                                    onChange={e => setFormData({ ...formData, representante_cpf: maskCpfCnpj(e.target.value.replace(/\D/g, '').slice(0, 11)) })}
                                                    style={{ ...inputStyle, fontVariantNumeric: 'tabular-nums' }}
                                                    placeholder="000.000.000-00"
                                                />
                                                {representanteReceita?.cpfMascarado && (
                                                    <div style={{ marginTop: '0.3rem', fontSize: '0.74rem', fontWeight: 600, color: cpfConfereComReceita(formData.representante_cpf, representanteReceita.cpfMascarado) === false ? '#b45309' : '#64748b' }}>
                                                        Receita: {representanteReceita.nome} — CPF {representanteReceita.cpfMascarado}. A Receita oculta o CPF: digite-o completo.
                                                    </div>
                                                )}
                                            </div>
                                        </>
                                    )}

                                    <div>
                                        <label style={labelStyle}>Email Principal</label>
                                        <input
                                            type="email"
                                            value={formData.email}
                                            onChange={e => setFormData({ ...formData, email: e.target.value })}
                                            style={inputStyle}
                                            placeholder="email@exemplo.com"
                                        />
                                    </div>

                                    <div>
                                        <label style={labelStyle}>Telefone / WhatsApp</label>
                                        <input
                                            value={formData.phone}
                                            onChange={e => setFormData({ ...formData, phone: maskPhone(e.target.value) })}
                                            placeholder="(00) 00000-0000"
                                            style={inputStyle}
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Tab Content: Endereço */}
                        {activeTab === 'endereco' && (
                            <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}>
                                    <div style={{ gridColumn: '1 / -1', background: '#f8fafc', padding: '1rem', borderRadius: '12px', border: '1px solid #eff6ff', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                                        <div style={{ padding: '0.75rem', background: 'white', borderRadius: '10px', color: '#3b82f6', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                                            <MapPin size={24} />
                                        </div>
                                        <div>
                                            <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b' }}>Localização Residencial/Comercial</h4>
                                            <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748b' }}>Defina o endereço físico do originador</p>
                                        </div>
                                    </div>

                                    <div style={{ maxWidth: '300px' }}>
                                        <label style={labelStyle}>CEP</label>
                                        <div style={{ position: 'relative' }}>
                                            <input
                                                value={formData.cep}
                                                onChange={e => setFormData({ ...formData, cep: e.target.value })}
                                                onBlur={handleCepBlur}
                                                placeholder="00000-000"
                                                style={{ ...inputStyle, background: searchingCep ? '#f0f9ff' : 'white' }}
                                            />
                                            {searchingCep && <div style={{ position: 'absolute', right: '1rem', top: '1rem' }} className="animate-spin text-blue-500">🌀</div>}
                                        </div>
                                    </div>

                                    <div style={{ gridColumn: '1 / -1' }}>
                                        <label style={labelStyle}>Rua / Logradouro</label>
                                        <div style={{ display: 'grid', gridTemplateColumns: '3fr 1fr', gap: '1rem' }}>
                                            <input
                                                value={formData.rua}
                                                onChange={e => setFormData({ ...formData, rua: e.target.value })}
                                                style={inputStyle}
                                                placeholder="Nome da rua"
                                            />
                                            <input
                                                value={formData.numero}
                                                onChange={e => setFormData({ ...formData, numero: e.target.value })}
                                                style={inputStyle}
                                                placeholder="Nº"
                                            />
                                        </div>
                                    </div>

                                    <div>
                                        <label style={labelStyle}>Complemento</label>
                                        <input
                                            value={formData.complemento}
                                            onChange={e => setFormData({ ...formData, complemento: e.target.value })}
                                            style={inputStyle}
                                            placeholder="Apt, Bloco, etc"
                                        />
                                    </div>

                                    <div>
                                        <label style={labelStyle}>Bairro</label>
                                        <input
                                            value={formData.bairro}
                                            onChange={e => setFormData({ ...formData, bairro: e.target.value })}
                                            style={inputStyle}
                                            placeholder="Bairro"
                                        />
                                    </div>

                                    <div>
                                        <label style={labelStyle}>Cidade / UF</label>
                                        <div style={{ display: 'grid', gridTemplateColumns: '4fr 1fr', gap: '1rem' }}>
                                            <input
                                                value={formData.cidade}
                                                onChange={e => setFormData({ ...formData, cidade: e.target.value })}
                                                style={inputStyle}
                                                placeholder="Cidade"
                                            />
                                            <input
                                                value={formData.uf}
                                                onChange={e => setFormData({ ...formData, uf: e.target.value })}
                                                style={inputStyle}
                                                placeholder="UF"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Tab Content: Financeiro */}
                        {activeTab === 'financeiro' && (
                            <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                                    <div style={{ gridColumn: '1 / -1', background: '#f8fafc', padding: '1rem', borderRadius: '12px', border: '1px solid #eff6ff', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                                        <div style={{ padding: '0.75rem', background: 'white', borderRadius: '10px', color: '#3b82f6', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                                            <Wallet size={24} />
                                        </div>
                                        <div>
                                            <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b' }}>Configurações de Pagamento</h4>
                                            <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748b' }}>Defina os dados bancários para o pagamento</p>
                                        </div>
                                    </div>

                                    <div>
                                        <label style={labelStyle}>Tipo Chave PIX</label>
                                        <select
                                            value={formData.pix_key_type}
                                            onChange={e => setFormData({ ...formData, pix_key_type: e.target.value })}
                                            style={inputStyle}
                                        >
                                            {PIX_KEY_TYPES.map(t => (
                                                <option key={t.value} value={t.value}>{t.label}</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div>
                                        <label style={labelStyle}>Chave PIX</label>
                                        <input
                                            value={formData.pix_key}
                                            onChange={e => setFormData({ ...formData, pix_key: e.target.value })}
                                            style={inputStyle}
                                            placeholder="Insira a chave PIX"
                                        />
                                    </div>
                                    {originator?.id && <PagamentoPixOriginador originator={originator} />}
                                </div>
                            </div>
                        )}

                        {/* Tab Content: Indicação */}
                        {activeTab === 'rede' && (
                            <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                                <RedeOriginador originator={originator} />
                            </div>
                        )}

                        {activeTab === 'indicacao' && (
                            <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                                {/* Duas colunas no modal amplo: plano e licença à esquerda, link e QR à
                                    direita -- cabe sem rolar; em tela estreita volta a uma coluna. */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 400px), 1fr))', gap: '1.25rem', alignItems: 'start' }}>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
                                    {/* Plano do Originador: vinculado aqui, junto da indicação (revisão de 12/11/2026). */}
                                    <div style={{ background: '#f0f9ff', padding: '1.25rem', borderRadius: '20px', border: '1px solid #d0e8ff' }}>
                                        <label style={{ ...labelStyle, color: '#075985' }}>Plano do Originador</label>
                                        <p style={{ margin: '-0.25rem 0 0.75rem', fontSize: '0.8rem', color: '#0369a1' }}>Define a remuneração deste originador e da rede dele (Start, recorrência ou híbrido) sobre as UCs indicadas.</p>
                                        {planosStatus === 'ok' && planos.length > 0 ? (
                                            <>
                                                <select
                                                    value={formData.plano_originador_id || planoPadrao?.id || ''}
                                                    onChange={e => setFormData({ ...formData, plano_originador_id: e.target.value })}
                                                    style={{ ...inputStyle, border: '1px solid #bae6fd' }}
                                                >
                                                    {!planoPadrao && <option value="">Plano Padrão</option>}
                                                    {planosNoSelect.map(p => (
                                                        <option key={p.id} value={p.id}>
                                                            {p.nome}{p.padrao ? ' (Padrão)' : ''}{p.status !== 'ativo' ? ' — inativo' : ''}
                                                        </option>
                                                    ))}
                                                </select>
                                                <div style={{ marginTop: '0.75rem', fontSize: '0.85rem', color: '#0c4a6e' }}>
                                                    <strong>{ROTULO_CARGO[cargo] || cargo}:</strong> {resumoPlanoOriginador(planoSelecionado, cargo)}
                                                </div>
                                                <div style={{ marginTop: '0.35rem', fontSize: '0.78rem', color: '#0369a1' }}>
                                                    {!planoSelecionado || planoSelecionado.padrao
                                                        ? 'Padrão: a regra segue o plano de assinatura de cada UC e pode variar conforme o produto vendido. O resumo acima vale quando o plano de assinatura não indica outro.'
                                                        : 'Exceção: vale em todas as UCs deste originador, no lugar do plano de cada assinatura.'}
                                                </div>
                                            </>
                                        ) : (
                                            <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
                                                {planosStatus === 'carregando'
                                                    ? 'Carregando planos...'
                                                    : planosStatus === 'erro'
                                                        ? 'Não foi possível carregar os Planos do Originador. O plano atual deste originador não será alterado.'
                                                        : 'Planos do Originador ainda não disponíveis neste ambiente. A remuneração segue o plano de assinatura de cada UC.'}
                                            </div>
                                        )}
                                    </div>
                                    <LicencaOriginador
                                        value={formData}
                                        onChange={parcial => setFormData(prev => ({ ...prev, ...parcial }))}
                                        plano={planoSelecionado}
                                        originatorId={originator?.id || null}
                                        cargoSalvo={originator ? (originator.cargo || 'ppf').toLowerCase() : null}
                                        originatorSalvo={originator || null}
                                        labelStyle={labelStyle}
                                        inputStyle={inputStyle}
                                    />
                                </div>
                                <div style={{ minWidth: 0 }}>
                                    <LinkIndicacaoOriginador originator={originator} />
                                </div>
                                </div>
                            </div>
                        )}

                        {/* Tab Content: Histórico */}
                        {/* Tab Content: Contrato */}
                        {activeTab === 'contrato' && (
                            <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                                {originator ? (
                                    <ContratoOriginacao
                                        originadorId={originator.id}
                                        registrarHistorico={addHistory}
                                    />
                                ) : (
                                    <div style={{ padding: '1rem 1.25rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', color: '#92400e', fontSize: '0.88rem', display: 'flex', gap: '0.5rem' }}>
                                        <AlertCircle size={18} style={{ flexShrink: 0 }} />
                                        Salve o cadastro para gerar o Contrato de Originação.
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === 'historico' && (
                            <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                                {originator ? (
                                    <div style={{ background: '#f8fafc', padding: '1.5rem', borderRadius: '24px', border: '1px solid #e2e8f0' }}>
                                        <HistoryTimeline 
                                            entityType="originator" 
                                            entityId={originator.id} 
                                            limit={20}
                                            showHeader={true}
                                            isInline={true}
                                        />
                                    </div>
                                ) : (
                                    <div style={{ padding: '3rem', textAlign: 'center', background: '#f8fafc', borderRadius: '24px', border: '2px dashed #e2e8f0' }}>
                                        <History size={48} style={{ color: '#94a3b8', marginBottom: '1rem' }} />
                                        <h5 style={{ margin: 0, color: '#64748b' }}>O histórico estará disponível após o primeiro salvamento.</h5>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Footer Premium */}
                    <div style={{ flexShrink: 0, padding: `0.85rem clamp(1rem, 4vw, 2rem)`, borderTop: '1px solid #e2e8f0', background: 'white', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                        <div>
                            {originator && (
                                <button type="button" onClick={handleDelete} style={{ background: 'transparent', border: 'none', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, cursor: 'pointer', padding: '0.5rem 1rem', borderRadius: '10px', transition: '0.2s' }} className="hover-danger">
                                    <Trash2 size={18} /> Excluir Originador
                                </button>
                            )}
                        </div>
                        <div style={{ display: 'flex', gap: '0.75rem', marginLeft: 'auto' }}>
                            <button type="button" onClick={onClose} style={{ whiteSpace: 'nowrap', padding: '0.7rem 1.25rem', background: '#f1f5f9', border: 'none', borderRadius: '14px', color: '#475569', fontWeight: 700, cursor: 'pointer' }}>
                                Cancelar
                            </button>
                            <button type="submit" disabled={loading} style={{ 
                                whiteSpace: 'nowrap', padding: '0.7rem 1.5rem', background: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)', 
                                border: 'none', borderRadius: '14px', color: 'white', fontWeight: 800, cursor: 'pointer',
                                display: 'flex', alignItems: 'center', gap: '0.75rem', boxShadow: '0 10px 15px -3px rgba(37, 99, 235, 0.3)'
                            }}>
                                {loading ? 'Processando...' : (
                                    <>
                                        <Save size={18} /> {originator ? 'Salvar Alterações' : 'Criar Originador'}
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}
