import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { fetchAddressByCep, fetchCpfCnpjData, consultarCpf } from '../../lib/api';
import { maskCpfCnpj, maskPhone, validateCpf, validateDocument, validatePhone } from '../../lib/validators';
import { avaliarCpfDigitado, aplicarConsulta } from '../../lib/consultaCpf';
import { useUI } from '../../contexts/UIContext';
import { useBranding } from '../../contexts/BrandingContext';
import PublicConsumerUnitForm from '../../components/PublicConsumerUnitForm';
import ContratoAdesao from '../../components/ContratoAdesao';
import ProcuracaoAssinante from '../../components/ProcuracaoAssinante';
import PassoDocumentos from './onboarding/PassoDocumentos';
import { gerarPdfContratoBase64, paginasTermoAdesao } from '../../lib/contrato';
import { gerarPdfProcuracaoBase64, paginasProcuracao } from '../../lib/procuracaoAssinante';
import { DIAS_VENCIMENTO, VERSAO_TERMOS, lerErroFuncao, uuidOuNulo, validarArquivo } from '../../lib/onboarding';
import { enviarDocumentoOnboarding } from '../../lib/onboardingDocumentos';
import { separarNumero } from '../../lib/energyBillParser';
import { Zap, CheckCircle, Plus, Trash2, ArrowRight, Clock, Link2, FileSignature } from 'lucide-react';
import './temaAdesao.css';

const URL_TERMOS_USO = 'https://b2wenergia.com.br/termos-de-uso/';
const URL_PRIVACIDADE = 'https://b2wenergia.com.br/politica-de-privacidade/';

const PASSOS = [
    { id: 'dados', rotulo: 'Dados' },
    { id: 'documentos', rotulo: 'Documentos' },
    { id: 'contrato', rotulo: 'Contrato' }
];

const inputClass = 'w-full px-4 py-4 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700';

/* Identidade do site (temaAdesao.css): a adesão chega de b2wenergia.com.br e
   segue com o mesmo visual (pedido do dono, 15/10/2026). */
const LOGO_SITE = 'https://b2wenergia.com.br/assets/logos/b2w-energia-v1.png';

/* Versão da página de adesão no rodapé, para conferir que a publicada é a
   última (pedido do dono, 15/10/2026). Atualizar a cada publicação:
   X layout/UI/UX, Y funcionalidade sem mudar layout, Z correção. */
const VERSAO_ADESAO = '1.0.0';
const DATA_VERSAO = '15/10/2026';
const NOVIDADES_ADESAO = 'visual do site, formatação para celular e leitura da conta de luz na UC';

function Rodape() {
    return (
        <footer className="adesao-rodape">
            <small>&copy; {new Date().getFullYear()} B2W Energia. Todos os direitos reservados.</small>
            <small className="versao" data-versao={VERSAO_ADESAO}>{`Versão da adesão ${VERSAO_ADESAO} · ${DATA_VERSAO} · ${NOVIDADES_ADESAO}`}</small>
        </footer>
    );
}

function Topo() {
    return (
        <header className="adesao-topo">
            <div className="wrap">
                <a href="https://b2wenergia.com.br/" aria-label="B2W Energia">
                    <img src={LOGO_SITE} alt="B2W Energia" width="900" height="259" />
                </a>
                <span className="tag">Adesão</span>
            </div>
        </header>
    );
}

/** Tela cheia de mensagem: carregando, link expirado, concluído etc. */
function TelaMensagem({ icone, titulo, children }) {
    return (
        <div className="tema-b2w min-h-screen flex flex-col">
            <Topo />
            <div className="flex-1 flex items-center justify-center px-4 py-10">
                <div className="bg-white rounded-2xl border border-slate-100 p-8 md:p-10 max-w-lg w-full text-center">
                    {icone}
                    <h1 className="text-2xl md:text-3xl font-bold mb-4">{titulo}</h1>
                    <div className="text-slate-600">{children}</div>
                </div>
            </div>
            <Rodape />
        </div>
    );
}

/** Indicador Dados → Documentos → Contrato. */
function Passos({ atual }) {
    const idx = Math.max(0, PASSOS.findIndex(p => p.id === atual));
    const concluidoTudo = atual === 'enviado';
    return (
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-2 mt-4 text-xs sm:text-sm">
            {PASSOS.map((p, i) => {
                const feito = concluidoTudo || i < idx;
                const ativo = !concluidoTudo && i === idx;
                return (
                    <li key={p.id} className="flex items-center gap-2">
                        <span
                            className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-white ${feito ? 'bg-green-500' : ''}`}
                            style={!feito ? { backgroundColor: ativo ? 'var(--flame-500)' : 'var(--surface-2)' } : undefined}
                        >
                            {feito ? '✓' : i + 1}
                        </span>
                        <span className={`font-semibold ${ativo ? 'text-slate-900' : 'text-slate-500'}`}>{p.rotulo}</span>
                        {i < PASSOS.length - 1 && <span className="w-3 sm:w-8 h-px bg-slate-300" />}
                    </li>
                );
            })}
        </ol>
    );
}

/**
 * Adesão pública em três passos: Dados → Documentos → Contrato.
 *
 * O passo Dados grava assinante + UCs pela RPC `fn_criar_assinante_publico`
 * e recebe um token de retomada. A partir daí a URL vira
 * `/contrato?retomar=<token>`: quem fecha a página no meio volta de onde
 * parou, e o estado vem sempre do banco (`fn_onboarding_estado`), nunca da
 * memória do navegador.
 */
export default function SubscriberSignup() {
    const [searchParams] = useSearchParams();
    const { showAlert, showConfirm } = useUI();
    const { branding } = useBranding();

    // URL Params
    const paramName = searchParams.get('name') || '';
    const paramEmail = searchParams.get('email') || '';
    const paramPhone = searchParams.get('phone') || '';
    const paramCep = searchParams.get('cep') || '';
    const paramOriginatorId = searchParams.get('originator_id') || '';
    // Assinante Connect: quem chegou pelo link de indicação de um assinante.
    // Vem do iframe da simulação (`?indicador=`) e também vale quando o
    // cliente abre o /contrato direto com o parâmetro na URL.
    const paramIndicador = searchParams.get('indicador') || '';
    const paramLeadId = searchParams.get('lead_id') || '';
    const paramDiscountPercent = searchParams.get('discount_percent') || '0';
    const paramSavingsAnnual = searchParams.get('savings_annual') || '0';
    const paramConcessionaria = searchParams.get('concessionaria') || '';
    const paramConsumo = searchParams.get('consumo') || '';
    const paramRetomar = searchParams.get('retomar') || '';
    // Plano escolhido no comparativo da home (?plano=<id>&plano_nome=). Vai em
    // cada UC como plano_assinatura_id: a RPC confere se o plano é vigente e se
    // atende a distribuidora da UC, e grava o desconto do plano.
    const paramPlano = uuidOuNulo(searchParams.get('plano'));
    const paramPlanoNome = paramPlano ? (searchParams.get('plano_nome') || '').trim() : '';

    // 'carregando' | 'expirado' | 'dados' | 'documentos' | 'contrato' |
    // 'enviado' | 'assinado' | 'pendente_equipe'
    const [passo, setPasso] = useState(paramRetomar ? 'carregando' : 'dados');
    const [onboardingToken, setOnboardingToken] = useState(paramRetomar);
    const [estado, setEstado] = useState(null);

    const [loading, setLoading] = useState(false);
    const [etapa, setEtapa] = useState('');
    // Trava síncrona contra duplo clique: o `disabled` só vale depois do
    // próximo render, e dois cliques rápidos criavam dois documentos na
    // Autentique (o servidor não tem trava de concorrência).
    const ocupadoRef = useRef(false);
    const [showUcModal, setShowUcModal] = useState(false);
    // Alimenta as páginas ocultas do contrato. Só é preenchido a partir do
    // estado do banco — o PDF precisa refletir o que foi gravado.
    const [dadosContrato, setDadosContrato] = useState(null);
    // UCs vivem em memória até o envio do passo Dados.
    const [consumerUnits, setConsumerUnits] = useState([]);

    const [diaVencimento, setDiaVencimento] = useState(null);
    const [aceite, setAceite] = useState(false);

    const [formData, setFormData] = useState({
        name: paramName,
        cpf_cnpj: '',
        // Os parâmetros chegam só com dígitos vindos da simulação; sem a
        // máscara aqui o cliente via "84999998888" no campo de WhatsApp.
        phone: maskPhone(paramPhone),
        email: paramEmail,
        cep: paramCep,
        rua: searchParams.get('rua') || '',
        numero: '',
        complemento: '',
        bairro: searchParams.get('bairro') || '',
        cidade: searchParams.get('cidade') || '',
        uf: searchParams.get('uf') || '',
        ibge: '',
        representante_nome: '',
        representante_cpf: ''
    });

    const ehCnpj = formData.cpf_cnpj.replace(/\D/g, '').length === 14;

    // Address & Doc Search States
    const [searchingCep, setSearchingCep] = useState(false);
    const [searchingDoc, setSearchingDoc] = useState(false);
    // Consulta de CPF: so o erro de validacao aparece sob o campo. Falha ou
    // "nao encontrado" da consulta NAO avisam o visitante: o nome esta logo
    // abaixo e e preenchivel de qualquer forma, e "consulta indisponivel"
    // numa tela de venda so assusta (e apareceria para todos enquanto a chave
    // da CPFHub nao estiver configurada).
    const [erroDocumento, setErroDocumento] = useState('');
    const ultimoCpfConsultado = useRef('');

    // Initial Address Fetch if CEP provided
    useEffect(() => {
        if (paramCep && !paramRetomar) {
            handleCepBlur(paramCep);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [paramCep]);

    // Link de adesão gerado no CRM (`/contrato?lead_id=`): os dados do lead e a
    // UC lida da conta de energia preenchem o cadastro, sem passar pela URL.
    const [ucDaConta, setUcDaConta] = useState(null);
    const [consumoDoLead, setConsumoDoLead] = useState('');
    useEffect(() => {
        const leadId = uuidOuNulo(paramLeadId);
        if (!leadId || paramRetomar) return;
        supabase.rpc('fn_lead_adesao', { p_lead: leadId }).then(({ data, error }) => {
            if (error || !data) return;
            setFormData(prev => ({
                ...prev,
                name: prev.name || data.name || '',
                email: prev.email || data.email || '',
                phone: prev.phone || maskPhone(data.phone || ''),
                cep: prev.cep || data.cep || '',
                rua: prev.rua || data.rua || '',
                numero: prev.numero || data.numero || '',
                complemento: prev.complemento || data.complemento || '',
                bairro: prev.bairro || data.bairro || '',
                cidade: prev.cidade || data.cidade || '',
                uf: prev.uf || data.uf || '',
            }));
            // Sem CEP na URL, busca o IBGE do endereço do lead (é ele que dá o desconto).
            if (!paramCep && data.cep) handleCepBlur(data.cep);
            if (data.consumo_kwh) setConsumoDoLead(String(Math.round(data.consumo_kwh)));
            if (data.uc?.numeroUc) {
                const end = data.uc.endereco || {};
                const { rua, numero } = separarNumero(end.logradouro);
                setUcDaConta({
                    numero_uc: data.uc.numeroUc,
                    titular_conta: data.uc.titular || '',
                    tipo_ligacao: data.uc.ligacao || '',
                    // Mediana do histórico (regra do dono); só conta antiga tem apenas a média.
                    franquia: (data.uc.medianaKwh || data.uc.mediaKwh) ? String(data.uc.medianaKwh || data.uc.mediaKwh) : '',
                    historico: Array.isArray(data.uc.historico) ? data.uc.historico : null,
                    concessionaria: data.concessionaria || '',
                    endereco: { cep: end.cep || '', rua, numero, complemento: end.complemento || '', bairro: end.bairro || '', cidade: end.cidade || '', uf: end.uf || '' },
                });
            }
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [paramLeadId, paramRetomar]);

    // Retomada: o link `/contrato?retomar=<token>` reabre a adesão no passo
    // em que ela parou.
    useEffect(() => {
        if (!paramRetomar) return;
        // `retomar` que não é UUID nunca vai resolver na RPC (webhook de
        // assinatura zera o token de quem já assinou, e um link adulterado
        // também cai aqui) — vai direto para o estado neutro, sem round-trip.
        if (!uuidOuNulo(paramRetomar)) {
            setPasso('expirado');
            return;
        }
        carregarEstado(paramRetomar).then(est => {
            if (est === null) {
                setPasso('expirado');
            }
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [paramRetomar]);

    /**
     * Busca o estado da adesão no banco e leva a tela ao passo certo.
     * Devolve o estado, `null` se o token não vale mais, ou `undefined` se
     * a chamada falhou (rede) — nesse caso não dá para dizer que expirou.
     */
    const carregarEstado = async (token) => {
        const { data, error } = await supabase.rpc('fn_onboarding_estado', { p_token: token });
        if (error) {
            console.error('fn_onboarding_estado:', error);
            showAlert(error.message || 'Não foi possível carregar sua adesão. Tente de novo.', 'error');
            setPasso(prev => (prev === 'carregando' ? 'erro_carga' : prev));
            return undefined;
        }
        if (!data) return null;

        const sub = data.subscriber || {};
        const ucs = data.ucs || [];
        setEstado(data);
        setFormData(prev => ({
            ...prev,
            name: sub.name || '',
            cpf_cnpj: maskCpfCnpj(sub.cpf_cnpj || ''),
            phone: maskPhone(sub.phone || ''),
            email: sub.email || '',
            cep: sub.cep || '',
            rua: sub.rua || '',
            numero: sub.numero || '',
            complemento: sub.complemento || '',
            bairro: sub.bairro || '',
            cidade: sub.cidade || '',
            uf: sub.uf || '',
            representante_nome: sub.representante_nome || '',
            representante_cpf: sub.representante_cpf || ''
        }));
        setConsumerUnits(ucs);
        setDiaVencimento(ucs[0]?.dia_vencimento ?? null);
        setPasso(data.etapa || 'documentos');
        return data;
    };

    const handleCepBlur = async (cepValue) => {
        const rawCep = (cepValue || formData.cep).replace(/\D/g, '');
        if (rawCep.length === 8) {
            setSearchingCep(true);
            try {
                const addr = await fetchAddressByCep(rawCep);
                setFormData(prev => ({
                    ...prev,
                    cep: maskCEP(rawCep),
                    rua: addr.rua || '',
                    bairro: addr.bairro || '',
                    cidade: addr.cidade || '',
                    uf: addr.uf || '',
                    // Código do município: é por ele que a RPC acha o desconto.
                    ibge: addr.ibge || ''
                }));
            } catch (error) {
                console.error('Erro CEP:', error);
                setFormData(prev => ({ ...prev, ibge: '' }));
            } finally {
                setSearchingCep(false);
            }
        }
    };

    const handleDocBlur = async () => {
        const doc = formData.cpf_cnpj.replace(/\D/g, '');
        setErroDocumento('');

        if (doc.length === 14) { // CNPJ: razao social pelo cnpj.ws
            setSearchingDoc(true);
            try {
                const data = await fetchCpfCnpjData(doc);
                if (data.nome) {
                    setFormData(prev => ({ ...prev, name: data.nome }));
                }
            } catch (error) {
                console.error('Erro Doc:', error);
            } finally {
                setSearchingDoc(false);
            }
            return;
        }

        // CPF: a validacao interna decide ANTES de qualquer consulta paga.
        // Rejeitado -> avisa e para; so CPF valido e novo vai ao servidor.
        const decisao = avaliarCpfDigitado(formData.cpf_cnpj, { ultimoConsultado: ultimoCpfConsultado.current });
        if (decisao.acao === 'avisar') {
            setErroDocumento(decisao.mensagem);
            return;
        }
        if (decisao.acao !== 'consultar') return;

        setSearchingDoc(true);
        try {
            const resposta = await consultarCpf(decisao.cpf);
            // Aqui so o nome volta: a data de nascimento fica no servidor e vai
            // para o cadastro sozinha quando a adesao e criada.
            setFormData(prev => {
                if (prev.cpf_cnpj.replace(/\D/g, '') !== decisao.cpf) return prev;
                const { patch } = aplicarConsulta(prev, resposta);
                return patch.name ? { ...prev, name: patch.name } : prev;
            });
            if (resposta?.ok) ultimoCpfConsultado.current = decisao.cpf;
        } finally {
            setSearchingDoc(false);
        }
    };

    // Derived State for Consumption
    const totalConsumption = consumerUnits.reduce((acc, uc) => acc + (Number(uc.franquia) || 0), 0);
    const displayConsumption = totalConsumption > 0 ? totalConsumption : (paramConsumo || 0);

    const maskCEP = (v) => v.replace(/\D/g, '').replace(/^(\d{5})(\d)/, '$1-$2').substr(0, 9);

    const handleAddUcClick = () => setShowUcModal(true);

    /** Passo Dados: grava assinante + UCs e abre o passo Documentos. */
    const handleEnviarDados = async () => {
        if (ocupadoRef.current) return;

        // Validação local — a RPC revalida tudo do lado do banco, já que ela
        // é chamada direto da internet.
        if (!formData.name?.trim()) return showAlert('Informe seu nome completo.', 'warning');
        if (!validateDocument(formData.cpf_cnpj)) return showAlert('CPF/CNPJ inválido.', 'warning');
        if (ehCnpj) {
            if (!formData.representante_nome.trim()) return showAlert('Informe o nome do representante legal.', 'warning');
            if (!validateCpf(formData.representante_cpf)) return showAlert('CPF do representante legal inválido.', 'warning');
        }
        if (!validatePhone(formData.phone)) return showAlert('WhatsApp inválido. Informe DDD + 9 dígitos.', 'warning');
        if (!formData.email?.trim()) return showAlert('Informe seu e-mail.', 'warning');
        if (consumerUnits.length === 0) {
            return showAlert('Adicione pelo menos uma Unidade Consumidora para continuar.', 'warning');
        }
        if (!DIAS_VENCIMENTO.includes(diaVencimento)) return showAlert('Escolha o dia de vencimento.', 'warning');
        if (!aceite) return showAlert('Aceite os termos de uso e a política de privacidade para continuar.', 'warning');

        ocupadoRef.current = true;
        setLoading(true);
        setEtapa('Registrando sua adesão...');
        try {
            // Assinante + UCs numa transação só. Se qualquer UC falhar, nada
            // é gravado — não sobra assinante pela metade.
            const { data, error } = await supabase.rpc('fn_criar_assinante_publico', {
                p_nome: formData.name,
                p_cpf_cnpj: formData.cpf_cnpj,
                p_email: formData.email,
                p_telefone: formData.phone,
                p_cep: formData.cep,
                p_rua: formData.rua,
                p_numero: formData.numero,
                p_complemento: formData.complemento,
                p_bairro: formData.bairro,
                p_cidade: formData.cidade,
                p_uf: formData.uf,
                p_ibge: formData.ibge || null,
                p_originator_id: uuidOuNulo(paramOriginatorId),
                p_indicador_assinante_id: uuidOuNulo(paramIndicador),
                p_lead_id: uuidOuNulo(paramLeadId),
                p_ucs: consumerUnits.map(uc => ({
                    numero_uc: uc.numero_uc,
                    titular_conta: uc.titular_conta,
                    cpf_cnpj_fatura: uc.cpf_cnpj_fatura,
                    tipo_ligacao: uc.tipo_ligacao,
                    concessionaria: uc.concessionaria,
                    franquia: uc.franquia,
                    ibge: uc.ibge,
                    cep: uc.cep,
                    rua: uc.rua,
                    numero: uc.numero,
                    complemento: uc.complemento,
                    bairro: uc.bairro,
                    cidade: uc.cidade,
                    uf: uc.uf,
                    ...(Array.isArray(uc.historico) && uc.historico.length ? { historico: uc.historico } : {}),
                    ...(paramPlano ? { plano_assinatura_id: paramPlano } : {})
                })),
                p_dia_vencimento: diaVencimento,
                p_representante_nome: ehCnpj ? formData.representante_nome.trim() : null,
                p_representante_cpf: ehCnpj ? formData.representante_cpf : null,
                p_aceite_versao: VERSAO_TERMOS
            });

            if (error) throw error;

            // A partir daqui o assinante JÁ EXISTE. A URL passa a ser o link
            // de retomada: recarregar a página não cria outro cadastro.
            const token = data?.onboarding_token;
            setOnboardingToken(token);
            window.history.replaceState(null, '', '/contrato?retomar=' + token);

            // Conta de luz lida na criação da UC: já vira o documento da UC.
            // Falha aqui não trava a adesão: o passo Documentos pede de novo.
            const comConta = consumerUnits.filter(uc => uc.arquivo_conta && !validarArquivo(uc.arquivo_conta));
            if (comConta.length) {
                setEtapa('Anexando a conta de luz...');
                try {
                    const { data: est0 } = await supabase.rpc('fn_onboarding_estado', { p_token: token });
                    const digitos = (v) => String(v || '').replace(/\D/g, '');
                    for (const uc of comConta) {
                        const id = (est0?.ucs || []).find(u => digitos(u.numero_uc) === digitos(uc.numero_uc))?.id;
                        if (!id) continue;
                        await enviarDocumentoOnboarding({ token, tipo: 'conta_energia', consumerUnitId: id, file: uc.arquivo_conta })
                            .catch(e => console.error('Anexo automático da conta:', e));
                    }
                } catch (e) {
                    console.error('Anexo automático da conta:', e);
                }
            }

            setEtapa('Carregando o próximo passo...');
            const est = await carregarEstado(token);
            // Cadastro gravado mas o estado não veio: a URL já é o link de
            // retomada, então "tentar de novo" continua de onde parou.
            if (!est) setPasso('erro_carga');
        } catch (error) {
            console.error(error);
            showAlert(error.message || 'Não foi possível registrar sua adesão.', 'error');
        } finally {
            ocupadoRef.current = false;
            setLoading(false);
            setEtapa('');
        }
    };

    /**
     * Passo Contrato: gera o PDF a partir do que está no banco e manda para
     * a assinatura digital. O servidor cria a conta, o documento na
     * Autentique e avisa assinante e originador.
     */
    const handleGerarContrato = async () => {
        if (ocupadoRef.current || !estado) return;
        ocupadoRef.current = true;
        setLoading(true);
        try {
            setEtapa('Preparando seu contrato...');
            // Monta as páginas ocultas e espera o React renderizar antes de
            // o html2canvas tentar capturá-las.
            setDadosContrato({ subscriber: estado.subscriber, ucs: estado.ucs });
            await new Promise(resolve => setTimeout(resolve, 400));

            // Dois documentos desde 30/11/2026: o termo (sem a procuração) e a
            // procuração, cada um com o seu link de assinatura.
            const pdfBase64 = await gerarPdfContratoBase64();
            const procuracaoBase64 = await gerarPdfProcuracaoBase64();
            // Mesma paginação do ContratoAdesao: a assinatura vai na última
            // folha do termo; na procuração, na última folha dela.
            const paginasTermo = paginasTermoAdesao(estado.subscriber, estado.ucs || []);
            const paginasDaProcuracao = paginasProcuracao(estado.ucs || []);

            setEtapa('Enviando para assinatura digital...');
            const { data: fim, error } = await supabase.functions.invoke('onboarding-finalizar', {
                body: {
                    token: onboardingToken,
                    pdf_base64: pdfBase64,
                    paginas_termo: paginasTermo,
                    procuracao_pdf_base64: procuracaoBase64,
                    paginas_procuracao: paginasDaProcuracao
                }
            });

            if (error) {
                const { status, corpo, mensagem } = await lerErroFuncao(error);
                if (status === 409) {
                    const lista = (corpo?.faltantes || []).length;
                    showAlert(mensagem || `Faltam ${lista} documento(s).`, 'warning');
                    await carregarEstado(onboardingToken);
                    return;
                }
                if (status === 502) {
                    setPasso('pendente_equipe');
                    return;
                }
                if (status === 401) {
                    setPasso('expirado');
                    return;
                }
                throw new Error(mensagem);
            }
            if (fim?.error) throw new Error(fim.error);
            if (fim?.avisos?.length) console.warn('Avisos do onboarding:', fim.avisos);

            if (fim?.contrato_url) {
                // Página de termos com o link de assinatura embutido.
                window.location.href = fim.contrato_url;
                return;
            }
            setEstado(prev => ({ ...prev, etapa: 'enviado', signature_link: fim?.signature_link || prev?.signature_link, procuracao_link: fim?.procuracao_link || prev?.procuracao_link }));
            setPasso('enviado');
        } catch (e) {
            console.error('Falha ao gerar/enviar contrato:', e);
            showAlert(e.message || 'Não foi possível gerar seu contrato. Tente de novo.', 'error');
        } finally {
            ocupadoRef.current = false;
            setLoading(false);
            setEtapa('');
        }
    };

    /** Contrato já enviado: o servidor reenvia o mesmo link, sem PDF novo. */
    const handleReenviar = async () => {
        if (ocupadoRef.current) return;
        ocupadoRef.current = true;
        setLoading(true);
        try {
            const { data: fim, error } = await supabase.functions.invoke('onboarding-finalizar', {
                body: { token: onboardingToken }
            });
            if (error) {
                const { status, mensagem } = await lerErroFuncao(error);
                if (status === 401) {
                    setPasso('expirado');
                    return;
                }
                throw new Error(mensagem);
            }
            if (fim?.error) throw new Error(fim.error);
            if (fim?.signature_link) setEstado(prev => ({ ...prev, signature_link: fim.signature_link, procuracao_link: fim.procuracao_link || prev?.procuracao_link }));
            showAlert('Pronto! Reenviamos o link de assinatura para o seu WhatsApp e e-mail.', 'success');
        } catch (e) {
            console.error('Falha ao reenviar:', e);
            showAlert(e.message || 'Não foi possível reenviar o link.', 'error');
        } finally {
            ocupadoRef.current = false;
            setLoading(false);
        }
    };

    const primeiroNome = (formData.name || '').split(' ')[0];

    if (passo === 'carregando') {
        return (
            <TelaMensagem icone={<Clock size={56} className="mx-auto mb-6 text-slate-400" />} titulo="Carregando sua adesão...">
                <p>Só um instante.</p>
            </TelaMensagem>
        );
    }

    if (passo === 'expirado') {
        return (
            <TelaMensagem icone={<Clock size={56} className="mx-auto mb-6 text-orange-500" />} titulo="Link não está mais ativo">
                <p className="text-lg">Este link não está mais ativo. Se você já assinou o contrato, está tudo certo — acompanhe pelo WhatsApp. Caso contrário, refaça a simulação.</p>
            </TelaMensagem>
        );
    }

    if (passo === 'erro_carga') {
        return (
            <TelaMensagem icone={<Clock size={56} className="mx-auto mb-6 text-orange-500" />} titulo="Não conseguimos abrir sua adesão">
                <p className="mb-6">Verifique sua conexão e tente de novo.</p>
                <button
                    onClick={() => window.location.reload()}
                    className="btn-flame px-6 py-3 rounded-xl font-bold"
                >
                    Tentar de novo
                </button>
            </TelaMensagem>
        );
    }

    if (passo === 'assinado') {
        return (
            <TelaMensagem icone={<CheckCircle size={64} className="mx-auto mb-6 text-green-500" />} titulo="Adesão concluída!">
                <p className="text-lg mb-2">
                    Obrigado{primeiroNome ? `, ${primeiroNome}` : ''}. Seu contrato está assinado.
                </p>
                <p className="text-slate-500">Agora cuidamos da conexão da sua unidade consumidora e avisamos você pelo WhatsApp.</p>
            </TelaMensagem>
        );
    }

    if (passo === 'pendente_equipe') {
        return (
            <TelaMensagem icone={<CheckCircle size={64} className="mx-auto mb-6 text-green-500" />} titulo="Dados recebidos">
                <p className="text-lg">Recebemos seus dados; nossa equipe vai enviar o contrato em até 1 dia útil.</p>
            </TelaMensagem>
        );
    }

    /* Páginas do contrato: ficam fora da tela e só existem durante a
       geração do PDF. Montadas aqui para valerem em qualquer ramo do
       render abaixo. */
    const paginasContrato = dadosContrato && (
        <>
            <ContratoAdesao
                subscriber={dadosContrato.subscriber}
                consumerUnits={dadosContrato.ucs}
                branding={branding}
                comProcuracao={false}
            />
            <ProcuracaoAssinante
                subscriber={dadosContrato.subscriber}
                consumerUnits={dadosContrato.ucs}
                branding={branding}
            />
        </>
    );

    const descontoExibido = estado?.ucs?.[0]?.desconto_assinante ?? paramDiscountPercent;

    return (
        <div className="tema-b2w min-h-screen">
            <Topo />
            <div className="max-w-5xl mx-auto px-4 pt-8 pb-2">
                <h1 className="text-3xl md:text-4xl font-extrabold leading-tight">
                    {primeiroNome ? <>Olá, <span className="text-orange-500">{primeiroNome}</span></> : 'Sua adesão'}
                </h1>
                <p className="text-slate-600 mt-2 text-base md:text-lg">
                    {passo === 'dados'
                        ? 'Confira sua economia e conclua a adesão em poucos minutos.'
                        : 'Sua adesão fica salva: se sair, volte por este mesmo link.'}
                </p>
                <Passos atual={passo} />
            </div>

            <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">

                {passo === 'dados' && (<>
                {/* Info Cards Row */}
                <div className="bg-white rounded-2xl border border-slate-200 grid grid-cols-2 md:grid-cols-3">
                    <div className="p-4 border-b md:border-b-0 border-slate-200">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">Concessionária</p>
                        <p className="font-semibold text-slate-900">{paramConcessionaria || 'Distribuidora Local'}</p>
                    </div>
                    <div className="p-4 border-b md:border-b-0 border-slate-200">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">Consumo médio</p>
                        <p className="font-semibold text-slate-900">{Number(displayConsumption).toLocaleString('pt-BR')} kWh</p>
                    </div>
                    <div className="p-4 col-span-2 md:col-span-1">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">Endereço da instalação</p>
                        <p className="font-semibold text-slate-900 truncate" title={`${formData.rua}, ${formData.numero}`}>
                            {formData.rua ? [formData.rua, formData.numero].filter(Boolean).join(', ') : 'Endereço não informado'}
                        </p>
                    </div>
                </div>

                {/* Economy Banner */}
                <div className="economia-destaque rounded-2xl border border-slate-200 overflow-hidden">
                    <div className="px-5 pt-5 flex items-center gap-2">
                        <Zap className="text-orange-500 fill-orange-500" size={20} />
                        <h2 className="text-lg font-bold">Sua economia com a B2W Energia</h2>
                        {paramPlanoNome && (
                            <span className="ml-auto text-xs font-bold uppercase tracking-wide text-orange-600 bg-orange-50 border border-orange-200 rounded-full px-3 py-1">
                                {paramPlanoNome}
                            </span>
                        )}
                    </div>
                    <div className="grid grid-cols-2">
                        <div className="p-5">
                            <p className="text-xs text-slate-500 uppercase tracking-wider mb-2">Desconto garantido</p>
                            <p className="economia-numero text-5xl md:text-6xl">{descontoExibido}%</p>
                            <p className="text-xs text-slate-500 mt-2">sobre a tarifa de energia</p>
                        </div>
                        <div className="p-5">
                            <p className="text-xs text-slate-500 uppercase tracking-wider mb-2">Economia por ano</p>
                            <p className="economia-numero economia-valor">
                                {Number(paramSavingsAnnual).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                            </p>
                            <p className="text-xs text-slate-500 mt-2">estimativa</p>
                        </div>
                    </div>
                    <div className="px-5 pb-4 text-xs text-slate-500">
                        Estimativa com base no consumo médio mensal informado.
                    </div>
                </div>

                {/* Subscriber Form */}
                <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-6 md:p-10">
                    <h2 className="text-2xl font-bold mb-6 flex items-center gap-2">
                        <div className="w-1 h-8 bg-[#FF6600] rounded-full"></div>
                        Dados do Assinante
                    </h2>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-8">
                        {/* CPF/CNPJ */}
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">CPF ou CNPJ</label>
                            <div className="relative">
                                <input
                                    type="text"
                                    value={formData.cpf_cnpj}
                                    onChange={e => setFormData({ ...formData, cpf_cnpj: maskCpfCnpj(e.target.value) })}
                                    onBlur={handleDocBlur}
                                    className={`w-full px-4 py-4 rounded-xl border ${searchingDoc ? 'bg-blue-50 border-blue-200' : 'bg-white border-slate-200'} focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700`}
                                    placeholder="000.000.000-00"
                                />
                                {searchingDoc && <span className="absolute right-3 top-4 text-xs text-orange-500 font-bold">Buscando...</span>}
                            </div>
                            {erroDocumento && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{erroDocumento}</p>}
                        </div>

                        {/* Name */}
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">Nome Completo / Razão Social</label>
                            <input
                                type="text"
                                value={formData.name}
                                onChange={e => setFormData({ ...formData, name: e.target.value })}
                                className="w-full px-4 py-4 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700"
                                placeholder="Seu nome"
                            />
                        </div>

                        {/* Email */}
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">E-mail</label>
                            <input
                                type="email"
                                value={formData.email}
                                onChange={e => setFormData({ ...formData, email: e.target.value })}
                                className="w-full px-4 py-4 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700"
                            />
                        </div>

                        {/* Phone */}
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">WhatsApp</label>
                            <input
                                type="tel"
                                value={formData.phone}
                                onChange={e => setFormData({ ...formData, phone: maskPhone(e.target.value) })}
                                className="w-full px-4 py-4 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700"
                            />
                        </div>

                        {/* Representante legal — obrigatório para CNPJ: é quem
                            assina o termo em nome da empresa. */}
                        {ehCnpj && (
                            <div className="md:col-span-2 p-5 rounded-xl border border-orange-200 bg-orange-50">
                                <h3 className="text-base font-bold mb-4">Representante legal</h3>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div>
                                        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">Nome do representante</label>
                                        <input
                                            type="text"
                                            value={formData.representante_nome}
                                            onChange={e => setFormData({ ...formData, representante_nome: e.target.value })}
                                            className={inputClass}
                                            placeholder="Quem assina pela empresa"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">CPF do representante</label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            value={formData.representante_cpf}
                                            onChange={e => setFormData({ ...formData, representante_cpf: maskCpfCnpj(e.target.value).slice(0, 14) })}
                                            className={inputClass}
                                            placeholder="000.000.000-00"
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Address */}
                        <div className="md:col-span-2 pt-6 border-t border-slate-100 mt-2">
                            <h3 className="text-lg font-bold mb-6 flex items-center gap-2">
                                <div className="w-1 h-6 bg-[#FF6600] rounded-full"></div>
                                Endereço
                            </h3>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 md:gap-6 md:col-span-2">
                            <div className="sm:col-span-1">
                                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">CEP</label>
                                <input
                                    type="text"
                                    value={formData.cep}
                                    onChange={e => setFormData({ ...formData, cep: maskCEP(e.target.value) })}
                                    onBlur={e => handleCepBlur(e.target.value)}
                                    className={`w-full px-4 py-4 rounded-xl border ${searchingCep ? 'bg-blue-50' : 'bg-white'} border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700`}
                                />
                            </div>
                            <div className="sm:col-span-2">
                                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">Rua</label>
                                <input
                                    type="text"
                                    value={formData.rua}
                                    onChange={e => setFormData({ ...formData, rua: e.target.value })}
                                    className="w-full px-4 py-4 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700"
                                />
                            </div>
                        </div>

                        <div className="md:col-span-2 grid grid-cols-2 md:grid-cols-4 gap-5 md:gap-6">
                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">Número</label>
                                <input
                                    type="text"
                                    value={formData.numero}
                                    onChange={e => setFormData({ ...formData, numero: e.target.value })}
                                    className="w-full px-4 py-4 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">Comp.</label>
                                <input
                                    type="text"
                                    value={formData.complemento}
                                    onChange={e => setFormData({ ...formData, complemento: e.target.value })}
                                    className="w-full px-4 py-4 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700"
                                />
                            </div>
                            <div className="col-span-2 md:col-span-1">
                                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">Bairro</label>
                                <input
                                    type="text"
                                    value={formData.bairro}
                                    onChange={e => setFormData({ ...formData, bairro: e.target.value })}
                                    className="w-full px-4 py-4 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#FF6600] focus:border-transparent transition-all shadow-sm font-medium text-slate-700"
                                />
                            </div>
                            <div className="col-span-2 md:col-span-1">
                                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">Cidade/UF</label>
                                <input
                                    type="text"
                                    value={[formData.cidade, formData.uf].filter(Boolean).join(' / ')}
                                    readOnly
                                    className="w-full px-4 py-4 rounded-xl border border-slate-200 bg-slate-50 text-slate-500 cursor-not-allowed font-medium"
                                />
                            </div>
                        </div>
                    </div>
                </div>

                {/* Consumer Units (UCs) */}
                <div className="bg-white rounded-2xl shadow-lg border border-slate-200 p-6 md:p-10">
                    <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
                        <h2 className="text-2xl font-bold flex items-center gap-2">
                            <div className="w-1 h-8 bg-[#FF6600] rounded-full"></div>
                            Unidades Consumidoras
                        </h2>
                        <button
                            onClick={handleAddUcClick}
                            className="flex items-center gap-2 bg-green-50 text-green-700 px-4 py-2 rounded-lg font-bold hover:bg-green-100 transition-colors border border-green-200"
                        >
                            <Plus size={20} />
                            Adicionar UC
                        </button>
                    </div>

                    {ucDaConta && consumerUnits.length === 0 && (
                        <div className="mb-4 p-4 rounded-xl border border-sky-200 bg-sky-50 text-sky-900 text-sm">
                            Já trouxemos a UC <b>{ucDaConta.numero_uc}</b> da sua conta de energia. Clique em <b>Adicionar UC</b> para conferir e completar os dados.
                        </div>
                    )}

                    {consumerUnits.length === 0 ? (
                        <div className="text-center py-8 text-slate-500 bg-slate-50 rounded-xl border border-dashed border-slate-300">
                            <p>Nenhuma UC cadastrada. Toque em <b>Adicionar UC</b> e envie a conta de luz: preenchemos os dados para você.</p>
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {consumerUnits.map((uc, idx) => (
                                <div key={`${uc.numero_uc}-${idx}`} className="flex justify-between items-center p-4 bg-slate-50 rounded-xl border border-slate-200">
                                    <div>
                                        <p className="font-bold text-slate-800">UC: {uc.numero_uc}</p>
                                        <p className="text-sm text-slate-500">
                                            {[uc.concessionaria, uc.franquia ? `${Number(uc.franquia)} kWh` : null]
                                                .filter(Boolean).join(' • ') || 'Sem dados adicionais'}
                                        </p>
                                    </div>
                                    <button
                                        className="p-2 text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                                        onClick={async () => {
                                            if (await showConfirm('Remover esta UC?')) {
                                                setConsumerUnits(prev => prev.filter((_, i) => i !== idx));
                                            }
                                        }}
                                    >
                                        <Trash2 size={18} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Vencimento + aceite */}
                <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-6 md:p-10 space-y-8">
                    <div>
                        <h2 className="text-2xl font-bold mb-2 flex items-center gap-2">
                            <div className="w-1 h-8 bg-[#FF6600] rounded-full"></div>
                            Dia de vencimento
                        </h2>
                        <p className="text-slate-500 mb-4">Escolha o dia do mês para pagar sua contribuição.</p>
                        <div className="grid grid-cols-4 gap-3 max-w-md">
                            {DIAS_VENCIMENTO.map(dia => (
                                <button
                                    key={dia}
                                    type="button"
                                    onClick={() => setDiaVencimento(dia)}
                                    aria-pressed={diaVencimento === dia}
                                    className={`py-4 rounded-xl font-bold text-lg border transition-colors ${diaVencimento === dia ? 'dia-ativo' : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#FF6600]'}`}
                                >
                                    {dia}
                                </button>
                            ))}
                        </div>
                    </div>

                    <label className="aceite flex items-start gap-3 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={aceite}
                            onChange={e => setAceite(e.target.checked)}
                            className="mt-1 w-5 h-5 accent-[#FF6600] shrink-0"
                        />
                        <span className="text-slate-600">
                            Li e aceito os{' '}
                            <a href={URL_TERMOS_USO} target="_blank" rel="noopener noreferrer" className="link font-semibold underline">termos de uso</a>
                            {' '}e a{' '}
                            <a href={URL_PRIVACIDADE} target="_blank" rel="noopener noreferrer" className="link font-semibold underline">política de privacidade</a>.
                        </span>
                    </label>
                </div>

                {/* Finalize Button */}
                <button
                    onClick={handleEnviarDados}
                    disabled={loading}
                    className="btn-flame w-full py-5 text-lg font-bold rounded-xl transition-all transform active:scale-[0.99] flex justify-center items-center gap-3 disabled:opacity-70"
                >
                    {loading ? (etapa || 'Processando...') : (
                        <>
                            Continuar <ArrowRight size={24} />
                        </>
                    )}
                </button>

                </>)}

                {passo === 'documentos' && estado && (
                    <PassoDocumentos
                        token={onboardingToken}
                        estado={estado}
                        onCompleto={() => setPasso('contrato')}
                    />
                )}

                {passo === 'contrato' && estado && (
                    <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-6 md:p-10">
                        <h2 className="text-2xl font-bold mb-2 flex items-center gap-2">
                            <div className="w-1 h-8 bg-[#FF6600] rounded-full"></div>
                            Contrato
                        </h2>
                        <p className="text-slate-500 mb-6">
                            Tudo certo com seus documentos. Confira o resumo e gere o termo de adesão para assinatura digital.
                        </p>
                        <div className="space-y-3 mb-8">
                            {(estado.ucs || []).map(uc => (
                                <div key={uc.id} className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                                    <p className="font-bold text-slate-800">UC {uc.numero_uc}</p>
                                    <p className="text-sm text-slate-500">
                                        {[uc.concessionaria,
                                          uc.desconto_assinante != null ? `${Number(uc.desconto_assinante)}% de desconto` : null,
                                          uc.dia_vencimento ? `vencimento dia ${uc.dia_vencimento}` : null]
                                            .filter(Boolean).join(' • ')}
                                    </p>
                                </div>
                            ))}
                        </div>
                        <button
                            onClick={handleGerarContrato}
                            disabled={loading}
                            className="btn-flame w-full py-5 text-lg font-bold rounded-xl flex justify-center items-center gap-3 disabled:opacity-70 disabled:cursor-wait"
                        >
                            {loading ? (etapa || 'Processando...') : (<><FileSignature size={24} /> Gerar e enviar meu contrato</>)}
                        </button>
                        {loading && (
                            <p className="text-center text-sm text-slate-500 mt-3">
                                Não feche esta página — estamos preparando seu contrato para assinatura.
                            </p>
                        )}
                    </div>
                )}

                {passo === 'enviado' && (
                    <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-6 md:p-10 text-center">
                        <CheckCircle size={56} className="mx-auto mb-4 text-green-500" />
                        <h2 className="text-2xl font-bold mb-3">Contrato enviado para assinatura</h2>
                        <p className="text-slate-600 mb-6">
                            {estado?.procuracao_link
                                ? 'Enviamos para o seu WhatsApp e e-mail os links do contrato e da procuração. Assine os dois — é o último passo.'
                                : 'Enviamos o link de assinatura para o seu WhatsApp e e-mail. É o último passo.'}
                        </p>
                        {estado?.signature_link && (
                            <a
                                href={estado.signature_link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-flame w-full md:w-auto inline-flex justify-center items-center gap-2 px-8 py-4 rounded-xl font-bold text-lg mb-4"
                            >
                                <Link2 size={22} /> Assinar meu contrato
                            </a>
                        )}
                        {estado?.procuracao_link && (
                            <div>
                                <a
                                    href={estado.procuracao_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn-contorno w-full md:w-auto inline-flex justify-center items-center gap-2 px-8 py-4 rounded-xl font-bold text-lg mb-4 border"
                                >
                                    <FileSignature size={22} /> Assinar a procuração
                                </a>
                            </div>
                        )}
                        <div>
                            <button
                                onClick={handleReenviar}
                                disabled={loading}
                                className="btn-contorno mt-2 px-6 py-3 rounded-xl font-bold border disabled:opacity-60 disabled:cursor-wait"
                            >
                                {loading ? 'Reenviando...' : 'Reenviar link'}
                            </button>
                        </div>
                    </div>
                )}

            </div>

            <Rodape />

            {paginasContrato}

            {/* UC Modal */}
            {showUcModal && (
                <PublicConsumerUnitForm
                    concessionariaDefault={paramConcessionaria}
                    ucDefault={consumerUnits.length === 0 ? ucDaConta : null}
                    titularDefault={formData.name}
                    docAssinante={formData.cpf_cnpj}
                    visita={uuidOuNulo(paramLeadId)}
                    franquiaDefault={consumerUnits.length === 0 ? (paramConsumo || consumoDoLead) : ''}
                    enderecoDefault={{
                        cep: formData.cep,
                        rua: formData.rua,
                        numero: formData.numero,
                        complemento: formData.complemento,
                        bairro: formData.bairro,
                        cidade: formData.cidade,
                        uf: formData.uf,
                        ibge: formData.ibge
                    }}
                    onClose={() => setShowUcModal(false)}
                    onSave={(uc) => {
                        setConsumerUnits(prev => [...prev, uc]);
                        setShowUcModal(false);
                    }}
                />
            )}
        </div>
    );
}
