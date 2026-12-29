import { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { salvarSenhaPortal, semSenha, buscarTarifaReferencia, createAutentiqueDocument, cancelAutentiqueDocument, shortenLink } from '../lib/api';
import { fetchAddressByCep, fetchOfferData } from '../lib/api';
import { ehPapelInterno, ehPapelAdmin } from '../lib/papeis';
import { anexarDocumentoAssinante } from '../lib/documentosAssinante';
import { soDigitosUc, formatarNumeroUc } from '../lib/numeroUc';
import { usinasParaVincular, STATUS_USINA_VINCULAVEL } from '../lib/usinasParaVincular';
import { textoReserva } from '../lib/reservaUsina';
import { carregarGeracaoMensal } from '../lib/capacidade';
import './ConsumerUnitModal.css';
import DocumentosAssinante from './subscriber/DocumentosAssinante';
import PixAutomatico from './PixAutomatico';
import { 
    ChevronDown, ChevronUp, History, X, User, Home, Zap, Link, Settings, Key, Eye, EyeOff, 
    FileSearch, PlusCircle, Upload, MessageSquare, Smartphone, Mail, Paperclip, Send, 
    Loader2, Trash2, Smartphone as PhoneIcon, MessageCircle, FileText, Smartphone as MobileIcon,
    History as HistoryIcon, DollarSign, Globe, MapPin, Building2, CreditCard,
    Filter, Clock, Ban, AlertCircle, CheckCircle, Info, Lock, Unlock, Power, FileSignature, ExternalLink, RefreshCcw
} from 'lucide-react';
import { useUI } from '../contexts/UIContext';
import { useAuth } from '../contexts/AuthContext';
import HistoryTimeline, { CollapsibleSection } from './HistoryTimeline';
import UCInvoicesModal from './UCInvoicesModal';
import GeracaoPropriaUc from './GeracaoPropriaUc';
import InvoiceFormModal from './InvoiceFormModal';
import ManualInvoiceUploadModal from './ManualInvoiceUploadModal';
import PreencherUcPelaConta from './PreencherUcPelaConta';
import { contaParaUc } from '../lib/energyBillParser';
import { gravarHistoricoConsumo, medianaDoPerfil } from '../lib/historicoConsumo';
import HistoricoConsumo from './HistoricoConsumo';
import SaldoEnergiaUc, { SeloSaldoUc } from './SaldoEnergiaUc';
import { useSaldoUc } from '../hooks/useSaldoUc';
import { sendWhatsapp } from '../lib/api';
import { useBranding } from '../contexts/BrandingContext';
import ContratoTransferencia from './ContratoTransferencia';
import ProcuracaoAssinante from './ProcuracaoAssinante';
import { gerarPdfProcuracaoBase64 } from '../lib/procuracaoAssinante';
import { enviarProcuracao, resumoEnvio, algumCanalFalhou } from '../lib/enviarProcuracao';
import { ucsParaContrato } from '../lib/contratoUcs';
import { representanteParaContrato } from '../lib/representanteLegal';
import { dividirEmPaginasTransferencia, gerarPdfTransferenciaBase64, montarTermoTransferencia } from '../lib/contratoTransferencia';
import SubscriberModal from './SubscriberModal';
import PowerPlantModal from './PowerPlantModal';
import InvoiceSummaryModal from './InvoiceSummaryModal';
import TrocaTitularidadePanel from './TrocaTitularidadePanel';
import AcionarDistribuidoraModal from './AcionarDistribuidoraModal';
import { PhoneCall } from 'lucide-react';
import { ENERGY_PAID_DIVERGENT, energyStatusMatchesFilter } from '../lib/energyBillStatus';
import { descontoParaGravar, descontoDoPlanoParaCampo } from '../lib/ucDesconto';

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();

const SECOES_UC_VALIDAS = ['geral', 'tecnico', 'faturas_contas', 'financeiro', 'comunicados', 'contrato'];
const SECOES_UC_ALIASES = {
    all: 'geral',
    general: 'geral',
    technical: 'tecnico',
    invoices: 'faturas_contas',
    faturas: 'faturas_contas',
    financial: 'financeiro',
    communications: 'comunicados',
    contract: 'contrato',
};

const resolverSecaoInicial = (secao, role) => {
    const chave = String(secao || '').trim().toLowerCase();
    const normalizada = SECOES_UC_ALIASES[chave] || chave;
    if (!SECOES_UC_VALIDAS.includes(normalizada)) return 'geral';
    if (normalizada === 'faturas_contas' && role && !ehPapelInterno(role)) return 'geral';
    return normalizada;
};

export default function ConsumerUnitModal({ consumerUnit, onClose, onSave, onDelete, defaultSection = 'geral' }) {
    // Ao encerrar uma UC, o robo para de buscar conta dela -- mas a
    // concessionaria ainda emite a conta final proporcional, que e devida. O
    // prazo de acompanhamento e o que mantem essa UC na fila, e passava
    // despercebido por estar numa aba distante do botao de status.
    const [pedirAcompanhamento, setPedirAcompanhamento] = useState(false);
    const [dataAcompanhamento, setDataAcompanhamento] = useState('');
    const statusAnterior = useRef(null);

    const { showAlert, showConfirm } = useUI();
    const [acionarDistribuidora, setAcionarDistribuidora] = useState(false);
    const { profile } = useAuth();
    const [subscribers, setSubscribers] = useState([]);
    const [suppliers, setSuppliers] = useState([]);
    const [usinas, setUsinas] = useState([]);
    // UCs ja vinculadas a alguma usina: base do calculo de energia disponivel.
    const [ucsVinculadas, setUcsVinculadas] = useState([]);
    // Geracao estimada mes a mes de cada usina oferecida (fn_geracao_estimada_mensal).
    const [geracaoMensalPorUsina, setGeracaoMensalPorUsina] = useState({});
    // Mediana do consumo da propria UC, apurada do historico de 12 meses.
    const [consumoMedianoUc, setConsumoMedianoUc] = useState(null);
    const [loading, setLoading] = useState(false);
    // Arquivo da conta lida no "Preencher pela conta": fica anexado ao assinante ao salvar a UC nova.
    const [contaArquivo, setContaArquivo] = useState(null);
    // Histórico mês a mês lido da mesma conta: vira o perfil de consumo da UC
    // (fn_gravar_historico_consumo) depois de salvar.
    const [contaHistorico, setContaHistorico] = useState(null);
    const [searchingCep, setSearchingCep] = useState(false);
    const [showHistory, setShowHistory] = useState(false);
    const [showCredentialsModal, setShowCredentialsModal] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [showInvoicesModal, setShowInvoicesModal] = useState(false);
    const [activeTab, setActiveTab] = useState(() => resolverSecaoInicial(defaultSection, profile?.role)); // 'geral' | 'tecnico' | 'faturas_contas' | 'financeiro' | 'comunicados' | 'contrato'

    useEffect(() => {
        setActiveTab(resolverSecaoInicial(defaultSection, profile?.role));
    }, [defaultSection, consumerUnit?.id]);

    useEffect(() => {
        if (activeTab === 'faturas_contas' && profile?.role && !ehPapelInterno(profile.role)) {
            setActiveTab('geral');
        }
    }, [activeTab, profile?.role]);
    const { branding } = useBranding();
    // Termo de transferência de titularidade (aba Contrato)
    const [termoDraft, setTermoDraft] = useState('');
    const [enviandoTermo, setEnviandoTermo] = useState(false);
    const [gerandoTermo, setGerandoTermo] = useState(false);
    const [assinaturasTermo, setAssinaturasTermo] = useState([]);
    const [carregandoTermos, setCarregandoTermos] = useState(false);
    // Procuração da UG sem assinante (titular = fornecedor dono da usina).
    const [ugsDoTitular, setUgsDoTitular] = useState([]);
    const [procuracoesTitular, setProcuracoesTitular] = useState([]);
    const [enviandoProcuracao, setEnviandoProcuracao] = useState(false);
    const [cancelandoTermo, setCancelandoTermo] = useState(null);
    const [manualMessage, setManualMessage] = useState('');
    const [manualFile, setManualFile] = useState(null);
    const [isSendingManualWA, setIsSendingManualWA] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [showIssueInvoiceModal, setShowIssueInvoiceModal] = useState(false);
    const [showManualUploadModal, setShowManualUploadModal] = useState(false);
    const [invoiceToEdit, setInvoiceToEdit] = useState(null);
    const [showInvoiceForm, setShowInvoiceForm] = useState(false);
    const [showZeroInvoiceModal, setShowZeroInvoiceModal] = useState(false);
    const [showNewUsinaModal, setShowNewUsinaModal] = useState(false);
    const [zeroInvoiceMonth, setZeroInvoiceMonth] = useState(`${String(new Date().getMonth() + 1).padStart(2, '0')}/${new Date().getFullYear()}`);
    const [subscriberSearchTerm, setSubscriberSearchTerm] = useState('');
    const [showSubscriberDropdown, setShowSubscriberDropdown] = useState(false);
    const [titularSearchTerm, setTitularSearchTerm] = useState('');
    const [showTitularDropdown, setShowTitularDropdown] = useState(false);
    const [activeSubscriberForModal, setActiveSubscriberForModal] = useState(null);
    const [historyRefreshTrigger, setHistoryRefreshTrigger] = useState(0);
    const [invoices, setInvoices] = useState([]);
    const [invoicesLoading, setInvoicesLoading] = useState(false);
    const [yearFilter, setYearFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState('all');
    const [selectedInvoiceForSummary, setSelectedInvoiceForSummary] = useState(null);
    const [showSummaryModal, setShowSummaryModal] = useState(false);
    const [editingCredentialsType, setEditingCredentialsType] = useState(null);
    const [tempCredentials, setTempCredentials] = useState({ url: '', login: '' });
    // Senha em estado proprio: tempCredentials e carregado do banco e regravado
    // inteiro, e a senha nao pode fazer esse caminho de volta. Vazia = manter.
    const [tempSenha, setTempSenha] = useState('');
    // Tarifa de referencia da tabela Concessionaria. O campo na tela e somente
    // leitura de proposito -- a tarifa nao e' digitada, vem do cadastro em
    // Configuracoes -> Conta de Energia. O que faltava era alguem buscar.
    const [tarifaRef, setTarifaRef] = useState(null);
    const [planos, setPlanos] = useState([]);
    const [isUcNumberLocked, setIsUcNumberLocked] = useState(true);
    const [usinaSearchTerm, setUsinaSearchTerm] = useState('');
    const [showUsinaDropdown, setShowUsinaDropdown] = useState(false);

    // Helpers for Currency/Numbers
    const formatCurrency = (val) => {
        if (!val && val !== 0) return '';
        const number = Number(val);
        if (isNaN(number)) return '';
        return number.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 });
    };

    // Data ISO (AAAA-MM-DD) no formato brasileiro, sem passar pelo fuso: montar
    // um Date com a string crua joga o dia para tras em fuso negativo.
    const formatarData = (iso) => {
        if (!iso) return '';
        const [a, m, d] = String(iso).slice(0, 10).split('-');
        return `${d}/${m}/${a}`;
    };

    // O acompanhamento vale ate o fim do dia da data informada.
    const acompanhamentoVigente = (iso) => {
        if (!iso) return false;
        const hoje = new Date();
        const hojeISO = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
        return String(iso).slice(0, 10) >= hojeISO;
    };

    const formatCurrency4 = (val) => {
        if (!val && val !== 0) return '';
        const number = Number(val);
        if (isNaN(number)) return '';
        return number.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4, maximumFractionDigits: 4 });
    };

    const parseCurrency = (str) => {
        if (!str || typeof str !== 'string') return 0;
        const digits = str.replace(/\D/g, '');
        return Number(digits) / 10000; // 4 decimals for tariff
    };

    const handleCurrencyChange = (field, value) => {
        const digits = value.replace(/\D/g, '');
        const number = Number(digits) / 10000;
        const formatted = number.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 });
        setFormData(prev => ({ ...prev, [field]: formatted }));
    };

    // Helper for CEP Mask
    const maskCEP = (val) => {
        return val.replace(/\D/g, '').replace(/^(\d{5})(\d)/, '$1-$2').substring(0, 9);
    };

    // Status Options
    const statusOptions = [
        { value: 'em_ativacao', label: 'Aguardando Conexão' },
        { value: 'vinculado', label: 'Vinculado a Usina' },
        { value: 'em_transf_titularidade', label: 'Em Transf. de Titularidade' },
        { value: 'aguardando_conexao', label: 'Lista de Rateio' },
        { value: 'ativo', label: 'Ativo' },
        { value: 'sem_geracao', label: 'Sem Geração' },
        { value: 'em_atraso', label: 'Em Atraso' },
        { value: 'desconectado', label: 'Desconectado' },
        { value: 'cancelado', label: 'Cancelado' },
        { value: 'cancelado_inadimplente', label: 'Cancelado (Inadimplente)' }
    ];

    const getUcStatusMeta = (status) => {
        switch (status) {
            case 'ativo':
                return { label: 'Ativo', color: '#059669', bg: '#ecfdf5', border: '#a7f3d0', dot: '#10b981' };
            case 'em_ativacao':
                return { label: 'Aguardando Conexão', color: '#2563eb', bg: '#eff6ff', border: '#bfdbfe', dot: '#3b82f6' };
            case 'vinculado':
                return { label: 'Vinculado a Usina', color: '#4338ca', bg: '#e0e7ff', border: '#c7d2fe', dot: '#6366f1' };
            case 'aguardando_conexao':
                return { label: 'Lista de Rateio', color: '#d97706', bg: '#fffbeb', border: '#fde68a', dot: '#f59e0b' };
            case 'em_transf_titularidade':
                return { label: 'Em Transf. de Titularidade', color: '#7e22ce', bg: '#faf5ff', border: '#e9d5ff', dot: '#a855f7' };
            case 'sem_geracao':
                return { label: 'Sem Geração', color: '#c2410c', bg: '#fff7ed', border: '#ffedd5', dot: '#f97316' };
            case 'em_atraso':
                return { label: 'Em Atraso', color: '#dc2626', bg: '#fef2f2', border: '#fecaca', dot: '#ef4444' };
            case 'desconectado':
                return { label: 'Desconectado', color: '#475569', bg: '#f1f5f9', border: '#cbd5e1', dot: '#64748b' };
            case 'cancelado':
                return { label: 'Cancelado', color: '#64748b', bg: '#f8fafc', border: '#e2e8f0', dot: '#94a3b8' };
            case 'cancelado_inadimplente':
                return { label: 'Cancelado (Inadimplente)', color: '#be123c', bg: '#fff1f2', border: '#fecdd3', dot: '#f43f5e' };
            default:
                return { label: status || 'Sem status', color: '#475569', bg: '#f1f5f9', border: '#e2e8f0', dot: '#94a3b8' };
        }
    };

    const rotuloModalidade = (m) => (
        m === 'auto_consumo_remoto' ? 'Auto Consumo Remoto'
        : m === 'geracao_compartilhada' ? 'Geração Compartilhada'
        : '—'
    );

    const tipoLigacaoOptions = [
        { value: 'monofasico', label: 'Monofásico' },
        { value: 'bifasico', label: 'Bifásico' },
        { value: 'trifasico', label: 'Trifásico' }
    ];

    const vencimentoOptions = [1, 5, 10, 15, 20, 25, 30];

    const tipoUnidadeOptions = [
        { value: 'beneficiaria', label: 'Beneficiária' },
        { value: 'geradora', label: 'Geradora' }
    ];

    const diaLeituraOptions = Array.from({ length: 31 }, (_, i) => i + 1);
    
    const concessionariaOptions = [
        { value: 'Neoenergia Cosern', label: 'Neoenergia Cosern' },
        { value: 'Neoenergia Coelba', label: 'Neoenergia Coelba' },
        { value: 'Neoenergia Elektro', label: 'Neoenergia Elektro' },
        { value: 'Neoenergia Pernambuco', label: 'Neoenergia Pernambuco' },
        { value: 'Enel Ceará', label: 'Enel Ceará' },
        { value: 'Enel Rio', label: 'Enel Rio' },
        { value: 'Enel São Paulo', label: 'Enel São Paulo' },
        { value: 'CPFL Paulista', label: 'CPFL Paulista' },
        { value: 'Equatorial Maranhão', label: 'Equatorial Maranhão' },
        { value: 'Equatorial Pará', label: 'Equatorial Pará' },
        { value: 'Equatorial Piauí', label: 'Equatorial Piauí' },
        { value: 'Equatorial Alagoas', label: 'Equatorial Alagoas' },
        { value: 'Cemig', label: 'Cemig' },
        { value: 'Copel', label: 'Copel' },
        { value: 'Celesc', label: 'Celesc' }
    ];

    const [formData, setFormData] = useState({
        subscriber_id: '',
        supplier_id: '',
        usina_id: '',
        status: 'em_ativacao',
        numero_uc: '',
        titular_conta: '',
        titular_fatura_id: '',
        titular_fornecedor_id: '',
        cpf_cnpj_fatura: '',
        tipo_unidade: 'beneficiaria',
        // null = ainda nao decidido. Vira escolha obrigatoria quando o tipo
        // for geradora (ver validacao no submit).
        fatura_consumo_terceiro: null,
        nao_faturavel: false,
        geracao_propria: false,
        dia_leitura: 1,
        modalidade: 'geracao_compartilhada',
        concessionaria: '',
        tipo_ligacao: 'trifasico',
        franquia: '', // kWh
        tarifa_concessionaria: '', // String masked
        te: '', // New
        tusd: '', // New
        fio_b: '', // New
        tarifa_minima: '', // Calculated/Displayed
        desconto_assinante: '',
        dia_vencimento: 10,
        data_ativacao: '',
        cep: '',
        rua: '',
        numero: '',
        complemento: '',
        bairro: '',
        cidade: '',
        uf: '',
        portal_credentials: { url: '', login: '' },
        data_desligamento: '',
        desligamento_origem: '',
        acompanhar_conta_ate: '',
        numero_uc_anterior: '',
        titular_anterior_id: '',
        data_troca_titularidade: '',
        saldo_remanescente: false,
        plano_assinatura_id: ''
    });

    // Precisa vir DEPOIS da declaracao de formData: como const, le-la
    // acima da declaracao cai na TDZ e o modal quebra em producao com
    // "can't access lexical declaration before initialization".
    // Dispara o pedido de prazo quando o status MUDA para encerrado. Comparar
    // com o valor anterior evita abrir o modal so por abrir uma UC ja encerrada.
    useEffect(() => {
        const ENCERRADOS = ['desconectado', 'desligado_por_tt', 'cancelado', 'cancelado_inadimplente'];
        const antes = statusAnterior.current;
        statusAnterior.current = formData.status;
        if (antes === null || antes === formData.status) return;
        if (ENCERRADOS.includes(formData.status) && !formData.acompanhar_conta_ate) {
            const d = new Date();
            d.setDate(d.getDate() + 90); // ~3 ciclos de faturamento
            setDataAcompanhamento(d.toISOString().split('T')[0]);
            setPedirAcompanhamento(true);
        }
    }, [formData.status]);

    const fetchPlanos = async () => {
        const { data } = await supabase.from('planos_assinatura_energia').select('id, nome, desconto_assinante, status').order('nome');
        setPlanos(data || []);
    };

    useEffect(() => {
        fetchSubscribers();
        fetchUsinas();
        fetchSuppliers();
        fetchPlanos();
    }, []);

    // Assinatura Realtime para a UC específica
    useEffect(() => {
        if (!consumerUnit?.id) return;

        const channel = supabase
            .channel(`uc-edit-${consumerUnit.id}`)
            .on('postgres_changes', { 
                event: 'UPDATE', 
                schema: 'public', 
                table: 'consumer_units',
                filter: `id=eq.${consumerUnit.id}`
            }, payload => {
                console.log('Realtime UC update:', payload);
                setFormData(prev => ({ 
                    ...prev, 
                    last_scraping_status: payload.new.last_scraping_status,
                    last_scraping_at: payload.new.last_scraping_at,
                    last_scraping_error: payload.new.last_scraping_error
                }));
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [consumerUnit?.id]); // Run once on mount

    const fetchUCInvoices = async () => {
        if (!consumerUnit?.id) return;
        setInvoicesLoading(true);
        try {
            const { data, error } = await supabase
                .from('invoices')
                .select('*')
                .eq('uc_id', consumerUnit.id)
                .neq('status', 'cancelado')
                .order('mes_referencia', { ascending: false });

            if (error) throw error;
            setInvoices(data || []);
        } catch (error) {
            console.error('Error fetching UC invoices:', error);
        } finally {
            setInvoicesLoading(false);
        }
    };

    useEffect(() => {
        if (!consumerUnit?.id) return;
        fetchUCInvoices();

        const channel = supabase
            .channel(`uc-invoices-list-${consumerUnit.id}`)
            .on('postgres_changes', { 
                event: '*', 
                schema: 'public', 
                table: 'invoices',
                filter: `uc_id=eq.${consumerUnit.id}`
            }, () => {
                fetchUCInvoices();
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [consumerUnit?.id]);

    // ===================== Termo de transferência de titularidade =====================
    //
    // O titular da conta na distribuidora (`titular_fatura_id`) autoriza o
    // assinante (`subscriber_id`) a levar a UC para o próprio nome. O titular
    // assina; o assinante reconhece como ciente. Cada um recebe o seu link.
    const titularTermo = subscribers.find(sub => sub.id === formData.titular_fatura_id) || suppliers.find(sup => sup.id === formData.titular_fornecedor_id) || null;
    const assinanteTermo = subscribers.find(sub => sub.id === formData.subscriber_id) || null;
    const ucTermo = { ...consumerUnit, ...formData };

    const textoTermoGerado = () => montarTermoTransferencia({ uc: ucTermo, titular: titularTermo, assinante: assinanteTermo });
    const textoTermoAtual = () => termoDraft || textoTermoGerado();
    const termoEditado = termoDraft !== '' && termoDraft !== textoTermoGerado();

    // O que impede gerar o termo, em ordem de conserto. Vazio = pode enviar.
    const pendenciaTermo = !consumerUnit?.id
        ? 'Salve a UC antes de gerar o termo.'
        : !formData.numero_uc
            ? 'Informe o número da UC.'
            : !titularTermo
                ? 'Informe o titular da conta (Titular da Fatura, na aba Geral) antes de gerar o termo.'
                : !assinanteTermo
                    ? (formData.tipo_unidade === 'geradora'
                        ? `UG sem assinante: o termo de transferência não se aplica. A Procuração da UG sai no cadastro do titular (${titularTermo.name}), aba Contratos.`
                        : 'Vincule o assinante à UC antes de gerar o termo.')
                    : titularTermo.id === assinanteTermo.id
                        ? 'O titular da conta já é o próprio assinante: não há transferência a autorizar.'
                        : '';

    // UG sem assinante: o termo de TT não se aplica; o que o titular assina
    // é a Procuração (a mesma do cadastro dele, aba Contratos), com todas
    // as UGs de que ele é titular.
    const ugSemAssinante = !!consumerUnit?.id && formData.tipo_unidade === 'geradora' && !assinanteTermo && !!titularTermo && !formData.titular_fornecedor_id;
    const ucsProcuracaoUg = ucsParaContrato(ugsDoTitular);
    const titularProcuracao = titularTermo ? representanteParaContrato(titularTermo) : null;
    const pendenciaProcuracao = !ugSemAssinante
        ? ''
        : (String(titularTermo.cpf_cnpj || '').replace(/\D/g, '').length === 14 && !titularProcuracao?.representante_nome)
            ? `Informe o representante legal no cadastro de ${titularTermo.name} antes de enviar a procuração.`
            : (!titularTermo.phone && !titularTermo.email)
                ? `${titularTermo.name} não tem telefone nem e-mail cadastrado para receber o link.`
                : ucsProcuracaoUg.length === 0
                    ? 'Nenhuma UG vigente deste titular para incluir na procuração.'
                    : '';

    const carregarProcuracaoUg = async () => {
        if (!ugSemAssinante) return;
        const [{ data: ugs }, { data: sigs }] = await Promise.all([
            supabase.from('consumer_units').select('*')
                .eq('titular_fatura_id', titularTermo.id).eq('tipo_unidade', 'geradora'),
            supabase.from('signatures').select('*')
                .eq('signer_type', 'subscriber').eq('signer_id', titularTermo.id)
                .eq('document_type', 'procuracao')
                .order('created_at', { ascending: false })
        ]);
        setUgsDoTitular(ugs || []);
        setProcuracoesTitular(sigs || []);
    };

    useEffect(() => {
        if (activeTab === 'contrato') carregarProcuracaoUg();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, ugSemAssinante, titularTermo?.id]);

    const enviarProcuracaoUg = async () => {
        if (pendenciaProcuracao) { showAlert(pendenciaProcuracao, 'warning'); return; }
        const ok = await showConfirm(
            `Enviar a Procuração para ${titularTermo.name} assinar? Vai por WhatsApp e e-mail, com as UGs ${ucsProcuracaoUg.map(u => u.numero_uc).join(', ')}. O Contrato de Adesão não é enviado.`,
            'Enviar Procuração'
        );
        if (!ok) return;
        setEnviandoProcuracao(true);
        try {
            // Espera a procuração escondida montar no DOM antes da captura.
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            const pdfBase64 = await gerarPdfProcuracaoBase64();
            const { envio } = await enviarProcuracao({
                titular: titularTermo,
                ucs: ucsProcuracaoUg,
                pdfBase64,
                criadoPor: profile?.id
            });
            showAlert(
                algumCanalFalhou(envio)
                    ? `Procuração criada, mas houve falha no envio. ${resumoEnvio(envio)}`
                    : `Procuração enviada. ${resumoEnvio(envio)}`,
                algumCanalFalhou(envio) ? 'warning' : 'success'
            );
            carregarProcuracaoUg();
        } catch (e) {
            console.error('Erro ao enviar a procuração da UG:', e);
            showAlert('Erro ao enviar a procuração: ' + e.message, 'error');
        } finally {
            setEnviandoProcuracao(false);
        }
    };

    const carregarTermos = async () => {
        if (!consumerUnit?.id) return;
        setCarregandoTermos(true);
        try {
            const { data } = await supabase
                .from('signatures')
                .select('*')
                .eq('signer_type', 'consumer_unit')
                .eq('signer_id', consumerUnit.id)
                .order('created_at', { ascending: false });
            setAssinaturasTermo(data || []);
        } catch (e) {
            console.error('Erro ao carregar termos da UC:', e);
        } finally {
            setCarregandoTermos(false);
        }
    };

    useEffect(() => {
        if (activeTab === 'contrato') carregarTermos();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, consumerUnit?.id]);

    /** Relê os cadastros de titular e assinante e descarta o rascunho. */
    const gerarMinutaTermo = async () => {
        setGerandoTermo(true);
        try {
            const { data, error } = await supabase.from('subscribers').select('*').order('name');
            if (error) throw error;
            setSubscribers(data || []);
            setTermoDraft('');
            showAlert('Minuta gerada com os dados atuais do cadastro.', 'success');
        } catch (e) {
            showAlert('Erro ao gerar a minuta: ' + e.message, 'error');
        } finally {
            setGerandoTermo(false);
        }
    };

    const enviarLinkTermo = async (pessoa, link, papel) => {
        const texto = papel === 'titular'
            ? `Olá ${pessoa.name}, aqui é a B2W Energia. ⚡

Segue o termo de autorização para a transferência de titularidade da UC ${formData.numero_uc} para o nome de ${assinanteTermo?.name || 'o assinante'}, para sua assinatura digital. 📄

${link}

Qualquer dúvida, é só responder esta mensagem.`
            : `Olá ${pessoa.name}, aqui é a B2W Energia. ⚡

Segue o termo de transferência de titularidade da UC ${formData.numero_uc} para o seu nome. Pedimos que o assine como ciente: depois de concluída a transferência na distribuidora, a UC deixa de receber créditos de energia, e os valores compensados até a data da transferência continuam devidos. 📄

${link}

Qualquer dúvida, é só responder esta mensagem.`;
        const r = { whatsapp: null, email: null };

        if (!pessoa.phone) r.whatsapp = 'não enviado (sem telefone cadastrado)';
        else {
            try {
                let instanceName = 'default';
                const { data: cfg } = await supabase.from('integrations_config').select('variables').eq('service_name', 'evolution_api').single();
                if (cfg?.variables?.instance_name) instanceName = cfg.variables.instance_name;
                await sendWhatsapp(pessoa.phone.replace(/[^0-9]/g, ''), texto, null, null, null, instanceName);
                r.whatsapp = 'enviado';
            } catch (e) { console.error('WhatsApp:', e); r.whatsapp = `falhou: ${e.message}`; }
        }

        if (!pessoa.email) r.email = 'não enviado (sem e-mail cadastrado)';
        else {
            try {
                // functions.invoke devolve o erro em `error`, não lança.
                const { error } = await supabase.functions.invoke('send-email', {
                    body: { to: pessoa.email, subject: 'Transferência de titularidade de UC - B2W Energia', text: texto }
                });
                if (error) throw error;
                r.email = 'enviado';
            } catch (e) { console.error('E-mail:', e); r.email = `falhou: ${e.message}`; }
        }

        r.resumo = `WhatsApp: ${r.whatsapp} · E-mail: ${r.email}`;
        r.falhou = String(r.whatsapp).startsWith('falhou') || String(r.email).startsWith('falhou');
        return r;
    };

    const enviarTermoTransferencia = async () => {
        if (pendenciaTermo) { showAlert(pendenciaTermo, 'warning'); return; }
        if (!assinanteTermo.phone && !assinanteTermo.email) {
            showAlert('O assinante não tem telefone nem e-mail cadastrado para receber o link.', 'warning');
            return;
        }

        setEnviandoTermo(true);
        try {
            // Congela o texto na tela para o PDF ser exatamente o revisado.
            const texto = textoTermoAtual();
            setTermoDraft(texto);

            const pdfBase64 = await gerarPdfTransferenciaBase64();
            const numero = String(formData.numero_uc).replace(/[^0-9]/g, '');
            const fileName = `Termo_Transferencia_Titularidade_UC_${numero}_${Date.now()}.pdf`;
            // As duas assinaturas vão lado a lado na última folha, onde está o bloco de assinaturas.
            const ultimaPagina = dividirEmPaginasTransferencia(texto).length;

            const result = await createAutentiqueDocument({
                documentName: fileName,
                fileBase64: pdfBase64,
                // Sem `email`/`phone`: assim a Autentique devolve um link por
                // signatário, e a entrega é nossa, por WhatsApp e e-mail.
                signers: [
                    { name: titularTermo.name, action: 'SIGN', positions: [{ x: 25, y: 85, z: ultimaPagina }] },
                    { name: assinanteTermo.name, action: 'RECOGNIZE', positions: [{ x: 75, y: 85, z: ultimaPagina }] }
                ],
                signerId: consumerUnit.id,
                signerType: 'consumer_unit'
            });

            if (result.error) throw new Error(result.error);
            if (!result?.documentId) throw new Error('Falha ao criar documento na Autentique: ID não retornado.');

            const links = Array.isArray(result.links) ? result.links : [];
            const linkDe = (nome, indice) => (links.find(l => l.name === nome && l.short_link) || links[indice] || {}).short_link || null;
            const linkTitular = linkDe(titularTermo.name, 0);
            const linkAssinante = linkDe(assinanteTermo.name, 1);
            if (!linkTitular || !linkAssinante) {
                throw new Error('A Autentique criou o documento, mas não devolveu o link de cada signatário. Nada foi enviado — verifique o documento no painel dela antes de gerar outro.');
            }

            const encurtar = async (url, sufixo, titulo) => {
                try {
                    const r = await shortenLink(url, `tt${numero.slice(-6)}${sufixo}${Date.now().toString().slice(-4)}`, titulo);
                    return r?.success && r.shortUrl ? r.shortUrl : url;
                } catch (e) {
                    console.warn('Falha ao encurtar link:', e);
                    return url;
                }
            };
            const curtoTitular = await encurtar(linkTitular, 't', `Transferência UC ${formData.numero_uc} - titular`);
            const curtoAssinante = await encurtar(linkAssinante, 'a', `Transferência UC ${formData.numero_uc} - assinante`);

            await supabase.from('signatures')
                .update({ short_url: curtoAssinante, document_type: 'transferencia_titularidade' })
                .eq('autentique_doc_id', result.documentId);

            const envioTitular = await enviarLinkTermo(titularTermo, curtoTitular, 'titular');
            const envioAssinante = await enviarLinkTermo(assinanteTermo, curtoAssinante, 'assinante');
            const falhou = envioTitular.falhou || envioAssinante.falhou;
            const resumo = `Titular — ${envioTitular.resumo}. Assinante — ${envioAssinante.resumo}.`;

            showAlert(falhou ? `Termo criado, mas houve falha no envio. ${resumo}` : `Termo gerado e enviado. ${resumo}`, falhou ? 'warning' : 'success');
            await addHistory('uc', consumerUnit.id,
                `Termo de transferência de titularidade enviado para assinatura. ${resumo}`,
                { tipo: 'transferencia_titularidade', document_name: fileName, autentique_doc_id: result.documentId, link_titular: curtoTitular, link_assinante: curtoAssinante, envio_titular: envioTitular, envio_assinante: envioAssinante });
            carregarTermos();
        } catch (e) {
            console.error('Erro ao enviar termo de transferência:', e);
            showAlert('Erro ao enviar termo: ' + e.message, 'error');
        } finally {
            setEnviandoTermo(false);
        }
    };

    const cancelarTermo = async (sig) => {
        const ok = await showConfirm('Cancelar este termo na Autentique? Os links deixam de valer e o documento é removido de lá. Não dá para desfazer.', 'Cancelar termo');
        if (!ok) return;
        setCancelandoTermo(sig.id);
        try {
            const res = await cancelAutentiqueDocument(sig.id);
            if (res?.error) throw new Error(res.error);
            showAlert(res?.jaCancelado ? 'Este termo já estava cancelado.' : 'Termo cancelado.', 'success');
            // A função de cancelamento só registra histórico de fornecedor e
            // de assinante; o da UC é registrado aqui.
            if (!res?.jaCancelado) {
                await addHistory('uc', consumerUnit.id,
                    'Termo de transferência de titularidade cancelado na Autentique. Os links deixaram de valer.',
                    { tipo: 'transferencia_titularidade', signature_id: sig.id, autentique_doc_id: sig.autentique_doc_id });
            }
            carregarTermos();
        } catch (e) {
            showAlert('Erro ao cancelar termo: ' + e.message, 'error');
        } finally {
            setCancelandoTermo(null);
        }
    };

    const addHistory = async (type, id, content, metadata = {}) => {
        try {
            const { error } = await supabase.from('crm_history').insert({
                entity_type: type,
                entity_id: id,
                content,
                metadata,
                created_by: profile?.id
            });
            if (error) throw error;
            setHistoryRefreshTrigger(prev => prev + 1);
        } catch (err) {
            console.warn('History log error:', err);
        }
    };

    const handleSendManualWA = async () => {
        const subscriber = subscribers.find(s => s.id === formData.subscriber_id);
        if (!subscriber?.phone) {
            showAlert('Assinante sem telefone cadastrado!', 'warning');
            return;
        }
        if (!manualMessage.trim()) {
            showAlert('Digite uma mensagem!', 'warning');
            return;
        }

        // Validação de tamanho de arquivo (Max 5MB)
        if (manualFile && manualFile.size > 5 * 1024 * 1024) {
            showAlert('O arquivo é muito grande! O limite é de 5MB.', 'warning');
            return;
        }

        setIsSendingManualWA(true);
        try {
            let fileBase64 = null;
            if (manualFile) {
                const reader = new FileReader();
                fileBase64 = await new Promise((resolve, reject) => {
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = reject;
                    reader.readAsDataURL(manualFile);
                });
            }

            const result = await sendWhatsapp(
                subscriber.phone,
                manualMessage,
                null, 
                fileBase64,
                manualFile ? manualFile.name : null
            );

            if (result.success) {
                showAlert('Comunicado enviado com sucesso!', 'success');
                await addHistory(
                    'uc', 
                    consumerUnit.id, 
                    `WhatsApp: ${manualMessage}`, 
                    { 
                        message: manualMessage,
                        attached_file: manualFile ? manualFile.name : null,
                        recipient: subscriber.name,
                        status: 'sent'
                    }
                );
                setManualMessage('');
                setManualFile(null);
            } else {
                throw new Error(result.error || 'Falha ao enviar');
            }
        } catch (error) {
            console.error('Error sending manual WA:', error);
            showAlert('Erro ao enviar WhatsApp: ' + error.message, 'error');
        } finally {
            setIsSendingManualWA(false);
        }
    };

    // A TT muda a UC no banco (status, titular, número, usina). Sem espelhar
    // aqui, o próximo "Salvar" do modal regravaria os valores de antes dela.
    const aplicarUcAtualizadaPelaTT = (uc) => {
        statusAnterior.current = uc.status;
        setFormData(prev => ({
            ...prev,
            status: uc.status || prev.status,
            usina_id: uc.usina_id || '',
            numero_uc: uc.numero_uc || '',
            titular_conta: uc.titular_conta || '',
            titular_fatura_id: uc.titular_fatura_id || '',
            cpf_cnpj_fatura: uc.cpf_cnpj_fatura || '',
            numero_uc_anterior: uc.numero_uc_anterior || '',
            titular_anterior_id: uc.titular_anterior_id || '',
            data_troca_titularidade: uc.data_troca_titularidade || ''
        }));
    };

    useEffect(() => {
        if (consumerUnit) {
            setFormData({
                subscriber_id: consumerUnit.subscriber_id || '',
                supplier_id: consumerUnit.supplier_id || '',
                usina_id: consumerUnit.usina_id || '',
                status: consumerUnit.status || 'em_ativacao',
                numero_uc: consumerUnit.numero_uc || '',
                titular_conta: consumerUnit.titular_conta || '',
                titular_fatura_id: consumerUnit.titular_fatura_id || '',
                titular_fornecedor_id: consumerUnit.titular_fornecedor_id || null,
                cpf_cnpj_fatura: consumerUnit.cpf_cnpj_fatura || '',
                tipo_unidade: consumerUnit.tipo_unidade || 'beneficiaria',
                // ?? e nao ||: false gravado no banco e uma decisao tomada, nao
                // ausencia de decisao -- so null/undefined significam "nao decidido".
                fatura_consumo_terceiro: consumerUnit.fatura_consumo_terceiro ?? null,
                nao_faturavel: consumerUnit.nao_faturavel || false,
                geracao_propria: consumerUnit.geracao_propria || false,
                dia_leitura: consumerUnit.dia_leitura || 1,
                modalidade: consumerUnit.modalidade || 'geracao_compartilhada',
                concessionaria: consumerUnit.concessionaria || '',
                tipo_ligacao: consumerUnit.tipo_ligacao || 'trifasico',
                franquia: consumerUnit.franquia || '',
                tarifa_concessionaria: formatCurrency4(consumerUnit.tarifa_concessionaria),
                te: formatCurrency4(consumerUnit.te),
                tusd: formatCurrency4(consumerUnit.tusd),
                fio_b: formatCurrency4(consumerUnit.fio_b),
                tarifa_minima: '', // Recalculated on render
                desconto_assinante: (() => {
                    const val = consumerUnit.desconto_assinante;
                    // Normalize decimal to percentage for display (e.g. 0.20 -> 20.00)
                    if (val && !isNaN(val) && Number(val) > 0 && Number(val) <= 1) {
                        return (Number(val) * 100).toFixed(2);
                    }
                    return val || '';
                })(),
                dia_vencimento: consumerUnit.dia_vencimento || 10,
                data_ativacao: consumerUnit.data_ativacao || '',
                cep: maskCEP(consumerUnit.address?.cep || ''),
                rua: consumerUnit.address?.rua || '',
                numero: consumerUnit.address?.numero || '',
                complemento: consumerUnit.address?.complemento || '',
                bairro: consumerUnit.address?.bairro || '',
                cidade: consumerUnit.address?.cidade || '',
                uf: consumerUnit.address?.uf || '',
                portal_credentials: semSenha(consumerUnit.portal_credentials) || { url: '', login: '' },
                data_desligamento: consumerUnit.data_desligamento || '',
                desligamento_origem: consumerUnit.desligamento_origem || '',
                acompanhar_conta_ate: consumerUnit.acompanhar_conta_ate || '',
                numero_uc_anterior: consumerUnit.numero_uc_anterior || '',
                titular_anterior_id: consumerUnit.titular_anterior_id || '',
                data_troca_titularidade: consumerUnit.data_troca_titularidade || '',
                saldo_remanescente: !!consumerUnit.saldo_remanescente,
                last_scraping_status: consumerUnit.last_scraping_status || 'pending',
                last_scraping_at: consumerUnit.last_scraping_at || null,
                last_scraping_error: consumerUnit.last_scraping_error || null,
                plano_assinatura_id: consumerUnit.plano_assinatura_id || ''
            });
        }
    }, [consumerUnit?.id, consumerUnit?.subscriber_id, consumerUnit?.supplier_id]); // Stable dependencies

    // Busca a tarifa de referencia sempre que a distribuidora ou a UF mudam.
    // Se a UC estiver sem tarifa, aplica sozinha: zero ali nao e' uma escolha,
    // e' o dado que nunca chegou -- e zerado o faturamento do assinante sai
    // so' com a iluminacao publica.
    useEffect(() => {
        let cancelado = false;

        const buscar = async () => {
            if (!formData.concessionaria) {
                setTarifaRef(null);
                return;
            }
            try {
                const ref = await buscarTarifaReferencia(formData.concessionaria, formData.uf);
                if (cancelado) return;
                setTarifaRef(ref);

                if (ref) {
                    setFormData(prev => ({
                        ...prev,
                        tarifa_concessionaria: formatCurrency4(ref.tarifa_concessionaria),
                        te: formatCurrency4(ref.te),
                        tusd: formatCurrency4(ref.tusd)
                    }));
                }
            } catch (err) {
                if (!cancelado) {
                    console.error('Falha ao buscar a tarifa de referencia:', err.message);
                    setTarifaRef(null);
                }
            }
        };

        buscar();
        return () => { cancelado = true; };
    }, [formData.concessionaria, formData.uf]);



    // Calculate Tarifa Minima automatically
    useEffect(() => {
        const tariff = parseCurrency(formData.tarifa_concessionaria);
        let multiplier = 30; // Monofasico default
        if (formData.tipo_ligacao === 'trifasico') multiplier = 100;
        else if (formData.tipo_ligacao === 'bifasico') multiplier = 50;

        const minTariff = tariff * multiplier;
        const formattedMin = minTariff.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 });

        setFormData(prev => ({
            ...prev,
            tarifa_minima: formattedMin
        }));
    }, [formData.tarifa_concessionaria, formData.tipo_ligacao]);

    const fetchSubscribers = async () => {
        const { data } = await supabase.from('subscribers').select('*').order('name');
        setSubscribers(data || []);
    };

    const fetchSuppliers = async () => {
        const { data } = await supabase.from('suppliers').select('*').order('name');
        setSuppliers(data || []);
    };

    const fetchUsinas = async () => {
        const { data } = await supabase.from('usinas').select('id, name, status, concessionaria, cnpj_cpf, portal_credentials, modalidade, potencia_kwp, geracao_estimada_kwh').order('name');
        setUsinas(data || []);
        await fetchUcsVinculadas();
        // Perfil mensal so das usinas que a lista oferece. Sem a RPC, a geracao
        // fica plana (os 12 meses iguais) e a tela segue funcionando.
        const oferecidas = (data || []).filter(u => STATUS_USINA_VINCULAVEL.includes(u.status));
        const pares = await Promise.all(oferecidas.map(async u => [u.id, await carregarGeracaoMensal(supabase, u.id)]));
        setGeracaoMensalPorUsina(Object.fromEntries(pares.filter(([, g]) => g)));
    };

    // So o que a regra de capacidade le: a franquia ocupada de cada usina.
    // Chamada de novo ao abrir a lista, porque outra pessoa pode ter vinculado
    // UCs desde que o modal abriu. Entram tambem as UCs em troca de titularidade
    // (sem usina ate concluir, com usina_destino_id): a franquia delas ja e da
    // usina de destino.
    const fetchUcsVinculadas = async () => {
        const { data } = await supabase.from('consumer_units')
            .select('id, usina_id, usina_destino_id, status, tipo_unidade, franquia, historico_consumo')
            .or('usina_id.not.is.null,usina_destino_id.not.is.null');
        setUcsVinculadas(data || []);
    };

    const openTitularCredentials = () => {
        const titular = (subscribers.find(s => s.id === formData.titular_fatura_id) || suppliers.find(s => s.id === formData.titular_fornecedor_id));
        setTempCredentials(semSenha(titular?.portal_credentials) || { url: '', login: '' });
        setTempSenha('');
        setEditingCredentialsType('titular');
        setShowCredentialsModal(true);
    };

    const openUsinaCredentials = () => {
        const usina = usinas.find(u => u.id === formData.usina_id);
        setTempCredentials(semSenha(usina?.portal_credentials) || { url: '', login: '' });
        setTempSenha('');
        setEditingCredentialsType('usina');
        setShowCredentialsModal(true);
    };

    // Sync portal_credentials with titular when subscribers or titular changes
    useEffect(() => {
        if (formData.titular_fatura_id && subscribers.length > 0) {
            const titular = (subscribers.find(s => s.id === formData.titular_fatura_id) || suppliers.find(s => s.id === formData.titular_fornecedor_id));
            if (titular && titular.portal_credentials) {
                setFormData(prev => ({
                    ...prev,
                    portal_credentials: titular.portal_credentials
                }));
            }
        }
    }, [formData.titular_fatura_id, subscribers]);

    const handleSubscriberChange = async (subscriberId) => {
        setFormData(prev => {
            const sub = subscribers.find(s => s.id === subscriberId);
            return {
                ...prev,
                subscriber_id: subscriberId,
                // Com titular da conta definido, o documento é o dele.
                cpf_cnpj_fatura: prev.titular_fatura_id ? prev.cpf_cnpj_fatura : (prev.cpf_cnpj_fatura || (sub ? sub.cpf_cnpj : ''))
            };
        });
        if (subscriberId) {
            try {
                const { data, error } = await supabase
                    .from('subscribers')
                    .select('consolidated_due_day, billing_mode')
                    .eq('id', subscriberId)
                    .single();

                if (!error && data && data.billing_mode === 'consolidada') {
                    setFormData(prev => ({
                        ...prev,
                        dia_vencimento: data.consolidated_due_day || 10
                    }));
                }
            } catch (err) {
                console.error('Erro ao buscar dados do assinante:', err);
            }
        }
    };

    // UC nova: a conta lida preenche o formulário; a equipe confere e salva.
    const aplicarContaNaUc = async (conta, arquivo = null) => {
        setContaArquivo(arquivo);
        setContaHistorico(Array.isArray(conta?.historico) && conta.historico.length ? conta.historico : null);
        const assinante =subscribers.find(s => s.id === formData.subscriber_id) || null;
        const campos = contaParaUc(conta, { assinante, concessionarias: concessionariaOptions.map(o => o.value) });
        if (campos.cep) campos.cep = maskCEP(campos.cep);
        if (campos.numero_uc) campos.numero_uc = soDigitosUc(campos.numero_uc);
        setFormData(prev => ({ ...prev, ...campos }));
        if (campos.titular_fatura_id) setTitularSearchTerm('');

        const { data: existente } = await supabase
            .from('consumer_units').select('id').eq('numero_uc', campos.numero_uc).limit(1);
        if (existente?.length) {
            showAlert(`A UC ${campos.numero_uc} já está cadastrada no sistema. Confira antes de salvar.`, 'warning');
        } else if (!campos.titular_fatura_id) {
            showAlert(`Conta lida: UC ${campos.numero_uc}. O titular da conta não é o assinante: defina o titular da fatura antes de salvar.`, 'success');
        } else {
            showAlert(`Conta lida: UC ${campos.numero_uc}. Confira os dados e salve.`, 'success');
        }
    };

    const handleSubscriberSaved = (savedSub) => {
        setSubscribers(prev => prev.map(s => s.id === savedSub.id ? { ...s, ...savedSub } : s));
    };

    const handleCepChange = (e) => {
        const masked = maskCEP(e.target.value);
        setFormData(prev => ({ ...prev, cep: masked }));
    };

    const handleCepBlur = async () => {
        const rawCep = formData.cep.replace(/\D/g, '');
        if (rawCep.length === 8) {
            setSearchingCep(true);
            try {
                const addr = await fetchAddressByCep(rawCep);
                
                // Mapear concessionária padrão por UF
                const defaultConcessionarias = {
                    'RN': 'Neoenergia Cosern',
                    'BA': 'Neoenergia Coelba',
                    'PE': 'Neoenergia Pernambuco',
                    'CE': 'Enel Ceará',
                    'RJ': 'Enel Rio',
                    'SP': 'Enel São Paulo',
                    'MG': 'Cemig',
                    'PR': 'Copel',
                    'SC': 'Celesc',
                    'MA': 'Equatorial Maranhão',
                    'PA': 'Equatorial Pará',
                    'PI': 'Equatorial Piauí',
                    'AL': 'Equatorial Alagoas'
                };
                const ufUpper = addr.uf ? addr.uf.toUpperCase() : '';
                const fallbackConcessionaria = defaultConcessionarias[ufUpper] || '';

                setFormData(prev => ({
                    ...prev,
                    rua: addr.rua || '',
                    bairro: addr.bairro || '',
                    cidade: addr.cidade || '',
                    uf: addr.uf || '',
                    concessionaria: fallbackConcessionaria || prev.concessionaria || ''
                }));

                // Fetch Offers based on IBGE
                if (addr.ibge) {
                    const offer = await fetchOfferData(addr.ibge);
                    if (offer) {
                        let discountVal = offer['Desconto Assinante'] || 0;
                        // Normalize safely: only multiply if it's clearly a decimal (e.g. 0.20)
                        // and not already a percentage (e.g. 20)
                        if (discountVal && !isNaN(discountVal) && Number(discountVal) > 0 && Number(discountVal) <= 1) {
                            discountVal = Number(discountVal) * 100;
                        }

                        setFormData(prev => ({
                            ...prev,
                            rua: addr.rua || '',
                            bairro: addr.bairro || '',
                            cidade: addr.cidade || '',
                            uf: addr.uf || '',
                            concessionaria: offer.Concessionaria || fallbackConcessionaria || prev.concessionaria,
                            tarifa_concessionaria: offer['Tarifa Concessionaria'] ? formatCurrency4(offer['Tarifa Concessionaria']) : prev.tarifa_concessionaria,
                            te: offer['TE'] ? formatCurrency4(offer['TE']) : prev.te,
                            tusd: offer['TUSD'] ? formatCurrency4(offer['TUSD']) : prev.tusd,
                            fio_b: offer['Fio B'] ? formatCurrency4(offer['Fio B']) : prev.fio_b,
                            desconto_assinante: discountVal.toFixed(2)
                        }));
                    }
                }

            } catch (error) {
                console.error('Erro CEP', error);
                showAlert('Erro ao buscar CEP/Ofertas: ' + (error.message || 'Não encontrado'), 'error');
            } finally {
                setSearchingCep(false);
            }
        }
    };

    const handleUpdateStatus = async (newStatus, statusLabel) => {
        let activationDate = formData.data_ativacao;
        if (newStatus === 'ativo' && !formData.data_ativacao) {
            activationDate = new Date().toISOString().split('T')[0];
        }
        setFormData(prev => ({
            ...prev,
            status: newStatus,
            data_ativacao: activationDate
        }));

        if (consumerUnit?.id) {
            try {
                const { error } = await supabase
                    .from('consumer_units')
                    .update({
                        status: newStatus,
                        data_ativacao: activationDate || null
                    })
                    .eq('id', consumerUnit.id);
                if (error) throw error;

                await addHistory(
                    'uc',
                    consumerUnit.id,
                    `Status alterado diretamente no modal para: ${statusLabel}`,
                    { status: newStatus, data_ativacao: activationDate || null }
                );
                showAlert(`Status da UC alterado para "${statusLabel}" com sucesso!`, 'success');
            } catch (err) {
                console.error('Error updating status immediately:', err);
                showAlert('Erro ao atualizar status: ' + err.message, 'error');
            }
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();

        // Mesma regra de fn_consumer_units_plano_obrigatorio (20261010a).
        const STATUS_EXIGE_PLANO = ['ativo', 'em_atraso', 'em_transf_titularidade'];
        if (!formData.plano_assinatura_id
            && formData.tipo_unidade !== 'geradora'
            && STATUS_EXIGE_PLANO.includes(formData.status)) {
            showAlert('Escolha o plano de assinatura da UC antes de colocá-la em operação.', 'error');
            return;
        }

        setLoading(true);

        try {
            const payload = {
                subscriber_id: formData.subscriber_id || null,
                supplier_id: formData.supplier_id || null,
                usina_id: formData.usina_id || null,
                status: formData.status,
                numero_uc: soDigitosUc(formData.numero_uc),
                titular_conta: formData.titular_conta,
                titular_fatura_id: formData.titular_fatura_id || null,
                  titular_fornecedor_id: formData.titular_fornecedor_id || null,
                cpf_cnpj_fatura: formData.cpf_cnpj_fatura,
                tipo_unidade: formData.tipo_unidade,
                // O CHECK no banco só aceita true em unidade geradora; trocar o
                // tipo para beneficiária sem zerar aqui derrubaria o save.
                fatura_consumo_terceiro: formData.tipo_unidade === 'geradora'
                    ? formData.fatura_consumo_terceiro === true
                    : false,
                nao_faturavel: !!formData.nao_faturavel,
                geracao_propria: formData.tipo_unidade !== 'geradora' && !!formData.geracao_propria,
                dia_leitura: Number(formData.dia_leitura),
                // `modalidade` NAO vai mais no payload. Quem decide ACR ou GC e a
                // usina, e o gatilho tr_uc_modalidade_titularidade deriva no banco.
                // Este campo nunca teve <select> na tela -- a constante
                // modalidadeOptions foi declarada e jamais renderizada --, entao
                // toda UC nascia 'geracao_compartilhada' e cada salvamento
                // reescrevia o padrao por cima. Em 02/09/2026, 9 das 21 UCs
                // vinculadas discordavam da modalidade da propria usina.
                concessionaria: formData.concessionaria,
                tipo_ligacao: formData.tipo_ligacao,
                franquia: Number(formData.franquia),
                tarifa_concessionaria: parseCurrency(formData.tarifa_concessionaria),
                te: parseCurrency(formData.te),
                tusd: parseCurrency(formData.tusd),
                fio_b: parseCurrency(formData.fio_b),
                plano_assinatura_id: formData.plano_assinatura_id || null,
                // Com plano, vale o desconto do PLANO: e o que "Desconto Herdado"
                // mostra, e o que a adesao publica e o mover-UCs ja gravam. O campo
                // vem do municipio (busca por CEP) e gravava 20 com plano de 15
                // (MULTI TV, 19/11/2026). Ver lib/ucDesconto.js.
                desconto_assinante: descontoParaGravar(formData, planos),
                dia_vencimento: Number(formData.dia_vencimento),
                data_ativacao: formData.data_ativacao || null,
                address: {
                    cep: formData.cep.replace(/\D/g, ''),
                    rua: formData.rua,
                    numero: formData.numero,
                    complemento: formData.complemento,
                    bairro: formData.bairro,
                    cidade: formData.cidade,
                    uf: formData.uf
                },
                // portal_credentials move to subscriber
                saldo_remanescente: formData.saldo_remanescente,
                data_desligamento: formData.data_desligamento || null,
                desligamento_origem: formData.desligamento_origem || null,
                acompanhar_conta_ate: formData.acompanhar_conta_ate || null,
                numero_uc_anterior: formData.numero_uc_anterior || null,
                titular_anterior_id: formData.titular_anterior_id || null,
                data_troca_titularidade: formData.data_troca_titularidade || null
            };

            if (!payload.subscriber_id && !payload.supplier_id) throw new Error('Assinante ou Fornecedor é obrigatório.');
            // Sem assinante não há a quem cobrar: o flag ligaria o faturamento e
            // a conta ficaria sem destinatário, saindo das despesas da usina sem
            // entrar em lugar nenhum.
            // A partir do cancelamento automatico da fatura de UG, este campo decide
            // sozinho se alguem sera cobrado. Deixar em branco nao pode significar
            // "nao cobrar" por inercia -- a escolha tem de ser explicita.
            if (formData.tipo_unidade === 'geradora'
                && formData.fatura_consumo_terceiro !== true
                && formData.fatura_consumo_terceiro !== false) {
                throw new Error('Em unidade geradora, informe se ela fatura consumo de terceiro (Sim ou Nao).');
            }
            if (payload.fatura_consumo_terceiro && !payload.subscriber_id) {
                throw new Error('Para faturar consumo de terceiro é preciso vincular o assinante que será cobrado.');
            }

            // Autoconsumo remoto: a UC só entra na usina com o titular da conta
            // igual ao da UG. Se ainda não é, o cadastro nasce SEM usina e a
            // troca de titularidade é iniciada logo depois de salvar; a UC só é
            // vinculada quando a TT conclui (fn_concluir_tt).
            let usinaParaTT = null;
            if (payload.usina_id && payload.tipo_unidade !== 'geradora' && !consumerUnit?.usina_id) {
                const usinaAlvo = usinas.find(u => u.id === payload.usina_id);
                if (usinaAlvo?.modalidade === 'auto_consumo_remoto') {
                    const { data: ug } = await supabase
                        .from('consumer_units')
                        .select('numero_uc, titular_fatura_id')
                        .eq('usina_id', payload.usina_id).eq('tipo_unidade', 'geradora')
                        .limit(1).maybeSingle();
                    const soDigitos = (v) => (v || '').replace(/\D/g, '');
                    const docDe = (id) => soDigitos(subscribers.find(sub => sub.id === id)?.cpf_cnpj);
                    const docUC = docDe(payload.titular_fatura_id);
                    const docUG = docDe(ug?.titular_fatura_id);
                    const mesmoTitular = ug?.titular_fatura_id && payload.titular_fatura_id
                        && (ug.titular_fatura_id === payload.titular_fatura_id || (docUC && docUC === docUG));
                    if (ug?.titular_fatura_id && !mesmoTitular) {
                        if (!payload.titular_fatura_id) {
                            throw new Error('Informe o titular da conta de energia da UC (o cedente da troca de titularidade).');
                        }
                        if (!payload.plano_assinatura_id) {
                            throw new Error('Escolha o plano de assinatura da UC: durante a troca de titularidade ela fica "Em Transf. de Titularidade", que exige plano.');
                        }
                        // Já há TT aberta nesta UC (ex.: bloqueada por débito): não abre outra,
                        // o banco permite uma só. A UC segue sem usina até a TT concluir.
                        const { data: ttAberta } = consumerUnit?.id ? await supabase
                            .from('uc_transferencias_titularidade').select('status')
                            .eq('uc_id', consumerUnit.id)
                            .not('status', 'in', '(concluida,recusada,cancelada)')
                            .limit(1) : { data: null };
                        const { data: emAtraso } = ttAberta?.length ? { data: null } : await supabase
                            .rpc('fn_tt_contas_em_atraso', { p_uc_id: consumerUnit?.id || null, p_usina_id: payload.usina_id });
                        if (emAtraso?.length) {
                            const mm = (d) => (d ? `${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : '—');
                            const linhas = emAtraso.slice(0, 6).map(c => `UC ${c.uc_numero} (${c.titular || 's/ titular'}) ${mm(c.mes_referencia)} ${c.status}`).join('; ');
                            await showAlert(`A troca de titularidade não foi iniciada: há ${emAtraso.length} conta(s) de energia em atraso no CRM para o titular da UG, a usina ou a UC. A concessionária barraria a TT por débito. Contas: ${linhas}${emAtraso.length > 6 ? '…' : ''}. Regularize e inicie pelo painel "Troca de titularidade". Os demais dados serão salvos sem usina.`, 'warning');
                            payload.usina_id = null;
                        } else if (ttAberta?.length) {
                            await showAlert(`Esta UC já tem uma troca de titularidade em andamento (${String(ttAberta[0].status).replace(/_/g, ' ')}). A usina será vinculada quando ela concluir. Acompanhe ou destrave pelo painel "Troca de titularidade". Os demais dados serão salvos.`, 'info');
                            payload.usina_id = null;
                        } else {
                            const nomeUC = subscribers.find(sub => sub.id === payload.titular_fatura_id)?.name || 'titular da UC';
                            const nomeUG = subscribers.find(sub => sub.id === ug.titular_fatura_id)?.name || 'titular da UG';
                            const ok = await showConfirm(
                                `A conta de energia desta UC está em ${nomeUC} e a UG ${ug.numero_uc} da usina ${usinaAlvo.name} está em ${nomeUG}. Em autoconsumo remoto a UC só pode ser vinculada depois da troca de titularidade. Salvar a UC e iniciar a troca agora?`,
                                'Troca de titularidade necessária',
                                'Salvar e iniciar TT',
                                'Voltar'
                            );
                            if (!ok) { setLoading(false); return; }
                            usinaParaTT = payload.usina_id;
                            payload.usina_id = null;
                        }
                    }
                }
            }

            let result;
            if (consumerUnit?.id) {
                result = await supabase.from('consumer_units').update(payload).eq('id', consumerUnit.id).select().single();
            } else {
                result = await supabase.from('consumer_units').insert(payload).select().single();
            }

            if (result.error) throw result.error;

            if (usinaParaTT) {
                const { error: ttError } = await supabase.rpc('fn_iniciar_tt', { p_uc_id: result.data.id, p_usina_id: usinaParaTT });
                if (ttError) {
                    showAlert(`UC salva, mas a troca de titularidade não foi iniciada: ${ttError.message}. Inicie pelo painel "Troca de titularidade" da UC.`, 'warning');
                } else {
                    showAlert('UC salva e troca de titularidade iniciada. A UC será vinculada à usina quando a TT concluir.', 'success');
                    // O RPC mudou a UC (status, usina_destino_id): devolve a linha atual.
                    const { data: atual } = await supabase.from('consumer_units').select('*').eq('id', result.data.id).maybeSingle();
                    if (atual) result.data = atual;
                }
            }

            // Histórico de consumo da conta lida -> perfil de 12 meses da UC,
            // mediana e base do Start (congelada no banco). A UC já está salva:
            // falha aqui só avisa. Banco sem a RPC ainda (migração do Plano do
            // Originador pendente) fica só no console.
            if (!consumerUnit?.id && contaHistorico?.length) {
                const gravado = await gravarHistoricoConsumo(supabase, result.data.id, contaHistorico, 'cadastro');
                if (!gravado.ok) {
                    console.warn('UC salva sem histórico de consumo:', gravado.error);
                    if (!gravado.semBanco) {
                        showAlert(`UC salva, mas o histórico de consumo da conta não foi gravado: ${gravado.error?.message || 'erro desconhecido'}. Importe pela aba Faturas e Contas de Energia.`, 'warning');
                    }
                }
            }

            // A conta lida no upload fica anexada ao assinante, como "conta de
            // energia" desta UC. O que o upload lê no navegador era descartado, e
            // a conta é o que prova dia de leitura, titular e ligação depois. A
            // UC já está salva: falha aqui avisa, e não desfaz o cadastro.
            if (!consumerUnit?.id && contaArquivo) {
                if (!result.data.subscriber_id) {
                    showAlert('UC salva. A conta lida não foi anexada: só UC de assinante guarda a conta de energia.', 'warning');
                } else if (!ehPapelAdmin(profile?.role)) {
                    showAlert('UC salva. A conta lida não foi anexada: só administradores anexam documentos.', 'warning');
                } else {
                    try {
                        await anexarDocumentoAssinante(supabase, {
                            subscriberId: result.data.subscriber_id,
                            tipo: 'conta_energia',
                            consumerUnitId: result.data.id,
                            file: contaArquivo,
                        });
                    } catch (e) {
                        showAlert(`UC salva, mas a conta lida não foi anexada: ${e.message}. Anexe pela aba Documentos do assinante.`, 'warning');
                    }
                }
            }

            onSave(result.data);
            onClose();
        } catch (error) {
            showAlert('Erro ao salvar UC: ' + error.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async () => {
        const confirm = await showConfirm('Tem certeza que deseja excluir esta Unidade Consumidora?');
        if (!confirm) return;
        setLoading(true);
        try {
            const { error } = await supabase.from('consumer_units').delete().eq('id', consumerUnit.id);
            if (error) throw error;
            if (onDelete) onDelete(consumerUnit.id);
            onClose();
        } catch (error) {
            showAlert('Erro ao excluir: ' + error.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const handleIssueZeroInvoice = () => {
        setZeroInvoiceMonth(`${String(new Date().getMonth() + 1).padStart(2, '0')}/${new Date().getFullYear()}`);
        setShowZeroInvoiceModal(true);
    };

    const handleConfirmZeroInvoice = async () => {
        const datePattern = /^(\d{2})\/(\d{4})$/;
        const match = zeroInvoiceMonth.trim().match(datePattern);
        
        if (!match) {
            showAlert('Formato inválido. Use MM/AAAA.', 'error');
            return;
        }

        const m = match[1];
        const y = match[2];

        const confirm = await showConfirm(
            `Confirmar emissão de fatura zerada para o mês ${m}/${y}?`, 
            'Emitir Fatura Zerada',
            'Sim, Emitir',
            'Cancelar'
        );
        if (!confirm) return;

        setShowZeroInvoiceModal(false);
        setLoading(true);
        try {
            const mesReferencia = `${y}-${m}-01`;
            
            // Calculate a normal due date
            const dueDay = formData.dia_vencimento || 10; 
            let vDate = new Date(Number(y), Number(m), dueDay);
            const vencimento = vDate.toISOString().split('T')[0];

            const payload = {
                uc_id: consumerUnit.id,
                mes_referencia: mesReferencia,
                vencimento: vencimento,
                consumo_kwh: 0,
                consumo_reais: 0,
                iluminacao_publica: 0,
                outros_lancamentos: 0,
                economia_reais: 0,
                consumo_compensado: 0,
                tarifa_minima: 0,
                data_leitura: null,
                linha_digitavel: null,
                pix_string: null,
                valor_a_pagar: 0,
                valor_concessionaria: 0,
                status: 'sem_faturamento',
                energy_bill_status: 'pago',
                reading_status: 'success',
                reading_checked_at: new Date().toISOString()
            };

            const { error } = await supabase.from('invoices').upsert(payload, { onConflict: 'uc_id,mes_referencia' });
            if (error) throw error;

            showAlert('Fatura zerada criada com sucesso!', 'success');
            setShowInvoicesModal(true); // Open the invoices modal to show it
        } catch (err) {
            console.error(err);
            showAlert('Erro ao criar fatura zerada: ' + err.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    // Helper to format month name capitalized
    const formatMonth = (dateStr) => {
        if (!dateStr) return '-';
        const [year, month] = dateStr.split('-');
        if (!year || !month) return dateStr;
        const date = new Date(year, parseInt(month) - 1, 1);
        const formatted = date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
        return formatted.charAt(0).toUpperCase() + formatted.slice(1);
    };

    // Helper for commercial status badge
    const getStatusBadge = (status) => {
        const map = {
            'sem_faturamento': { color: '#1e40af', bg: '#eff6ff', label: 'Sem Faturamento', icon: FileText },
            'pago': { color: '#166534', bg: '#dcfce7', label: 'Pago', icon: CheckCircle },
            'a_vencer': { color: '#854d0e', bg: '#fef9c3', label: 'A Vencer', icon: Clock },
            'atrasado': { color: '#991b1b', bg: '#fee2e2', label: 'Atrasado', icon: AlertCircle },
            'em_transf_titularidade': { color: '#5b21b6', bg: '#f5f3ff', label: 'Em Transf. de Titularidade', icon: Clock },
            'desconectado': { color: '#be123c', bg: '#fff1f2', label: 'Desconectado', icon: X },
            'desligado_por_tt': { color: '#5b21b6', bg: '#f5f3ff', label: 'Desligado por TT', icon: X },
            'ag_emissao_boleto': { color: '#1e40af', bg: '#eff6ff', label: 'Sem Faturamento', icon: FileText },
            'cancelado': { color: '#475569', bg: '#f1f5f9', label: 'Cancelado', icon: X },
        };
        const s = map[status] || map['a_vencer'];
        const Icon = s.icon;
        return (
            <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.3rem',
                padding: '0.2rem 0.6rem',
                background: s.bg,
                color: s.color,
                borderRadius: '99px',
                fontSize: '0.75rem',
                fontWeight: 600
            }}>
                <Icon size={12} /> {s.label}
            </span>
        );
    };

    // Helper for concessionaire status badge
    const getEnergyStatusBadge = (status, isPastDue) => {
        const statusMap = {
            'pago': { color: '#166534', bg: '#dcfce7', label: 'Pago', icon: CheckCircle },
            'pendente': isPastDue 
                ? { color: '#dc2626', bg: '#fee2e2', label: 'Atrasado', icon: AlertCircle }
                : { color: '#2563eb', bg: '#eff6ff', label: 'A Vencer', icon: Clock },
            'erro': { color: '#991b1b', bg: '#fef2f2', label: 'Indisponível', icon: AlertCircle },
            'parcelada': { color: '#ca8a04', bg: '#fef9c3', label: 'Parcelado', icon: Info },
            'contestada': { color: '#7c3aed', bg: '#f3e8ff', label: 'Contestado', icon: Ban },
            'inconsistente_pago': { ...ENERGY_PAID_DIVERGENT.inconsistente_pago, icon: CheckCircle },
            'contestada_pago': { ...ENERGY_PAID_DIVERGENT.contestada_pago, icon: CheckCircle }
        };
        const s = statusMap[status] || statusMap['pendente'];
        const Icon = s.icon;
        return (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.2rem 0.6rem', background: s.bg, color: s.color, borderRadius: '99px', fontSize: '0.75rem', width: 'fit-content', fontWeight: 600 }}>
                <Icon size={12} /> {s.label}
            </span>
        );
    };

    const getEnergyStatus = (inv) => {
        const ebStatus = inv.energy_bill_status || 'pendente';
        if (ebStatus === 'pago') return 'pago';
        if (ebStatus === 'erro') return 'erro';
        if (ebStatus === 'parcelada') return 'parcelada';
        if (ebStatus === 'contestada') return 'contestada';
        if (ebStatus === 'inconsistente_pago' || ebStatus === 'contestada_pago') return ebStatus;
        const today = new Date().toISOString().split('T')[0];
        const dueDate = inv.vencimento_concessionaria || inv.vencimento;
        const isPastDue = dueDate && dueDate < today;
        return isPastDue ? 'atrasado' : 'a_vencer';
    };

    // Filtered lists for the new parallel view
    const filteredInvoicesCommercial = invoices.filter(inv => {
        // 1. Year Filter
        if (yearFilter !== 'all' && inv.mes_referencia) {
            const year = inv.mes_referencia.split('-')[0];
            if (year !== yearFilter) return false;
        }
        // 2. Status Filter
        if (statusFilter !== 'all') {
            const normalizedStatus = inv.status === 'ag_emissao_boleto' ? 'sem_faturamento' : inv.status;
            if (normalizedStatus !== statusFilter) return false;
        }
        return true;
    });

    const filteredInvoicesConcessionaire = invoices.filter(inv => {
        // 1. Year Filter
        if (yearFilter !== 'all' && inv.mes_referencia) {
            const year = inv.mes_referencia.split('-')[0];
            if (year !== yearFilter) return false;
        }
        // 2. Status Filter
        if (statusFilter !== 'all') {
            const energyStatus = getEnergyStatus(inv);
            if (!energyStatusMatchesFilter(energyStatus, statusFilter)) return false;
        }
        return true;
    });

    // Extract dynamic years represented in invoices + current years
    const dynamicYears = Array.from(new Set([
        new Date().getFullYear().toString(),
        (new Date().getFullYear() - 1).toString(),
        (new Date().getFullYear() - 2).toString(),
        ...invoices.map(inv => inv.mes_referencia ? inv.mes_referencia.split('-')[0] : null).filter(Boolean)
    ])).sort((a, b) => Number(b) - Number(a));

    // Mediana do consumo da UC (mesma fonte do bloco Historico de Consumo):
    // a coluna gravada pelo banco, ou a mediana do perfil se ela ainda nao existe.
    useEffect(() => {
        let vivo = true;
        setConsumoMedianoUc(null);
        if (!consumerUnit?.id) return undefined;
        (async () => {
            const { data } = await supabase.from('consumer_units')
                .select('historico_consumo, consumo_mediano_kwh').eq('id', consumerUnit.id).maybeSingle();
            if (!vivo || !data) return;
            const m = data.consumo_mediano_kwh ?? medianaDoPerfil(data.historico_consumo);
            setConsumoMedianoUc(m !== null && m !== undefined && Number(m) > 0 ? Number(m) : null);
        })();
        return () => { vivo = false; };
    }, [consumerUnit?.id, invoices.length]);

    // Find subscriber name for header
    const subscriberName = subscribers.find(s => s.id === formData.subscriber_id)?.name || '';

    const currentStatusMeta = getUcStatusMeta(formData.status);
    const historicoSaldo = useSaldoUc(consumerUnit?.id, invoices.length);

    // Usinas oferecidas no vinculo: so Em Conexao e Gerando, com a energia
    // disponivel, da que melhor encaixa a franquia desta UC para a menos adequada.
    const termoUsina = usinaSearchTerm.toLowerCase().trim();
    const opcoesUsina = usinasParaVincular({
        usinas, ucs: ucsVinculadas, franquia: formData.franquia, ucAtualId: consumerUnit?.id,
        geracaoMensal: geracaoMensalPorUsina,
    }).filter(u => !termoUsina || (
        u.name?.toLowerCase().includes(termoUsina) ||
        u.cnpj_cpf?.toLowerCase().includes(termoUsina) ||
        u.concessionaria?.toLowerCase().includes(termoUsina)
    ));
    // O cabecalho mostrava assinante e titular em sequencia, e quando sao a
    // mesma pessoa o nome saia duas vezes.
    const nomeAssinante = subscriberName || 'Sem assinante';
    const subtituloUc = [nomeAssinante, semAcento(subscriberName) === semAcento(formData.titular_conta) ? '' : formData.titular_conta]
        .filter(Boolean).join(' · ');

    return (
        <div style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)',
            display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000
        }}>
            <div className="uc-modal__panel" role="dialog" aria-modal="true" aria-labelledby="uc-modal-titulo">
                {/* Modal Header */}
                <div className="uc-modal__header">
                    <div className="uc-modal__heading">
                        <h3 id="uc-modal-titulo" className="uc-modal__title">
                            {consumerUnit?.id ? `UC ${formatarNumeroUc(formData.numero_uc)}` : 'Nova Unidade Consumidora'}
                        </h3>
                        {consumerUnit?.id && subtituloUc && (
                            <p className="uc-modal__subtitle" title={`${formData.numero_uc} - ${nomeAssinante} - ${formData.titular_conta}`}>
                                {subtituloUc}
                            </p>
                        )}
                    </div>
                    {consumerUnit?.id && (
                        <span
                            className="uc-modal__badge"
                            style={{ background: currentStatusMeta.bg, color: currentStatusMeta.color, borderColor: currentStatusMeta.border }}
                        >
                            <span className="uc-modal__badge-dot" style={{ backgroundColor: currentStatusMeta.dot }} />
                            {currentStatusMeta.label}
                        </span>
                    )}
                    {consumerUnit?.id && <SeloSaldoUc historico={historicoSaldo} />}
                    <div className="uc-modal__actions">
                        {consumerUnit?.id && ehPapelInterno(profile?.role) && (
                            <button
                                type="button"
                                onClick={() => setAcionarDistribuidora(true)}
                                className="uc-modal__btn-secondary"
                                title="O agente da central fala com a distribuidora pelo WhatsApp e registra o protocolo"
                            >
                                <PhoneCall size={16} /> Acionar distribuidora
                            </button>
                        )}
                        {consumerUnit?.id && (
                            <button
                                type="button"
                                onClick={() => setShowHistory(true)}
                                className="uc-modal__btn-secondary"
                            >
                                <History size={16} /> Histórico
                            </button>
                        )}
                        <button type="button" onClick={onClose} className="uc-modal__close" aria-label="Fechar">
                            <X size={22} />
                        </button>
                    </div>
                </div>
                <div className="uc-modal__scroll">
                    <div className="uc-modal__tabbar">
                    <div className="uc-modal__tabs" role="tablist" aria-label="Seções da unidade consumidora">
                        {[
                        { id: 'geral', label: 'Geral', icon: User },
                        { id: 'tecnico', label: 'Técnico', icon: Zap },
                        { id: 'faturas_contas', label: 'Faturas e Contas de Energia', icon: FileText },
                        { id: 'financeiro', label: 'Financeiro', icon: CreditCard },
                        { id: 'comunicados', label: 'Comunicados', icon: MessageSquare },
                        { id: 'contrato', label: 'Contrato', icon: FileSignature }
                    ]
                        
                            // "Faturas e Contas de Energia" cria fatura, sobe conta
                            // da concessionaria, gera fatura zerada e edita fatura --
                            // escrita em `invoices`, que desde a migracao 20260922h
                            // so o papel interno grava. A tela Unidades Consumidoras
                            // esta no menu do embaixador e do fornecedor, e sem este
                            // filtro os botoes apareceriam para quem leva 42501.
                            .filter(tab => tab.id !== 'faturas_contas' || ehPapelInterno(profile?.role))
                            .map(tab => {
                            const isActive = activeTab === tab.id;
                            const Icon = tab.icon;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={isActive}
                                    className="uc-modal__tab"
                                    onClick={() => setActiveTab(tab.id)}
                                >
                                    <Icon size={18} />
                                    {tab.label}
                                </button>
                            );
                        })}
                    </div>
                    </div>

                    {/* Faixa de status: a troca grava na hora (handleUpdateStatus, PR #64) */}
                    <div className="uc-modal__status">
                        <span className="uc-modal__status-label">Status da UC</span>
                        <div className="uc-modal__status-list" role="group" aria-label="Alterar status da unidade consumidora">
                            {statusOptions.map(opt => {
                                const isSelected = formData.status === opt.value;
                                const meta = getUcStatusMeta(opt.value);
                                return (
                                    <button
                                        key={opt.value}
                                        type="button"
                                        aria-pressed={isSelected}
                                        className="uc-modal__status-pill"
                                        onClick={() => handleUpdateStatus(opt.value, opt.label)}
                                        style={{
                                            '--pill-border': meta.border,
                                            '--pill-bg': meta.bg,
                                            '--pill-color': meta.color,
                                            '--pill-dot': meta.dot
                                        }}
                                    >
                                        <span className="uc-modal__status-dot" />
                                        {opt.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="uc-modal__body">
                        <form className="uc-modal__form" onSubmit={handleSubmit}>
                            {/* Tab Content: Geral */}
                            {activeTab === 'geral' && (
                                <div className="uc-modal__tabpanel" role="tabpanel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                                    {!consumerUnit?.id && <PreencherUcPelaConta onLeitura={aplicarContaNaUc} />}
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', alignItems: 'start' }}>
                                        <div className="uc-modal__card">
                                            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <Zap size={18} color="var(--color-blue)" /> Identificação da UC
                                            </h4>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Número da UC <span style={{ color: '#ef4444' }}>*</span></label>
                                                    <div style={{ position: 'relative' }}>
                                                        <input
                                                            required
                                                            readOnly={isUcNumberLocked}
                                                            value={formatarNumeroUc(formData.numero_uc)}
                                                            // Mostra pontuado, guarda só dígitos (lib/numeroUc).
                                                            onChange={e => setFormData({ ...formData, numero_uc: soDigitosUc(e.target.value) })}
                                                            inputMode="numeric"
                                                            placeholder="Ex: 7204400277"
                                                            style={{ 
                                                                width: '100%', 
                                                                padding: '0.7rem 2.5rem 0.7rem 0.7rem', 
                                                                border: '1px solid #e2e8f0', 
                                                                borderRadius: '8px', 
                                                                outline: 'none',
                                                                background: isUcNumberLocked ? '#f1f5f9' : 'white',
                                                                color: isUcNumberLocked ? '#64748b' : '#0f172a',
                                                                cursor: isUcNumberLocked ? 'not-allowed' : 'text'
                                                            }}
                                                        />
                                                        <button
                                                            type="button"
                                                            onClick={() => setIsUcNumberLocked(!isUcNumberLocked)}
                                                            style={{
                                                                position: 'absolute',
                                                                right: '0.5rem',
                                                                top: '50%',
                                                                transform: 'translateY(-50%)',
                                                                background: 'none',
                                                                border: 'none',
                                                                cursor: 'pointer',
                                                                padding: '0.4rem',
                                                                color: isUcNumberLocked ? '#ef4444' : '#22c55e',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'center',
                                                                borderRadius: '4px',
                                                                transition: 'all 0.2s'
                                                            }}
                                                            title={isUcNumberLocked ? "Desbloquear campo para editar" : "Bloquear campo contra alterações"}
                                                        >
                                                            {isUcNumberLocked ? <Lock size={16} /> : <Unlock size={16} />}
                                                        </button>
                                                    </div>
                                                </div>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Identificação na Fatura</label>
                                                    <input
                                                        required
                                                        value={formData.titular_conta}
                                                        onChange={e => setFormData({ ...formData, titular_conta: e.target.value })}
                                                        placeholder="Nome como aparece na conta"
                                                        style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                                    />
                                                </div>
                                                <div style={{ gridColumn: '1 / -1' }}>
                                                    <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Plano de Serviço *</label>
                                                    <select
                                                        value={formData.plano_assinatura_id}
                                                        onChange={e => {
                                                            const planoId = e.target.value;
                                                            const doPlano = descontoDoPlanoParaCampo(planoId, planos);
                                                            setFormData(prev => ({
                                                                ...prev,
                                                                plano_assinatura_id: planoId,
                                                                ...(doPlano !== null ? { desconto_assinante: doPlano } : {})
                                                            }));
                                                        }}
                                                        style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                                    >
                                                        <option value="">Selecione o plano de assinatura (obrigatório para a UC em operação)</option>
                                                        {/* Só versão ativa; o plano atual da UC aparece mesmo se for versão antiga. */}
                                                        {planos
                                                            .filter(p => p.status === 'ativo' || p.id === formData.plano_assinatura_id)
                                                            .map(p => (
                                                                <option key={p.id} value={p.id}>
                                                                    {p.nome}{p.status === 'somente_contratos' ? ' (versão antiga — somente contratos)' : ''}
                                                                </option>
                                                            ))}
                                                    </select>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="uc-modal__card">
                                            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <Link size={18} color="var(--color-blue)" /> Vínculos
                                            </h4>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                                <div style={{ position: 'relative' }}>
                                                    <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Assinante ou Fornecedor Vinculado</label>
                                                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                                        <div style={{ position: 'relative', flex: 1 }}>
                                                            <input
                                                                type="text"
                                                                value={subscriberSearchTerm}
                                                                onFocus={() => setShowSubscriberDropdown(true)}
                                                                onBlur={() => setTimeout(() => setShowSubscriberDropdown(false), 250)}
                                                                onChange={e => {
                                                                    setSubscriberSearchTerm(e.target.value);
                                                                    setShowSubscriberDropdown(true);
                                                                }}
                                                                placeholder={
                                                                    formData.subscriber_id 
                                                                        ? subscribers.find(s => s.id === formData.subscriber_id)?.name || "Buscar para trocar..." 
                                                                        : formData.supplier_id
                                                                            ? suppliers.find(s => s.id === formData.supplier_id)?.name || "Buscar para trocar..."
                                                                            : "Buscar assinante ou fornecedor por nome, CPF/CNPJ..."
                                                                }
                                                                style={{ 
                                                                    width: '100%', 
                                                                    padding: '0.7rem 2.5rem 0.7rem 0.7rem', 
                                                                    border: '1px solid #e2e8f0', 
                                                                    borderRadius: '8px', 
                                                                    outline: 'none',
                                                                    fontSize: '0.9rem',
                                                                    transition: 'border-color 0.2s',
                                                                    borderColor: showSubscriberDropdown ? 'var(--color-blue)' : '#e2e8f0'
                                                                }}
                                                            />
                                                            <div style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#64748b', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                                                                <FileSearch size={18} />
                                                            </div>
                                                        </div>
                                                        {(formData.subscriber_id || formData.supplier_id) && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setFormData(prev => ({ ...prev, subscriber_id: '', supplier_id: '' }));
                                                                    setSubscriberSearchTerm('');
                                                                }}
                                                                style={{
                                                                    padding: '0.7rem 1rem',
                                                                    background: '#ef4444',
                                                                    color: 'white',
                                                                    border: 'none',
                                                                    borderRadius: '8px',
                                                                    cursor: 'pointer',
                                                                    fontSize: '0.85rem',
                                                                    fontWeight: 500,
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: '0.25rem',
                                                                    boxShadow: '0 2px 4px rgba(239, 68, 68, 0.2)'
                                                                }}
                                                            >
                                                                Desvincular
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Dropdown de Resultados da Busca */}
                                                    {showSubscriberDropdown && (
                                                        <div style={{
                                                            position: 'absolute',
                                                            top: '100%',
                                                            left: 0,
                                                            right: 0,
                                                            background: 'white',
                                                            border: '1px solid #e2e8f0',
                                                            borderRadius: '8px',
                                                            boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
                                                            maxHeight: '200px',
                                                            overflowY: 'auto',
                                                            zIndex: 100,
                                                            marginTop: '4px'
                                                        }}>
                                                            {[
                                                                ...subscribers.map(s => ({ ...s, type: 'subscriber' })),
                                                                ...suppliers.map(s => ({ ...s, type: 'supplier', cpf_cnpj: s.cnpj }))
                                                            ]
                                                                .filter(item => {
                                                                    const term = subscriberSearchTerm.toLowerCase().trim();
                                                                    if (!term) return true;
                                                                    return (
                                                                        item.name?.toLowerCase().includes(term) ||
                                                                        item.cpf_cnpj?.toLowerCase().includes(term) ||
                                                                        item.email?.toLowerCase().includes(term) ||
                                                                        item.phone?.toLowerCase().includes(term)
                                                                    );
                                                                })
                                                                .map(item => (
                                                                    <div
                                                                        key={`${item.type}-${item.id}`}
                                                                        onMouseDown={() => {
                                                                            if (item.type === 'subscriber') {
                                                                                handleSubscriberChange(item.id);
                                                                                setFormData(prev => ({ ...prev, supplier_id: '' }));
                                                                            } else {
                                                                                setFormData(prev => ({ 
                                                                                    ...prev, 
                                                                                    supplier_id: item.id, 
                                                                                    subscriber_id: ''
                                                                                }));
                                                                            }
                                                                            setSubscriberSearchTerm('');
                                                                            setShowSubscriberDropdown(false);
                                                                        }}
                                                                        style={{
                                                                            padding: '0.75rem 1rem',
                                                                            cursor: 'pointer',
                                                                            borderBottom: '1px solid #f1f5f9',
                                                                            transition: 'background 0.15s'
                                                                        }}
                                                                        onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
                                                                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                                                                    >
                                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                                            <div style={{ fontWeight: 600, color: '#1e293b', fontSize: '0.875rem' }}>{item.name}</div>
                                                                            <span style={{
                                                                                fontSize: '0.65rem',
                                                                                fontWeight: 700,
                                                                                padding: '0.1rem 0.4rem',
                                                                                borderRadius: '4px',
                                                                                background: item.type === 'subscriber' ? '#eff6ff' : '#fef3c7',
                                                                                color: item.type === 'subscriber' ? '#1d4ed8' : '#b45309'
                                                                            }}>
                                                                                {item.type === 'subscriber' ? 'Assinante' : 'Fornecedor'}
                                                                            </span>
                                                                        </div>
                                                                        <div style={{ display: 'flex', gap: '1rem', color: '#64748b', fontSize: '0.75rem', marginTop: '0.2rem' }}>
                                                                            <span>CPF/CNPJ: {item.cpf_cnpj}</span>
                                                                            {item.email && <span>E-mail: {item.email}</span>}
                                                                        </div>
                                                                    </div>
                                                                ))
                                                            }
                                                            {[
                                                                ...subscribers.map(s => ({ ...s, type: 'subscriber' })),
                                                                ...suppliers.map(s => ({ ...s, type: 'supplier', cpf_cnpj: s.cnpj }))
                                                            ].filter(item => {
                                                                const term = subscriberSearchTerm.toLowerCase().trim();
                                                                if (!term) return true;
                                                                return (
                                                                    item.name?.toLowerCase().includes(term) ||
                                                                    item.cpf_cnpj?.toLowerCase().includes(term) ||
                                                                    item.email?.toLowerCase().includes(term) ||
                                                                    item.phone?.toLowerCase().includes(term)
                                                                );
                                                            }).length === 0 && (
                                                                <div style={{ padding: '1rem', color: '#64748b', fontSize: '0.85rem', textAlign: 'center' }}>
                                                                    Nenhum assinante ou fornecedor encontrado.
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Card do Assinante ou Fornecedor Vinculado */}
                                                {(() => {
                                                    if (formData.subscriber_id) {
                                                        const sub = subscribers.find(s => s.id === formData.subscriber_id);
                                                        if (!sub) return null;
                                                        return (
                                                            <div 
                                                                onClick={() => setActiveSubscriberForModal(sub)}
                                                                style={{
                                                                    background: 'linear-gradient(135deg, #eff6ff 0%, #ffffff 100%)',
                                                                    border: '1.5px solid #bfdbfe',
                                                                    borderRadius: '12px',
                                                                    padding: '1rem',
                                                                    cursor: 'pointer',
                                                                    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
                                                                    transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                                                                    display: 'flex',
                                                                    flexDirection: 'column',
                                                                    gap: '0.75rem',
                                                                    position: 'relative',
                                                                    overflow: 'hidden'
                                                                }}
                                                                onMouseEnter={e => {
                                                                    e.currentTarget.style.transform = 'translateY(-2px)';
                                                                    e.currentTarget.style.borderColor = 'var(--color-blue)';
                                                                    e.currentTarget.style.boxShadow = '0 10px 15px -3px rgba(37, 99, 235, 0.1), 0 4px 6px -4px rgba(37, 99, 235, 0.1)';
                                                                }}
                                                                onMouseLeave={e => {
                                                                    e.currentTarget.style.transform = 'translateY(0)';
                                                                    e.currentTarget.style.borderColor = '#bfdbfe';
                                                                    e.currentTarget.style.boxShadow = '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)';
                                                                }}
                                                            >
                                                                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '4px', background: 'var(--color-blue)' }}></div>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: '0.25rem' }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                        <User size={18} color="var(--color-blue)" style={{ minWidth: '18px' }} />
                                                                        <h5 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#1e293b' }}>{sub.name}</h5>
                                                                    </div>
                                                                    <span style={{
                                                                        fontSize: '0.7rem',
                                                                        fontWeight: 600,
                                                                        background: '#dbeafe',
                                                                        color: 'var(--color-blue)',
                                                                        padding: '0.2rem 0.6rem',
                                                                        borderRadius: '20px',
                                                                        textTransform: 'uppercase',
                                                                        letterSpacing: '0.05em'
                                                                    }}>
                                                                        Ver Cadastro
                                                                    </span>
                                                                </div>
                                                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', fontSize: '0.8rem', color: '#475569', borderTop: '1px dashed #e2e8f0', paddingTop: '0.75rem' }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                        <CreditCard size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                        <span style={{ fontWeight: 500 }}>{sub.cpf_cnpj || 'Sem CPF/CNPJ'}</span>
                                                                    </div>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                        <Smartphone size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                        <span>{sub.phone || 'Sem Telefone'}</span>
                                                                    </div>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', gridColumn: 'span 2' }}>
                                                                        <Mail size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                        <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{sub.email || 'Sem E-mail'}</span>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        );
                                                    } else if (formData.supplier_id) {
                                                        const sup = suppliers.find(s => s.id === formData.supplier_id);
                                                        if (!sup) return null;
                                                        return (
                                                            <div 
                                                                style={{
                                                                    background: 'linear-gradient(135deg, #fdf4ff 0%, #ffffff 100%)',
                                                                    border: '1.5px solid #f5d0fe',
                                                                    borderRadius: '12px',
                                                                    padding: '1rem',
                                                                    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
                                                                    transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                                                                    display: 'flex',
                                                                    flexDirection: 'column',
                                                                    gap: '0.75rem',
                                                                    position: 'relative',
                                                                    overflow: 'hidden'
                                                                }}
                                                                onMouseEnter={e => {
                                                                    e.currentTarget.style.transform = 'translateY(-2px)';
                                                                    e.currentTarget.style.borderColor = '#d946ef';
                                                                    e.currentTarget.style.boxShadow = '0 10px 15px -3px rgba(217, 70, 239, 0.1), 0 4px 6px -4px rgba(217, 70, 239, 0.1)';
                                                                }}
                                                                onMouseLeave={e => {
                                                                    e.currentTarget.style.transform = 'translateY(0)';
                                                                    e.currentTarget.style.borderColor = '#f5d0fe';
                                                                    e.currentTarget.style.boxShadow = '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)';
                                                                }}
                                                            >
                                                                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '4px', background: '#d946ef' }}></div>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: '0.25rem' }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                        <User size={18} color="#d946ef" style={{ minWidth: '18px' }} />
                                                                        <h5 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#1e293b' }}>{sup.name}</h5>
                                                                    </div>
                                                                    <span style={{
                                                                        fontSize: '0.7rem',
                                                                        fontWeight: 600,
                                                                        background: '#fae8ff',
                                                                        color: '#d946ef',
                                                                        padding: '0.2rem 0.6rem',
                                                                        borderRadius: '20px',
                                                                        textTransform: 'uppercase',
                                                                        letterSpacing: '0.05em'
                                                                    }}>
                                                                        Fornecedor
                                                                    </span>
                                                                </div>
                                                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', fontSize: '0.8rem', color: '#475569', borderTop: '1px dashed #e2e8f0', paddingTop: '0.75rem' }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                        <CreditCard size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                        <span style={{ fontWeight: 500 }}>{sup.cnpj || 'Sem CNPJ'}</span>
                                                                    </div>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                        <Smartphone size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                        <span>{sup.phone || 'Sem Telefone'}</span>
                                                                    </div>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', gridColumn: 'span 2' }}>
                                                                        <Mail size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                        <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{sup.email || 'Sem E-mail'}</span>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        );
                                                    }
                                                    return null;
                                                })()}

                                                <div style={{ marginBottom: '1.5rem', display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
<div style={{ flex: 1 }}>
<div>
                                            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Tipo de Unidade</label>
                                            <select
                                                value={formData.tipo_unidade}
                                                onChange={e => setFormData({ ...formData, tipo_unidade: e.target.value })}
                                                style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                            >
                                                {tipoUnidadeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                            </select>
                                            {/* Telhado arrendado: a UC geradora mede a injeção da usina,
                                                mas quem consome nela é o dono do telhado. Nesse caso a
                                                conta da concessionária é cobrada dele, não abatida da usina.

                                                Sim/Não em vez de caixa de marcar, e sem valor inicial:
                                                a partir do cancelamento automático de fatura de UG, este
                                                campo é o único ponto que decide se alguém será cobrado.
                                                Uma caixa desmarcada por inércia significaria "não cobrar",
                                                sem que ninguém tivesse decidido isso. */}
                                            {formData.tipo_unidade === 'geradora' && (
                                                <div style={{ marginTop: '0.6rem', padding: '0.7rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px' }}>
                                                    <div style={{ fontSize: '0.8rem', color: '#475569', lineHeight: 1.35, marginBottom: '0.5rem' }}>
                                                        <strong>Fatura consumo de terceiro?</strong> (telhado arrendado)
                                                        <br />
                                                        <span style={{ color: '#92400e' }}>
                                                            <strong>Sim</strong>: a conta da concessionária é cobrada do assinante vinculado (exige assinante).
                                                            <br />
                                                            <strong>Não</strong>: a fatura ao assinante é cancelada automaticamente e a conta vira despesa da usina.
                                                        </span>
                                                    </div>
                                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                        {[{ v: true, l: 'Sim' }, { v: false, l: 'Não' }].map(opt => {
                                                            const ativo = formData.fatura_consumo_terceiro === opt.v;
                                                            return (
                                                                <button
                                                                    key={opt.l}
                                                                    type="button"
                                                                    onClick={() => setFormData({ ...formData, fatura_consumo_terceiro: opt.v })}
                                                                    style={{
                                                                        flex: 1, padding: '0.5rem', borderRadius: '6px', cursor: 'pointer',
                                                                        fontWeight: 700, fontSize: '0.85rem',
                                                                        border: ativo ? '2px solid #d97706' : '1px solid #e2e8f0',
                                                                        background: ativo ? '#d97706' : 'white',
                                                                        color: ativo ? 'white' : '#64748b'
                                                                    }}
                                                                >
                                                                    {opt.l}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                    {formData.fatura_consumo_terceiro === null && (
                                                        <div style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: '#b91c1c', fontWeight: 600 }}>
                                                            Escolha obrigatória para unidade geradora.
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            {/* Identidade do titular da UG (dono, 23/10/2026). A Solicitação
                                                de Lista de Compensação (Motivo 6) anexa o RG/CNH de quem é titular
                                                da conta da UG; é aqui que a equipe e a automação o encontram. Mesmo
                                                armazenamento dos documentos do assinante (subscriber_documents +
                                                bucket documentos-assinante), ligado ao titular da fatura da UG. */}
                                            {formData.tipo_unidade === 'geradora' && consumerUnit?.id && (() => {
                                                const titularId = formData.titular_fatura_id || formData.subscriber_id;
                                                const titular = subscribers.find(s => s.id === titularId);
                                                return (
                                                    <div style={{ marginTop: '0.6rem', padding: '0.7rem', background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                                                        <div style={{ fontSize: '0.8rem', color: '#475569', fontWeight: 600, marginBottom: '0.5rem' }}>
                                                            Identidade do titular da UG (RG/CNH){titular ? ` — ${titular.name}` : ''}
                                                        </div>
                                                        {titularId ? (
                                                            <DocumentosAssinante
                                                                subscriberId={titularId}
                                                                cpfCnpj={titular?.cpf_cnpj}
                                                                ucs={[]}
                                                                podeEnviar={ehPapelAdmin(profile?.role)}
                                                            />
                                                        ) : (
                                                            <p style={{ fontSize: '0.8rem', color: '#b91c1c', margin: 0 }}>
                                                                Defina o titular da fatura da UG para anexar a identidade.
                                                            </p>
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                        </div>
</div>
</div>

{/* Titular da Fatura Field */}
                                                  {(() => {
                                                      const subscribersAndSuppliers = formData.tipo_unidade === 'geradora'
                                                            ? suppliers.map(s => ({ ...s, isSupplier: true, cpf_cnpj: s.cnpj }))
                                                            : formData.tipo_unidade === 'beneficiaria'
                                                                ? subscribers
                                                                : [...subscribers, ...suppliers.map(s => ({ ...s, isSupplier: true, cpf_cnpj: s.cnpj }))];
                                                      return (
                                                          <>
                                                <div style={{ position: 'relative', marginTop: '0.5rem' }}>
                                                    <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Titular da Conta de Energia ( concessionária )</label>
                                                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                                        <div style={{ position: 'relative', flex: 1 }}>
                                                            <input
                                                                type="text"
                                                                value={titularSearchTerm}
                                                                onFocus={() => setShowTitularDropdown(true)}
                                                                onBlur={() => setTimeout(() => setShowTitularDropdown(false), 250)}
                                                                onChange={e => {
                                                                    setTitularSearchTerm(e.target.value);
                                                                    setShowTitularDropdown(true);
                                                                }}
                                                                placeholder={
                                                                    formData.titular_fatura_id 
                                                                        ? (subscribers.find(s => s.id === formData.titular_fatura_id) || suppliers.find(s => s.id === formData.titular_fornecedor_id))?.name || "Buscar para trocar titular..." 
                                                                        : "Buscar titular por nome, CPF/CNPJ..."
                                                                }
                                                                style={{ 
                                                                    width: '100%', 
                                                                    padding: '0.7rem 2.5rem 0.7rem 0.7rem', 
                                                                    border: '1px solid #e2e8f0', 
                                                                    borderRadius: '8px', 
                                                                    outline: 'none',
                                                                    fontSize: '0.9rem',
                                                                    transition: 'border-color 0.2s',
                                                                    borderColor: showTitularDropdown ? 'var(--color-blue)' : '#e2e8f0'
                                                                }}
                                                            />
                                                            <div style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#64748b', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                                                                <FileSearch size={18} />
                                                            </div>
                                                        </div>
                                                        {(formData.titular_fatura_id || formData.titular_fornecedor_id) && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setFormData(prev => ({ ...prev, titular_fatura_id: '', titular_fornecedor_id: '' }));
                                                                    setTitularSearchTerm('');
                                                                }}
                                                                style={{
                                                                    padding: '0.7rem 1rem',
                                                                    background: '#ef4444',
                                                                    color: 'white',
                                                                    border: 'none',
                                                                    borderRadius: '8px',
                                                                    cursor: 'pointer',
                                                                    fontSize: '0.85rem',
                                                                    fontWeight: 500,
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: '0.25rem',
                                                                    boxShadow: '0 2px 4px rgba(239, 68, 68, 0.2)'
                                                                }}
                                                            >
                                                                Desvincular
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Dropdown de Resultados da Busca do Titular */}
                                                    {showTitularDropdown && (
                                                        <div style={{
                                                            position: 'absolute',
                                                            top: '100%',
                                                            left: 0,
                                                            right: 0,
                                                            background: 'white',
                                                            border: '1px solid #e2e8f0',
                                                            borderRadius: '8px',
                                                            boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
                                                            maxHeight: '200px',
                                                            overflowY: 'auto',
                                                            zIndex: 100,
                                                            marginTop: '4px'
                                                        }}>
                                                            {subscribers
                                                                .filter(s => {
                                                                    const term = titularSearchTerm.toLowerCase().trim();
                                                                    if (!term) return true;
                                                                    return (
                                                                        s.name?.toLowerCase().includes(term) ||
                                                                        s.cpf_cnpj?.toLowerCase().includes(term) ||
                                                                        s.email?.toLowerCase().includes(term) ||
                                                                        s.phone?.toLowerCase().includes(term)
                                                                    );
                                                                })
                                                                .map(s => (
                                                                    <div
                                                                        key={s.id}
                                                                        onMouseDown={() => {
                                                                            setFormData(prev => ({ 
                                                                                ...prev, 
                                                                                titular_fatura_id: s.id,
                                                                                // Documento é sempre o do titular (o banco também garante).
                                                                                cpf_cnpj_fatura: s.cpf_cnpj || prev.cpf_cnpj_fatura,
                                                                                portal_credentials: semSenha(s.portal_credentials) || prev.portal_credentials || { url: '', login: '' }
                                                                            }));
                                                                            setTitularSearchTerm('');
                                                                            setShowTitularDropdown(false);
                                                                        }}
                                                                        style={{
                                                                            padding: '0.75rem 1rem',
                                                                            cursor: 'pointer',
                                                                            borderBottom: '1px solid #f1f5f9',
                                                                            transition: 'background 0.15s'
                                                                        }}
                                                                        onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
                                                                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                                                                    >
                                                                        <div style={{ fontWeight: 600, color: '#1e293b', fontSize: '0.875rem' }}>{s.name}</div>
                                                                        <div style={{ display: 'flex', gap: '1rem', color: '#64748b', fontSize: '0.75rem', marginTop: '0.2rem' }}>
                                                                            <span>CPF/CNPJ: {s.cpf_cnpj}</span>
                                                                            {s.email && <span>E-mail: {s.email}</span>}
                                                                        </div>
                                                                    </div>
                                                                ))
                                                            }
                                                            {subscribersAndSuppliers.filter(s => {
                                                                const term = titularSearchTerm.toLowerCase().trim();
                                                                if (!term) return true;
                                                                return (
                                                                    s.name?.toLowerCase().includes(term) ||
                                                                    s.cpf_cnpj?.toLowerCase().includes(term) ||
                                                                    s.email?.toLowerCase().includes(term) ||
                                                                    s.phone?.toLowerCase().includes(term)
                                                                );
                                                            }).length === 0 && (
                                                                <div style={{ padding: '1rem', color: '#64748b', fontSize: '0.85rem', textAlign: 'center' }}>
                                                                    Nenhum titular encontrado.
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>

                                                </>
                                                      );
                                                  })()}
                                                  {/* Card do Titular da Fatura */}
                                                {(() => {
                                                    const sub = (subscribers.find(s => s.id === formData.titular_fatura_id) || suppliers.find(s => s.id === formData.titular_fornecedor_id));
                                                    if (!sub) return null;
                                                    return (
                                                        <div 
                                                            style={{
                                                                background: 'linear-gradient(135deg, #f0fdf4 0%, #ffffff 100%)',
                                                                border: '1.5px solid #bbf7d0',
                                                                borderRadius: '12px',
                                                                padding: '1rem',
                                                                boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
                                                                transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                                                                display: 'flex',
                                                                flexDirection: 'column',
                                                                gap: '0.75rem',
                                                                position: 'relative',
                                                                overflow: 'hidden'
                                                            }}
                                                            onMouseEnter={e => {
                                                                e.currentTarget.style.transform = 'translateY(-2px)';
                                                                e.currentTarget.style.borderColor = '#22c55e';
                                                                e.currentTarget.style.boxShadow = '0 10px 15px -3px rgba(34, 197, 94, 0.1), 0 4px 6px -4px rgba(34, 197, 94, 0.1)';
                                                            }}
                                                            onMouseLeave={e => {
                                                                e.currentTarget.style.transform = 'translateY(0)';
                                                                e.currentTarget.style.borderColor = '#bbf7d0';
                                                                e.currentTarget.style.boxShadow = '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)';
                                                            }}
                                                        >
                                                            {/* Background accent line */}
                                                            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '4px', background: '#22c55e' }}></div>
                                                            
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: '0.25rem' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                    <User size={18} color="#22c55e" style={{ minWidth: '18px' }} />
                                                                    <h5 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#1e293b' }}>{sub.name}</h5>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={openTitularCredentials}
                                                                    style={{
                                                                        fontSize: '0.7rem',
                                                                        fontWeight: 700,
                                                                        background: '#dcfce7',
                                                                        color: '#15803d',
                                                                        padding: '0.2rem 0.6rem',
                                                                        borderRadius: '20px',
                                                                        border: 'none',
                                                                        cursor: 'pointer',
                                                                        textTransform: 'uppercase',
                                                                        letterSpacing: '0.05em',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '0.25rem'
                                                                    }}
                                                                >
                                                                    <Key size={12} /> Credenciais
                                                                </button>
                                                            </div>
 
                                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', fontSize: '0.8rem', color: '#475569', borderTop: '1px dashed #e2e8f0', paddingTop: '0.75rem' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <CreditCard size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span style={{ fontWeight: 500 }}>{sub.cpf_cnpj || 'Sem CPF/CNPJ'}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <Smartphone size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span>{sub.phone || 'Sem Telefone'}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', gridColumn: 'span 2' }}>
                                                                    <Mail size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{sub.email || 'Sem E-mail'}</span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                })()}

                                                {/* Usina Vinculada Field */}
                                                <div style={{ position: 'relative', marginTop: '0.5rem' }}>
                                                    <div
                                                        title="Mediana dos 12 meses de consumo da UC, lidos das contas de energia."
                                                        style={{
                                                            display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '1rem',
                                                            padding: '0.5rem 0.75rem', marginBottom: '0.6rem', borderRadius: '8px',
                                                            background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '0.8rem', color: '#475569'
                                                        }}
                                                    >
                                                        <span>Consumo mediano apurado da UC</span>
                                                        <strong style={{ color: consumoMedianoUc ? '#0f172a' : '#94a3b8', whiteSpace: 'nowrap' }}>
                                                            {consumoMedianoUc
                                                                ? `${Math.round(consumoMedianoUc).toLocaleString('pt-BR')} kWh/mês`
                                                                : 'sem histórico — envie a conta'}
                                                        </strong>
                                                    </div>
                                                    <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Usina Vinculada</label>
                                                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                                        <div style={{ position: 'relative', flex: 1 }}>
                                                            <input
                                                                type="text"
                                                                value={usinaSearchTerm}
                                                                onFocus={() => { setShowUsinaDropdown(true); fetchUcsVinculadas(); }}
                                                                onBlur={() => setTimeout(() => setShowUsinaDropdown(false), 250)}
                                                                onChange={e => {
                                                                    setUsinaSearchTerm(e.target.value);
                                                                    setShowUsinaDropdown(true);
                                                                }}
                                                                placeholder={
                                                                    formData.usina_id 
                                                                        ? usinas.find(u => u.id === formData.usina_id)?.name || "Buscar para trocar usina..." 
                                                                        : "Buscar usina por nome, CNPJ/CPF..."
                                                                }
                                                                style={{ 
                                                                    width: '100%', 
                                                                    padding: '0.7rem 2.5rem 0.7rem 0.7rem', 
                                                                    border: '1px solid #e2e8f0', 
                                                                    borderRadius: '8px', 
                                                                    outline: 'none',
                                                                    fontSize: '0.9rem',
                                                                    transition: 'border-color 0.2s',
                                                                    borderColor: showUsinaDropdown ? 'var(--color-blue)' : '#e2e8f0'
                                                                }}
                                                            />
                                                            <div style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#64748b', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                                                                <FileSearch size={18} />
                                                            </div>
                                                        </div>
                                                        {formData.usina_id && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setFormData(prev => ({ ...prev, usina_id: '' }));
                                                                    setUsinaSearchTerm('');
                                                                }}
                                                                style={{
                                                                    padding: '0.7rem 1rem',
                                                                    background: '#ef4444',
                                                                    color: 'white',
                                                                    border: 'none',
                                                                    borderRadius: '8px',
                                                                    cursor: 'pointer',
                                                                    fontSize: '0.85rem',
                                                                    fontWeight: 500,
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: '0.25rem',
                                                                    boxShadow: '0 2px 4px rgba(239, 68, 68, 0.2)'
                                                                }}
                                                            >
                                                                Desvincular
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Dropdown de Resultados da Busca da Usina */}
                                                    {showUsinaDropdown && (
                                                        <div style={{
                                                            position: 'absolute',
                                                            top: '100%',
                                                            left: 0,
                                                            right: 0,
                                                            background: 'white',
                                                            border: '1px solid #e2e8f0',
                                                            borderRadius: '8px',
                                                            boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
                                                            maxHeight: '320px',
                                                            overflowY: 'auto',
                                                            zIndex: 100,
                                                            marginTop: '4px'
                                                        }}>
                                                            {opcoesUsina.map(u => (
                                                                <div
                                                                    key={u.id}
                                                                    onMouseDown={() => {
                                                                        setFormData(prev => ({
                                                                            ...prev,
                                                                            usina_id: u.id
                                                                        }));
                                                                        setUsinaSearchTerm('');
                                                                        setShowUsinaDropdown(false);
                                                                    }}
                                                                    style={{
                                                                        padding: '0.75rem 1rem',
                                                                        cursor: 'pointer',
                                                                        borderBottom: '1px solid #f1f5f9',
                                                                        transition: 'background 0.15s'
                                                                    }}
                                                                    onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
                                                                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                                                                >
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '1rem' }}>
                                                                        <div style={{ fontWeight: 600, color: '#1e293b', fontSize: '0.875rem' }}>{u.name}</div>
                                                                        <span
                                                                            title={u.disponivel === null
                                                                                ? 'A usina não tem geração estimada cadastrada.'
                                                                                : 'Geração estimada menos o consumo da UG e as franquias já vinculadas.'}
                                                                            style={{
                                                                                flexShrink: 0,
                                                                                padding: '0.15rem 0.55rem',
                                                                                borderRadius: '9999px',
                                                                                fontSize: '0.75rem',
                                                                                fontWeight: 700,
                                                                                whiteSpace: 'nowrap',
                                                                                ...(u.disponivel === null
                                                                                    ? { background: '#f1f5f9', color: '#64748b' }
                                                                                    : u.comporta
                                                                                        ? { background: '#ecfdf5', color: '#047857' }
                                                                                        : { background: '#fffbeb', color: '#b45309' })
                                                                            }}
                                                                        >
                                                                            {u.disponivel === null
                                                                                ? 'Sem geração estimada'
                                                                                : u.disponivel < 0
                                                                                    ? `Excedida em ${Math.round(-u.disponivel).toLocaleString('pt-BR')} kWh`
                                                                                    : `Disponível: ${Math.round(u.disponivel).toLocaleString('pt-BR')} kWh`}
                                                                        </span>
                                                                    </div>
                                                                    <div style={{ display: 'flex', gap: '1rem', color: '#64748b', fontSize: '0.75rem', marginTop: '0.2rem' }}>
                                                                        <span>CNPJ/CPF: {u.cnpj_cpf || 'Sem CNPJ/CPF'}</span>
                                                                        <span>Concessionária: {u.concessionaria}</span>
                                                                        <span>{u.status === 'em_conexao' ? 'Em Conexão' : 'Gerando'}</span>
                                                                    </div>
                                                                    {u.menorMes && u.maiorMes && (() => {
                                                                        const kwh = (v) => `${Math.round(v).toLocaleString('pt-BR')} kWh`;
                                                                        const media = `Média: ${kwh(u.mediaLivre)}`;
                                                                        const semVariacao = Math.round(u.menorMes.livre) === Math.round(u.maiorMes.livre);
                                                                        return (
                                                                            <div
                                                                                title="Energia livre mês a mês: geração estimada menos o consumo da UG e as franquias vinculadas. Negativo é overbook."
                                                                                style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem 1rem', fontSize: '0.75rem', marginTop: '0.25rem' }}
                                                                            >
                                                                                {semVariacao ? (
                                                                                    <span style={{ color: '#475569' }}>Igual em todos os meses: <strong>{kwh(u.menorMes.livre)}</strong></span>
                                                                                ) : (
                                                                                    <>
                                                                                        <span style={{ color: u.menorMes.livre < 0 ? '#b91c1c' : '#b45309' }}>
                                                                                            Menor ({u.menorMes.rotulo}): <strong>{u.menorMes.livre < 0 ? `overbook de ${kwh(-u.menorMes.livre)}` : kwh(u.menorMes.livre)}</strong>
                                                                                        </span>
                                                                                        <span style={{ color: '#047857' }}>
                                                                                            Maior ({u.maiorMes.rotulo}): <strong>{kwh(u.maiorMes.livre)}</strong>
                                                                                        </span>
                                                                                    </>
                                                                                )}
                                                                                <span style={{ color: '#475569' }}>{semVariacao ? media : <strong>{media}</strong>}</span>
                                                                            </div>
                                                                        );
                                                                    })()}
                                                                    {u.reservado?.total > 0 && (
                                                                        <div
                                                                            title="Franquias de UCs que ainda vão entrar nesta usina. Já estão descontadas do disponível, do menor/maior mês e da média."
                                                                            style={{ fontSize: '0.75rem', marginTop: '0.25rem', color: '#6d28d9' }}
                                                                        >
                                                                            {textoReserva(u.reservado)}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ))}
                                                            {opcoesUsina.length === 0 && (
                                                                <div style={{ padding: '1rem', color: '#64748b', fontSize: '0.85rem', textAlign: 'center' }}>
                                                                    Nenhuma usina Em Conexão ou Gerando encontrada.
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>

                                                <div style={{ marginTop: '0.5rem', textAlign: 'right' }}>
                                                      <button
                                                          type="button"
                                                          onClick={() => setShowNewUsinaModal(true)}
                                                          style={{
                                                              background: 'none', border: 'none', color: 'var(--color-blue)', 
                                                              fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer',
                                                              display: 'inline-flex', alignItems: 'center', gap: '0.25rem'
                                                          }}
                                                      >
                                                          <PlusCircle size={14} /> Nova Usina
                                                      </button>
                                                  </div>

                                                  {/* Card da Usina Vinculada */}
                                                {(() => {
                                                    const usina = usinas.find(u => u.id === formData.usina_id);
                                                    if (!usina) return null;
                                                    return (
                                                        <div 
                                                            style={{
                                                                background: 'linear-gradient(135deg, #fffbeb 0%, #ffffff 100%)',
                                                                border: '1.5px solid #fde68a',
                                                                borderRadius: '12px',
                                                                padding: '1rem',
                                                                boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
                                                                transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                                                                display: 'flex',
                                                                flexDirection: 'column',
                                                                gap: '0.75rem',
                                                                position: 'relative',
                                                                overflow: 'hidden'
                                                            }}
                                                            onMouseEnter={e => {
                                                                e.currentTarget.style.transform = 'translateY(-2px)';
                                                                e.currentTarget.style.borderColor = '#d97706';
                                                                e.currentTarget.style.boxShadow = '0 10px 15px -3px rgba(217, 119, 6, 0.1), 0 4px 6px -4px rgba(217, 119, 6, 0.1)';
                                                            }}
                                                            onMouseLeave={e => {
                                                                e.currentTarget.style.transform = 'translateY(0)';
                                                                e.currentTarget.style.borderColor = '#fde68a';
                                                                e.currentTarget.style.boxShadow = '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)';
                                                            }}
                                                        >
                                                            {/* Background accent line */}
                                                            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '4px', background: '#f59e0b' }}></div>
                                                            
                                                            {/* A modalidade e da USINA, nao da UC: e ela que define se a
                                                                compensacao e autoconsumo remoto ou geracao compartilhada.
                                                                Mostrada aqui, ao lado da usina, para deixar claro de onde vem.
                                                                Em ACR, o banco recusa vincular UC cujo titular na
                                                                concessionaria seja diferente do titular da unidade geradora. */}
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: '0.25rem' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                    <Building2 size={18} color="#f59e0b" style={{ minWidth: '18px' }} />
                                                                    <h5 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#1e293b' }}>{usina.name}</h5>
                                                                    <span style={{
                                                                        fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.03em',
                                                                        textTransform: 'uppercase', padding: '0.15rem 0.45rem',
                                                                        borderRadius: '999px', background: '#fef3c7', color: '#92400e',
                                                                        border: '1px solid #fde68a', whiteSpace: 'nowrap'
                                                                    }}>
                                                                        {rotuloModalidade(usina.modalidade)}
                                                                    </span>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={openUsinaCredentials}
                                                                    style={{
                                                                        fontSize: '0.7rem',
                                                                        fontWeight: 700,
                                                                        background: '#fef3c7',
                                                                        color: '#b45309',
                                                                        padding: '0.2rem 0.6rem',
                                                                        borderRadius: '20px',
                                                                        border: 'none',
                                                                        cursor: 'pointer',
                                                                        textTransform: 'uppercase',
                                                                        letterSpacing: '0.05em',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '0.25rem'
                                                                    }}
                                                                >
                                                                    <Key size={12} /> Credenciais
                                                                </button>
                                                            </div>
 
                                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', fontSize: '0.8rem', color: '#475569', borderTop: '1px dashed #e2e8f0', paddingTop: '0.75rem' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <CreditCard size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span style={{ fontWeight: 500 }}>CNPJ/CPF: {usina.cnpj_cpf || 'Sem CNPJ/CPF'}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <Zap size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span>Potência: {usina.potencia_kwp || '0'} kWp</span>
                                                                </div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <Globe size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span>Concessionária: {usina.concessionaria}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <Clock size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span style={{ textTransform: 'capitalize' }}>Status: {usina.status}</span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                })()}

                                                {/* TT: a UC só ganha usina quando a troca de titularidade conclui. */}
                                                <TrocaTitularidadePanel
                                                    uc={consumerUnit && {
                                                        id: consumerUnit.id,
                                                        numero_uc: formData.numero_uc,
                                                        usina_id: formData.usina_id,
                                                        titular_fatura_id: formData.titular_fatura_id,
                                                        tipo_unidade: formData.tipo_unidade,
                                                        status: formData.status
                                                    }}
                                                    usinas={usinas}
                                                    subscribers={subscribers}
                                                    onUcAtualizada={aplicarUcAtualizadaPelaTT}
                                                />
                                            </div>
                                        </div>
                                    </div>

                                    <div className="uc-modal__card">
                                        <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <MapPin size={18} color="var(--color-blue)" /> Localização
                                        </h4>
                                        <div style={{ display: 'grid', gridTemplateColumns: '150px 2fr 1fr 1.5fr', gap: '1rem' }}>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>CEP</label>
                                                <input
                                                    value={formData.cep}
                                                    onChange={handleCepChange}
                                                    onBlur={handleCepBlur}
                                                    maxLength={9}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                                />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Rua</label>
                                                <input
                                                    value={formData.rua}
                                                    onChange={e => setFormData({ ...formData, rua: e.target.value })}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                                />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Número</label>
                                                <input
                                                    value={formData.numero}
                                                    onChange={e => setFormData({ ...formData, numero: e.target.value })}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                                />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Complemento</label>
                                                <input
                                                    value={formData.complemento}
                                                    onChange={e => setFormData({ ...formData, complemento: e.target.value })}
                                                    placeholder="Ex: Apto 101"
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                                />
                                            </div>
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 100px', gap: '1rem', marginTop: '1rem' }}>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Bairro</label>
                                                <input
                                                    value={formData.bairro}
                                                    onChange={e => setFormData({ ...formData, bairro: e.target.value })}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                                />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Cidade</label>
                                                <input
                                                    disabled
                                                    value={formData.cidade}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none', background: '#f1f5f9' }}
                                                />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>UF</label>
                                                <input
                                                    disabled
                                                    value={formData.uf}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none', background: '#f1f5f9' }}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* Tab Content: Técnico */}
                            {activeTab === 'tecnico' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                                    {consumerUnit?.id && (
                                        <SaldoEnergiaUc historico={historicoSaldo} ucSaldo={!!formData.saldo_remanescente} geradora={formData.tipo_unidade === 'geradora'} />
                                    )}
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1.25rem' }}>
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Status</label>
                                            <select
                                                value={formData.status}
                                                onChange={e => {
                                                    const newStatus = e.target.value;
                                                    setFormData(prev => {
                                                        const updated = { ...prev, status: newStatus };
                                                        if (newStatus === 'ativo' && !prev.data_ativacao) {
                                                            updated.data_ativacao = new Date().toISOString().split('T')[0];
                                                        }
                                                        return updated;
                                                    });
                                                }}
                                                style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                            >
                                                {statusOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Data de Ativação</label>
                                            <input
                                                type="date"
                                                value={formData.data_ativacao}
                                                onChange={e => setFormData({ ...formData, data_ativacao: e.target.value })}
                                                style={{ width: '100%', padding: '0.62rem 0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none', color: '#0f172a' }}
                                            />
                                        </div>
                                        
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Tipo de Ligação</label>
                                            <select
                                                value={formData.tipo_ligacao}
                                                onChange={e => setFormData({ ...formData, tipo_ligacao: e.target.value })}
                                                style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                            >
                                                {tipoLigacaoOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Dia de Leitura</label>
                                            <select
                                                value={formData.dia_leitura}
                                                onChange={e => setFormData({ ...formData, dia_leitura: e.target.value })}
                                                style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                            >
                                                {diaLeituraOptions.map(d => <option key={d} value={d}>{d}</option>)}
                                            </select>
                                        </div>
                                    </div>

                                    <div style={{ marginBottom: '1.25rem' }}>
                                        <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Concessionária</label>
                                        <select
                                            value={formData.concessionaria}
                                            onChange={e => setFormData({ ...formData, concessionaria: e.target.value })}
                                            style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                        >
                                            <option value="">Selecione...</option>
                                            {concessionariaOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                        </select>
                                    </div>

                                    {/* Desligamento na concessionaria. Veio da aba Faturas e Contas de Energia
                                        (12/11/2026, dono). Continua so para o papel interno, como la. */}
                                    {ehPapelInterno(profile?.role) && (
                                    <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '1.25rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                                            <Power size={18} color="#dc2626" />
                                            <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#0f172a' }}>Desligamento na concessionária</h4>
                                        </div>
                                        <p style={{ margin: '0 0 1rem', fontSize: '0.8rem', color: '#64748b', lineHeight: 1.5 }}>
                                            O assinante pode pedir o desligamento direto na concessionária, sem avisar. Registrando a data aqui,
                                            a auditoria passa a <strong>barrar</strong> conta cujo período comece nessa data ou depois — é consumo
                                            que não é dele. Conta que atravessa a data vira aviso, para rateio proporcional.
                                        </p>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '1rem' }}>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#475569', marginBottom: '0.4rem' }}>Data do desligamento</label>
                                                <input
                                                    type="date"
                                                    value={formData.data_desligamento || ''}
                                                    onChange={e => setFormData({ ...formData, data_desligamento: e.target.value })}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none' }}
                                                />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#475569', marginBottom: '0.4rem' }}>Como foi descoberto</label>
                                                <select
                                                    value={formData.desligamento_origem || ''}
                                                    onChange={e => setFormData({ ...formData, desligamento_origem: e.target.value })}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none', background: '#fff' }}
                                                >
                                                    <option value="">—</option>
                                                    <option value="portal">Visto no portal da concessionária</option>
                                                    <option value="leitura_curta">Inferido pelo ciclo de encerramento</option>
                                                    <option value="concessionaria">Informado pela concessionária</option>
                                                    <option value="manual">Informado pelo assinante</option>
                                                </select>
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#475569', marginBottom: '0.4rem' }}>Acompanhar contas até</label>
                                                <input
                                                    type="date"
                                                    value={formData.acompanhar_conta_ate || ''}
                                                    onChange={e => setFormData({ ...formData, acompanhar_conta_ate: e.target.value })}
                                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none' }}
                                                />
                                            </div>
                                        </div>
                                        {/* Troca de titularidade: de onde esta UC veio.
                                            Na TT a concessionaria emite numero novo e o registro e
                                            editado no lugar, apagando do cadastro a identidade
                                            anterior. Mas a conta final do periodo pre-troca sai no
                                            portal sob o numero e o titular ANTIGOS, e e devida. */}
                                        <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px dashed #e2e8f0' }}>
                                            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#475569', marginBottom: '0.6rem' }}>
                                                Troca de titularidade (origem desta UC)
                                            </div>
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem' }}>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#475569', marginBottom: '0.4rem' }}>Número da UC anterior</label>
                                                    <input
                                                        type="text"
                                                        value={formData.numero_uc_anterior || ''}
                                                        onChange={e => setFormData({ ...formData, numero_uc_anterior: e.target.value })}
                                                        placeholder="Ex.: 7030765324"
                                                        style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none' }}
                                                    />
                                                </div>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#475569', marginBottom: '0.4rem' }}>Titular anterior</label>
                                                    <select
                                                        value={formData.titular_anterior_id || ''}
                                                        onChange={e => setFormData({ ...formData, titular_anterior_id: e.target.value })}
                                                        style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none', background: '#fff' }}
                                                    >
                                                        <option value="">—</option>
                                                        {subscribers.map(sub => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                                                    </select>
                                                </div>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#475569', marginBottom: '0.4rem' }}>Data da troca</label>
                                                    <input
                                                        type="date"
                                                        value={formData.data_troca_titularidade || ''}
                                                        onChange={e => setFormData({ ...formData, data_troca_titularidade: e.target.value })}
                                                        style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none' }}
                                                    />
                                                </div>
                                            </div>
                                            {formData.numero_uc_anterior && (
                                                <p style={{ margin: '0.7rem 0 0', fontSize: '0.78rem', color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '0.6rem 0.8rem', lineHeight: 1.5 }}>
                                                    A conta final do período anterior sai no portal sob a UC {formData.numero_uc_anterior}, acessível pela credencial do titular anterior. Para o robô buscá-la, cadastre essa UC antiga como registro próprio, com status Desconectado e prazo em "Acompanhar contas até".
                                                </p>
                                            )}
                                        </div>

                                        {formData.data_desligamento && (
                                            <p style={{ margin: '0.85rem 0 0', fontSize: '0.78rem', color: '#0369a1', background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '8px', padding: '0.6rem 0.8rem', lineHeight: 1.5 }}>
                                                {!formData.acompanhar_conta_ate
                                                    ? 'Sem data de acompanhamento o robô não busca mais conta desta UC. Ao salvar, o sistema sugere 90 dias (cerca de três ciclos) a partir do desligamento ou da descoberta.'
                                                    : acompanhamentoVigente(formData.acompanhar_conta_ate)
                                                        ? 'O robô continua buscando conta desta UC até ' + formatarData(formData.acompanhar_conta_ate) + '. Depois disso ela sai da fila sozinha.'
                                                        : 'O acompanhamento venceu em ' + formatarData(formData.acompanhar_conta_ate) + ' — o robô não busca mais conta desta UC. Estenda a data para voltar a acompanhar.'}
                                            </p>
                                        )}
                                    </div>
                                    )}

                                </div>
                            )}

                            {/* Tab Content: Financeiro */}
                            {activeTab === 'financeiro' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                                    {consumerUnit?.subscriber_id && ehPapelInterno(profile?.role) && (
                                        <PixAutomatico subscriberId={consumerUnit.subscriber_id} origem="crm_uc" />
                                    )}
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                                        <div style={{ background: '#f8fafc', padding: '1.25rem', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <DollarSign size={18} color="var(--color-blue)" /> Faturamento
                                            </h4>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Dia de Vencimento (Gerido pelo Assinante)</label>
                                                    <select
                                                        value={formData.dia_vencimento}
                                                        disabled
                                                        style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none', background: '#f1f5f9', cursor: 'not-allowed' }}
                                                    >
                                                        {vencimentoOptions.map(d => <option key={d} value={d}>{d}</option>)}
                                                    </select>
                                                </div>
                                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                                    <div>
                                                        <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Desconto Herdado (%)</label>
                                                        <input
                                                            type="text"
                                                            value={formData.plano_assinatura_id ? planos.find(p => p.id === formData.plano_assinatura_id)?.desconto_assinante : formData.desconto_assinante}
                                                            readOnly
                                                            disabled
                                                            style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none', background: '#f1f5f9', cursor: 'not-allowed' }}
                                                        />
                                                    </div>
                                                    <div>
                                                        <label style={{ display: 'block', fontSize: '0.8rem', marginBottom: '0.4rem', color: '#64748b', fontWeight: 500 }}>Franquia (kWh)</label>
                                                        <input
                                                            type="number"
                                                            value={formData.franquia}
                                                            onChange={e => setFormData({ ...formData, franquia: e.target.value })}
                                                            style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', outline: 'none' }}
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                        <div style={{ background: '#f0f9ff', padding: '1.25rem', borderRadius: '12px', border: '1px solid #bae6fd' }}>
                                            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: '#0369a1', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <Zap size={18} color="#0369a1" /> Tarifas Atuais
                                            </h4>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.75rem', color: '#0369a1', marginBottom: '0.4rem' }}>Tarifa Concessionária</label>
                                                    <div style={{ padding: '0.7rem', background: '#fff', border: '1px solid #bae6fd', borderRadius: '8px', color: '#0369a1', fontWeight: 600 }}>
                                                        {formData.tarifa_concessionaria || 'R$ 0,0000'}
                                                    </div>
                                                    {tarifaRef ? (
                                                        <p style={{ margin: '0.35rem 0 0', fontSize: '0.68rem', color: '#0369a1', opacity: 0.75 }}>
                                                            Tarifas Concessionárias · Herdado ({tarifaRef.origem})
                                                        </p>
                                                    ) : (
                                                        <p style={{ margin: '0.35rem 0 0', fontSize: '0.68rem', color: '#b45309' }}>
                                                            Sem tarifa cadastrada para esta distribuidora em Configurações → Conta de Energia.
                                                        </p>
                                                    )}
                                                </div>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.75rem', color: '#0369a1', marginBottom: '0.4rem' }}>Mínima Estimada</label>
                                                    <div style={{ padding: '0.7rem', background: '#fff', border: '1px solid #bae6fd', borderRadius: '8px', color: '#0369a1', fontWeight: 600 }}>
                                                        {formData.tarifa_minima || 'R$ 0,00'}
                                                    </div>
                                                </div>
                                            </div>
                                            <div style={{ marginTop: '1rem' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                                                    <input type="checkbox" checked={formData.saldo_remanescente} onChange={e => setFormData({ ...formData, saldo_remanescente: e.target.checked })} id="saldo_rem" />
                                                    <label htmlFor="saldo_rem" style={{ fontSize: '0.85rem', color: '#0369a1', fontWeight: 500, cursor: 'pointer' }}>Utilizar Saldo Remanescente</label>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* Tab Content: Faturas e Contas de Energia */}
                            {activeTab === 'faturas_contas' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                                    {/* Moved Gestão de Faturas Block */}
                                    {consumerUnit?.id && (
                                        <div style={{ background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)', padding: '1.25rem', borderRadius: '12px', border: '1px solid #e2e8f0', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)' }}>
                                            <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.95rem', fontWeight: 700, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <FileText size={18} color="var(--color-blue)" /> Gestão de Faturas e Contas
                                            </h4>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
                                                <button 
                                                    type="button" 
                                                    onClick={() => setShowIssueInvoiceModal(true)} 
                                                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', padding: '0.4rem 0.75rem', background: 'var(--color-blue)', color: 'white', border: 'none', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', transition: 'all 0.2s', boxShadow: '0 2px 4px -1px rgba(59, 130, 246, 0.2)' }}
                                                    onMouseEnter={e => e.currentTarget.style.filter = 'brightness(1.1)'}
                                                    onMouseLeave={e => e.currentTarget.style.filter = 'none'}
                                                >
                                                    <PlusCircle size={15} /> Nova Fatura
                                                </button>
                                                <button 
                                                    type="button" 
                                                    onClick={() => setShowManualUploadModal(true)} 
                                                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', padding: '0.4rem 0.75rem', background: '#22c55e', color: 'white', border: 'none', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', transition: 'all 0.2s', boxShadow: '0 2px 4px -1px rgba(34, 197, 94, 0.2)' }}
                                                    onMouseEnter={e => e.currentTarget.style.filter = 'brightness(1.1)'}
                                                    onMouseLeave={e => e.currentTarget.style.filter = 'none'}
                                                >
                                                    <Upload size={15} /> Upload Conta
                                                </button>
                                                <button 
                                                    type="button" 
                                                    onClick={handleIssueZeroInvoice} 
                                                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', padding: '0.4rem 0.75rem', background: '#64748b', color: 'white', border: 'none', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', transition: 'all 0.2s', boxShadow: '0 2px 4px -1px rgba(100, 116, 139, 0.2)' }}
                                                    onMouseEnter={e => e.currentTarget.style.filter = 'brightness(1.1)'}
                                                    onMouseLeave={e => e.currentTarget.style.filter = 'none'}
                                                >
                                                    <Ban size={15} /> Sem Faturamento
                                                </button>
                                            </div>

                                            {/* Cobranca ao assinante. UC nao faturavel sai da fila de
                                                emissao (fn_fila_emissao_faturas) e toda fatura dela e
                                                barrada em fn_auditar_fatura -- a emissao automatica
                                                respeita sem depender de alguem lembrar. A conta da
                                                concessionaria continua sendo lida e devida. */}
                                            {(() => {
                                                const naoFaturavel = !!formData.nao_faturavel;
                                                const alterado = naoFaturavel !== !!consumerUnit?.nao_faturavel;
                                                return (
                                                    <div className="cu-cobranca" data-off={naoFaturavel || undefined}>
                                                        <div className="cu-cobranca__linha">
                                                            <div className="cu-cobranca__texto">
                                                                <span id="cu-cobranca-titulo" className="cu-cobranca__titulo">
                                                                    {naoFaturavel ? 'Não faturável' : 'Cobrança ao assinante'}
                                                                </span>
                                                                <span className="cu-cobranca__desc">
                                                                    {naoFaturavel
                                                                        ? 'Esta UC não gera fatura nem boleto ao assinante.'
                                                                        : 'As contas desta UC são faturadas ao assinante a cada ciclo.'}
                                                                </span>
                                                            </div>
                                                            <button
                                                                type="button"
                                                                role="switch"
                                                                aria-checked={!naoFaturavel}
                                                                aria-labelledby="cu-cobranca-titulo"
                                                                className="cu-cobranca__switch"
                                                                onClick={() => setFormData({ ...formData, nao_faturavel: !naoFaturavel })}
                                                            >
                                                                <span className="cu-cobranca__trilho" aria-hidden="true"><span className="cu-cobranca__botao" /></span>
                                                                <span className="cu-cobranca__estado">{naoFaturavel ? 'Desligada' : 'Ligada'}</span>
                                                            </button>
                                                        </div>
                                                        {naoFaturavel && (
                                                            <ul className="cu-cobranca__efeitos">
                                                                <li>Sai da fila de emissão: nenhuma conta entra em boleto, nem no consolidado.</li>
                                                                <li>Qualquer fatura dela é barrada pela auditoria.</li>
                                                                <li>A conta da concessionária continua sendo lida e paga pela B2W.</li>
                                                                <li>Faturas já emitidas não são canceladas: cancele-as à parte.</li>
                                                            </ul>
                                                        )}
                                                        {alterado && (
                                                            <p className="cu-cobranca__pendente" role="status">
                                                                <AlertCircle size={14} aria-hidden="true" /> Alteração pendente: clique em Salvar Unidade para aplicar.
                                                            </p>
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                            {formData.tipo_unidade !== 'geradora' && (
                                                <GeracaoPropriaUc
                                                    ligada={!!formData.geracao_propria}
                                                    alterado={!!formData.geracao_propria !== !!consumerUnit?.geracao_propria}
                                                    onChange={(v) => setFormData({ ...formData, geracao_propria: v })}
                                                />
                                            )}
                                        </div>
                                    )}

                                    {/* Unified Synchronized Filter Header */}
                                    <div style={{ 
                                        display: 'flex', 
                                        alignItems: 'center', 
                                        justifyContent: 'space-between', 
                                        background: '#f8fafc', 
                                        padding: '0.85rem 1.25rem', 
                                        borderRadius: '12px', 
                                        border: '1px solid #e2e8f0',
                                        gap: '1rem',
                                        flexWrap: 'wrap'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#475569', fontWeight: 700, fontSize: '0.9rem' }}>
                                            <Filter size={18} color="var(--color-blue)" /> Filtros Sincronizados
                                        </div>
                                        <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'center', flexWrap: 'wrap' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>Ano Referência:</span>
                                                <select
                                                    value={yearFilter}
                                                    onChange={e => setYearFilter(e.target.value)}
                                                    style={{ padding: '0.4rem 0.8rem', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '0.85rem', outline: 'none', background: 'white', minWidth: '110px', color: '#334155', fontWeight: 500 }}
                                                >
                                                    <option value="all">Todos</option>
                                                    {dynamicYears.map(y => (
                                                        <option key={y} value={y}>{y}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>Status:</span>
                                                <select
                                                    value={statusFilter}
                                                    onChange={e => setStatusFilter(e.target.value)}
                                                    style={{ padding: '0.4rem 0.8rem', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '0.85rem', outline: 'none', background: 'white', minWidth: '150px', color: '#334155', fontWeight: 500 }}
                                                >
                                                    <option value="all">Todos</option>
                                                    <option value="pago">Pago</option>
                                                    <option value="a_vencer">A Vencer</option>
                                                    <option value="atrasado">Atrasado</option>
                                                    <option value="sem_faturamento">Sem Faturamento</option>
                                                    <option value="parcelada">Parcelado</option>
                                                    <option value="contestada">Contestado</option>
                                                </select>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Parallel Lists Grid */}
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                                        
                                        {/* Column 1: Faturas da UC (Commercial) */}
                                        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1.5px solid #f1f5f9', paddingBottom: '0.85rem' }}>
                                                <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                    <FileText size={18} color="var(--color-blue)" /> Faturas da UC
                                                </h4>
                                                <span style={{ fontSize: '0.75rem', color: 'var(--color-blue)', background: '#eff6ff', border: '1px solid #dbeafe', padding: '0.2rem 0.6rem', borderRadius: '20px', fontWeight: 700 }}>
                                                    {filteredInvoicesCommercial.length} fatura(s)
                                                </span>
                                            </div>

                                            {invoicesLoading ? (
                                                <div style={{ display: 'flex', justifyContent: 'center', padding: '3rem', color: '#64748b' }}>
                                                    <Loader2 className="animate-spin" size={24} />
                                                </div>
                                            ) : filteredInvoicesCommercial.length === 0 ? (
                                                <div style={{ textAlign: 'center', padding: '4rem 1rem', color: '#94a3b8', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}>
                                                    <Info size={36} color="#cbd5e1" />
                                                    <span style={{ fontSize: '0.875rem', fontWeight: 500 }}>Nenhuma fatura comercial encontrada.</span>
                                                </div>
                                            ) : (
                                                <div style={{ overflowX: 'auto', maxHeight: '420px', overflowY: 'auto' }}>
                                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem', tableLayout: 'fixed' }}>
                                                        <thead>
                                                            <tr style={{ borderBottom: '2px solid #e2e8f0', color: '#64748b', textAlign: 'left', position: 'sticky', top: 0, background: 'white', zIndex: 10 }}>
                                                                <th style={{ width: '28%', padding: '0.75rem 0.5rem', fontWeight: 700, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Mês Ref.</th>
                                                                <th style={{ width: '25%', padding: '0.75rem 0.5rem', fontWeight: 700, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Valor</th>
                                                                <th style={{ width: '27%', padding: '0.75rem 0.5rem', fontWeight: 700, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Status</th>
                                                                <th style={{ width: '20%', padding: '0.75rem 0.5rem', fontWeight: 700, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Ações</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {filteredInvoicesCommercial.map(inv => (
                                                                <tr key={inv.id} style={{ borderBottom: '1px solid #f1f5f9', transition: 'background 0.2s' }} onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'} onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                                                                    <td style={{ padding: '0.85rem 0.5rem', fontWeight: 600, color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                        {formatMonth(inv.mes_referencia)}
                                                                    </td>
                                                                    <td style={{ padding: '0.85rem 0.5rem', fontWeight: 700, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                        {Number(inv.valor_a_pagar) === 0 && inv.status === 'sem_faturamento' ? 'R$ 0,00' : formatCurrency(inv.valor_a_pagar)}
                                                                    </td>
                                                                    <td style={{ padding: '0.85rem 0.5rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                        {getStatusBadge(inv.status)}
                                                                    </td>
                                                                    <td style={{ padding: '0.85rem 0.5rem', textAlign: 'right' }}>
                                                                        <button 
                                                                            type="button" 
                                                                            onClick={() => {
                                                                                setInvoiceToEdit(inv);
                                                                                setShowInvoiceForm(true);
                                                                            }}
                                                                            style={{ padding: '0.4rem 0.8rem', border: '1.5px solid #cbd5e1', background: 'white', borderRadius: '8px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 700, color: '#475569', transition: 'all 0.2s' }}
                                                                            onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-blue)'; e.currentTarget.style.color = 'var(--color-blue)'; e.currentTarget.style.boxShadow = '0 2px 4px rgba(59, 130, 246, 0.1)'; }}
                                                                            onMouseLeave={e => { e.currentTarget.style.borderColor = '#cbd5e1'; e.currentTarget.style.color = '#475569'; e.currentTarget.style.boxShadow = 'none'; }}
                                                                        >
                                                                            Editar
                                                                        </button>
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}
                                        </div>

                                        {/* Column 2: Contas de Concessionária */}
                                        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1.5px solid #f1f5f9', paddingBottom: '0.85rem' }}>
                                                <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                    <Zap size={18} color="#eab308" /> Contas de Energia
                                                </h4>
                                                <span style={{ fontSize: '0.75rem', color: '#ca8a04', background: '#fef9c3', border: '1px solid #fef08a', padding: '0.2rem 0.6rem', borderRadius: '20px', fontWeight: 700 }}>
                                                    {filteredInvoicesConcessionaire.length} conta(s)
                                                </span>
                                            </div>

                                            {invoicesLoading ? (
                                                <div style={{ display: 'flex', justifyContent: 'center', padding: '3rem', color: '#64748b' }}>
                                                    <Loader2 className="animate-spin" size={24} />
                                                </div>
                                            ) : filteredInvoicesConcessionaire.length === 0 ? (
                                                <div style={{ textAlign: 'center', padding: '4rem 1rem', color: '#94a3b8', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}>
                                                    <Info size={36} color="#cbd5e1" />
                                                    <span style={{ fontSize: '0.875rem', fontWeight: 500 }}>Nenhuma conta de concessionária encontrada.</span>
                                                </div>
                                            ) : (
                                                <div style={{ overflowX: 'auto', maxHeight: '420px', overflowY: 'auto' }}>
                                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem', tableLayout: 'fixed' }}>
                                                        <thead>
                                                            <tr style={{ borderBottom: '2px solid #e2e8f0', color: '#64748b', textAlign: 'left', position: 'sticky', top: 0, background: 'white', zIndex: 10 }}>
                                                                <th style={{ width: '28%', padding: '0.75rem 0.5rem', fontWeight: 700, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Mês Ref.</th>
                                                                <th style={{ width: '25%', padding: '0.75rem 0.5rem', fontWeight: 700, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Valor</th>
                                                                <th style={{ width: '27%', padding: '0.75rem 0.5rem', fontWeight: 700, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Status</th>
                                                                <th style={{ width: '20%', padding: '0.75rem 0.5rem', fontWeight: 700, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Ações</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {filteredInvoicesConcessionaire.map(inv => {
                                                                const energyBillValue = Number(inv.valor_concessionaria) || ((Number(inv.tarifa_minima) || 0) + (Number(inv.iluminacao_publica) || 0) + (Number(inv.outros_lancamentos) || 0) + (Number(inv.consumo_reais) || 0));
                                                                const today = new Date().toISOString().split('T')[0];
                                                                const dueDate = inv.vencimento_concessionaria || inv.vencimento;
                                                                const isPastDue = dueDate && dueDate < today && inv.energy_bill_status !== 'pago';
                                                                return (
                                                                    <tr key={inv.id} style={{ borderBottom: '1px solid #f1f5f9', transition: 'background 0.2s' }} onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'} onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                                                                        <td style={{ padding: '0.85rem 0.5rem', fontWeight: 600, color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                            {formatMonth(inv.mes_referencia)}
                                                                        </td>
                                                                        <td style={{ padding: '0.85rem 0.5rem', fontWeight: 700, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                            {formatCurrency(energyBillValue)}
                                                                        </td>
                                                                        <td style={{ padding: '0.85rem 0.5rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                            {getEnergyStatusBadge(inv.energy_bill_status || 'pendente', isPastDue)}
                                                                        </td>
                                                                        <td style={{ padding: '0.85rem 0.5rem', textAlign: 'right' }}>
                                                                            <button 
                                                                                type="button" 
                                                                                onClick={() => {
                                                                                    setSelectedInvoiceForSummary(inv);
                                                                                    setShowSummaryModal(true);
                                                                                }}
                                                                                style={{ padding: '0.4rem 0.6rem', border: '1.5px solid #cbd5e1', background: 'white', borderRadius: '8px', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 700, color: '#475569', transition: 'all 0.2s', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                                                                                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-blue)'; e.currentTarget.style.color = 'var(--color-blue)'; e.currentTarget.style.boxShadow = '0 2px 4px rgba(59, 130, 246, 0.1)'; }}
                                                                                onMouseLeave={e => { e.currentTarget.style.borderColor = '#cbd5e1'; e.currentTarget.style.color = '#475569'; e.currentTarget.style.boxShadow = 'none'; }}
                                                                            >
                                                                                <Eye size={14} /> Visualizar
                                                                            </button>
                                                                        </td>
                                                                    </tr>
                                                                );
                                                            })}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}
                                        </div>

                                    </div>

                                    {/* Perfil de consumo de 12 meses (Plano do Originador, 12/11/2026):
                                        mediana e base do Start vêm do banco. */}
                                    {consumerUnit?.id && (
                                        <HistoricoConsumo
                                            ucId={consumerUnit.id}
                                            numerosUc={[consumerUnit.numero_uc, consumerUnit.numero_uc_anterior]}
                                            podeImportar
                                            recarregarEm={invoices.length}
                                        />
                                    )}
                                </div>

                            )}

                            {/* Tab Content: Comunicados */}
                            {activeTab === 'contrato' && (
                                <div>
                                    {ugSemAssinante && (
                                        <div className="ug-procuracao">
                                            <div className="ug-procuracao__head">
                                                <h4><FileSignature size={18} /> Procuração da UG</h4>
                                                <p>
                                                    UG sem assinante: o titular da conta é o fornecedor dono da usina. Ele assina só a <strong>Procuração</strong>, que autoriza a Associação a representá-lo na distribuidora para o cadastro do rateio. O Contrato de Adesão e o termo de transferência não se aplicam.
                                                </p>
                                            </div>
                                            <dl className="ug-procuracao__dados">
                                                <div>
                                                    <dt>Outorgante (assina)</dt>
                                                    <dd>{titularTermo.name}</dd>
                                                    <dd className="ug-procuracao__sub">
                                                        {titularProcuracao?.representante_nome ? `por ${titularProcuracao.representante_nome}` : (titularTermo.cpf_cnpj || '')}
                                                    </dd>
                                                </div>
                                                <div>
                                                    <dt>Envio para</dt>
                                                    <dd>{titularTermo.phone || 'sem telefone'}</dd>
                                                    <dd className="ug-procuracao__sub">{titularTermo.email || 'sem e-mail'}</dd>
                                                </div>
                                                <div>
                                                    <dt>UGs na procuração</dt>
                                                    <dd className="ug-procuracao__ucs">
                                                        {ucsProcuracaoUg.length ? ucsProcuracaoUg.map(u => (
                                                            <span key={u.id} className={u.id === consumerUnit.id ? 'is-atual' : undefined}>{u.numero_uc}</span>
                                                        )) : '—'}
                                                    </dd>
                                                </div>
                                            </dl>

                                            {pendenciaProcuracao && (
                                                <div role="alert" className="ug-procuracao__alerta">
                                                    <AlertCircle size={16} /> {pendenciaProcuracao}
                                                </div>
                                            )}

                                            {procuracoesTitular.length > 0 && (
                                                <ul className="ug-procuracao__historico">
                                                    {procuracoesTitular.slice(0, 3).map(sig => (
                                                        <li key={sig.id}>
                                                            <span className={`ug-procuracao__status is-${sig.status === 'signed' ? 'assinada' : sig.status === 'canceled' ? 'cancelada' : 'pendente'}`}>
                                                                {sig.status === 'signed' ? 'Assinada' : sig.status === 'canceled' ? 'Cancelada' : 'Aguardando assinatura'}
                                                            </span>
                                                            <span className="ug-procuracao__data">{new Date(sig.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
                                                            {(sig.short_url || sig.autentique_url) && sig.status !== 'canceled' && (
                                                                <button type="button" onClick={() => { navigator.clipboard.writeText(sig.short_url || sig.autentique_url); showAlert('Link copiado!', 'success'); }}>
                                                                    Copiar link
                                                                </button>
                                                            )}
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}

                                            <button
                                                type="button"
                                                className="ug-procuracao__enviar"
                                                onClick={enviarProcuracaoUg}
                                                disabled={enviandoProcuracao || !!pendenciaProcuracao}
                                            >
                                                {enviandoProcuracao ? <Loader2 size={16} className="spin-animation" /> : <Send size={16} />}
                                                {enviandoProcuracao ? 'Gerando e enviando...' : (procuracoesTitular.some(p => p.status !== 'canceled') ? 'Gerar e enviar nova Procuração' : 'Gerar e enviar Procuração')}
                                            </button>

                                            {enviandoProcuracao && titularProcuracao && (
                                                <ProcuracaoAssinante subscriber={titularProcuracao} consumerUnits={ucsProcuracaoUg} branding={branding} />
                                            )}
                                        </div>
                                    )}

                                    {!ugSemAssinante && (<>
                                    <div style={{ background: 'white', padding: '1.5rem', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '1.5rem' }}>
                                        <h4 style={{ margin: '0 0 0.4rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#1e293b' }}>
                                            <FileSignature size={18} /> Termo de transferência de titularidade
                                        </h4>
                                        <p style={{ margin: '0 0 1rem 0', fontSize: '0.82rem', color: '#64748b' }}>
                                            O titular da conta na distribuidora autoriza o assinante a transferir a UC para o próprio nome. O titular assina; o assinante assina como ciente de que a UC deixa de receber créditos e de que o compensado até a transferência continua devido.
                                        </p>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.75rem' }}>
                                            {[
                                                { rotulo: 'UC', valor: formData.numero_uc || '—', detalhe: formData.concessionaria || '' },
                                                { rotulo: 'Titular da conta (assina)', valor: titularTermo?.name || 'não informado', detalhe: titularTermo?.cpf_cnpj || 'Titular da Fatura, na aba Geral' },
                                                { rotulo: 'Assinante (ciente)', valor: assinanteTermo?.name || 'não vinculado', detalhe: assinanteTermo?.cpf_cnpj || '' }
                                            ].map(item => (
                                                <div key={item.rotulo} style={{ padding: '0.8rem 1rem', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
                                                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{item.rotulo}</div>
                                                    <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#0f172a', marginTop: '0.2rem' }}>{item.valor}</div>
                                                    {item.detalhe && <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>{item.detalhe}</div>}
                                                </div>
                                            ))}
                                        </div>
                                        {pendenciaTermo && (
                                            <div style={{ marginTop: '1rem', padding: '0.8rem 1rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', fontSize: '0.83rem', color: '#92400e', display: 'flex', gap: '0.5rem' }}>
                                                <AlertCircle size={18} style={{ flexShrink: 0 }} /> {pendenciaTermo}
                                            </div>
                                        )}
                                    </div>

                                    <div style={{ background: 'white', padding: '1.5rem', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '1.5rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                                            <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#1e293b', flexWrap: 'wrap' }}>
                                                Minuta
                                                {termoEditado && (
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.6rem', borderRadius: '999px', background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: '0.72rem', fontWeight: 700 }}>
                                                        <AlertCircle size={13} /> editada à mão, não acompanha os cadastros
                                                    </span>
                                                )}
                                            </h4>
                                            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                                                {termoEditado && (
                                                    <button type="button" onClick={() => setTermoDraft('')} style={{ padding: '0.6rem 1rem', background: 'white', color: '#92400e', border: '1px solid #fde68a', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', fontSize: '0.85rem' }}>
                                                        Descartar edições
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    disabled={gerandoTermo || enviandoTermo}
                                                    onClick={gerarMinutaTermo}
                                                    style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.6rem 1rem', background: 'white', color: '#3b82f6', border: '1px solid #bfdbfe', borderRadius: '10px', fontWeight: 600, cursor: gerandoTermo || enviandoTermo ? 'not-allowed' : 'pointer', fontSize: '0.85rem', opacity: gerandoTermo || enviandoTermo ? 0.6 : 1 }}
                                                >
                                                    {gerandoTermo ? <><Loader2 size={15} className="spin-animation" /> Gerando...</> : <><RefreshCcw size={15} /> Gerar minuta</>}
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={enviandoTermo || gerandoTermo || !!pendenciaTermo}
                                                    onClick={enviarTermoTransferencia}
                                                    style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1.2rem', background: enviandoTermo || pendenciaTermo ? '#94a3b8' : '#3b82f6', color: 'white', border: 'none', borderRadius: '10px', fontWeight: 700, cursor: enviandoTermo || gerandoTermo || pendenciaTermo ? 'not-allowed' : 'pointer', fontSize: '0.85rem' }}
                                                >
                                                    {enviandoTermo ? <><Loader2 size={16} className="spin-animation" /> Enviando...</> : <><Send size={16} /> Gerar e enviar</>}
                                                </button>
                                            </div>
                                        </div>
                                        <textarea
                                            value={textoTermoAtual()}
                                            onChange={e => setTermoDraft(e.target.value)}
                                            spellCheck={false}
                                            style={{ width: '100%', minHeight: '420px', padding: '1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontFamily: 'Georgia, serif', fontSize: '0.85rem', lineHeight: 1.5, boxSizing: 'border-box', resize: 'vertical' }}
                                        />
                                    </div>

                                    </>)}

                                    <div style={{ background: 'white', padding: '1.5rem', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                        <h4 style={{ margin: '0 0 1rem 0', color: '#1e293b' }}>Termos desta UC</h4>
                                        {carregandoTermos ? (
                                            <p style={{ margin: 0, color: '#94a3b8', fontSize: '0.85rem' }}>Carregando...</p>
                                        ) : assinaturasTermo.length === 0 ? (
                                            <p style={{ margin: 0, color: '#94a3b8', fontSize: '0.85rem' }}>Nenhum termo enviado para assinatura.</p>
                                        ) : (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                                {assinaturasTermo.map(sig => {
                                                    const rotuloStatus = { pending: 'Aguardando assinatura', signed: 'Assinado', rejected: 'Recusado', refused: 'Recusado', canceled: 'Cancelado', cancelled: 'Cancelado' }[sig.status] || sig.status;
                                                    const corStatus = { pending: '#b45309', signed: '#047857', rejected: '#b91c1c', refused: '#b91c1c', canceled: '#64748b', cancelled: '#64748b' }[sig.status] || '#475569';
                                                    const link = sig.short_url || sig.autentique_url;
                                                    return (
                                                        <div key={sig.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', padding: '0.8rem 1rem', border: '1px solid #f1f5f9', borderRadius: '10px', flexWrap: 'wrap' }}>
                                                            <div style={{ minWidth: 0 }}>
                                                                <div style={{ fontWeight: 600, color: '#1e293b', fontSize: '0.88rem', wordBreak: 'break-all' }}>{sig.document_name || 'Termo de transferência'}</div>
                                                                <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                                                                    {new Date(sig.created_at).toLocaleString('pt-BR')} · <span style={{ color: corStatus, fontWeight: 700 }}>{rotuloStatus}</span>
                                                                </div>
                                                            </div>
                                                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                                {link && (
                                                                    <a href={link} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.8rem', border: '1px solid #bfdbfe', borderRadius: '10px', color: '#3b82f6', fontSize: '0.8rem', fontWeight: 600, textDecoration: 'none' }}>
                                                                        <ExternalLink size={14} /> Abrir
                                                                    </a>
                                                                )}
                                                                {sig.status === 'pending' && (
                                                                    <button type="button" disabled={cancelandoTermo === sig.id} onClick={() => cancelarTermo(sig)} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.8rem', border: '1px solid #fecaca', borderRadius: '10px', background: '#fef2f2', color: '#b91c1c', cursor: cancelandoTermo === sig.id ? 'not-allowed' : 'pointer', fontSize: '0.8rem', fontWeight: 600 }}>
                                                                        <Ban size={14} /> {cancelandoTermo === sig.id ? 'Cancelando...' : 'Cancelar'}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>

                                    {enviandoTermo && (
                                        <ContratoTransferencia texto={textoTermoAtual()} branding={branding} />
                                    )}
                                </div>
                            )}

                            {activeTab === 'comunicados' && (
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', height: '100%' }}>
                                    {/* Left: WhatsApp Composer */}
                                    <div style={{ background: '#f0fdf4', padding: '1.5rem', borderRadius: '12px', border: '1px solid #dcfce7', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <h4 style={{ margin: 0, fontSize: '1rem', color: '#166534', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <MessageCircle size={20} /> Enviar WhatsApp
                                            </h4>
                                            <div style={{ fontSize: '0.8rem', color: '#15803d', fontWeight: 600, background: '#dcfce7', padding: '0.25rem 0.75rem', borderRadius: '20px' }}>
                                                {subscribers.find(s => s.id === formData.subscriber_id)?.phone || 'Sem Telefone'}
                                            </div>
                                        </div>

                                        <div style={{ flex: 1, position: 'relative' }}>
                                            <textarea
                                                value={manualMessage}
                                                onChange={e => setManualMessage(e.target.value)}
                                                placeholder="Digite sua mensagem aqui..."
                                                style={{
                                                    width: '100%', height: '200px', padding: '1rem', border: '1px solid #bbf7d0', borderRadius: '12px', outline: 'none', fontSize: '0.95rem', resize: 'none', background: 'white'
                                                }}
                                            />
                                            <div style={{ position: 'absolute', bottom: '1rem', left: '1rem', right: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                    <label style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.4rem 0.8rem', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', color: '#166534', fontSize: '0.85rem', fontWeight: 600 }}>
                                                        <Paperclip size={16} /> {manualFile ? manualFile.name.substring(0, 15) + '...' : 'Anexo'}
                                                        <input type="file" style={{ display: 'none' }} onChange={e => setManualFile(e.target.files[0])} />
                                                    </label>
                                                    {manualFile && (
                                                        <button type="button" onClick={() => setManualFile(null)} style={{ padding: '0.4rem', color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer' }}>
                                                            <Trash2 size={16} />
                                                        </button>
                                                    )}
                                                </div>
                                                <button
                                                    type="button"
                                                    disabled={isSendingManualWA || !manualMessage.trim()}
                                                    onClick={handleSendManualWA}
                                                    style={{
                                                        display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 1.5rem', background: '#22c55e', color: 'white', border: 'none', borderRadius: '10px', fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(34, 197, 94, 0.4)'
                                                    }}
                                                >
                                                    {isSendingManualWA ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                                                    Enviar
                                                </button>
                                            </div>
                                        </div>
                                        <p style={{ margin: 0, fontSize: '0.75rem', color: '#166534', opacity: 0.8 }}>
                                            * A mensagem será enviada diretamente para o WhatsApp do assinante vinculado.
                                        </p>
                                    </div>

                                    {/* Right: History Preview */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxHeight: '400px' }}>
                                        <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <HistoryIcon size={20} color="var(--color-blue)" /> Últimas Interações
                                        </h4>
                                        <div style={{ flex: 1, overflowY: 'auto', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                            {consumerUnit?.id ? (
                                                <HistoryTimeline
                                                    entityType="uc"
                                                    entityId={consumerUnit.id}
                                                    isInline={true}
                                                    compact={true}
                                                    hideHeader={true}
                                                    refreshTrigger={historyRefreshTrigger}
                                                />
                                            ) : (
                                                <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b', fontSize: '0.85rem' }}>
                                                    Salve a UC para visualizar o histórico.
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}

                    {/* Rodape de acoes: fixo no fundo da rolagem */}
                    <div className="uc-modal__footer">
                        <div>
                            {consumerUnit?.id && onDelete && (
                                <button
                                    type="button"
                                    onClick={handleDelete}
                                    className="uc-modal__btn-danger"
                                >
                                    Excluir Unidade
                                </button>
                            )}
                        </div>
                        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                            <button
                                type="button"
                                onClick={onClose}
                                className="uc-modal__btn-ghost"
                            >
                                Cancelar
                            </button>
                            <button
                                type="submit"
                                disabled={loading}
                                className="uc-modal__btn-primary"
                            >
                                {loading ? 'Salvando...' : 'Salvar Unidade'}
                            </button>
                        </div>
                    </div>
                        </form>
                    </div>
                </div>
            </div>

            {acionarDistribuidora && consumerUnit?.id && (
                <AcionarDistribuidoraModal
                    consumerUnitId={consumerUnit.id}
                    tiposPermitidos={['consulta', 'reclamacao']}
                    titulo={`Acionar a distribuidora · UC ${formData.numero_uc || ''}`}
                    onClose={() => setAcionarDistribuidora(false)}
                    onAcionado={() => setHistoryRefreshTrigger((n) => n + 1)}
                />
            )}

            {showHistory && consumerUnit?.id && (
                <HistoryTimeline
                    entityType="uc"
                    entityId={consumerUnit.id}
                    entityName={`UC: ${formData.numero_uc} - ${subscriberName}`}
                    onClose={() => setShowHistory(false)}
                    isInline={false}
                    refreshTrigger={historyRefreshTrigger}
                />
            )}

            {/* Credentials Pop-up Modal */}
            {showCredentialsModal && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(8px)',
                    display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1100,
                    animation: 'fadeIn 0.2s ease-out'
                }}>
                    <div style={{
                        background: 'white', borderRadius: '16px', width: '90%', maxWidth: '400px',
                        padding: '2rem', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)',
                        position: 'relative'
                    }}>
                        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
                            <div style={{
                                width: '48px', height: '48px', background: '#fff7ed', borderRadius: '12px',
                                display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1rem',
                                color: '#f97316'
                            }}>
                                <Key size={24} />
                            </div>
                            <h4 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', margin: 0 }}>
                                {editingCredentialsType === 'usina' ? 'Credenciais da Usina' : 'Credenciais do Titular'}
                            </h4>
                            <p style={{ fontSize: '0.85rem', color: '#64748b', marginTop: '0.25rem' }}>
                                {editingCredentialsType === 'usina' 
                                    ? (usinas.find(u => u.id === formData.usina_id)?.name || 'Portal da Usina')
                                    : ((subscribers.find(s => s.id === formData.titular_fatura_id) || suppliers.find(s => s.id === formData.titular_fornecedor_id))?.name || 'Portal da concessionária')
                                }
                            </p>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                            {/* A URL do portal não é cadastrada: ela vive no driver da
                                concessionária (scraper/drivers/), junto com os seletores
                                que dependem dela. Aqui só entra o que varia por titular. */}
                            <div>
                                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: '0.4rem' }}>CPF / CNPJ do titular</label>
                                <input
                                    type="text"
                                    value={tempCredentials?.login || ''}
                                    onChange={e => setTempCredentials({
                                        ...tempCredentials,
                                        login: e.target.value
                                    })}
                                    placeholder="000.000.000-00 ou 00.000.000/0000-00"
                                    style={{ width: '100%', padding: '0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none' }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: '0.4rem' }}>Senha</label>
                                <div style={{ position: 'relative' }}>
                                    <input
                                        type={showPassword ? "text" : "password"}
                                        value={tempSenha}
                                        onChange={e => setTempSenha(e.target.value)}
                                        placeholder="Preencha só para trocar a senha"
                                        style={{ width: '100%', padding: '0.7rem', paddingRight: '2.5rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none' }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword(!showPassword)}
                                        style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '0.2rem' }}
                                    >
                                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div style={{ marginTop: '2rem', display: 'flex', gap: '0.8rem' }}>
                            <button
                                type="button"
                                onClick={() => setShowCredentialsModal(false)}
                                style={{ flex: 1, padding: '0.75rem', background: '#f8fafc', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}
                            >
                                Fechar
                            </button>
                            <button
                                type="button"
                                onClick={async () => {
                                    setLoading(true);
                                    try {
                                        if (editingCredentialsType === 'titular') {
                                            if (!formData.titular_fatura_id && !formData.titular_fornecedor_id) return;
                                            const { error } = await supabase
                                                .from('subscribers')
                                                .update({ portal_credentials: semSenha(tempCredentials) })
                                                .eq('id', formData.titular_fatura_id);

                                            if (error) throw error;

                                            // A senha vai cifrada, por fora da linha.
                                            if (tempSenha) {
                                                await salvarSenhaPortal(formData.titular_fornecedor_id ? 'suppliers' : 'subscribers', formData.titular_fornecedor_id || formData.titular_fatura_id, tempSenha);
                                                setTempSenha('');
                                            }

                                            setSubscribers(prev => prev.map(s => 
                                                s.id === formData.titular_fatura_id 
                                                    ? { ...s, portal_credentials: semSenha(tempCredentials) }
                                                    : s
                                            ));
                                            showAlert('Credenciais do titular salvas com sucesso!', 'success');
                                        } else if (editingCredentialsType === 'usina') {
                                            if (!formData.usina_id) return;
                                            const { error } = await supabase
                                                .from('usinas')
                                                .update({ portal_credentials: semSenha(tempCredentials) })
                                                .eq('id', formData.usina_id);

                                            if (error) throw error;

                                            // A senha vai cifrada, por fora da linha.
                                            if (tempSenha) {
                                                await salvarSenhaPortal('usinas', formData.usina_id, tempSenha);
                                                setTempSenha('');
                                            }

                                            setUsinas(prev => prev.map(u => 
                                                u.id === formData.usina_id 
                                                    ? { ...u, portal_credentials: semSenha(tempCredentials) }
                                                    : u
                                            ));
                                            showAlert('Credenciais da usina salvas com sucesso!', 'success');
                                        }
                                        setShowCredentialsModal(false);
                                    } catch (err) {
                                        showAlert('Erro ao salvar credenciais: ' + err.message, 'error');
                                    } finally {
                                        setLoading(false);
                                    }
                                }}
                                style={{ flex: 1, padding: '0.75rem', background: '#22c55e', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(34, 197, 94, 0.2)' }}
                            >
                                Salvar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showInvoicesModal && (
                <UCInvoicesModal
                    uc={consumerUnit}
                    onClose={() => setShowInvoicesModal(false)}
                />
            )}

            {showIssueInvoiceModal && (
                <InvoiceFormModal
                    ucs={[consumerUnit]}
                    onClose={() => setShowIssueInvoiceModal(false)}
                    onSave={() => {
                        setShowIssueInvoiceModal(false);
                        setShowInvoicesModal(true);
                    }}
                />
            )}
            {showManualUploadModal && (
                <ManualInvoiceUploadModal
                    uc={consumerUnit} // full consumer unit object needs to match
                    onClose={() => setShowManualUploadModal(false)}
                    onSuccess={(newInvoice) => {
                        setShowManualUploadModal(false);
                        setInvoiceToEdit(newInvoice);
                        setShowInvoiceForm(true);
                    }}
                />
            )}

            {showInvoiceForm && (
                <InvoiceFormModal
                    invoice={invoiceToEdit}
                    ucs={[consumerUnit]}
                    onClose={() => {
                        setShowInvoiceForm(false);
                        setInvoiceToEdit(null);
                    }}
                    onSave={() => {
                        setShowInvoiceForm(false);
                        setInvoiceToEdit(null);
                        setShowInvoicesModal(true);
                    }}
                />
            )}

            {showZeroInvoiceModal && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000
                }}>
                    <div style={{
                        background: 'white', padding: '2rem', borderRadius: '16px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
                        width: '90%', maxWidth: '400px', display: 'flex', flexDirection: 'column', gap: '1.5rem'
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: '#1e293b' }}>Emitir Fatura Zerada</h3>
                            <button onClick={() => setShowZeroInvoiceModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                                <X size={20} />
                            </button>
                        </div>

                        <div>
                            <p style={{ margin: '0 0 1rem 0', fontSize: '0.875rem', color: '#64748b' }}>
                                Informe o mês de referência (MM/AAAA) para a fatura avulsa zerada.
                            </p>
                            <label style={{ display: 'block', fontSize: '0.75rem', color: '#64748b', fontWeight: 700, marginBottom: '0.5rem', textTransform: 'uppercase' }}>Mês Referência</label>
                            <input
                                type="text"
                                value={zeroInvoiceMonth}
                                onChange={(e) => {
                                    let val = e.target.value.replace(/\D/g, '');
                                    if (val.length > 2) val = val.substring(0, 2) + '/' + val.substring(2, 6);
                                    setZeroInvoiceMonth(val.substring(0, 7));
                                }}
                                placeholder="03/2026"
                                style={{
                                    width: '100%', padding: '0.75rem', borderRadius: '8px', border: '1px solid #e2e8f0',
                                    fontSize: '1rem', outline: 'none', transition: 'border-color 0.2s',
                                    color: '#0f172a'
                                }}
                                onFocus={(e) => e.target.style.borderColor = '#fb923c'}
                                onBlur={(e) => e.target.style.borderColor = '#e2e8f0'}
                            />
                        </div>

                        <div style={{ display: 'flex', gap: '0.75rem' }}>
                            <button
                                onClick={() => setShowZeroInvoiceModal(false)}
                                style={{ flex: 1, padding: '0.75rem', borderRadius: '8px', border: '1px solid #e2e8f0', background: '#f8fafc', color: '#475569', fontWeight: 700, cursor: 'pointer' }}
                            >
                                Cancelar
                            </button>
                            <button
                                onClick={handleConfirmZeroInvoice}
                                style={{ flex: 1, padding: '0.75rem', borderRadius: '8px', border: 'none', background: '#fb923c', color: 'white', fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(251, 146, 60, 0.2)' }}
                            >
                                Confirmar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showNewUsinaModal && (
                <PowerPlantModal
                    usina={{
                        supplier_id: formData.titular_fornecedor_id || '',
                        concessionaria: formData.concessionaria || '',
                        unidade_geradora: formData.numero_uc || '',
                        name: `Usina ${formData.numero_uc || ''}`.trim()
                    }}
                    onClose={() => setShowNewUsinaModal(false)}
                    onSave={(novaUsina) => {
                        setUsinas(prev => [...prev, novaUsina]);
                        setFormData(prev => ({ ...prev, usina_id: novaUsina.id }));
                        setShowNewUsinaModal(false);
                        showAlert('Usina criada com sucesso e já vinculada à UC.', 'success');
                    }}
                />
            )}

            {activeSubscriberForModal && (
                <SubscriberModal
                    key={activeSubscriberForModal.id}
                    subscriber={activeSubscriberForModal}
                    onClose={() => setActiveSubscriberForModal(null)}
                    onSave={handleSubscriberSaved}
                />
            )}

            {showSummaryModal && selectedInvoiceForSummary && (
                <InvoiceSummaryModal
                    invoice={selectedInvoiceForSummary}
                    consumerUnit={consumerUnit}
                    onClose={() => {
                        setShowSummaryModal(false);
                        setSelectedInvoiceForSummary(null);
                    }}
                    onPaymentSuccess={fetchUCInvoices}
                />
            )}

            {/* Prazo de acompanhamento da conta final. Depois do desligamento a
                concessionaria ainda emite a conta proporcional -- e as vezes contas
                de periodo posterior, que nao sao devidas. Sem prazo, a UC sai da
                fila do robo na hora e ninguem descobre. */}
            {pedirAcompanhamento && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1300, backdropFilter: 'blur(4px)' }}>
                    <div style={{ background: 'white', borderRadius: '12px', width: '90%', maxWidth: '480px', padding: '1.5rem', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                        <h3 style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#1e293b', marginBottom: '0.6rem' }}>
                            Até quando acompanhar a conta desta UC?
                        </h3>
                        <p style={{ fontSize: '0.85rem', color: '#475569', lineHeight: 1.45, marginBottom: '1rem' }}>
                            UC encerrada sai da fila do robô. Mas a concessionária ainda emite a
                            <strong> conta final proporcional</strong>, que é devida. Informe até quando
                            continuar buscando — depois dessa data ela sai sozinha.
                        </p>
                        <label style={{ display: 'block', fontSize: '0.8rem', color: '#64748b', fontWeight: 600, marginBottom: '0.3rem' }}>
                            Acompanhar conta até
                        </label>
                        <input
                            type="date"
                            value={dataAcompanhamento}
                            onChange={e => setDataAcompanhamento(e.target.value)}
                            style={{ width: '100%', padding: '0.6rem', border: '1px solid #e2e8f0', borderRadius: '8px', marginBottom: '0.4rem' }}
                        />
                        <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: '1.2rem' }}>
                            Sugestão: 90 dias (cerca de 3 ciclos de faturamento).
                        </div>
                        <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                onClick={() => setPedirAcompanhamento(false)}
                                style={{ padding: '0.6rem 1rem', background: 'white', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
                            >
                                Não acompanhar
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setFormData(prev => ({ ...prev, acompanhar_conta_ate: dataAcompanhamento }));
                                    setPedirAcompanhamento(false);
                                }}
                                disabled={!dataAcompanhamento}
                                style={{ padding: '0.6rem 1rem', background: dataAcompanhamento ? 'var(--color-blue, #2563eb)' : '#cbd5e1', border: 'none', borderRadius: '8px', color: 'white', fontWeight: 700, cursor: dataAcompanhamento ? 'pointer' : 'not-allowed' }}
                            >
                                Confirmar prazo
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
