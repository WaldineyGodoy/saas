import { useState, useEffect, useCallback, useRef } from 'react';
import { addMonths, subMonths, endOfMonth, format, parseISO } from 'date-fns';
import { supabase } from '../lib/supabase';
import { ucEncerrada } from '../lib/ucStatus';
import { calcularCapacidade, ocupacaoDaGeracao, resumoCapacidadeMensal } from '../lib/capacidade';
import { ucsOcupandoUsina, resumoReserva, textoReserva } from '../lib/reservaUsina';
import OcupacaoMensalUsina from './OcupacaoMensalUsina';
import { useGeracaoMensal } from '../hooks/useGeracaoMensal';
import CronogramaObraUsina from './CronogramaObraUsina';
import AlertasWhatsappUsina from './AlertasWhatsappUsina';
import InformeRepasseUsina from './InformeRepasseUsina';
import { alertasParaGravar, inversoresParaGravar, ehSnDatalogger } from '../lib/alertasUsina';
import { etapasParaPagina } from '../lib/cronogramaObra';
import { fetchAddressByCep, fetchOfferData, sendWhatsapp, shortenLink, salvarSenhaPortal, semSenha, createAutentiqueDocument, cancelAutentiqueDocument } from '../lib/api';
import IrradianceChart from './IrradianceChart';
import { useUI } from '../contexts/UIContext';
import { 
    ChevronDown, ChevronUp, MapPin, Zap, Settings, DollarSign, Users, BarChart, Trash2, Save, X, 
    GripVertical, Key, Eye, EyeOff, Download, FileText, Maximize2, Minimize2, 
    LayoutDashboard, Activity, Wallet2, Link, Globe, AlertCircle, Calendar, CheckCircle, RefreshCcw, MessageSquare,
    Paperclip, Send, Loader2, Info, History, Clock, User, Mail, Smartphone, Search, CreditCard,
    Percent, SlidersHorizontal, ArrowUpDown, Check, Building2, UploadCloud, FileSignature, Ban, ExternalLink, Plus
} from 'lucide-react';
import HistoryTimeline from './HistoryTimeline';
import ContratoUsina from './ContratoUsina';
import ContratoGestaoUsina from './ContratoGestaoUsina';
import { mesclarCondicoesGestao } from '../lib/condicoesGestao';
import { periodoLeituraUcs, faturasDoPeriodo } from '../lib/periodoRepasse';
import { baixarPdfContratoUsina, CONTRATOS_USINA, DEFAULTS_USINA, gerarPdfContratoUsinaBase64 } from '../lib/contratosUsina';
import { termosContratoDoPlano, CHAVES_CONTRATO_DO_PLANO, planoAceitaUsina } from '../lib/planoUsina';
import { paraNumero } from '../lib/contratoBase';
import { useAuth } from '../contexts/AuthContext';
import { normalizarPrioridade, podeDefinirPrioridade, PRIORIDADE_MIN, PRIORIDADE_MAX } from '../lib/prioridadeUsina';
import { useBranding } from '../contexts/BrandingContext';
import {
    DndContext,
    closestCorners,
    PointerSensor,
    useSensor,
    useSensors,
    useSensors as useDndSensors,
    useDroppable,
} from '@dnd-kit/core';
import {
    arrayMove,
    SortableContext,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy,
    useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import UCInvoicesModal from './UCInvoicesModal';
import ConsumerUnitModal from './ConsumerUnitModal';
import SupplierModal from './SupplierModal';

// Global styles for the modal
const modalStyles = `
    @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
    
    .power-plant-modal * {
        font-family: 'Manrope', sans-serif;
    }

    @keyframes fadeIn {
        from { opacity: 0; transform: translateY(10px); }
        to { opacity: 1; transform: translateY(0); }
    }

    @keyframes slideDown {
        from { opacity: 0; transform: translateY(-20px); }
        to { opacity: 1; transform: translateY(0); }
    }

    .custom-scrollbar::-webkit-scrollbar {
        width: 6px;
        height: 6px;
    }
    .custom-scrollbar::-webkit-scrollbar-track {
        background: transparent;
    }
    .custom-scrollbar::-webkit-scrollbar-thumb {
        background: #cbd5e1;
        border-radius: 10px;
    }
    .custom-scrollbar::-webkit-scrollbar-thumb:hover {
        background: #94a3b8;
    }
`;

const normUG = (u) => String(u || '').replace(/\D/g, '');

const resolveGeradoraUC = (selected = [], available = [], ugNum = '') => {
    const cleanNum = normUG(ugNum);
    return (selected || []).find(uc => uc.tipo_unidade === 'geradora') ||
           (selected || []).find(uc => cleanNum && normUG(uc.numero_uc) === cleanNum) ||
           (available || []).find(uc => cleanNum && normUG(uc.numero_uc) === cleanNum) ||
           null;
};

// Droppable Column Component for Drag and Drop between columns
const DroppableColumn = ({ id, children, style, className }) => {
    const { setNodeRef, isOver } = useDroppable({ id });
    return (
        <div 
            ref={setNodeRef} 
            style={{
                ...style,
                backgroundColor: isOver ? '#f1f5f9' : style.backgroundColor,
                borderColor: isOver ? '#cbd5e1' : style.borderColor,
                transition: 'all 0.2s ease'
            }}
            className={className}
        >
            {children}
        </div>
    );
};

// Sortable UC Item Component
const SortableUCItem = ({ uc, index, onToggle, geracaoEstimada, onPreview, subscribers, isFixed, isAvailable = false }) => {
    const { branding } = useBranding();
    const isDisconnected = uc.status === 'desconectado' || uc.status === 'cancelado';
    const percentage = (geracaoEstimada > 0 && !isDisconnected) ? ((uc.franquia / geracaoEstimada) * 100).toFixed(2) : (isDisconnected ? '0.00' : null);
    const subscriber = (uc.titular_fatura_id ? subscribers?.find(s => s.id === uc.titular_fatura_id) : null) || subscribers?.find(s => s.id === uc.subscriber_id);
    const mainSubscriber = subscribers?.find(s => s.id === uc.subscriber_id);
    
    const getStatusStyle = (status) => {
        const map = {
            'ativo': { color: '#059669', bg: '#ecfdf5', label: 'Ativo' },
            'desconectado': { color: '#e11d48', bg: '#fff1f2', label: 'Desconectado' },
            'em_ativacao': { color: '#2563eb', bg: '#eff6ff', label: 'Aguardando Conexão' },
            'vinculado': { color: '#4f46e5', bg: '#e0e7ff', label: 'Vinculado a Usina' },
            'ativacao': { color: '#2563eb', bg: '#eff6ff', label: 'Ativação' },
            'em_atraso': { color: '#d97706', bg: '#fffbeb', label: 'Em Atraso' },
            'cancelado': { color: '#475569', bg: '#f1f5f9', label: 'Cancelado' },
            'cancelado_inadimplente': { color: '#475569', bg: '#f1f5f9', label: 'Cancelado Inad.' },
            'aguardando_conexao': { color: branding?.primary_color || '#3b82f6', bg: (branding?.primary_color || '#3b82f6') + '10', label: 'Lista de Rateio' },
            'sem_geracao': { color: '#64748b', bg: '#f8fafc', label: 'Sem Geração' },
            'em_transf_titularidade': { color: '#0ea5e9', bg: '#f0f9ff', label: 'Transf. Titularidade' },
        };
        return map[status] || { color: '#64748b', bg: '#f8fafc', label: status?.replace(/_/g, ' ') || 'N/A' };
    };

    const statusStyle = getStatusStyle(uc.status);

    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging
    } = useSortable({
        id: uc.id,
        disabled: isFixed
    });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        display: 'flex',
        alignItems: 'center',
        gap: '1rem',
        padding: '1rem',
        border: '1px solid #e2e8f0',
        borderRadius: '12px',
        background: 'white',
        cursor: 'default',
        boxShadow: isDragging ? `0 10px 25px ${(branding?.primary_color || '#3b82f6')}33` : '0 2px 4px rgba(0,0,0,0.02)',
        zIndex: isDragging ? 100 : 1,
        position: 'relative',
        marginBottom: '0.75rem',
        opacity: (uc.status === 'desconectado' || uc.status === 'cancelado') ? 0.7 : 1,
        borderStyle: (uc.status === 'desconectado' || uc.status === 'cancelado') ? 'dashed' : 'solid',
        backgroundColor: (uc.status === 'desconectado' || uc.status === 'cancelado') ? '#f8fafc' : 'white'
    };

    const isGeradora = uc.tipo_unidade === 'geradora';

    return (
        <div 
            ref={setNodeRef} 
            style={style}
            className="uc-card-hover"
        >
            <style>{`
                .uc-card-hover:hover {
                    border-color: ${branding?.primary_color || '#3b82f6'} !important;
                    box-shadow: 0 4px 12px ${(branding?.primary_color || '#3b82f6')}15 !important;
                }
            `}</style>
            
            {!isFixed && (
                <div {...attributes} {...listeners} style={{ cursor: 'grab', display: 'flex', alignItems: 'center', color: '#94a3b8' }}>
                    <GripVertical size={20} />
                </div>
            )}
            
            {isFixed && (
                <div style={{ width: '20px' }} />
            )}

            {!isAvailable ? (
                <div style={{ 
                    width: '32px', 
                    height: '32px', 
                    borderRadius: '10px', 
                    background: isGeradora ? '#fef3c7' : (branding?.primary_color || '#3b82f6') + '15', 
                    color: isGeradora ? '#92400e' : (branding?.primary_color || '#3b82f6'), 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center', 
                    fontSize: '0.85rem', 
                    fontWeight: '800',
                    border: `1px solid ${isGeradora ? '#fcd34d' : (branding?.primary_color || '#3b82f6') + '30'}`
                }}>
                    {index + 1}
                </div>
            ) : (
                <div style={{ 
                    width: '32px', 
                    height: '32px', 
                    borderRadius: '10px', 
                    background: '#f1f5f9', 
                    color: '#64748b', 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center', 
                    fontSize: '0.85rem', 
                    fontWeight: '800',
                    border: '1px solid #cbd5e1'
                }}>
                    <Zap size={16} />
                </div>
            )}

            <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}>
                    <div style={{ fontWeight: '800', color: '#1e293b', fontSize: '1rem', letterSpacing: '-0.01em' }}>{uc.numero_uc}</div>
                    <span style={{ 
                        fontSize: '0.65rem', 
                        padding: '0.15rem 0.5rem', 
                        borderRadius: '6px', 
                        background: isGeradora ? '#fef3c7' : '#e0f2fe', 
                        color: isGeradora ? '#92400e' : '#075985', 
                        fontWeight: 800, 
                        textTransform: 'uppercase',
                        letterSpacing: '0.02em'
                    }}>
                        {/* UG de telhado arrendado se comporta como geradora na
                            geração e como beneficiária no faturamento — quem olha
                            a lista precisa distinguir as duas. */}
                        {isGeradora && uc.fatura_consumo_terceiro
                            ? 'Geradora + consumo de terceiro'
                            : (uc.tipo_unidade || 'Beneficiária')}
                    </span>
                    <span style={{ 
                        fontSize: '0.65rem', 
                        padding: '0.15rem 0.5rem', 
                        borderRadius: '6px', 
                        background: statusStyle.bg, 
                        color: statusStyle.color, 
                        fontWeight: 800, 
                        textTransform: 'uppercase',
                        letterSpacing: '0.02em',
                        border: `1px solid ${statusStyle.color}20`
                    }}>
                        {statusStyle.label}
                    </span>
                </div>
                <div style={{ fontSize: '0.85rem', color: '#475569', fontWeight: 600 }}>
                    {uc.titular_conta}
                </div>
                {mainSubscriber && (
                    <div style={{ fontSize: '0.75rem', color: '#0f766e', marginTop: '0.1rem', display: 'flex', alignItems: 'center', gap: '0.3rem', fontWeight: 700 }}>
                        <Users size={12} /> Assinante: {mainSubscriber.name}
                    </div>
                )}
                {subscriber && (
                    <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '0.1rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                        <Users size={12} /> Titular da Conta ( concessionaria ): {subscriber.name}
                    </div>
                )}
            </div>

            <div style={{ textAlign: 'right', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <div style={{ minWidth: '100px' }}>
                    <span style={{ display: 'block', fontSize: '0.7rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase', marginBottom: '0.1rem' }}>
                        {uc.concessionaria}
                    </span>
                    <div style={{ fontSize: '1.1rem', color: '#059669', fontWeight: '900' }}>
                        {uc.franquia ? `${Math.round(uc.franquia)}` : '0'} <span style={{ fontSize: '0.75rem', fontWeight: 700 }}>kWh</span>
                    </div>
                    {percentage && (
                        <div style={{ fontSize: '0.75rem', color: '#059669', fontWeight: 700, marginTop: '-0.1rem' }}>
                            {percentage}%
                        </div>
                    )}
                </div>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button
                        type="button"
                        onClick={() => onPreview(uc)}
                        style={{ 
                            background: '#f8fafc', 
                            border: '1px solid #e2e8f0', 
                            borderRadius: '8px', 
                            padding: '0.5rem', 
                            color: '#64748b', 
                            cursor: 'pointer',
                            transition: 'all 0.2s'
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.color = branding?.primary_color || '#3b82f6'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = '#f8fafc'; e.currentTarget.style.color = '#64748b'; }}
                    >
                        <Eye size={18} />
                    </button>
                    <input
                        type="checkbox"
                        checked={!isAvailable}
                        onChange={e => onToggle(e.target.checked)}
                        style={{ transform: 'scale(1.1)', accentColor: branding?.primary_color || '#3b82f6', cursor: 'pointer' }}
                    />
                </div>
            </div>
        </div>
    );
};

/**
 * Campos do compra e venda editáveis na tela.
 *
 * Fora do componente porque a gravação e o formulário precisam da mesma
 * lista: duas cópias é como um campo novo entra na tela sem entrar no que
 * é salvo.
 */
/**
 * Campos do compra e venda editáveis aqui.
 *
 * `valorTotal` não está na lista de propósito: o valor do empreendimento é
 * o Valor Investido da aba Dados. Ter os dois seria duas verdades para o
 * mesmo número, e o contrato sairia com o valor de um enquanto o painel da
 * usina mostra o outro.
 */
const CAMPOS_COMPRA_VENDA = [
    { key: 'parcela1', label: '1a parcela, assinatura (R$)' },
    { key: 'parcela2', label: '2a parcela, equipamentos (R$)' },
    { key: 'parcela3', label: '3a parcela, vistoria (R$)' },
    { key: 'prazoExecucao', label: 'Prazo de execução (dias)' },
    { key: 'amperagem', label: 'Padrão de entrada (A)' },
    { key: 'limiteReforco', label: 'Limite de reforço de rede (R$)' }
];

/** Opção de compra do imóvel: mora na subseção Arrendamento, e vale também na cláusula 15 do compra e venda. */
const CAMPO_OPCAO_IMOVEL = { key: 'valorOpcaoImovel', label: 'Opção de compra do imóvel (R$)' };

/** Campos da locação da usina à Associação (o aluguel não existe em outro lugar do cadastro). */
const CAMPOS_LOCACAO = [
    { key: 'valorAluguelLocacao', label: 'Aluguel mensal (R$)' },
    { key: 'prazoLocacaoMeses', label: 'Prazo (meses, da conexão)' },
    { key: 'prazoPagamentoLocacaoDias', label: 'Pagamento (dias úteis após a fatura)' },
    { key: 'multaRescisaoLocacaoPct', label: 'Multa de rescisão antecipada (%)' }
];

/** Campos próprios do O&M (o gerador multiplica os inversores pelo valor por inversor). */
const CAMPOS_OM = [
    { key: 'qtdInversores', label: 'Quantidade de inversores' }
];

export default function PowerPlantModal({ usina, onClose, onSave, onDelete, initialTab = 'geral' }) {
    const { profile } = useAuth();
    const { branding } = useBranding();
    const { showAlert, showConfirm } = useUI();
    const [suppliers, setSuppliers] = useState([]);
    const [inverterBrands, setInverterBrands] = useState([]);
    const [loading, setLoading] = useState(false);
    const [searchingCep, setSearchingCep] = useState(false);
    const [supplierSearchTerm, setSupplierSearchTerm] = useState('');
    const [showSupplierDropdown, setShowSupplierDropdown] = useState(false);
    const [activeSupplierForModal, setActiveSupplierForModal] = useState(null);
    // Rascunho do fornecedor criado pela busca da aba Geral (sem id = novo).
    const [novoFornecedor, setNovoFornecedor] = useState(null);
    const abrirCriacaoFornecedor = () => {
        const termo = supplierSearchTerm.trim();
        const digitos = termo.replace(/\D/g, '');
        // Digitou CPF/CNPJ: vai para o documento; senão, vira o nome.
        const ehDocumento = termo !== '' && (digitos.length === 11 || digitos.length === 14) && /^[\d.\-/\s]+$/.test(termo);
        setNovoFornecedor(ehDocumento ? { cnpj: termo } : { name: termo });
        setShowSupplierDropdown(false);
    };

    // Options Lists (ordem do ciclo; cores iguais as do Kanban de usinas)
    const statusOptions = [
        { value: 'prospectado', label: 'Prospectado', color: '#0e7490', bg: '#cffafe' },
        { value: 'pre_operacao', label: 'Pré-Operação', color: '#6d28d9', bg: '#ede9fe' },
        { value: 'em_conexao', label: 'Em Conexão', color: '#9a3412', bg: '#ffedd5' },
        { value: 'gerando', label: 'Gerando', color: '#166534', bg: '#dcfce7' },
        { value: 'manutencao', label: 'Manutenção', color: '#991b1b', bg: '#fee2e2' },
        { value: 'inativa', label: 'Inativa', color: '#64748b', bg: '#f1f5f9' },
        { value: 'cancelada', label: 'Cancelada', color: '#94a3b8', bg: '#f1f5f9' }
    ];

    const modalidadeOptions = [
        { value: 'auto_consumo_remoto', label: 'Auto Consumo Remoto' },
        { value: 'geracao_compartilhada', label: 'Geração Compartilhada' }
    ];

    const serviceOptions = [
        'Internet', 'Segurança', 'Manutenção', 'Arrendamento', 'Água', 'Energia', 'Gestão'
    ];

    // Generator Functions for Number Lists
    const generateRange = (start, end, step) => {
        let arr = [];
        for (let i = start; i <= end; i += step) arr.push(i);
        return arr;
    };

    const modulePowerOptions = generateRange(460, 800, 5);

    const inverterPowerOptions = [
        ...generateRange(1000, 7000, 1000),
        7500, 9000, 10000, 12500,
        ...generateRange(15000, 75000, 5000),
        ...generateRange(100000, 300000, 25000)
    ];

    const [formData, setFormData] = useState({
        supplier_id: '',
        name: '',
        status: 'pre_operacao',
        cronograma_obra: {},
        inversores_sn: [],
        alertas_whatsapp: [],
        alertas_tipos: ['offline'],
        alertas_pausados: false,
        compra_venda_assinada_em: '',
        // Venda ao investidor: alimenta "Usinas à venda" na base do Agente
        // Investidor do Deskcomm (supabase/functions/deskcomm-base).
        a_venda: false,
        previsao_entrega: '',
        modelo_venda: 'integral',
        cotas_vendidas: 0,
        // Padrao de usina nova: Auto Consumo Remoto, enquadramento GD2.
        modalidade: 'auto_consumo_remoto',
        valor_investido: '', // Stored as string for formatting
        qtd_modulos: '',
        potencia_modulos_w: '',
        fabricante_inversor: '',
        potencia_inversor_w: '',
        geracao_estimada_kwh: '',
        servicos_contratados: [],
        service_values: {}, // JSONB for values
        gestao_percentual: '',
        plano_usina_id: '',
        leased_area_id: '',
        cep: '',
        rua: '',
        numero: '',
        bairro: '',
        cidade: '',
        uf: '',
        ibge_code: '',
        concessionaria: '',
        unidade_geradora: '',
        cnpj_cpf: '',
        prioridade_vinculo: '',
        dia_leitura: '',
        rateio_type: 'prioridade',
        grupo_tarifario: 'B1 Residencial',
        portal_credentials: { url: '', login: '' },
        short_url: '',
        modalidade_gd: 'GD2'
    });

    const [availableUCs, setAvailableUCs] = useState([]);
    const [isShortening, setIsShortening] = useState(false);
    const [selectedUCs, setSelectedUCs] = useState([]); // Store full objects
    const [subscribers, setSubscribers] = useState([]);
    const [previewUC, setPreviewUC] = useState(null);
    const [showPreviewModal, setShowPreviewModal] = useState(false);
    const [activeTab, setActiveTab] = useState(initialTab); // 'geral' | 'endereco' | 'tecnico' | 'financeiro' | 'ucs' | 'portal' | 'comunicacao'

    // Último dado do robô de monitoramento para cada SN digitado no bloco Alertas
    // (aba Técnico): confirma que o inversor é o certo. null = consultando.
    const [statusInversores, setStatusInversores] = useState(null);
    const chaveInversores = (formData.inversores_sn || []).join(',');
    useEffect(() => {
        if (activeTab !== 'tecnico') return undefined;
        const sns = inversoresParaGravar(chaveInversores.split(',')).filter(sn => !ehSnDatalogger(sn));
        if (!sns.length) { setStatusInversores({}); return undefined; }
        let vivo = true;
        setStatusInversores(null);
        const espera = setTimeout(async () => {
            const { data } = await supabase.from('monitor_dispositivos')
                .select('device_sn, modelo, plant_nome, online, visto_em').in('device_sn', sns);
            if (vivo) setStatusInversores(Object.fromEntries((data || []).map(d => [d.device_sn, d])));
        }, 400);
        return () => { vivo = false; clearTimeout(espera); };
    }, [activeTab, chaveInversores]);

    const [manualMessage, setManualMessage] = useState('');
    const [manualFile, setManualFile] = useState(null);
    const [isSendingManualWA, setIsSendingManualWA] = useState(false);
    const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
    const [isUCsModified, setIsUCsModified] = useState(!usina);

    // --- Contratos por usina -------------------------------------------
    // Compra e venda, arrendamento e O&M são cada um sobre ESTA usina. O
    // signatário continua sendo o fornecedor (a SPE); o que muda é o objeto.
    const [tipoContrato, setTipoContrato] = useState('compra_venda');
    // Condições da Gestão de Créditos digitadas e ainda não salvas
    // ({ supplierId, opts }); o handleSubmit as grava no fornecedor.
    const [rascunhoGestao, setRascunhoGestao] = useState(null);
    const [contractOpts, setContractOpts] = useState(DEFAULTS_USINA);
    const [contractDraft, setContractDraft] = useState('');
    const [areaArrendada, setAreaArrendada] = useState(null);
    const [servicoOM, setServicoOM] = useState(null);
    const [areasDisponiveis, setAreasDisponiveis] = useState([]);
    const [assinaturas, setAssinaturas] = useState([]);
    const [carregandoAssinaturas, setCarregandoAssinaturas] = useState(false);
    const [planosUsina, setPlanosUsina] = useState([]);
    const [originadores, setOriginadores] = useState([]);
    const [enviandoContrato, setEnviandoContrato] = useState(false);
    const [gerandoMinuta, setGerandoMinuta] = useState(false);
    const [cancelandoAssinatura, setCancelandoAssinatura] = useState(null);

    const contratoAtual = CONTRATOS_USINA.find(c => c.tipo === tipoContrato) || CONTRATOS_USINA[0];

    const carregarDadosContrato = useCallback(async (usinaId, leasedAreaId) => {
        try {
            const [{ data: areas }, { data: om }] = await Promise.all([
                // Quem assina é o beneficiário marcado para assinar, não o
                // campo legado `arrendante_nome`. Sem os beneficiários na
                // consulta, o gerador caía no legado e imprimia o arrendante
                // provisório da área em vez do signatário real.
                supabase.from('leased_areas')
                    .select('*, beneficiarios:leased_area_beneficiaries(nome, doc, tipo, assina_contrato, ativo, endereco)')
                    .order('nome'),
                supabase.from('service_defaults').select('valores').eq('codigo', 'om').maybeSingle()
            ]);
            setAreasDisponiveis(areas || []);
            setAreaArrendada((areas || []).find(a => a.id === leasedAreaId) || null);
            setServicoOM(om?.valores || null);

            if (!usinaId) return;
            setCarregandoAssinaturas(true);
            const { data: sigs } = await supabase
                .from('signatures')
                .select('*')
                .eq('usina_id', usinaId)
                .order('created_at', { ascending: false });
            setAssinaturas(sigs || []);
        } catch (e) {
            console.error('Erro ao carregar dados de contrato:', e);
        } finally {
            setCarregandoAssinaturas(false);
        }
    }, []);

    // Planos de usina e originadores para a aba Financeiro (spec
    // 2026-10-06). O plano de usina nao aponta para plano de assinatura.
    useEffect(() => {
        (async () => {
            const [planos, origs] = await Promise.all([
                supabase.from('planos_usina')
                    .select('*')
                    .order('nome'),
                supabase.from('originators_v2')
                    .select('id, name, cargo, ativo')
                    .order('name')
            ]);
            if (planos.error) console.error('Erro ao carregar planos de usina:', planos.error);
            else setPlanosUsina(planos.data || []);
            if (origs.error) console.error('Erro ao carregar originadores:', origs.error);
            else setOriginadores(origs.data || []);
        })();
    }, []);

    useEffect(() => {
        if (activeTab === 'contratos') {
            carregarDadosContrato(usina?.id, formData.leased_area_id);
        }
    }, [activeTab, usina?.id, formData.leased_area_id, carregarDadosContrato]);

    useEffect(() => {
        // Condições gravadas mandam sobre o padrão, como no modal do
        // fornecedor. Trocar de tipo de contrato NÃO recarrega: os campos
        // são os mesmos e recarregar apagaria o que a pessoa acabou de
        // digitar ao só espiar outro contrato.
        if (usina?.contract_terms) {
            setContractOpts({ ...DEFAULTS_USINA, ...usina.contract_terms });
        }
    }, [usina?.id, usina?.contract_terms]);

    // Termos do Plano de Usina mandam no contrato (spec 2026-10-06, secao 3):
    // com plano, recorrente, taxas, multas e garantia saem dele; sem plano,
    // voltam ao que a usina tinha gravado ou ao padrao do contrato.
    const planoUsinaSel = planosUsina.find(pl => pl.id === formData.plano_usina_id) || null;
    useEffect(() => {
        const base = { ...DEFAULTS_USINA, ...(usina?.contract_terms || {}) };
        const termos = planoUsinaSel
            ? termosContratoDoPlano(planoUsinaSel)
            : Object.fromEntries(CHAVES_CONTRATO_DO_PLANO.map(k => [k, base[k]]));
        setContractOpts(prev => ({ ...prev, ...termos }));
    }, [planoUsinaSel, usina?.contract_terms]);

    const contextoContrato = () => ({
        usina: { ...usina, ...formData, address: { rua: formData.rua, numero: formData.numero, bairro: formData.bairro, cidade: formData.cidade, uf: formData.uf, cep: formData.cep } },
        supplier: suppliers.find(f => f.id === formData.supplier_id) || null,
        area: areaArrendada,
        servicoOM
    });

    /**
     * O valor do empreendimento é o Valor Investido da usina.
     *
     * Ele mora em `formData.valor_investido` já formatado ("R$ 100.000,00"),
     * então entra aqui convertido: o gerador aceita string, mas quem lê o
     * campo cru sem tirar o "R$" recebe NaN e imprime R$ 0,00.
     */
    // `paraNumero` e não `parseCurrency`: esta função roda durante a
    // renderização (via `minutaEditada`, sempre que há rascunho), e
    // `parseCurrency` só é declarada mil linhas abaixo. Chamá-la aqui era
    // ReferenceError de zona morta — o modal inteiro ficava em branco ao
    // editar a minuta ou ao clicar em "Gerar e enviar", que cria o rascunho
    // antes de gerar o PDF.
    const valorInvestidoNumero = () => {
        const n = paraNumero(formData.valor_investido);
        return Number.isFinite(n) ? n : 0;
    };

    const opcoesContrato = () => ({ ...contractOpts, valorTotal: valorInvestidoNumero() });

    const textoGerado = () => contratoAtual.montar(contextoContrato(), opcoesContrato());

    /** A minuta gravada no banco para este tipo de contrato, se houver. */
    const minutaSalva = () => (contractOpts.minutas || {})[tipoContrato] || '';

    // Ordem de precedência: o que está sendo digitado agora, depois a minuta
    // gravada, e por último o texto montado a partir dos campos.
    const textoContratoAtual = () => contractDraft || minutaSalva() || textoGerado();

    const minutaEditada = textoContratoAtual() !== textoGerado();

    const condicoesParaGravar = () => {
        const gravar = {};
        for (const [chave, padrao] of Object.entries(DEFAULTS_USINA)) {
            // `valorTotal` é derivado de `valor_investido`; gravá-lo aqui
            // criaria uma cópia que envelhece sozinha assim que alguém
            // corrigir o valor investido na aba Dados.
            if (chave === 'valorTotal') continue;
            // Com Plano de Usina, recorrente, taxas, multas e garantia sao do
            // plano: gravar copia na usina faria duas verdades.
            if (formData.plano_usina_id && CHAVES_CONTRATO_DO_PLANO.includes(chave)) continue;
            const bruto = contractOpts[chave];
            if (typeof padrao === 'number') {
                const n = paraNumero(bruto);
                if (Number.isFinite(n)) gravar[chave] = n;
            } else if (bruto !== undefined && bruto !== null) {
                gravar[chave] = bruto;
            }
        }
        // As minutas salvas não estão em DEFAULTS_USINA e seriam apagadas pelo
        // botão Salvar, que reescreve `contract_terms` inteiro.
        if (contractOpts.minutas && Object.keys(contractOpts.minutas).length) {
            gravar.minutas = contractOpts.minutas;
        }
        return gravar;
    };

    /**
     * Grava a minuta como ela está na tela, salva a usina e baixa o PDF.
     *
     * Antes este botão só refazia o texto do zero e jogava fora o rascunho:
     * quem reescrevia uma cláusula à mão e clicava aqui perdia a edição, e
     * nada disso chegava ao banco — ao fechar o modal a minuta voltava ao
     * texto automático. Agora a edição manda: ela vai para
     * `contract_terms.minutas[tipo]`, volta ao reabrir o modal e é o que sai
     * no PDF e na Autentique. Para voltar ao automático existe "Descartar
     * edições".
     *
     * Sem edição à mão nada é gravado em `minutas`, e a minuta é refeita com
     * o cadastro de agora: quem corrigiu o endereço do fornecedor em outra
     * tela vê a correção sem precisar fechar e reabrir o modal.
     */
    const gerarMinutaUsina = async () => {
        if (!usina?.id) { showAlert('Salve a usina antes de gerar a minuta.', 'warning'); return; }

        setGerandoMinuta(true);
        try {
            const editada = minutaEditada;
            const texto = textoContratoAtual();

            if (editada) {
                setContractDraft(texto);
            } else {
                // O texto se refaz sozinho na renderização seguinte, com o
                // cadastro recém-lido — e é ele que a folha do PDF imprime.
                await Promise.all([
                    fetchSuppliers(),
                    carregarDadosContrato(usina.id, formData.leased_area_id)
                ]);
                setContractDraft('');
            }

            // Só minuta escrita à mão é gravada. Guardar uma cópia do texto
            // automático congelaria o contrato: ele pararia de acompanhar os
            // campos, e apareceria "editada à mão" sem ninguém ter editado.
            const minutas = { ...(contractOpts.minutas || {}) };
            if (editada) minutas[tipoContrato] = texto;

            const { error } = await supabase.from('usinas')
                .update({ ...montarPayloadUsina(), contract_terms: { ...condicoesParaGravar(), minutas } })
                .eq('id', usina.id);
            if (error) throw error;
            setContractOpts(prev => ({ ...prev, minutas }));

            const arquivo = `${contratoAtual.rotulo.replace(/\s+/g, '_')}_${(formData.name || 'usina').replace(/\s+/g, '_')}_MINUTA.pdf`;
            await baixarPdfContratoUsina(arquivo);

            showAlert(editada
                ? 'Minuta editada salva na usina e PDF baixado para análise.'
                : 'Minuta refeita com o cadastro atual e PDF baixado para análise.', 'success');
        } catch (e) {
            console.error('Erro ao gerar minuta da usina:', e);
            showAlert('Erro ao gerar a minuta: ' + e.message, 'error');
        } finally {
            setGerandoMinuta(false);
        }
    };

    /** Joga fora a minuta editada — a da tela e a gravada — e volta ao automático. */
    const descartarEdicoesMinuta = async () => {
        const minutas = { ...(contractOpts.minutas || {}) };
        delete minutas[tipoContrato];
        setContractDraft('');
        setContractOpts(prev => ({ ...prev, minutas }));
        if (!usina?.id) return;
        try {
            await supabase.from('usinas')
                .update({ contract_terms: { ...condicoesParaGravar(), minutas } })
                .eq('id', usina.id);
        } catch (e) {
            console.error('Erro ao descartar a minuta salva:', e);
        }
    };

    const enviarContratoUsina = async () => {
        if (!usina?.id) { showAlert('Salve a usina antes de gerar o contrato.', 'warning'); return; }

        const fornecedor = suppliers.find(f => f.id === formData.supplier_id);
        if (!fornecedor) { showAlert('Vincule um fornecedor à usina antes de gerar o contrato.', 'warning'); return; }
        if (!fornecedor.phone && !fornecedor.email) { showAlert('O fornecedor não tem telefone nem e-mail cadastrado.', 'warning'); return; }
        if (tipoContrato === 'arrendamento' && !areaArrendada) {
            showAlert('Vincule uma área arrendada à usina antes de gerar o contrato de arrendamento.', 'warning');
            return;
        }
        // Locação sem aluguel sairia com "R$ ________" e seria assinada assim.
        if (tipoContrato === 'locacao' && !(paraNumero(contractOpts.valorAluguelLocacao) > 0)) {
            showAlert('Preencha o Aluguel mensal em Contratos, Locação da Usina: o contrato sairia sem valor.', 'warning');
            return;
        }
        // Compra e venda sem preço é contrato de compra por R$ 0,00 — e este
        // sai assinado pela Autentique, sem ninguém reler antes.
        if (tipoContrato === 'compra_venda' && valorInvestidoNumero() <= 0) {
            showAlert('Preencha o Valor total do empreendimento em Contratos, Compra e Venda: o contrato sairia com preço de R$ 0,00.', 'warning');
            return;
        }

        setEnviandoContrato(true);
        try {
            const texto = textoContratoAtual();
            setContractDraft(texto);

            const pdfBase64 = await gerarPdfContratoUsinaBase64();
            const fileName = `${contratoAtual.rotulo.replace(/\s+/g, '_')}_${(usina.name || 'usina').replace(/\s+/g, '_')}_${Date.now()}.pdf`;

            const result = await createAutentiqueDocument({
                documentName: fileName,
                fileBase64: pdfBase64,
                // Sem `email`: com e-mail a Autentique entrega por conta dela e
                // não devolve link público, e a função cai num fallback que
                // aponta para a página de gestão do documento — 404 para quem
                // vai assinar. Quem entrega o link somos nós.
                signers: [{ name: fornecedor.name, action: 'SIGN' }],
                signerId: fornecedor.id,
                signerType: 'supplier'
            });

            if (result.error) throw new Error(result.error);
            if (!result?.documentId) throw new Error('Falha ao criar documento na Autentique: ID não retornado.');
            if (result.signingLinkFound === false) {
                throw new Error('A Autentique não devolveu link de assinatura. O documento foi criado, mas o link não pode ser enviado — verifique no painel dela.');
            }

            let finalLink = result.url;
            try {
                const short = await shortenLink(result.url, `${tipoContrato}-${usina.id.substring(0, 5)}-${Date.now().toString().slice(-4)}`, `${contratoAtual.rotulo} - ${usina.name}`);
                if (short.success && short.shortUrl) finalLink = short.shortUrl;
            } catch (e) {
                console.warn('Falha ao encurtar link:', e);
            }

            // Carimba o objeto e o tipo na assinatura: é o que faz a aba
            // desta usina mostrar só os contratos dela.
            await supabase.from('signatures')
                .update({ short_url: finalLink, usina_id: usina.id, document_type: tipoContrato })
                .eq('autentique_doc_id', result.documentId);

            await supabase.from('usinas').update({ contract_terms: condicoesParaGravar() }).eq('id', usina.id);

            const envio = await enviarLinkContratoUsina(fornecedor, finalLink);

            showAlert(
                envio.falhou ? `Contrato criado, mas houve falha no envio. ${envio.resumo}` : `Contrato gerado e enviado. ${envio.resumo}`,
                envio.falhou ? 'warning' : 'success'
            );
            addHistory('usina', usina.id, 'envio_contrato',
                { document_name: fileName, autentique_doc_id: result.documentId, tipo: tipoContrato, envio },
                `${contratoAtual.rotulo} enviado para assinatura. ${envio.resumo}`);
            carregarDadosContrato(usina.id, formData.leased_area_id);
        } catch (e) {
            console.error('Erro ao enviar contrato da usina:', e);
            showAlert('Erro ao enviar contrato: ' + e.message, 'error');
        } finally {
            setEnviandoContrato(false);
        }
    };

    /** Cada canal falha por conta própria, e o resultado vai para o histórico. */
    const enviarLinkContratoUsina = async (fornecedor, link) => {
        const texto = `Olá ${fornecedor.name}, aqui é a B2W Energia. ⚡

Segue o ${contratoAtual.rotulo} referente à usina ${usina?.name || ''} para assinatura digital. 📄

${link}

Qualquer dúvida sobre as cláusulas, é só responder esta mensagem.`;
        const r = { whatsapp: null, email: null };

        if (!fornecedor.phone) r.whatsapp = 'não enviado (sem telefone cadastrado)';
        else {
            try {
                let instanceName = 'default';
                const { data: cfg } = await supabase.from('integrations_config').select('variables').eq('service_name', 'evolution_api').single();
                if (cfg?.variables?.instance_name) instanceName = cfg.variables.instance_name;
                await sendWhatsapp(fornecedor.phone.replace(/\D/g, ''), texto, null, null, null, instanceName);
                r.whatsapp = 'enviado';
            } catch (e) { console.error('WhatsApp:', e); r.whatsapp = `falhou: ${e.message}`; }
        }

        if (!fornecedor.email) r.email = 'não enviado (sem e-mail cadastrado)';
        else {
            try {
                // functions.invoke devolve o erro em `error`, não lança.
                const { error } = await supabase.functions.invoke('send-email', {
                    body: { to: fornecedor.email, subject: `${contratoAtual.rotulo} - B2W Energia`, text: texto }
                });
                if (error) throw error;
                r.email = 'enviado';
            } catch (e) { console.error('E-mail:', e); r.email = `falhou: ${e.message}`; }
        }

        r.resumo = `WhatsApp: ${r.whatsapp} · E-mail: ${r.email}`;
        r.falhou = String(r.whatsapp).startsWith('falhou') || String(r.email).startsWith('falhou');
        return r;
    };

    const cancelarContratoUsina = async (sig) => {
        const ok = await showConfirm('Cancelar este contrato na Autentique? O link deixa de valer e o documento é removido de lá. Não dá para desfazer.', 'Cancelar contrato');
        if (!ok) return;
        setCancelandoAssinatura(sig.id);
        try {
            const res = await cancelAutentiqueDocument(sig.id);
            if (res?.error) throw new Error(res.error);
            showAlert(res?.jaCancelado ? 'Este contrato já estava cancelado.' : 'Contrato cancelado.', 'success');
            carregarDadosContrato(usina.id, formData.leased_area_id);
        } catch (e) {
            showAlert('Erro ao cancelar contrato: ' + e.message, 'error');
        } finally {
            setCancelandoAssinatura(null);
        }
    };

    const addHistory = async (type, id, action, details = {}, customContent = null) => {
        if (!id) return;
        try {
            const { error } = await supabase.from('crm_history').insert({
                entity_type: type,
                entity_id: id,
                content: customContent || `${action}: ${details.type || ''}`,
                metadata: details,
                created_by: profile?.id
            });
            if (error) throw error;
            setHistoryRefreshKey(prev => prev + 1);
        } catch (error) {
            console.error('Error adding history:', error);
        }
    };

    const handleSendManualWhatsApp = async () => {
        if (!manualMessage.trim() && !manualFile) {
            showAlert('Por favor, digite uma mensagem ou anexe um arquivo.', 'warning');
            return;
        }

        // Determinar destinatário: Supplier vinculado
        const supplier = suppliers.find(s => s.id === formData.supplier_id);
        const targetPhone = supplier?.phone;
        const targetName = supplier?.name || formData.name;

        if (!targetPhone) {
            showAlert('Telefone do proprietário/fornecedor não encontrado.', 'error');
            return;
        }

        const confirmed = await showConfirm(
            `Deseja enviar esta mensagem para ${targetName}?`,
            'Confirmar Envio',
            'Sim, Enviar',
            'Cancelar'
        );
        if (!confirmed) return;

        setIsSendingManualWA(true);
        try {
            let mediaBase64 = null;
            let fileName = null;

            if (manualFile) {
                const reader = new FileReader();
                const filePromise = new Promise((resolve, reject) => {
                    reader.onload = () => resolve(reader.result.split(',')[1]);
                    reader.onerror = reject;
                });
                reader.readAsDataURL(manualFile);
                mediaBase64 = await filePromise;
                fileName = manualFile.name;
            }

            // Normalização extra de DDI
            let phoneToQuery = targetPhone.replace(/\D/g, '');
            if (phoneToQuery.length >= 10 && phoneToQuery.length <= 11 && !phoneToQuery.startsWith('55')) {
                phoneToQuery = `55${phoneToQuery}`;
            }

            const response = await sendWhatsapp(
                phoneToQuery,
                manualMessage,
                null,
                mediaBase64,
                fileName
            );

            if (response.error) throw new Error(response.error);

            showAlert('Mensagem enviada com sucesso!', 'success');
            
            await addHistory('usina', usina?.id, 'whatsapp_manual', {
                message: manualMessage,
                file: fileName,
                phone: phoneToQuery,
                status: 'sent'
            }, `Comunicado WhatsApp: ${manualMessage.substring(0, 50)}${manualMessage.length > 50 ? '...' : ''}`);

            setManualMessage('');
            setManualFile(null);
        } catch (error) {
            console.error('Error sending manual WhatsApp:', error);
            showAlert('Erro ao enviar mensagem: ' + error.message, 'error');
        } finally {
            setIsSendingManualWA(false);
        }
    };
    const [showExpandedUCs, setShowExpandedUCs] = useState(false);
    const [showInvoicesModal, setShowInvoicesModal] = useState(false);
    const [ucForInvoices, setUcForInvoices] = useState(null);
    const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
    const [editingUC, setEditingUC] = useState(null);
    // Lista de UGs da aba Geral: por padrao so as do fornecedor escolhido
    // (titular com o mesmo CPF/CNPJ). "Mostrar todas" cobre titular de terceiro,
    // como a Associacao B2W.
    const [mostrarTodasUGs, setMostrarTodasUGs] = useState(false);

    // Outras usinas com o mesmo número de prioridade: o vínculo automático
    // precisa de uma fila sem empate, então a tela avisa o administrador.
    const [mesmaPrioridade, setMesmaPrioridade] = useState([]);
    useEffect(() => {
        const n = normalizarPrioridade(formData.prioridade_vinculo);
        if (!n) { setMesmaPrioridade([]); return; }
        let cancelado = false;
        const t = setTimeout(async () => {
            let q = supabase.from('usinas').select('id, name')
                .eq('prioridade_vinculo', n)
                .neq('status', 'cancelada');
            if (usina?.id) q = q.neq('id', usina.id);
            const { data, error } = await q;
            if (!cancelado) setMesmaPrioridade(error ? [] : (data || []));
        }, 400);
        return () => { cancelado = true; clearTimeout(t); };
    }, [formData.prioridade_vinculo, usina?.id]);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
    );

    // Calculated Field: Potencia Kwp
    const [potenciaKwp, setPotenciaKwp] = useState(0);

    // Regra unica de capacidade (src/lib/capacidade.js): franquia das beneficiarias que
    // ocupam; so desconectada/cancelada devolvem; o consumo da UG sai da geracao.
    // UCs em troca de titularidade com esta usina de destino: estao sem usina_id
    // ate a TT concluir, mas a franquia ja e desta usina.
    const [ucsDestinoTT, setUcsDestinoTT] = useState([]);
    useEffect(() => {
        if (!usina?.id) { setUcsDestinoTT([]); return; }
        supabase.from('consumer_units').select('*')
            .eq('usina_destino_id', usina.id).is('usina_id', null)
            .then(({ data }) => setUcsDestinoTT(data || []));
    }, [usina?.id]);
    const ucsOcupando = ucsOcupandoUsina(selectedUCs, ucsDestinoTT);
    const reservaUsina = textoReserva(resumoReserva(ucsOcupando));
    const capacidadeUsina = calcularCapacidade({ ucs: ucsOcupando, geracao: formData.geracao_estimada_kwh });
    // Ocupado = consumo da UG + franquias das beneficiarias: fecha com o Disponivel.
    const totalFranquiaVinculada = ocupacaoDaGeracao(capacidadeUsina).ocupado;
    // Mesma regra mes a mes: perfil de 12 meses da UC x geracao estimada do mes
    // (fn_geracao_estimada_mensal; sem a RPC, geracao plana). Destaca pior mes e mes atual.
    const geracaoMensalUsina = useGeracaoMensal(usina?.id);
    const capacidadeMensalUsina = resumoCapacidadeMensal(
        { geracao_estimada_kwh: formData.geracao_estimada_kwh }, ucsOcupando, geracaoMensalUsina
    );

    const ucStats = {
        total: selectedUCs.length,
        ativos: selectedUCs.filter(u => u.status === 'ativo').length,
        ativosKwh: selectedUCs
            .filter(u => u.status === 'ativo')
            .reduce((acc, uc) => acc + (Number(uc.consumo_medio_kwh) || Number(uc.franquia) || 0), 0),
        pendentes: selectedUCs.filter(u => ['em_ativacao', 'vinculado', 'aguardando_conexao', 'ativacao', 'em_transf_titularidade'].includes(u.status)).length,
        pendentesKwh: selectedUCs
            .filter(u => ['em_ativacao', 'vinculado', 'aguardando_conexao', 'ativacao', 'em_transf_titularidade'].includes(u.status))
            .reduce((acc, uc) => acc + (Number(uc.consumo_medio_kwh) || Number(uc.franquia) || 0), 0)
    };

    const geracaoDisponivel = Math.max(0, capacidadeUsina.livre ?? 0);

    const [concessionariaTarifas, setConcessionariaTarifas] = useState(null);

    useEffect(() => {
        const fetchTarifas = async () => {
            if (!formData.concessionaria) {
                setConcessionariaTarifas(null);
                return;
            }
            try {
                const { data, error } = await supabase
                    .from('Concessionaria')
                    .select('*')
                    .eq('Concessionaria', formData.concessionaria)
                    .limit(1)
                    .maybeSingle();

                if (error) throw error;
                setConcessionariaTarifas(data);
            } catch (err) {
                console.error('Erro ao buscar tarifas da concessionária:', err);
            }
        };
        fetchTarifas();
    }, [formData.concessionaria]);

    const getTariffValues = () => {
        if (!concessionariaTarifas) return null;
        
        const grupo = formData.grupo_tarifario || 'B1 Residencial';
        let tarifa = 0;
        let descontoPercent = 0;
        let fioB = 0;

        if (grupo === 'B1 Residencial') {
            tarifa = Number(concessionariaTarifas['Tarifa Concessionaria']) || 0;
            descontoPercent = Number(concessionariaTarifas['Desconto Assinante']) || 0;
            fioB = Number(concessionariaTarifas['Fio B']) || 0;
        } else if (grupo === 'B2 Rural') {
            tarifa = Number(concessionariaTarifas['Tarifa Concessionaria_B2']) || 0;
            descontoPercent = Number(concessionariaTarifas['Desconto Assinante_B2']) || 0;
            fioB = Number(concessionariaTarifas['Fio B_B2']) || 0;
        } else if (grupo === 'B3 Comercial') {
            tarifa = Number(concessionariaTarifas['Tarifa Concessionaria_B3']) || 0;
            descontoPercent = Number(concessionariaTarifas['Desconto Assinante_B3']) || 0;
            fioB = Number(concessionariaTarifas['Fio B_B3']) || 0;
        } else if (grupo === 'Grupo A') {
            tarifa = Number(concessionariaTarifas['Tarifa Concessionaria_A']) || 0;
            descontoPercent = Number(concessionariaTarifas['Desconto Assinante_A']) || 0;
            fioB = Number(concessionariaTarifas['Fio B_A']) || 0;
        }

        const descontoReais = tarifa * (descontoPercent / 100);
        const gestaoPercent = Number(formData.gestao_percentual) || 0;

        // GD1 nao paga Fio B.
        const isGD1 = formData.modalidade_gd === 'GD1';
        const fioBefetivo = isGD1 ? 0 : fioB;

        // Tributos: so' em Geracao Compartilhada. Base = tarifa - Fio B, porque
        // o Fio B ja' vem com os impostos embutidos na conta. ICMS primeiro;
        // PIS e COFINS incidem sobre o valor ja' reduzido pelo ICMS.
        const isCompartilhada = formData.modalidade === 'geracao_compartilhada';
        const icmsPercent   = concessionariaTarifas['ICMS'];
        const pisPercent    = concessionariaTarifas['PIS'];
        const cofinsPercent = concessionariaTarifas['COFINS'];
        const temAliquotas = [icmsPercent, pisPercent, cofinsPercent]
            .every(v => v !== null && v !== undefined && v !== '');

        let icmsReais = 0, pisCofinsReais = 0, tributosReais = 0;
        let tributosPendentes = false;

        if (isCompartilhada) {
            if (temAliquotas) {
                const baseTributavel = tarifa - fioB;
                icmsReais = baseTributavel * (Number(icmsPercent) / 100);
                pisCofinsReais = (baseTributavel - icmsReais)
                    * ((Number(pisPercent) + Number(cofinsPercent)) / 100);
                tributosReais = icmsReais + pisCofinsReais;
            } else {
                // Aliquota ausente nao vira zero: zero exibiria uma tarifa
                // liquida ~34% maior que a real como se fosse fato.
                tributosPendentes = true;
            }
        }

        const baseGestao = tarifa - descontoReais - fioBefetivo - tributosReais;
        const gestaoReais = baseGestao * (gestaoPercent / 100);
        const tarifaLiquida = baseGestao - gestaoReais;

        return {
            tarifa,
            descontoPercent,
            descontoReais,
            fioB: fioBefetivo,
            fioBIsento: isGD1,
            gestaoPercent,
            gestaoReais,
            isCompartilhada,
            icmsPercent, pisPercent, cofinsPercent,
            icmsReais, pisCofinsReais, tributosReais, tributosPendentes,
            tarifaLiquida
        };
    };

    const generateSlug = () => {
        const tariffs = getTariffValues() || { tarifa: 0, descontoPercent: 0, fioB: 0, gestaoPercent: 0, tarifaLiquida: 0 };
        const serviceValues = { ...formData.service_values };
        delete serviceValues['Gestão'];

        const dataObj = {
            name: formData.name || '',
            cep: formData.cep || '',
            cidade: formData.cidade || '',
            uf: formData.uf || '',
            potencia: potenciaKwp || 0,
            modulos: Number(formData.qtd_modulos) || 0,
            potModulos: Number(formData.potencia_modulos_w) || 0,
            potInversor: Number(formData.potencia_inversor_w) || 0,
            fabInversor: formData.fabricante_inversor || '',
            valorInvestido: formData.valor_investido || '',
            concessionaria: formData.concessionaria || '',
            modalidade: formData.modalidade === 'auto_consumo_remoto' ? 'Auto Consumo Remoto' : 'Geração Compartilhada',
            // Sem default: campo vazio vira ausencia no slug, e a pagina trata
            // como desconhecido. Assumir GD1 removeria o Fio B de uma usina que
            // talvez o pague - na UFV Bom Jesus isso inflaria a tarifa liquida
            // em R$ 0,19/kWh, ou R$ 30.696 por ano.
            tipoUsina: formData.modalidade_gd || undefined,
            tarifaCons: tariffs.tarifa || 0,
            descCliente: tariffs.descontoPercent || 0,
            fioB: tariffs.fioB || 0,
            // Aliquotas de tributos: sem default. A pagina precisa distinguir
            // "aliquota zero" de "aliquota nao cadastrada": numa usina de
            // Geracao Compartilhada, tratar ausencia como zero exibiria uma
            // tarifa liquida 34% maior que a real.
            icms:   concessionariaTarifas?.['ICMS']   ?? undefined,
            pis:    concessionariaTarifas?.['PIS']    ?? undefined,
            cofins: concessionariaTarifas?.['COFINS'] ?? undefined,
            gestao: tariffs.gestaoPercent || 0,
            // Geolocalizacao: sem default. Sem coordenada, a pagina simplesmente
            // nao mostra a secao do mapa, em vez de apontar para lugar nenhum.
            lat: geo?.lat,
            lng: geo?.lng,
            aero: geo?.aeroporto || undefined,
            tarifaLiq: tariffs.tarifaLiquida || 0,
            servicos: serviceValues,
            geracao12: monthlyEstimates.map(e => ({ m: e.name, v: e.estimativa || e.geracao || 0 })),
            // Situação das 4 etapas da obra, lida do cronograma da usina; sem cronograma, a
            // página não afirma fase.
            etapas: etapasParaPagina(formData.cronograma_obra)
        };

        try {
            const jsonStr = JSON.stringify(dataObj);
            const base64 = btoa(encodeURIComponent(jsonStr).replace(/%([0-9A-F]{2})/g, (match, p1) => {
                return String.fromCharCode(parseInt(p1, 16));
            }));
            return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        } catch (e) {
            console.error('Error generating slug:', e);
            return '';
        }
    };

    useEffect(() => {
        const mods = Number(formData.qtd_modulos) || 0;
        const potW = Number(formData.potencia_modulos_w) || 0;
        const kwp = (mods * potW) / 1000;
        setPotenciaKwp(Number(kwp.toFixed(2)));
    }, [formData.qtd_modulos, formData.potencia_modulos_w]);


    useEffect(() => {
        fetchSuppliers();
        fetchInverterBrands();
        fetchSubscribers();
        if (usina) {
            setFormData({
                supplier_id: usina.supplier_id || '',
                name: usina.name || '',
                status: usina.status || 'pre_operacao',
                cronograma_obra: usina.cronograma_obra || {},
                inversores_sn: usina.inversores_sn || [],
                alertas_whatsapp: usina.alertas_whatsapp || [],
                alertas_tipos: usina.alertas_tipos || ['offline'],
                alertas_pausados: !!usina.alertas_pausados,
                compra_venda_assinada_em: usina.compra_venda_assinada_em
                    ? usina.compra_venda_assinada_em.slice(0, 10) : '',
                a_venda: !!usina.a_venda,
                previsao_entrega: usina.previsao_entrega ? usina.previsao_entrega.slice(0, 10) : '',
                modelo_venda: usina.modelo_venda || 'integral',
                cotas_vendidas: usina.cotas_vendidas ?? 0,
                modalidade: ['gd1', 'gd2', 'gd3', 'geracao_distribuida'].includes(usina.modalidade) ? 'geracao_compartilhada' : (usina.modalidade || 'geracao_compartilhada'),
                valor_investido: usina.valor_investido ? formatCurrency(usina.valor_investido) : '',
                qtd_modulos: usina.qtd_modulos || '',
                potencia_modulos_w: usina.potencia_modulos_w || '',
                fabricante_inversor: usina.fabricante_inversor || '',
                potencia_inversor_w: usina.potencia_inversor_w || '',
                geracao_estimada_kwh: usina.geracao_estimada_kwh || '',
                servicos_contratados: usina.servicos_contratados || [],
                service_values: usina.service_values || {},
                gestao_percentual: usina.gestao_percentual || '',
                plano_usina_id: usina.plano_usina_id || '',
                leased_area_id: usina.leased_area_id || '',
                cep: usina.address?.cep || '',
                rua: usina.address?.rua || '',
                numero: usina.address?.numero || '',
                bairro: usina.address?.bairro || '',
                cidade: usina.address?.cidade || '',
                uf: usina.address?.uf || '',
                ibge_code: usina.ibge_code || usina.address?.ibge || '',
                concessionaria: usina.concessionaria || '',
                unidade_geradora: usina.unidade_geradora || '',
                cnpj_cpf: usina.cnpj_cpf || '',
                prioridade_vinculo: usina.prioridade_vinculo ?? '',
                dia_leitura: usina.dia_leitura || '',
                rateio_type: usina.rateio_type || 'prioridade',
                grupo_tarifario: usina.grupo_tarifario || 'B1 Residencial',
                portal_credentials: semSenha(usina.portal_credentials) || { url: '', login: '' },
                short_url: usina.short_url || '',
                modalidade_gd: usina.modalidade_gd || (['gd1', 'gd2', 'gd3'].includes(usina.modalidade) ? usina.modalidade.toUpperCase() : 'GD1')
            });
            setSenhaPortal('');
            setTemSenhaGuardada(!!usina.portal_password_secret_id);
            fetchLinkedUCs(usina.id);
        }
    }, [usina?.id]);

    useEffect(() => {
        fetchAvailableUCs();
    }, [usina?.id]);

    useEffect(() => { setRascunhoGestao(null); }, [usina?.id]);

    const fetchLinkedUCs = async (usinaId) => {
        const { data } = await supabase.from('consumer_units')
            .select('*')
            .eq('usina_id', usinaId)
            .order('prioridade', { ascending: true });
        if (data) {
            setSelectedUCs(data);
            const ug = data.find(u => u.tipo_unidade === 'geradora');
            if (ug) {
                setFormData(prev => {
                    const currentClean = normUG(prev.unidade_geradora);
                    const ugClean = normUG(ug.numero_uc);
                    if (!prev.unidade_geradora || (currentClean && ugClean && currentClean !== ugClean)) {
                        return { ...prev, unidade_geradora: ug.numero_uc, cnpj_cpf: prev.cnpj_cpf || ug.cpf_cnpj_fatura || '' };
                    }
                    return prev;
                });
            }
        }
    };

    const [loadingUCs, setLoadingUCs] = useState(false);
    // Fora do formData: o formData volta do banco e é regravado inteiro, e a
    // senha não pode fazer esse caminho. Vazia = manter a que está no Vault.
    const [senhaPortal, setSenhaPortal] = useState('');
    const [temSenhaGuardada, setTemSenhaGuardada] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [activeFinanceTab, setActiveFinanceTab] = useState('lancamentos');
    const [referenceMonth, setReferenceMonth] = useState(new Date().toISOString().slice(0, 7));
    const [periodType, setPeriodType] = useState('month'); // 'month' | 'year'
    const [referenceYear, setReferenceYear] = useState(new Date().getFullYear().toString());
    const [isGeneratingPerformancePDF, setIsGeneratingPerformancePDF] = useState(false);
    const [monthlyDetails, setMonthlyDetails] = useState(null);
    const [loadingMonthly, setLoadingMonthly] = useState(false);
    const [monthlyEstimates, setMonthlyEstimates] = useState([]);
    // Coordenadas do municipio da usina e do aeroporto de referencia do estado,
    // usadas pelo mapa da pagina publica.
    const [geo, setGeo] = useState(null);

    const handleChartCalculation = useCallback((avgGeneration, monthlyData) => {
        if (avgGeneration) {
            setFormData(prev => {
                if (avgGeneration !== Number(prev.geracao_estimada_kwh)) {
                    return { ...prev, geracao_estimada_kwh: avgGeneration };
                }
                return prev;
            });
        }
        if (monthlyData) {
            setMonthlyEstimates(monthlyData);
        }
    }, []);

    useEffect(() => {
        if (activeTab === 'financeiro' && usina?.id) {
            fetchMonthlyDetails();
        }
    }, [activeTab, activeFinanceTab, referenceMonth, referenceYear, periodType, usina?.id, selectedUCs.length]);

    useEffect(() => {
        if (activeTab === 'ucs' && usina?.id) {
            fetchLinkedUCs(usina.id);
        }
    }, [activeTab, usina?.id]);

    useEffect(() => {
        const fetchMonthlyEstimates = async () => {
            if (!formData.ibge_code || !potenciaKwp) return;
            
            try {
                const { data: result, error } = await supabase
                    .from('irradiancia')
                    .select('*')
                    .eq('"cod.ibge"', formData.ibge_code)
                    .single();

                if (error) throw error;
                if (!result) return;

                // As coordenadas foram normalizadas na migration 20260819a; aqui
                // so' se le. Aeroporto vem por UF, de aeroportos_referencia.
                const latMun = Number(result.latitude), lonMun = Number(result.longitude);
                if (Number.isFinite(latMun) && Number.isFinite(lonMun)) {
                    const { data: aero } = await supabase
                        .from('aeroportos_referencia')
                        .select('nome, cidade, latitude, longitude')
                        .eq('uf', result.uf)
                        .maybeSingle();
                    setGeo({
                        lat: latMun, lng: lonMun,
                        aeroporto: aero ? {
                            nome: aero.nome, cidade: aero.cidade,
                            lat: Number(aero.latitude), lng: Number(aero.longitude)
                        } : null
                    });
                }

                const months = [
                    { name: 'Jan', key: 'jan.khw' },
                    { name: 'Fev', key: 'fev.khw' },
                    { name: 'Mar', key: 'mar.kwh' },
                    { name: 'Abr', key: 'abr.kwh' },
                    { name: 'Mai', key: 'mai.kwh' },
                    { name: 'Jun', key: 'jun.kwh' },
                    { name: 'Jul', key: 'jul.kwh' },
                    { name: 'Ago', key: 'ago.kwh' },
                    { name: 'Set', key: 'set.kwh' },
                    { name: 'Out', key: 'out.kwh' },
                    { name: 'Nov', key: 'nov.kwh' },
                    { name: 'Dez', key: 'dez.khw' },
                ];

                const chartData = months.map(m => {
                    const factor = Number(result[m.key]);
                    const generation = factor ? (potenciaKwp * factor) : 0;
                    return {
                        name: m.name,
                        geracao: Math.round(generation),
                        factor
                    };
                });

                setMonthlyEstimates(chartData);
            } catch (err) {
                console.error('Error fetching monthly estimates:', err);
            }
        };

        fetchMonthlyEstimates();
    }, [formData.ibge_code, potenciaKwp]);

    // Update only the predicted generation when chart estimates arrive
    useEffect(() => {
        if (monthlyEstimates.length > 0 && monthlyDetails) {
            let prediction = 0;
            if (periodType === 'year') {
                prediction = monthlyEstimates.reduce((acc, curr) => acc + (Number(curr.geracao || curr.estimativa || 0)), 0);
            } else {
                const monthIdx = parseInt(referenceMonth.split('-')[1]) - 1;
                const estimateObj = monthlyEstimates[monthIdx] || {};
                prediction = estimateObj.geracao || estimateObj.estimativa || 0;
            }
            
            if (prediction !== monthlyDetails.geracao_prevista) {
                setMonthlyDetails(prev => prev ? { ...prev, geracao_prevista: prediction } : prev);
            }
        }
    }, [monthlyEstimates, referenceMonth, referenceYear, periodType]);

    const fetchMonthlyDetails = async () => {
        setLoadingMonthly(true);
        try {
            const isYear = periodType === 'year';
            const yearStr = referenceYear || referenceMonth.slice(0, 4);

            let firstDay;
            let startYearStr, endYearStr;

            if (isYear) {
                startYearStr = `${yearStr}-01-01`;
                endYearStr = `${parseInt(yearStr) + 1}-01-01`;
            } else {
                firstDay = `${referenceMonth}-01`;
            }
            
            // 1. Resolver a Unidade Geradora (UG) correspondente e sua energia injetada na fatura do mês/ano
            const resolvedUG = resolveGeradoraUC(selectedUCs, availableUCs, formData.unidade_geradora);
            let ugId = resolvedUG?.id;
            
            if (!ugId && usina?.id) {
                try {
                    const { data: ugDb } = await supabase
                        .from('consumer_units')
                        .select('id, numero_uc')
                        .eq('usina_id', usina.id)
                        .eq('tipo_unidade', 'geradora')
                        .maybeSingle();
                    ugId = ugDb?.id;
                } catch (ugErr) {
                    console.error('Erro ao buscar ID da UG vinculada no banco:', ugErr);
                }
            }

            if (!ugId && formData.unidade_geradora) {
                try {
                    const cleanNum = normUG(formData.unidade_geradora);
                    let query = supabase.from('consumer_units').select('id');
                    if (cleanNum && cleanNum !== formData.unidade_geradora) {
                        query = query.or(`numero_uc.eq.${formData.unidade_geradora},numero_uc.eq.${cleanNum}`);
                    } else {
                        query = query.eq('numero_uc', formData.unidade_geradora);
                    }
                    const { data: ugData } = await query.maybeSingle();
                    ugId = ugData?.id;
                } catch (ugErr) {
                    console.error('Erro ao buscar ID da UG por número:', ugErr);
                }
            }

            let injectedEnergy = 0;
            let ugInvoiceValue = 0;
            let ugDataIni = null;
            let ugDataFim = null;

            if (ugId) {
                try {
                    if (isYear) {
                        const { data: ugInvoices } = await supabase
                            .from('invoices')
                            .select('energia_injetada, valor_concessionaria')
                            .eq('uc_id', ugId)
                            .gte('mes_referencia', startYearStr)
                            .lt('mes_referencia', endYearStr);

                        if (ugInvoices) {
                            injectedEnergy = ugInvoices.reduce((acc, curr) => acc + (Number(curr.energia_injetada) || 0), 0);
                            const ugFaturaTerceiro = !!(selectedUCs.find(u => u.id === ugId)
                                || availableUCs.find(u => u.id === ugId))?.fatura_consumo_terceiro;
                            if (!ugFaturaTerceiro) {
                                ugInvoiceValue = ugInvoices.reduce((acc, curr) => acc + (Number(curr.valor_concessionaria) || 0), 0);
                            }
                        }
                        ugDataIni = `${yearStr}-01-01`;
                        ugDataFim = `${yearStr}-12-31`;
                    } else {
                        const { data: ugInvoice } = await supabase
                            .from('invoices')
                            .select('energia_injetada, valor_concessionaria, data_leitura, data_leitura_anterior')
                            .eq('uc_id', ugId)
                            .eq('mes_referencia', firstDay)
                            .order('created_at', { ascending: false })
                            .limit(1)
                            .maybeSingle();
                        
                        if (ugInvoice?.energia_injetada) {
                            injectedEnergy = Number(ugInvoice.energia_injetada);
                            console.log(`Energia injetada encontrada para a UG (${formData.unidade_geradora}):`, injectedEnergy);
                        }
                        if (ugInvoice?.data_leitura && ugInvoice?.data_leitura_anterior) {
                            ugDataIni = ugInvoice.data_leitura_anterior;
                            ugDataFim = ugInvoice.data_leitura;
                        }
                        const ugFaturaTerceiro = !!(selectedUCs.find(u => u.id === ugId)
                            || availableUCs.find(u => u.id === ugId))?.fatura_consumo_terceiro;

                        if (ugInvoice?.valor_concessionaria && !ugFaturaTerceiro) {
                            ugInvoiceValue = Number(ugInvoice.valor_concessionaria);
                            console.log(`Valor da fatura (Energia) encontrado para a UG (${formData.unidade_geradora}):`, ugInvoiceValue);
                        }
                    }
                } catch (invoiceErr) {
                    console.error('Erro ao buscar fatura da UG:', invoiceErr);
                }
            }

            if (!isYear && (!ugDataIni || !ugDataFim)) {
                const baseDate = parseISO(firstDay);
                const diaLeitura = formData.dia_leitura || resolvedUG?.dia_leitura;
                if (diaLeitura) {
                    const day = parseInt(diaLeitura);
                    const endDateObj = new Date(baseDate.getFullYear(), baseDate.getMonth(), day);
                    const startDateObj = new Date(baseDate.getFullYear(), baseDate.getMonth() - 1, day + 1);
                    ugDataIni = format(startDateObj, 'yyyy-MM-dd');
                    ugDataFim = format(endDateObj, 'yyyy-MM-dd');
                } else {
                    ugDataIni = firstDay;
                    ugDataFim = format(endOfMonth(baseDate), 'yyyy-MM-dd');
                }
            }

            // 2. Período das UCs beneficiárias pela regra do repasse: do dia
            // seguinte à leitura da UG até o fim de M+1, uma leitura por UC
            // (src/lib/periodoRepasse.js).
            let ucPeriodoIni = null;
            let ucPeriodoFim = null;
            if (!isYear) {
                ({ ini: ucPeriodoIni, fim: ucPeriodoFim } = periodoLeituraUcs(ugDataFim));
            } else {
                ucPeriodoIni = `${yearStr}-01-01`;
                ucPeriodoFim = `${yearStr}-12-31`;
            }

            // 3. Apuração das UCs Beneficiárias (Compensação, Faturamento e Contas de Energia)
            let totalCompensada = 0;
            let totalFaturamento = 0;
            let faturamentoPago = 0;
            // Faturas retidas do contrato de Gestão: o razão (20261105a) manda a
            // parte do fornecedor à Associação, e o relatório desconta igual.
            let faturamentoRetido = 0;
            let faturasRetidasQtd = 0;
            let faturamentoAVencer = 0;
            let faturamentoSemFaturamento = 0;
            let faturamentoAtrasado = 0;
            let totalContasEnergia = 0;

            const beneficiarias = selectedUCs.filter(u => u.tipo_unidade !== 'geradora');
            const beneficiariaIds = beneficiarias.map(u => u.id);

            if (beneficiariaIds.length > 0) {
                try {
                    let invQuery = supabase
                        .from('invoices')
                        .select('id, uc_id, mes_referencia, data_leitura, consumo_compensado, valor_concessionaria, valor_a_pagar, status, recompensas_aplicadas')
                        .in('uc_id', beneficiariaIds)
                        .neq('status', 'cancelado');

                    if (!isYear) {
                        const prevM = format(subMonths(parseISO(firstDay), 1), 'yyyy-MM-01');
                        const nextM = format(addMonths(parseISO(firstDay), 2), 'yyyy-MM-01');
                        invQuery = invQuery.gte('mes_referencia', prevM).lte('mes_referencia', nextM);
                    } else {
                        invQuery = invQuery.gte('mes_referencia', `${yearStr}-01-01`).lte('mes_referencia', `${yearStr}-12-31`);
                    }

                    const { data: rawBeneficiariaInvs, error: invErr } = await invQuery;
                    if (invErr) console.error('Erro ao buscar faturas das beneficiárias:', invErr);

                    const matchingBeneficiariaInvs = isYear
                        ? (rawBeneficiariaInvs || []).filter(inv => (inv.data_leitura
                            ? inv.data_leitura >= ucPeriodoIni && inv.data_leitura <= ucPeriodoFim
                            : inv.mes_referencia >= ucPeriodoIni && inv.mes_referencia <= ucPeriodoFim))
                        : faturasDoPeriodo(rawBeneficiariaInvs, { ini: ucPeriodoIni, fim: ucPeriodoFim, mesReferencia: firstDay });

                    matchingBeneficiariaInvs.forEach(inv => {
                        const comp = Number(inv.consumo_compensado) || 0;
                        const val = Number(inv.valor_a_pagar) || 0;
                        const concVal = Number(inv.valor_concessionaria) || 0;

                        totalCompensada += comp;
                        totalFaturamento += val;
                        totalContasEnergia += concVal;

                        if (inv.status === 'pago') {
                            faturamentoPago += val;
                            if (inv.recompensas_aplicadas?.retencao_associacao?.aplicado) {
                                faturamentoRetido += val - concVal;
                                faturasRetidasQtd += 1;
                            }
                        } else if (inv.status === 'a_vencer' || inv.status === 'ag_emissao_boleto' || inv.status === 'confirmado') {
                            faturamentoAVencer += val;
                        } else if (inv.status === 'sem_faturamento') {
                            faturamentoSemFaturamento += val;
                        } else if (inv.status === 'atrasado') {
                            faturamentoAtrasado += val;
                        }
                    });
                } catch (benefErr) {
                    console.error('Erro ao processar faturas das beneficiárias:', benefErr);
                }
            }

            // 3b. Receita do fornecedor pelo kWh PAGO: fonte única no banco
            // (fn_usina_apuracao_mes, a mesma do app). Soma o fornecedor_caixa das
            // faturas pagas das beneficiárias no período, que já sai líquido de
            // Fio B, desconto, gestão B2W, recompensas e faturas retidas.
            let receitaFornecedor = 0;
            let kwhPago = 0;
            let faturasPagas = 0;
            let apuracaoOk = true;
            let saldoFechado = null;
            {
                const meses = isYear
                    ? Array.from({ length: 12 }, (_, i) => `${yearStr}-${String(i + 1).padStart(2, '0')}-01`)
                    : [firstDay];
                const respostas = await Promise.all(meses.map(m =>
                    supabase.rpc('crm_usina_apuracao_mes', { p_usina: usina.id, p_mes: m })));
                respostas.forEach(({ data, error }) => {
                    if (error) {
                        apuracaoOk = false;
                        console.error('Erro na apuração do repasse (crm_usina_apuracao_mes):', error);
                        return;
                    }
                    receitaFornecedor += Number(data?.receita_fornecedor) || 0;
                    kwhPago += Number(data?.kwh_pago) || 0;
                    faturasPagas += Number(data?.faturas_pagas) || 0;
                    // Mês já fechado: vale o saldo gravado, como no app.
                    if (!isYear && data?.metodo === 'fechado') saldoFechado = Number(data.saldo_receber);
                });
            }
            const apuracaoKwhPago = {
                receita_fornecedor: apuracaoOk ? Math.round(receitaFornecedor * 100) / 100 : null,
                kwh_pago: kwhPago,
                faturas_pagas: faturasPagas,
                saldo_fechado: saldoFechado
            };

            // 4. Buscar registro de produção existente (generation_production)
            let prodData = null;
            let prodError = null;
            if (!isYear) {
                const prodRes = await supabase
                    .from('generation_production')
                    .select('*')
                    .eq('usina_id', usina.id)
                    .eq('mes_referencia', firstDay)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();
                prodData = prodRes.data;
                prodError = prodRes.error;
            }

            // Automatically update global service_values for 'Energia' if it is selected as a service
            if (!isYear && formData.servicos_contratados?.includes('Energia') && ugInvoiceValue > 0) {
                setFormData(prev => ({
                    ...prev,
                    service_values: {
                        ...(prev.service_values || {}),
                        'Energia': ugInvoiceValue
                    }
                }));
            }

            // 2. Previsão dinâmica (Mês ou Ano)
            let prediction = 0;
            if (isYear) {
                prediction = monthlyEstimates.reduce((acc, curr) => acc + (Number(curr.geracao || curr.estimativa || 0)), 0);
            } else {
                const monthIdx = parseInt(referenceMonth.split('-')[1]) - 1;
                const estimateObj = monthlyEstimates[monthIdx] || {};
                prediction = estimateObj.geracao || estimateObj.estimativa || 0;
            }

            // Don't throw if only the production record is missing, but log it
            if (prodError && prodError.code !== 'PGRST116') {
                console.warn('Non-critical production fetch error:', prodError);
            }
            
            if (isYear) {
                const getValYear = (key) => {
                    if (key === 'Energia' && ugInvoiceValue > 0) return ugInvoiceValue;
                    const val = formData.service_values?.[key];
                    const num = typeof val === 'number' ? val : parseCurrency(val);
                    return num * 12;
                };

                const defaultDetailsYear = {};
                (formData.servicos_contratados || []).forEach(s => {
                    if (!['Gestão', 'Manutenção', 'Arrendamento'].includes(s)) {
                        defaultDetailsYear[s] = getValYear(s);
                    }
                });

                const totalServicosAno = Object.values(defaultDetailsYear).reduce((acc, curr) => acc + curr, 0);

                setMonthlyDetails({
                    usina_id: usina.id,
                    mes_referencia: startYearStr,
                    is_year_mode: true,
                    reference_year: yearStr,
                    manutencao: getValYear('Manutenção'),
                    arrendamento: getValYear('Arrendamento'),
                    gestao_reais: (formData.servicos_contratados.includes('Gestão') ? getValYear('Gestão') : 0),
                    details: defaultDetailsYear,
                    servicos: totalServicosAno,
                    status: 'em_producao',
                    geracao_mensal_kwh: injectedEnergy,
                    geracao_prevista: prediction,
                    energia_compensada: totalCompensada,
                    faturamento_mensal: totalFaturamento,
                    faturamento_pago: faturamentoPago,
                    faturamento_retido: faturamentoRetido,
                    faturas_retidas_qtd: faturasRetidasQtd,
                    faturamento_a_vencer: faturamentoAVencer,
                    faturamento_sem_faturamento: faturamentoSemFaturamento,
                    faturamento_atrasado: faturamentoAtrasado,
                    custo_disponibilidade: totalContasEnergia,
                    ...apuracaoKwhPago,
                    ug_data_ini: ugDataIni,
                    ug_data_fim: ugDataFim,
                    uc_periodo_ini: ucPeriodoIni,
                    uc_periodo_fim: ucPeriodoFim
                });
            } else if (prodData) {
                const existingDetails = prodData.service_details || {};
                const finalDetails = { ...existingDetails };
                
                // Overwrite/update 'Energia' with the fetched ugInvoiceValue if selected
                if (formData.servicos_contratados?.includes('Energia')) {
                    finalDetails['Energia'] = ugInvoiceValue > 0 ? ugInvoiceValue : (Number(existingDetails['Energia']) || 0);
                }

                // Sync other selected services
                (formData.servicos_contratados || []).forEach(s => {
                    if (!['Gestão', 'Manutenção', 'Arrendamento'].includes(s)) {
                        if (finalDetails[s] === undefined) {
                            const val = formData.service_values?.[s];
                            finalDetails[s] = typeof val === 'number' ? val : parseCurrency(val);
                        }
                    }
                });

                setMonthlyDetails({
                    ...prodData,
                    is_year_mode: false,
                    details: finalDetails,
                    geracao_mensal_kwh: injectedEnergy || Number(prodData.geracao_mensal_kwh) || 0,
                    energia_compensada: totalCompensada || Number(prodData.energia_compensada) || 0,
                    faturamento_mensal: totalFaturamento,
                    faturamento_pago: faturamentoPago,
                    faturamento_retido: faturamentoRetido,
                    faturas_retidas_qtd: faturasRetidasQtd,
                    faturamento_a_vencer: faturamentoAVencer,
                    faturamento_sem_faturamento: faturamentoSemFaturamento,
                    faturamento_atrasado: faturamentoAtrasado,
                    custo_disponibilidade: totalContasEnergia,
                    ...apuracaoKwhPago,
                    servicos: Object.values(finalDetails).reduce((acc, curr) => acc + curr, 0),
                    geracao_prevista: prediction,
                    ug_data_ini: ugDataIni,
                    ug_data_fim: ugDataFim,
                    uc_periodo_ini: ucPeriodoIni,
                    uc_periodo_fim: ucPeriodoFim
                });
            } else {
                // Initialize placeholder from defaults
                const getVal = (key) => {
                    if (key === 'Energia' && ugInvoiceValue > 0) {
                        return ugInvoiceValue;
                    }
                    const val = formData.service_values?.[key];
                    return typeof val === 'number' ? val : parseCurrency(val);
                };

                // Create details only for selected services
                const defaultDetails = {};
                (formData.servicos_contratados || []).forEach(s => {
                    if (!['Gestão', 'Manutenção', 'Arrendamento'].includes(s)) {
                        defaultDetails[s] = getVal(s);
                    }
                });
                
                setMonthlyDetails({
                    usina_id: usina.id,
                    mes_referencia: firstDay,
                    is_year_mode: false,
                    manutencao: getVal('Manutenção'),
                    arrendamento: getVal('Arrendamento'),
                    gestao_reais: (formData.servicos_contratados.includes('Gestão') ? getVal('Gestão') : 0),
                    details: defaultDetails,
                    servicos: Object.values(defaultDetails).reduce((acc, curr) => acc + curr, 0),
                    status: 'em_producao',
                    geracao_mensal_kwh: injectedEnergy || 0,
                    geracao_prevista: prediction,
                    energia_compensada: totalCompensada || 0,
                    faturamento_mensal: totalFaturamento,
                    faturamento_pago: faturamentoPago,
                    faturamento_retido: faturamentoRetido,
                    faturas_retidas_qtd: faturasRetidasQtd,
                    faturamento_a_vencer: faturamentoAVencer,
                    faturamento_sem_faturamento: faturamentoSemFaturamento,
                    faturamento_atrasado: faturamentoAtrasado,
                    custo_disponibilidade: totalContasEnergia,
                    ...apuracaoKwhPago,
                    ug_data_ini: ugDataIni,
                    ug_data_fim: ugDataFim,
                    uc_periodo_ini: ucPeriodoIni,
                    uc_periodo_fim: ucPeriodoFim
                });
            }
        } catch (err) {
            console.error('Error fetching monthly details:', err);
        } finally {
            setLoadingMonthly(false);
        }
    };

    const handlePrintRelatorio = () => {
        const printContent = document.querySelector('.relatorio-usina-print-container');
        if (!printContent) return;

        const iframe = document.createElement('iframe');
        iframe.style.position = 'absolute';
        iframe.style.width = '0px';
        iframe.style.height = '0px';
        iframe.style.border = 'none';

        document.body.appendChild(iframe);

        const doc = iframe.contentWindow.document;
        doc.open();

        const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
            .map(s => s.outerHTML)
            .join('');

        const periodString = (() => {
            const baseDate = parseISO(`${referenceMonth}-01`);
            const mainUG = resolveGeradoraUC(selectedUCs, availableUCs, formData.unidade_geradora);
            const diaLeitura = mainUG?.dia_leitura;
            
            if (!diaLeitura) {
                return `01/${format(baseDate, 'MM/yyyy')} a ${format(endOfMonth(baseDate), 'dd/MM/yyyy')}`;
            }
            const day = parseInt(diaLeitura);
            const endD = new Date(baseDate.getFullYear(), baseDate.getMonth(), day);
            const startD = new Date(baseDate.getFullYear(), baseDate.getMonth() - 1, day + 1);
            return `${format(startD, 'dd/MM/yyyy')} a ${format(endD, 'dd/MM/yyyy')}`;
        })();

        doc.write(`
            <html>
                <head>
                    <title>Relatório de Operação - ${usina?.name || 'Usina'}</title>
                    ${styles}
                    <style>
                        body { 
                            background: white !important; 
                            margin: 20px !important; 
                            padding: 0 !important; 
                            font-family: inherit;
                        }
                        .no-print { display: none !important; }
                        
                        .relatorio-usina-print-container { 
                            box-shadow: none !important; 
                            max-width: none !important; 
                            width: 100% !important; 
                            border-radius: 0 !important;
                            height: auto !important;
                            max-height: none !important;
                            overflow: visible !important;
                            background: white !important;
                            padding: 0 !important;
                            margin: 0 !important;
                        }
                        
                        * { 
                            -webkit-print-color-adjust: exact !important; 
                            print-color-adjust: exact !important; 
                        }
                    </style>
                </head>
                <body>
                    <div style="margin-bottom: 2rem; border-bottom: 2px solid #e2e8f0; padding-bottom: 1rem;">
                        <h1 style="margin: 0 0 0.5rem 0; color: #1e293b; font-size: 1.5rem;">Relatório de Operação e Faturamento</h1>
                        <h2 style="margin: 0; color: #64748b; font-size: 1.1rem; font-weight: 500;">Usina: ${usina?.name}</h2>
                        <div style="margin-top: 1rem; color: #475569; font-size: 0.9rem;">
                            <strong>Mês de Referência:</strong> ${new Date(referenceMonth + '-02').toLocaleString('pt-BR', { month: 'long', year: 'numeric' }).toUpperCase()}<br/>
                            <strong>Período Apurado:</strong> ${periodString}
                        </div>
                    </div>
                    <div class="relatorio-usina-print-container">
                        ${printContent.innerHTML}
                    </div>
                </body>
            </html>
        `);
        doc.close();

        iframe.contentWindow.focus();
        setTimeout(() => {
            iframe.contentWindow.print();
            setTimeout(() => {
                document.body.removeChild(iframe);
            }, 1000);
        }, 500);
    };

    const fetchAvailableUCs = async () => {
        if (!usina?.id && !usina) {
            // New plant case: only show available ones
            const { data } = await supabase.from('consumer_units').select('*').is('usina_id', null);
            setAvailableUCs((data || []).filter(uc => !ucEncerrada(uc)));
            return;
        }

        if (usina?.id) {
            setLoadingUCs(true);
            try {
                // Fetch linked and available in parallel for speed and reliability
                const [linkedRes, availableRes] = await Promise.all([
                    supabase.from('consumer_units').select('*').eq('usina_id', usina.id),
                    supabase.from('consumer_units').select('*').is('usina_id', null)
                ]);

                // Livres so as UCs em operacao: desconectada, desligada por TT e
                // cancelada nao voltam a ser candidatas a vinculo. As ja vinculadas
                // continuam na lista para poderem ser desvinculadas.
                const combined = [
                    ...(linkedRes.data || []),
                    ...(availableRes.data || []).filter(uc => !ucEncerrada(uc))
                ];

                // De-duplicate just in case, though logically they should be distinct
                const unique = Array.from(new Map(combined.map(item => [item.id, item])).values());
                setAvailableUCs(unique);
            } catch (err) {
                console.error('Error fetching UCs:', err);
            } finally {
                setLoadingUCs(false);
            }
        }
    };

    const fetchSuppliers = async () => {
        // Endereço e representante entram na qualificação do contratante nos
        // três contratos da usina; sem eles a minuta saía com lacunas para
        // dados que já estão no cadastro do fornecedor.
        const { data } = await supabase
            .from('suppliers')
            .select('id, name, phone, cnpj, email, address, legal_partner_name, legal_partner_cpf, originator_id')
            .order('name');
        setSuppliers(data || []);
    };

    const fetchSubscribers = async () => {
        const { data } = await supabase.from('subscribers').select('id, name, cpf_cnpj');
        setSubscribers(data || []);
    };

    const fetchInverterBrands = async () => {
        const { data } = await supabase.from('inverter_brands').select('name, api_monitoramento').order('name');
        setInverterBrands(data || []);
    };

    const formatCurrency = (value) => {
        if (value === '' || value === undefined || value === null) return '';
        if (typeof value === 'number') {
            return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        }
        const number = Number(value.toString().replace(/\D/g, '')) / 100;
        return number.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    };

    const handleValorInvestidoChange = (e) => {
        const raw = e.target.value.replace(/\D/g, '');
        if (!raw) {
            setFormData({ ...formData, valor_investido: '' });
            return;
        }
        const number = Number(raw) / 100;
        const formatted = number.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        setFormData({ ...formData, valor_investido: formatted });
    };

    const parseCurrency = (val) => {
        if (val === undefined || val === null) return 0;
        if (typeof val === 'number') return val;
        const clean = val.replace(/[^\d,]/g, '').replace(',', '.');
        return Number(clean) || 0;
    };

    const handleServiceChange = (service) => {
        setFormData(prev => {
            const current = prev.servicos_contratados || [];
            if (current.includes(service)) {
                return { ...prev, servicos_contratados: current.filter(s => s !== service) };
            } else {
                return { ...prev, servicos_contratados: [...current, service] };
            }
        });
    };

    const handleServiceValueChange = (service, rawValue) => {
        const numericValue = rawValue.replace(/\D/g, '');
        const number = Number(numericValue) / 100;

        setFormData(prev => ({
            ...prev,
            service_values: { ...prev.service_values, [service]: number }
        }));
    };

    // --- UG da usina ----------------------------------------------------
    // UGs candidatas da aba Geral: por padrao so as cujo titular (ou CPF/CNPJ
    // da fatura) e o do fornecedor; a UG ja escolhida ou vinculada sempre entra.
    const soDigitos = (v) => String(v || '').replace(/\D/g, '');
    const fornecedorDaUsina = suppliers.find(s => s.id === formData.supplier_id) || null;
    const docFornecedor = soDigitos(fornecedorDaUsina?.cnpj);
    const todasGeradoras = Array.from(new Map([...availableUCs, ...selectedUCs].map(uc => [uc.id, uc])).values())
        .filter(uc => uc.tipo_unidade === 'geradora');
    const ugEhDoFornecedor = (uc) => {
        const titular = subscribers.find(s => s.id === uc.titular_fatura_id);
        return [titular?.cpf_cnpj, uc.cpf_cnpj_fatura].some(d => soDigitos(d) && soDigitos(d) === docFornecedor);
    };
    const ugJaDaUsina = (uc) =>
        (usina?.id && uc.usina_id === usina.id) ||
        (formData.unidade_geradora && normUG(formData.unidade_geradora) === normUG(uc.numero_uc));
    const filtrarUGs = !mostrarTodasUGs && !!docFornecedor;
    const geradorasListadas = filtrarUGs
        ? todasGeradoras.filter(uc => ugEhDoFornecedor(uc) || ugJaDaUsina(uc))
        : todasGeradoras;

    // Escolher a UG: vira a Unidade Geradora Principal, entra no topo das
    // vinculadas (aba UCs & Rateio) e a planta herda endereco e concessionaria
    // dela -- so nos campos ainda vazios, para nao sobrescrever o que ja foi digitado.
    const selecionarUG = async (uc) => {
        const titular = subscribers.find(s => s.id === uc.titular_fatura_id);
        const end = uc.address || {};
        setSelectedUCs(prev => [uc, ...prev.filter(u => u.id !== uc.id)]);
        setIsUCsModified(true);
        setFormData(prev => ({
            ...prev,
            unidade_geradora: uc.numero_uc,
            cnpj_cpf: uc.cpf_cnpj_fatura || titular?.cpf_cnpj || prev.cnpj_cpf || '',
            cep: prev.cep || end.cep || '',
            rua: prev.rua || end.rua || '',
            numero: prev.numero || end.numero || '',
            bairro: prev.bairro || end.bairro || '',
            cidade: prev.cidade || end.cidade || '',
            uf: prev.uf || end.uf || '',
            ibge_code: prev.ibge_code || end.ibge || '',
            concessionaria: prev.concessionaria || uc.concessionaria || ''
        }));
        // O codigo IBGE alimenta a estimativa de geracao; a UC nem sempre o tem.
        const cep = soDigitos(end.cep);
        if (!end.ibge && cep.length === 8) {
            try {
                const addr = await fetchAddressByCep(cep);
                if (addr?.ibge) setFormData(prev => ({ ...prev, ibge_code: prev.ibge_code || addr.ibge }));
            } catch (e) {
                console.error('Erro CEP da UG', e);
            }
        }
    };

    // Usina nova com uma unica UG do fornecedor: ja vem escolhida e vinculada.
    const ugUnicaId = filtrarUGs && geradorasListadas.length === 1 ? geradorasListadas[0].id : null;
    useEffect(() => {
        if (usina?.id || formData.unidade_geradora || !ugUnicaId) return;
        const uc = geradorasListadas.find(u => u.id === ugUnicaId);
        if (uc) selecionarUG(uc);
    }, [ugUnicaId, usina?.id]);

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
                    uf: addr.uf || '',
                    ibge_code: addr.ibge || ''
                }));

                if (addr.ibge) {
                    const offer = await fetchOfferData(addr.ibge);
                    if (offer && offer.Concessionaria) {
                        setFormData(prev => ({ ...prev, concessionaria: offer.Concessionaria }));
                    }
                }
            } catch (e) {
                console.error('Erro CEP', e);
            } finally {
                setSearchingCep(false);
            }
        }
    };

    const handleDragEnd = async (event) => {
        const { active, over } = event;
        if (!over) return;

        const activeId = active.id;
        const overId = over.id;

        // 1. Find if active item is linked or available
        const activeItemLinked = selectedUCs.find(uc => uc.id === activeId);
        
        // UCs encerradas (desconectada, desligada por TT, cancelada) nao sao candidatas
        const filteredAvailable = availableUCs.filter(uc => 
            !selectedUCs.some(s => s.id === uc.id) &&
            !ucEncerrada(uc)
        );
        const activeItemAvailable = filteredAvailable.find(uc => uc.id === activeId);
        
        const isActiveLinked = !!activeItemLinked;
        const isActiveAvailable = !!activeItemAvailable;

        // 2. Find if over target belongs to linked or available column
        const isOverLinked = selectedUCs.some(uc => uc.id === overId) || overId === 'linked-column';
        const isOverAvailable = filteredAvailable.some(uc => uc.id === overId) || overId === 'available-column';

        // 3. Prevent dragging the Unidade Geradora principal if it's currently selected
        if (isActiveLinked && (activeItemLinked?.tipo_unidade === 'geradora' || (formData.unidade_geradora && normUG(activeItemLinked?.numero_uc) === normUG(formData.unidade_geradora)))) {
            // Unidade geradora must be at index 0 of Linked column and cannot be removed
            if (isOverAvailable) {
                showAlert('A Unidade Geradora principal não pode ser removida por aqui. Altere na seção Geral.', 'warning');
                return;
            }
            // If sorting within linked, prevent it from moving from index 0
            const oldIndex = selectedUCs.findIndex(uc => uc.id === activeId);
            const newIndex = selectedUCs.findIndex(uc => uc.id === overId);
            if (oldIndex === 0 || newIndex === 0) {
                return;
            }
        }

        // Case A: Sorting within Linked column
        if (isActiveLinked && isOverLinked) {
            if (activeId !== overId) {
                setSelectedUCs((items) => {
                    const oldIndex = items.findIndex(i => i.id === activeId);
                    const newIndex = items.findIndex(i => i.id === overId);

                    // Re-enforce Unidade Geradora principal constraint at index 0
                    const isGeradoraAt0 = items[0]?.tipo_unidade === 'geradora' || (formData.unidade_geradora && normUG(items[0]?.numero_uc) === normUG(formData.unidade_geradora));
                    if (isGeradoraAt0 && (oldIndex === 0 || newIndex === 0)) {
                        return items;
                    }

                    const newItems = [...items];
                    const [movedItem] = newItems.splice(oldIndex, 1);
                    newItems.splice(newIndex, 0, movedItem);

                    return newItems;
                });
                setIsUCsModified(true);
            }
            return;
        }

        // Case B: Moving from Available to Linked (Vincular)
        if (isActiveAvailable && isOverLinked) {
            const activeUc = activeItemAvailable;
            if (activeUc) {
                // Block linking in Auto Consumo Remoto if subscriber does not match generator unit's subscriber
                if (formData.modalidade === 'auto_consumo_remoto') {
                    const geradoraUC = resolveGeradoraUC(selectedUCs, availableUCs, formData.unidade_geradora);
                    if (geradoraUC && activeUc.titular_fatura_id !== geradoraUC.titular_fatura_id) {
                        showAlert('Bloqueio: No Auto Consumo Remoto, as UCs vinculadas devem pertencer ao mesmo titular da Unidade Geradora.', 'warning');
                        return;
                    }
                }

                // Safety Pop-up
                const confirm = await showConfirm(
                    'Confirmar Vínculo',
                    `Deseja realmente vincular a UC ${activeUc.numero_uc} a esta usina?`,
                    'Sim, Vincular',
                    'Cancelar'
                );
                if (confirm) {
                    setSelectedUCs(prev => {
                        // Insert at specific dropped position if possible, otherwise append
                        const index = prev.findIndex(u => u.id === overId);
                        const newSelected = [...prev];
                        if (index !== -1) {
                            newSelected.splice(index, 0, activeUc);
                        } else {
                            newSelected.push(activeUc);
                        }
                        return newSelected;
                    });
                    setIsUCsModified(true);
                }
            }
            return;
        }

        // Case C: Moving from Linked to Available (Remover Vínculo)
        if (isActiveLinked && isOverAvailable) {
            const activeUc = activeItemLinked;
            if (activeUc) {
                // Safety Pop-up
                const confirm = await showConfirm(
                    'Remover Vínculo',
                    `Deseja realmente remover a UC ${activeUc.numero_uc} desta usina?`,
                    'Sim, Remover',
                    'Cancelar'
                );
                if (confirm) {
                    setSelectedUCs(prev => prev.filter(u => u.id !== activeId));
                    setIsUCsModified(true);
                }
            }
            return;
        }
    };

    const handleGenerateList = () => {
        if (selectedUCs.length === 0) {
            showAlert('Não há UCs vinculadas para gerar a lista.', 'warning');
            return;
        }

        // 1. Order: Unidade Geradora first, then the rest in their UI order
        // In the UI, Generator is already forced at index 0, so we just use selectedUCs directly.
        // We do a stable filter just to be absolutely sure the generator is at the top.
        const geradora = selectedUCs.find(u => u.tipo_unidade === 'geradora');
        const beneficiarias = selectedUCs.filter(u => u.tipo_unidade !== 'geradora');
        const sortedUCs = geradora ? [geradora, ...beneficiarias] : beneficiarias;

        const isPorcentagem = formData.rateio_type === 'porcentagem';
        let processedUCs = [];

        if (isPorcentagem) {
            let currentTotalPrc = 0;
            let saldoRemanescenteIndex = -1;
            const totalCapacity = Number(formData.geracao_estimada_kwh) || 1;

            // First pass: identify Saldo Remanescente target
            sortedUCs.forEach((uc, idx) => {
                if (uc.saldo_remanescente) {
                    saldoRemanescenteIndex = idx;
                }
            });

            // Fallback: If no beneficial UC is marked, use Geradora
            if (saldoRemanescenteIndex === -1) {
                const geradoraIdx = sortedUCs.findIndex(uc => uc.tipo_unidade === 'geradora');
                saldoRemanescenteIndex = geradoraIdx !== -1 ? geradoraIdx : 0;
            }

            // Second pass: Calculate percentages and Filter by 100% limit
            for (let i = 0; i < sortedUCs.length; i++) {
                const uc = { ...sortedUCs[i] };
                const kWhVal = Number(uc.franquia) || 0;
                const prcVal = (kWhVal / totalCapacity) * 100;

                if (currentTotalPrc + prcVal <= 100) {
                    currentTotalPrc += prcVal;
                    uc.calculatedPercentage = prcVal;
                    processedUCs.push(uc);
                } else if (currentTotalPrc < 100) {
                    // Truncate the last one to fit exactly 100%
                    uc.calculatedPercentage = 100 - currentTotalPrc;
                    currentTotalPrc = 100;
                    processedUCs.push(uc);
                    break;
                } else {
                    // Already at or exceeded 100%
                    break;
                }
            }

            // Third pass: If total < 100%, add difference to Saldo Remanescente UC
            if (currentTotalPrc < 100 && processedUCs.length > 0) {
                const targetId = sortedUCs[saldoRemanescenteIndex]?.id;
                const targetInProcessed = processedUCs.findIndex(u => u.id === targetId);

                if (targetInProcessed !== -1) {
                    processedUCs[targetInProcessed].calculatedPercentage = (processedUCs[targetInProcessed].calculatedPercentage || 0) + (100 - currentTotalPrc);
                } else {
                    processedUCs[0].calculatedPercentage = (processedUCs[0].calculatedPercentage || 0) + (100 - currentTotalPrc);
                }
            }
        } else {
            processedUCs = sortedUCs.map((uc, idx) => ({ ...uc, prioridade: idx + 1 }));
        }

        // CSV Generation
        const csvHeaders = ['tipoCompensacao', 'cpf/cnpj', 'Conta contrato', 'Prioridade', 'Porcentagem', 'Saldo Remanescente'];
        const csvRows = processedUCs.map(uc => {
            const sub = subscribers.find(s => s.id === uc.subscriber_id);
            const cpfCnpj = uc.cpf_cnpj_fatura || sub?.cpf_cnpj || '';
            const tipoComp = uc.tipo_unidade === 'geradora' ? 'Unidade Geradora' : 'Unidade consumidora';

            return [
                tipoComp,
                cpfCnpj,
                uc.numero_uc,
                !isPorcentagem ? uc.prioridade : '',
                isPorcentagem ? Number(uc.calculatedPercentage || 0).toFixed(2) : '',
                uc.saldo_remanescente ? 'x' : ''
            ].join(';');
        });

        const csvContent = [csvHeaders.join(';'), ...csvRows].join('\n');
        const csvBlob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const csvUrl = URL.createObjectURL(csvBlob);
        const csvLink = document.createElement('a');
        csvLink.href = csvUrl;
        csvLink.download = `lista_ucs_${formData.name || 'usina'}.csv`;
        csvLink.click();

        // PDF Generation (Anexo IV)
        const doc = jsPDF();
        const pageWidth = doc.internal.pageSize.getWidth();

        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(56, 128, 56);
        const titleLines = [
            'ANEXO IV - LISTA DAS UNIDADES',
            'CONSUMIDORAS PARTICIPANTES DO SISTEMA',
            'DE COMPENSAÇÃO E INDICAÇÃO DO',
            'PERCENTUAL DE RATEIO DOS CRÉDITOS'
        ];
        let currentY = 20;
        titleLines.forEach(line => {
            doc.text(line, pageWidth / 2, currentY, { align: 'center' });
            currentY += 6;
        });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        currentY += 10;
        const introText = "Declarar o percentual da energia excedente que será destinada a unidade principal (geradora) e a cada unidade consumidora participante do sistema de compensação de energia elétrica.";
        const splitText = doc.splitTextToSize(introText, pageWidth - 40);
        doc.text(splitText, 20, currentY);
        currentY += splitText.length * 5 + 10;

        const tableData = processedUCs.map(uc => {
            const sub = subscribers.find(s => s.id === uc.subscriber_id);
            return [
                uc.numero_uc,
                uc.cpf_cnpj_fatura || sub?.cpf_cnpj || '',
                uc.tipo_unidade === 'geradora' ? 'Principal(Gerador)' : 'Compensação',
                isPorcentagem ? `${Number(uc.calculatedPercentage || 0).toFixed(2)}%` : uc.prioridade
            ];
        });

        autoTable(doc, {
            startY: currentY,
            head: [['Conta Contato', 'CPF/CNPJ', 'Unidade Consumidora', isPorcentagem ? 'Percentual' : 'Prioridade']],
            body: tableData,
            theme: 'grid',
            headStyles: { fillColor: [100, 160, 60], textColor: [255, 255, 255], halign: 'center' },
            bodyStyles: { halign: 'center', fontSize: 9 },
            columnStyles: {
                2: { halign: 'left' }
            }
        });

        currentY = Math.max(doc.lastAutoTable.finalY + 30, 250);
        const today = new Date().toLocaleDateString('pt-BR');

        doc.line(20, currentY, 70, currentY);
        doc.text('Local: Natal RN', 20, currentY + 5);

        doc.line(pageWidth / 2 - 25, currentY, pageWidth / 2 + 25, currentY);
        doc.text(`Data: ${today}`, pageWidth / 2, currentY + 5, { align: 'center' });

        doc.line(pageWidth - 70, currentY, pageWidth - 20, currentY);
        doc.text('Assinatura', pageWidth - 45, currentY + 5, { align: 'center' });

        doc.save(`anexo_iv_${formData.name || 'usina'}.pdf`);
        showAlert('Arquivo CSV e PDF gerados com sucesso!', 'success');
    };

    const handleGenerateExtratoPDF = async () => {
        try {
            // Available UCs list filtered to remove duplicates (already linked UCs) and canceled UCs
            const cleanAvailableUCs = availableUCs.filter(uc => 
                !selectedUCs.some(s => s.id === uc.id) &&
                !ucEncerrada(uc) &&
                !(uc.status || '').toLowerCase().includes('cancelad')
            );

            const allUCs = [...selectedUCs, ...cleanAvailableUCs];
            const ucIds = allUCs.map(u => u.id).filter(Boolean);

            let latestInvoiceMap = {};

            if (ucIds.length > 0) {
                const { data: invoices, error } = await supabase
                    .from('invoices')
                    .select('uc_id, consumo_compensado, mes_referencia')
                    .in('uc_id', ucIds)
                    .neq('status', 'cancelado')
                    .order('mes_referencia', { ascending: false });

                if (error) throw error;

                if (invoices) {
                    invoices.forEach(inv => {
                        if (!latestInvoiceMap[inv.uc_id]) {
                            latestInvoiceMap[inv.uc_id] = inv;
                        }
                    });
                }
            }

            // Landscape orientation 'l' for A4
            const doc = new jsPDF('l', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(16);
            doc.setTextColor(30, 41, 59);
            doc.text(`EXTRATO DE RATEIO - ${formData.name.toUpperCase()}`, 14, 20);

            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.5);
            doc.line(14, 24, pageWidth - 14, 24);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(10);
            doc.setTextColor(71, 85, 105);

            doc.setFont('helvetica', 'bold');
            doc.text('Potência Instalada:', 14, 32);
            doc.setFont('helvetica', 'normal');
            doc.text(`${potenciaKwp} kWp`, 55, 32);

            doc.setFont('helvetica', 'bold');
            doc.text('Geração Estimada:', 14, 38);
            doc.setFont('helvetica', 'normal');
            doc.text(`${Number(formData.geracao_estimada_kwh || 0).toLocaleString('pt-BR')} kWh/mês`, 55, 38);

            doc.setFont('helvetica', 'bold');
            doc.text('Geração Comprometida:', 14, 44);
            doc.setFont('helvetica', 'normal');
            doc.text(`${totalFranquiaVinculada.toFixed(0)} kWh/mês (${((totalFranquiaVinculada / (Number(formData.geracao_estimada_kwh) || 1)) * 100).toFixed(1)}%)`, 55, 44);

            doc.setFont('helvetica', 'bold');
            doc.text('UCs Ativas Vinculadas:', 14, 50);
            doc.setFont('helvetica', 'normal');
            doc.text(`${selectedUCs.filter(u => u.status === 'ativo').length} unidades`, 55, 50);

            const translateStatus = (status) => {
                const statusMap = {
                    'ativo': 'Ativo',
                    'desconectado': 'Desconectado',
                    'cancelado': 'Cancelado',
                    'em_ativacao': 'Aguardando Conexão',
                    'vinculado': 'Vinculado',
                    'aguardando_conexao': 'Lista de Rateio',
                    'ativacao': 'Ativação',
                    'em_transf_titularidade': 'Transf. Titularidade'
                };
                return statusMap[status] || status || 'Desconhecido';
            };

            const linkedData = selectedUCs.map(uc => {
                const sub = subscribers.find(s => s.id === uc.subscriber_id);
                const assinante = uc.titular_conta || sub?.name || 'Não Identificado';
                const lastInvoice = latestInvoiceMap[uc.id];
                const compensada = lastInvoice && lastInvoice.consumo_compensado !== null
                    ? `${Number(lastInvoice.consumo_compensado).toLocaleString('pt-BR')} kWh`
                    : '0 kWh';

                return [
                    uc.numero_uc,
                    translateStatus(uc.status),
                    assinante,
                    `${Number(uc.franquia || 0).toLocaleString('pt-BR')} kWh`,
                    compensada
                ];
            });

            const availableData = cleanAvailableUCs.map(uc => {
                const sub = subscribers.find(s => s.id === uc.subscriber_id);
                const assinante = uc.titular_conta || sub?.name || 'Não Identificado';
                const lastInvoice = latestInvoiceMap[uc.id];
                const compensada = lastInvoice && lastInvoice.consumo_compensado !== null
                    ? `${Number(lastInvoice.consumo_compensado).toLocaleString('pt-BR')} kWh`
                    : '0 kWh';

                return [
                    uc.numero_uc,
                    translateStatus(uc.status),
                    assinante,
                    `${Number(uc.franquia || 0).toLocaleString('pt-BR')} kWh`,
                    compensada
                ];
            });

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(12);
            doc.setTextColor(30, 41, 59);
            doc.text('UNIDADES CONSUMIDORAS VINCULADAS', 14, 60);

            autoTable(doc, {
                startY: 64,
                head: [['Número da UC', 'Status', 'Assinante / Titular', 'Franquia', 'Última Compensação']],
                body: linkedData,
                theme: 'striped',
                headStyles: { fillColor: [59, 130, 246] },
                styles: { fontSize: 9, font: 'helvetica' },
                margin: { horizontal: 14 }
            });

            const finalY = doc.lastAutoTable.finalY + 12;
            doc.text('UNIDADES CONSUMIDORAS DISPONÍVEIS', 14, finalY);

            autoTable(doc, {
                startY: finalY + 4,
                head: [['Número da UC', 'Status', 'Assinante / Titular', 'Franquia', 'Última Compensação']],
                body: availableData,
                theme: 'striped',
                headStyles: { fillColor: [71, 85, 105] },
                styles: { fontSize: 9, font: 'helvetica' },
                margin: { horizontal: 14 }
            });

            doc.save(`extrato_rateio_${formData.name.toLowerCase().replace(/\s+/g, '_')}.pdf`);
            showAlert('Extrato em PDF gerado com sucesso!', 'success');
        } catch (err) {
            console.error('Erro ao gerar extrato em PDF:', err);
            showAlert('Erro ao gerar extrato em PDF: ' + err.message, 'error');
        }
    };

    const formatDateBR = (dateStr) => {
        if (!dateStr) return '-';
        try {
            if (typeof dateStr === 'string' && dateStr.length >= 10) {
                const parts = dateStr.slice(0, 10).split('-');
                if (parts.length === 3) {
                    return `${parts[2]}/${parts[1]}/${parts[0]}`;
                }
            }
            return format(parseISO(dateStr), 'dd/MM/yyyy');
        } catch {
            return String(dateStr);
        }
    };

    const handleGeneratePerformancePDF = async () => {
        setIsGeneratingPerformancePDF(true);
        try {
            const resolvedUG = resolveGeradoraUC(selectedUCs, availableUCs, formData.unidade_geradora);
            let ugId = resolvedUG?.id;
            if (!ugId && usina?.id) {
                try {
                    const { data: ugDb } = await supabase
                        .from('consumer_units')
                        .select('id, numero_uc, dia_leitura, titular_conta, concessionaria')
                        .eq('usina_id', usina.id)
                        .eq('tipo_unidade', 'geradora')
                        .maybeSingle();
                    if (ugDb) {
                        ugId = ugDb.id;
                    }
                } catch (err) {
                    console.error('Erro ao buscar UG:', err);
                }
            }
            if (!ugId && formData.unidade_geradora) {
                try {
                    const cleanNum = normUG(formData.unidade_geradora);
                    let query = supabase.from('consumer_units').select('id, numero_uc, dia_leitura, titular_conta, concessionaria');
                    if (cleanNum && cleanNum !== formData.unidade_geradora) {
                        query = query.or(`numero_uc.eq.${formData.unidade_geradora},numero_uc.eq.${cleanNum}`);
                    } else {
                        query = query.eq('numero_uc', formData.unidade_geradora);
                    }
                    const { data: ugData } = await query.maybeSingle();
                    if (ugData) {
                        ugId = ugData.id;
                    }
                } catch (err) {
                    console.error('Erro ao buscar UG por numero:', err);
                }
            }

            const isYear = periodType === 'year';
            const curYear = referenceYear || referenceMonth.slice(0, 4);

            let ugDataIni = null;
            let ugDataFim = null;
            let ugInvoice = null;

            if (!isYear) {
                const firstDay = `${referenceMonth}-01`;
                if (ugId) {
                    const { data } = await supabase
                        .from('invoices')
                        .select('energia_injetada, valor_concessionaria, data_leitura, data_leitura_anterior')
                        .eq('uc_id', ugId)
                        .eq('mes_referencia', firstDay)
                        .order('created_at', { ascending: false })
                        .limit(1)
                        .maybeSingle();
                    ugInvoice = data;
                }

                if (ugInvoice?.data_leitura && ugInvoice?.data_leitura_anterior) {
                    ugDataIni = ugInvoice.data_leitura_anterior;
                    ugDataFim = ugInvoice.data_leitura;
                } else if (monthlyDetails?.ug_data_ini && monthlyDetails?.ug_data_fim) {
                    ugDataIni = monthlyDetails.ug_data_ini;
                    ugDataFim = monthlyDetails.ug_data_fim;
                } else {
                    const baseDate = parseISO(firstDay);
                    const diaLeitura = formData.dia_leitura || resolvedUG?.dia_leitura;
                    if (diaLeitura) {
                        const day = parseInt(diaLeitura);
                        const endDateObj = new Date(baseDate.getFullYear(), baseDate.getMonth(), day);
                        const startDateObj = new Date(baseDate.getFullYear(), baseDate.getMonth() - 1, day + 1);
                        ugDataIni = format(startDateObj, 'yyyy-MM-dd');
                        ugDataFim = format(endDateObj, 'yyyy-MM-dd');
                    } else {
                        ugDataIni = firstDay;
                        ugDataFim = format(endOfMonth(baseDate), 'yyyy-MM-dd');
                    }
                }
            } else {
                ugDataIni = `${curYear}-01-01`;
                ugDataFim = `${curYear}-12-31`;
            }

            // Período das UCs pela regra do repasse (src/lib/periodoRepasse.js),
            // o mesmo do extrato na tela.
            let ucPeriodoIni = null;
            let ucPeriodoFim = null;
            if (!isYear) {
                ({ ini: ucPeriodoIni, fim: ucPeriodoFim } = periodoLeituraUcs(ugDataFim));
            } else {
                ucPeriodoIni = `${curYear}-01-01`;
                ucPeriodoFim = `${curYear}-12-31`;
            }

            // Beneficiary UCs linked
            const beneficiarias = selectedUCs.filter(u => u.tipo_unidade !== 'geradora');
            const beneficiariaIds = beneficiarias.map(u => u.id);

            let matchingInvoices = [];
            if (beneficiariaIds.length > 0) {
                let invQuery = supabase
                    .from('invoices')
                    .select('id, uc_id, mes_referencia, data_leitura_anterior, data_leitura, consumo_kwh, consumo_compensado, valor_concessionaria, valor_a_pagar, status, desconto_aplicado')
                    .in('uc_id', beneficiariaIds)
                    .neq('status', 'cancelado');

                if (!isYear) {
                    const firstDay = `${referenceMonth}-01`;
                    const prevM = format(subMonths(parseISO(firstDay), 1), 'yyyy-MM-01');
                    const nextM = format(addMonths(parseISO(firstDay), 2), 'yyyy-MM-01');
                    invQuery = invQuery.gte('mes_referencia', prevM).lte('mes_referencia', nextM);

                    const { data: invs, error: invErr } = await invQuery;
                    if (invErr) console.error('Erro ao buscar faturas das beneficiárias:', invErr);

                    if (invs && invs.length > 0) {
                        // Filtrar as faturas que tiveram leitura atual dentro do período após a leitura da UG
                        matchingInvoices = faturasDoPeriodo(invs, { ini: ucPeriodoIni, fim: ucPeriodoFim, mesReferencia: `${referenceMonth}-01` });
                    }
                } else {
                    invQuery = invQuery.gte('mes_referencia', `${curYear}-01-01`).lte('mes_referencia', `${curYear}-12-31`).order('mes_referencia', { ascending: true });
                    const { data: invs, error: invErr } = await invQuery;
                    if (invErr) console.error('Erro ao buscar faturas das beneficiárias no ano:', invErr);
                    matchingInvoices = (invs || []).filter(inv => {
                        if (inv.data_leitura) {
                            return inv.data_leitura >= ucPeriodoIni && inv.data_leitura <= ucPeriodoFim;
                        }
                        return inv.mes_referencia >= ucPeriodoIni && inv.mes_referencia <= ucPeriodoFim;
                    });
                }
            }

            // Ordenar faturas seguindo a ordem de prioridade da lista de rateio
            const ucPriorityMap = new Map();
            selectedUCs.forEach((uc, idx) => {
                const prio = (uc.prioridade !== null && uc.prioridade !== undefined && uc.prioridade !== '' && Number(uc.prioridade) > 0)
                    ? Number(uc.prioridade)
                    : (idx + 1);
                ucPriorityMap.set(uc.id, { prio, idx });
            });

            matchingInvoices.sort((a, b) => {
                const infoA = ucPriorityMap.get(a.uc_id) || { prio: 999999, idx: 999999 };
                const infoB = ucPriorityMap.get(b.uc_id) || { prio: 999999, idx: 999999 };
                if (infoA.prio !== infoB.prio) return infoA.prio - infoB.prio;
                if (infoA.idx !== infoB.idx) return infoA.idx - infoB.idx;
                const dateA = a.data_leitura || a.mes_referencia || '';
                const dateB = b.data_leitura || b.mes_referencia || '';
                return dateA.localeCompare(dateB);
            });

            let currentSubscribers = subscribers;
            if (!currentSubscribers || currentSubscribers.length === 0) {
                try {
                    const { data: subData } = await supabase.from('subscribers').select('id, name, cpf_cnpj');
                    currentSubscribers = subData || [];
                } catch {
                    currentSubscribers = [];
                }
            }

            // Tarifas da concessionária para cálculo do valor do fornecedor
            let currentTarifas = concessionariaTarifas;
            const concNome = formData.concessionaria || resolvedUG?.concessionaria;
            if (!currentTarifas && concNome) {
                try {
                    const { data: cData } = await supabase
                        .from('Concessionaria')
                        .select('*')
                        .eq('Concessionaria', concNome)
                        .limit(1)
                        .maybeSingle();
                    currentTarifas = cData;
                } catch (tErr) {
                    console.error('Erro ao buscar tarifas para PDF:', tErr);
                }
            }

            const baseTariffs = getTariffValues();

            const calculateTarifaLiquida = (ucObj, inv) => {
                const grupo = ucObj?.grupo_tarifario || formData.grupo_tarifario || 'B1 Residencial';
                let tarifa = Number(ucObj?.tarifa_concessionaria) || 0;
                let descontoPercent = Number(inv?.desconto_aplicado ?? ucObj?.desconto_assinante) || 0;
                let fioB = 0;

                if (currentTarifas) {
                    if (grupo === 'B1 Residencial') {
                        if (!tarifa) tarifa = Number(currentTarifas['Tarifa Concessionaria']) || 0;
                        if (!descontoPercent) descontoPercent = Number(currentTarifas['Desconto Assinante']) || 0;
                        fioB = Number(currentTarifas['Fio B']) || 0;
                    } else if (grupo === 'B2 Rural') {
                        if (!tarifa) tarifa = Number(currentTarifas['Tarifa Concessionaria_B2']) || 0;
                        if (!descontoPercent) descontoPercent = Number(currentTarifas['Desconto Assinante_B2']) || 0;
                        fioB = Number(currentTarifas['Fio B_B2']) || 0;
                    } else if (grupo === 'B3 Comercial') {
                        if (!tarifa) tarifa = Number(currentTarifas['Tarifa Concessionaria_B3']) || 0;
                        if (!descontoPercent) descontoPercent = Number(currentTarifas['Desconto Assinante_B3']) || 0;
                        fioB = Number(currentTarifas['Fio B_B3']) || 0;
                    } else if (grupo === 'Grupo A') {
                        if (!tarifa) tarifa = Number(currentTarifas['Tarifa Concessionaria_A']) || 0;
                        if (!descontoPercent) descontoPercent = Number(currentTarifas['Desconto Assinante_A']) || 0;
                        fioB = Number(currentTarifas['Fio B_A']) || 0;
                    }
                }

                if (!tarifa && baseTariffs?.tarifa) tarifa = baseTariffs.tarifa;
                if (!descontoPercent && baseTariffs?.descontoPercent) descontoPercent = baseTariffs.descontoPercent;
                if (!fioB && baseTariffs?.fioB) fioB = baseTariffs.fioB;

                const descontoReais = tarifa * (descontoPercent / 100);
                const gestaoPercent = Number(formData.gestao_percentual) || baseTariffs?.gestaoPercent || 0;

                const isGD1 = formData.modalidade_gd === 'GD1';
                const fioBefetivo = isGD1 ? 0 : fioB;

                const isCompartilhada = formData.modalidade === 'geracao_compartilhada';
                let tributosReais = 0;
                if (isCompartilhada && currentTarifas) {
                    const icmsPercent = currentTarifas['ICMS'];
                    const pisPercent = currentTarifas['PIS'];
                    const cofinsPercent = currentTarifas['COFINS'];
                    if ([icmsPercent, pisPercent, cofinsPercent].every(v => v !== null && v !== undefined && v !== '')) {
                        const baseTributavel = tarifa - fioBefetivo;
                        const icmsReais = baseTributavel * (Number(icmsPercent) / 100);
                        const pisCofinsReais = (baseTributavel - icmsReais) * ((Number(pisPercent) + Number(cofinsPercent)) / 100);
                        tributosReais = icmsReais + pisCofinsReais;
                    }
                }

                const baseGestao = tarifa - descontoReais - fioBefetivo - tributosReais;
                const gestaoReais = baseGestao * (gestaoPercent / 100);
                const tarifaLiquida = baseGestao - gestaoReais;

                return tarifaLiquida > 0 ? tarifaLiquida : (baseTariffs?.tarifaLiquida || 0);
            };

            const energiaInjetadaNum = Number((!isYear && ugInvoice?.energia_injetada) ? ugInvoice.energia_injetada : (monthlyDetails?.geracao_mensal_kwh || 0));

            // Preparar dados das UCs beneficiárias compensadas no período
            let totalKwhConsumido = 0;
            let totalKwhCompensado = 0;
            let totalVrContaEnergia = 0;
            let totalVrFatura = 0;
            let totalVrFornecedor = 0;
            let thresholdReached = false;
            let thresholdUcRowIndex = -1;
            let thresholdBannerRowIndex = -1;
            let thresholdAccumulatedKwh = 0;

            const tableRows = [];

            matchingInvoices.forEach(inv => {
                const ucObj = selectedUCs.find(u => u.id === inv.uc_id) || availableUCs.find(u => u.id === inv.uc_id);
                const sub = (ucObj?.subscriber_id ? currentSubscribers?.find(s => s.id === ucObj.subscriber_id) : null) 
                    || (ucObj?.titular_fatura_id ? currentSubscribers?.find(s => s.id === ucObj.titular_fatura_id) : null);
                const assinante = sub?.name || ucObj?.titular_conta || 'Não Identificado';
                const ucNum = ucObj?.numero_uc || '-';
                const mesRefInv = inv.mes_referencia ? format(parseISO(inv.mes_referencia), 'MM/yyyy') : '-';
                const dataLeituraUC = inv.data_leitura ? formatDateBR(inv.data_leitura) : '-';

                const kwhCons = Number(inv.consumo_kwh) || 0;
                const kwhComp = Number(inv.consumo_compensado) || 0;
                const vrFat = Number(inv.valor_a_pagar) || 0;
                const vrConc = Number(inv.valor_concessionaria) || 0;

                const tLiq = calculateTarifaLiquida(ucObj, inv);
                const gestaoPct = Number(formData.gestao_percentual) || 10;
                const vrFornecedor = tLiq > 0 
                    ? (kwhComp * tLiq) 
                    : Math.max(0, (vrFat - vrConc) * (1 - (gestaoPct / 100)));

                const prevCompensado = totalKwhCompensado;
                totalKwhConsumido += kwhCons;
                totalKwhCompensado += kwhComp;
                totalVrFatura += vrFat;
                totalVrContaEnergia += vrConc;
                totalVrFornecedor += vrFornecedor;

                const currentRowIdx = tableRows.length;
                tableRows.push([
                    ucNum,
                    assinante,
                    mesRefInv,
                    dataLeituraUC,
                    kwhCons > 0 ? `${kwhCons.toLocaleString('pt-BR')} kWh` : '-',
                    `${kwhComp.toLocaleString('pt-BR')} kWh`,
                    formatCurrency(vrFat),
                    formatCurrency(vrConc),
                    formatCurrency(vrFornecedor)
                ]);

                if (!thresholdReached && energiaInjetadaNum > 0 && prevCompensado < energiaInjetadaNum && totalKwhCompensado >= energiaInjetadaNum) {
                    thresholdReached = true;
                    thresholdUcRowIndex = currentRowIdx;
                    thresholdAccumulatedKwh = totalKwhCompensado;
                    thresholdBannerRowIndex = tableRows.length;
                    tableRows.push([
                        {
                            content: `LIMITE DE ENERGIA INJETADA PELA UG (${energiaInjetadaNum.toLocaleString('pt-BR')} kWh) ATINGIDO NESTA UC  |  ACUMULADO ATÉ AQUI: ${thresholdAccumulatedKwh.toLocaleString('pt-BR')} kWh`,
                            colSpan: 9,
                            styles: {
                                halign: 'center',
                                valign: 'middle',
                                fillColor: [253, 230, 138],
                                textColor: [146, 64, 14],
                                fontStyle: 'bold',
                                fontSize: 8
                            }
                        }
                    ]);
                }
            });

            if (tableRows.length === 0) {
                tableRows.push([
                    '-',
                    'Nenhuma unidade com compensação identificada para este período',
                    '-',
                    '-',
                    '0 kWh',
                    '0 kWh',
                    'R$ 0,00',
                    'R$ 0,00',
                    'R$ 0,00'
                ]);
            }

            // Criar PDF em formato A4 Paisagem
            const doc = new jsPDF('l', 'mm', 'a4');
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();

            // Cabeçalho do Documento
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(16);
            doc.setTextColor(15, 23, 42);
            doc.text('EXTRATO DE OPERAÇÃO E PERFORMANCE', 14, 18);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9.5);
            doc.setTextColor(100, 116, 139);
            const usinaNomeDoc = (formData.name || usina?.name || 'Usina').toUpperCase();
            doc.text(`Usina: ${usinaNomeDoc}   |   Emissão: ${format(new Date(), 'dd/MM/yyyy HH:mm')}`, 14, 24);

            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.4);
            doc.line(14, 27, pageWidth - 14, 27);

            // Linha superior: dados da UG
            const ugNumero = formData.unidade_geradora || resolvedUG?.numero_uc || '-';
            const ugTitular = resolvedUG?.titular_conta || formData.name || 'Unidade Geradora';
            const concessionariaNome = formData.concessionaria || resolvedUG?.concessionaria || '-';
            const mesRefTexto = isYear ? `Ano ${curYear}` : format(parseISO(`${referenceMonth}-01`), 'MM/yyyy');
            const periodoLeituraUG = `${formatDateBR(ugDataIni)} a ${formatDateBR(ugDataFim)}`;
            const energiaPrevistaKwh = Number(monthlyDetails?.geracao_prevista || 0).toLocaleString('pt-BR');
            const energiaInjetadaKwh = energiaInjetadaNum.toLocaleString('pt-BR');
            const finalCompensada = (matchingInvoices.length > 0 || totalKwhCompensado > 0)
                ? totalKwhCompensado
                : Number(monthlyDetails?.energia_compensada || 0);
            const energiaCompensadaKwh = finalCompensada.toLocaleString('pt-BR');

            autoTable(doc, {
                startY: 31,
                head: [[
                    'Unidade Geradora (UG)',
                    'Concessionária',
                    'Mês de Ref.',
                    'Período Leitura UG (Data Ini - Data Fim)',
                    'Energia Prevista',
                    'Energia Injetada',
                    'Energia Compensada'
                ]],
                body: [[
                    `${ugNumero}\n${ugTitular}`,
                    concessionariaNome,
                    mesRefTexto,
                    periodoLeituraUG,
                    `${energiaPrevistaKwh} kWh`,
                    `${energiaInjetadaKwh} kWh`,
                    `${energiaCompensadaKwh} kWh`
                ]],
                theme: 'grid',
                styles: {
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [30, 41, 59],
                    textColor: [255, 255, 255],
                    fontStyle: 'bold',
                    fontSize: 8.5,
                    halign: 'center',
                    valign: 'middle'
                },
                bodyStyles: {
                    fontSize: 9,
                    textColor: [15, 23, 42],
                    fontStyle: 'bold',
                    halign: 'center',
                    valign: 'middle',
                    fillColor: [248, 250, 252]
                },
                columnStyles: {
                    0: { halign: 'left', fontStyle: 'bold', valign: 'middle' },
                    1: { valign: 'middle' },
                    2: { valign: 'middle' },
                    3: { valign: 'middle' },
                    4: { textColor: [22, 101, 52], valign: 'middle' },
                    5: { textColor: [37, 99, 235], valign: 'middle' },
                    6: { textColor: [126, 34, 206], valign: 'middle' }
                },
                didParseCell: (data) => {
                    data.cell.styles.valign = 'middle';
                },
                margin: { horizontal: 14 }
            });

            // Seção Inferior: UCs beneficiárias
            const ucsStartY = doc.lastAutoTable.finalY + 8;
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(11);
            doc.setTextColor(30, 41, 59);
            doc.text('UNIDADES CONSUMIDORAS BENEFICIÁRIAS COMPENSADAS NO PERÍODO', 14, ucsStartY);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8.5);
            doc.setTextColor(100, 116, 139);
            doc.text(`Unidades com compensação apurada com leitura no período (${formatDateBR(ucPeriodoIni)} a ${formatDateBR(ucPeriodoFim)})`, 14, ucsStartY + 4);

            autoTable(doc, {
                startY: ucsStartY + 7,
                head: [[
                    'Nº da UC',
                    'Assinante',
                    'Mês de Ref.',
                    'Data de Leitura',
                    'Energia Consumida',
                    'Energia Compensada',
                    'Vr. da Fatura',
                    'Vr. Conta de Energia',
                    'Valor do Fornecedor'
                ]],
                body: tableRows,
                foot: matchingInvoices.length > 0 ? [[
                    { content: 'TOTAL', styles: { halign: 'center' } },
                    { content: `${matchingInvoices.length} conta(s) compensada(s)`, styles: { halign: 'left' } },
                    { content: '-', styles: { halign: 'center' } },
                    { content: '-', styles: { halign: 'center' } },
                    { content: `${totalKwhConsumido.toLocaleString('pt-BR')} kWh`, styles: { halign: 'right' } },
                    { content: `${totalKwhCompensado.toLocaleString('pt-BR')} kWh`, styles: { halign: 'right', textColor: [126, 34, 206] } },
                    { content: formatCurrency(totalVrFatura), styles: { halign: 'right' } },
                    { content: formatCurrency(totalVrContaEnergia), styles: { halign: 'right' } },
                    { content: formatCurrency(totalVrFornecedor), styles: { halign: 'right', textColor: [22, 101, 52] } }
                ]] : undefined,
                theme: 'striped',
                styles: {
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [37, 99, 235],
                    textColor: [255, 255, 255],
                    fontStyle: 'bold',
                    fontSize: 8,
                    halign: 'center',
                    valign: 'middle'
                },
                bodyStyles: {
                    fontSize: 8,
                    textColor: [30, 41, 59],
                    valign: 'middle'
                },
                footStyles: {
                    fillColor: [241, 245, 249],
                    textColor: [15, 23, 42],
                    fontStyle: 'bold',
                    fontSize: 8.5,
                    valign: 'middle'
                },
                columnStyles: {
                    0: { halign: 'center', cellWidth: 28 },
                    1: { halign: 'left' },
                    2: { halign: 'center', cellWidth: 20 },
                    3: { halign: 'center', cellWidth: 22 },
                    4: { halign: 'right', cellWidth: 28 },
                    5: { halign: 'right', cellWidth: 28, fontStyle: 'bold', textColor: [126, 34, 206] },
                    6: { halign: 'right', cellWidth: 30, fontStyle: 'bold' },
                    7: { halign: 'right', cellWidth: 31 },
                    8: { halign: 'right', cellWidth: 34, fontStyle: 'bold', textColor: [22, 101, 52] }
                },
                didParseCell: (data) => {
                    data.cell.styles.valign = 'middle';
                    if (data.section === 'body') {
                        if (data.row.index === thresholdUcRowIndex) {
                            data.cell.styles.fillColor = [254, 243, 199];
                            data.cell.styles.fontStyle = 'bold';
                            if (data.column.index !== 5 && data.column.index !== 8) {
                                data.cell.styles.textColor = [146, 64, 14];
                            }
                        } else if (data.row.index === thresholdBannerRowIndex) {
                            data.cell.styles.fillColor = [253, 230, 138];
                            data.cell.styles.textColor = [146, 64, 14];
                            data.cell.styles.fontStyle = 'bold';
                            data.cell.styles.halign = 'center';
                        }
                    }
                    if (data.section === 'foot') {
                        if (data.column.index >= 4) {
                            data.cell.styles.halign = 'right';
                        } else if (data.column.index === 2 || data.column.index === 3) {
                            data.cell.styles.halign = 'center';
                        } else if (data.column.index === 0) {
                            data.cell.styles.halign = 'center';
                        } else if (data.column.index === 1) {
                            data.cell.styles.halign = 'left';
                        }
                    }
                },
                margin: { horizontal: 14 }
            });

            // Numeração de páginas no rodapé
            const pageCount = doc.internal.getNumberOfPages();
            for (let i = 1; i <= pageCount; i++) {
                doc.setPage(i);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8);
                doc.setTextColor(148, 163, 184);
                doc.text(`Página ${i} de ${pageCount} - B2W Energia`, pageWidth - 14, pageHeight - 8, { align: 'right' });
                doc.text(`Sistema de Gestão de Usinas - Extrato de Operação e Performance`, 14, pageHeight - 8);
            }

            const safeUsinaName = (formData.name || 'usina').toLowerCase().replace(/\s+/g, '_');
            const filePeriod = isYear ? curYear : referenceMonth;
            doc.save(`extrato_performance_${safeUsinaName}_${filePeriod}.pdf`);
            showAlert('Extrato de Performance em PDF gerado com sucesso!', 'success');
        } catch (err) {
            console.error('Erro ao gerar extrato de performance em PDF:', err);
            showAlert('Erro ao gerar extrato de performance em PDF: ' + (err.message || err), 'error');
        } finally {
            setIsGeneratingPerformancePDF(false);
        }
    };

    const fileInputDemonstrativoRef = useRef(null);
    const [isExtractingDemonstrativo, setIsExtractingDemonstrativo] = useState(false);

    const handleImportDemonstrativo = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (file.type !== 'application/pdf') {
            showAlert('Por favor, selecione um arquivo PDF.', 'warning');
            return;
        }

        setIsExtractingDemonstrativo(true);
        try {
            const reader = new FileReader();
            reader.readAsDataURL(file);
            reader.onload = async () => {
                const base64 = reader.result.toString().split(',')[1];
                
                const { data, error } = await supabase.functions.invoke('parse-demonstrativo', {
                    body: { pdfBase64: base64 }
                });

                if (error) throw error;
                if (!data || !data.ucs || data.ucs.length === 0) {
                    throw new Error("Nenhuma UC encontrada no documento.");
                }

                let isInferredPorcentagem = false;
                const sumValues = data.ucs.reduce((acc, curr) => acc + curr.valor, 0);
                if (Math.abs(sumValues - 100) < 1 || data.ucs.some(u => u.valor > 100 || !Number.isInteger(u.valor))) {
                    isInferredPorcentagem = true;
                }

                const newRateioType = isInferredPorcentagem ? 'porcentagem' : 'prioridade';

                const { data: existingUcs, error: ucsError } = await supabase
                    .from('unidades_consumidoras')
                    .select('id, num_uc');
                
                if (ucsError) throw ucsError;

                let updatedSelectedUCs = [...selectedUCs];

                for (const item of data.ucs) {
                    const cleanUcNum = item.uc.replace(/\D/g, '');
                    let dbUc = existingUcs.find(u => u.num_uc.replace(/\D/g, '') === cleanUcNum);
                    
                    if (!dbUc) {
                        const { data: newUc, error: createError } = await supabase
                            .from('unidades_consumidoras')
                            .insert([{
                                num_uc: cleanUcNum,
                                status: 'ativo'
                            }])
                            .select()
                            .single();
                        
                        if (createError) throw createError;
                        dbUc = newUc;
                    }

                    const selectedIndex = updatedSelectedUCs.findIndex(u => u.id === dbUc.id);
                    if (selectedIndex === -1) {
                        const { data: fullUc } = await supabase
                            .from('unidades_consumidoras')
                            .select('*, subscribers(name)')
                            .eq('id', dbUc.id)
                            .single();
                        
                        if (fullUc) {
                            if (newRateioType === 'prioridade') {
                                fullUc.prioridade_rateio = item.valor;
                            } else {
                                fullUc.porcentagem_rateio = item.valor;
                            }
                            updatedSelectedUCs.push(fullUc);
                        }
                    } else {
                        if (newRateioType === 'prioridade') {
                            updatedSelectedUCs[selectedIndex].prioridade_rateio = item.valor;
                        } else {
                            updatedSelectedUCs[selectedIndex].porcentagem_rateio = item.valor;
                        }
                    }
                }

                setSelectedUCs(updatedSelectedUCs);
                setFormData(prev => ({ ...prev, rateio_type: newRateioType }));
                showAlert(`Demonstrativo processado. ${data.ucs.length} UCs vinculadas (Regra: ${newRateioType === 'prioridade' ? 'Prioridade' : 'Porcentagem'}).`, 'success');
            };
        } catch (error) {
            console.error('Erro ao processar demonstrativo:', error);
            showAlert('Erro ao processar o demonstrativo: ' + error.message, 'error');
        } finally {
            setIsExtractingDemonstrativo(false);
            if (fileInputDemonstrativoRef.current) {
                fileInputDemonstrativoRef.current.value = '';
            }
        }
    };

    // O retrato das UCs (prioridade ou porcentagem) é montado no banco por
    // fn_gerar_lista_rateio, a mesma função que a troca de titularidade usa.
    // Por isso o cálculo parte dos dados SALVOS, não do que está na tela.
    const handleCreateRateioCard = async () => {
        if (!usina?.id) {
            showAlert('Salve a usina antes de criar uma Lista de Rateio.', 'warning');
            return;
        }
        if (selectedUCs.length === 0) {
            showAlert('Não há UCs vinculadas para criar a lista de rateio.', 'warning');
            return;
        }

        const confirmed = await showConfirm(
            `Processar agora a Lista de Rateio da usina "${formData.name}"? (sem esperar o corte da quinzena, dia 16 e último dia do mês)\n\nO cálculo usa os dados SALVOS da usina e das UCs: se alterou a ordem de prioridade, o tipo de rateio ou o saldo remanescente, salve antes. Entram as UCs Ativas, Em Atraso e Lista de Rateio, mais a geradora. Se já existir um card "Criada" desta usina, ele é atualizado em vez de duplicado.`,
            'Processar lista agora',
            'Sim, processar',
            'Cancelar'
        );
        if (!confirmed) return;

        try {
            const { data: cardId, error } = await supabase.rpc('fn_gerar_lista_rateio', { p_usina_id: usina.id, p_origem: 'manual' });
            if (error) throw error;

            if (!cardId) {
                // null: ou há lista em processamento na concessionária, ou nenhuma UC elegível.
                const { data: u } = await supabase.from('usinas').select('lista_rateio_pendente').eq('id', usina.id).maybeSingle();
                showAlert(
                    u?.lista_rateio_pendente
                        ? 'Esta usina já tem uma lista em processamento na concessionária. O card novo é criado sozinho quando ela for concluída, reprovada ou cancelada.'
                        : 'Nenhuma UC elegível (Ativa, Em Atraso ou Lista de Rateio) para criar a lista.',
                    'warning'
                );
                return;
            }
            showAlert('Lista de Rateio gerada. Acompanhe no menu "Lista de Rateio".', 'success');
        } catch (err) {
            console.error('Error creating rateio card:', err);
            showAlert('Erro ao criar Lista de Rateio: ' + err.message, 'error');
        }
    };


    const getCommitmentStyle = (percentage) => {
        if (percentage < 30) return { 
            gradient: 'linear-gradient(90deg, #22c55e, #10b981)', 
            color: '#166534'
        };
        if (percentage < 60) return { 
            gradient: 'linear-gradient(90deg, #eab308, #f97316)', 
            color: '#854d0e'
        };
        if (percentage < 85) return { 
            gradient: 'linear-gradient(90deg, #f97316, #ef4444)', 
            color: '#9a3412'
        };
        return { 
            gradient: 'linear-gradient(90deg, #ef4444, #991b1b)', 
            color: '#7f1d1d'
        };
    };

    const renderUCList = () => {
        // Livres: fora as ja vinculadas e as UCs encerradas (desconectada, desligada por TT, cancelada)
        const filteredAvailable = availableUCs.filter(uc => 
            !selectedUCs.some(s => s.id === uc.id) &&
            !ucEncerrada(uc)
        );

        return (
            <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={handleDragEnd}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', marginTop: '0.5rem' }}>
                    
                    {/* Column 1: Vinculadas (Linked) */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem', padding: '0 0.5rem' }}>
                            <h5 style={{ margin: 0, fontSize: '0.95rem', color: '#1e293b', fontWeight: 800 }}>Vinculadas</h5>
                            <span style={{ fontSize: '0.75rem', color: '#0f766e', fontWeight: 800, padding: '0.2rem 0.6rem', background: '#ccfbf1', borderRadius: '6px', border: '1px solid #99f6e4' }}>
                                {selectedUCs.length} UCs
                            </span>
                        </div>
                        
                        <DroppableColumn 
                            id="linked-column" 
                            style={{ 
                                display: 'flex', 
                                flexDirection: 'column', 
                                gap: '0.5rem', 
                                padding: '1rem', 
                                background: '#f8fafc', 
                                borderRadius: '16px', 
                                border: '1px dashed #cbd5e1',
                                minHeight: '300px',
                                maxHeight: '600px',
                                overflowY: 'auto'
                            }}
                            className="custom-scrollbar"
                        >
                            <SortableContext items={selectedUCs.map(i => i.id)} strategy={verticalListSortingStrategy}>
                                {selectedUCs.length === 0 ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, height: '100%', minHeight: '260px', color: '#94a3b8', textAlign: 'center', padding: '1.5rem' }}>
                                        <Link size={24} style={{ marginBottom: '0.5rem', opacity: 0.6 }} />
                                        <p style={{ margin: 0, fontSize: '0.8rem', fontWeight: 600 }}>Nenhuma UC vinculada.</p>
                                        <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.72rem', opacity: 0.8 }}>Arraste UCs aqui para vinculá-las.</p>
                                    </div>
                                ) : (
                                    selectedUCs.map((uc, index) => (
                                        <SortableUCItem
                                            key={uc.id}
                                            uc={uc}
                                            index={index}
                                            isAvailable={false}
                                            geracaoEstimada={formData.geracao_estimada_kwh}
                                            subscribers={subscribers}
                                            isFixed={uc.tipo_unidade === 'geradora' || (formData.unidade_geradora && normUG(uc.numero_uc) === normUG(formData.unidade_geradora))}
                                            onPreview={async () => {
                                                const { data } = await supabase.from('consumer_units').select('*, subscribers:subscribers!consumer_units_subscriber_id_fkey(name, phone)').eq('id', uc.id).single();
                                                setPreviewUC(data || uc);
                                                setShowPreviewModal(true);
                                            }}
                                            onToggle={async (checked) => {
                                                if (uc.tipo_unidade === 'geradora' || (formData.unidade_geradora && normUG(uc.numero_uc) === normUG(formData.unidade_geradora))) {
                                                    showAlert('A Unidade Geradora principal não pode ser removida por aqui. Altere na seção Geral.', 'warning');
                                                    return;
                                                }
                                                // unchecked -> remove link
                                                const confirm = await showConfirm(
                                                    'Remover Vínculo?',
                                                    `Deseja realmente remover a UC ${uc.numero_uc} desta usina?`,
                                                    'Sim, Remover',
                                                    'Cancelar'
                                                );
                                                if (confirm) {
                                                    setSelectedUCs(selectedUCs.filter(u => u.id !== uc.id));
                                                    setIsUCsModified(true);
                                                }
                                            }}
                                        />
                                    ))
                                )}
                            </SortableContext>
                        </DroppableColumn>
                    </div>

                    {/* Column 2: Disponíveis (Available) */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem', padding: '0 0.5rem' }}>
                            <h5 style={{ margin: 0, fontSize: '0.95rem', color: '#1e293b', fontWeight: 800 }}>Disponíveis</h5>
                            <span style={{ fontSize: '0.75rem', color: '#475569', fontWeight: 800, padding: '0.2rem 0.6rem', background: '#f1f5f9', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                {filteredAvailable.length} UCs
                            </span>
                        </div>

                        <DroppableColumn 
                            id="available-column" 
                            style={{ 
                                display: 'flex', 
                                flexDirection: 'column', 
                                gap: '0.5rem', 
                                padding: '1rem', 
                                background: '#f8fafc', 
                                borderRadius: '16px', 
                                border: '1px dashed #cbd5e1',
                                minHeight: '300px',
                                maxHeight: '600px',
                                overflowY: 'auto'
                            }}
                            className="custom-scrollbar"
                        >
                            <SortableContext items={filteredAvailable.map(i => i.id)} strategy={verticalListSortingStrategy}>
                                {filteredAvailable.length === 0 ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, height: '100%', minHeight: '260px', color: '#94a3b8', textAlign: 'center', padding: '1.5rem' }}>
                                        <Zap size={24} style={{ marginBottom: '0.5rem', opacity: 0.6 }} />
                                        <p style={{ margin: 0, fontSize: '0.8rem', fontWeight: 600 }}>Nenhuma UC disponível.</p>
                                        <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.72rem', opacity: 0.8 }}>Todas as UCs elegíveis já estão vinculadas.</p>
                                    </div>
                                ) : (
                                    filteredAvailable.map((uc, index) => (
                                        <SortableUCItem
                                            key={uc.id}
                                            uc={uc}
                                            index={index}
                                            isAvailable={true}
                                            geracaoEstimada={formData.geracao_estimada_kwh}
                                            subscribers={subscribers}
                                            isFixed={false}
                                            onPreview={async () => {
                                                const { data } = await supabase.from('consumer_units').select('*, subscribers:subscribers!consumer_units_subscriber_id_fkey(name, phone)').eq('id', uc.id).single();
                                                setPreviewUC(data || uc);
                                                setShowPreviewModal(true);
                                            }}
                                            onToggle={async (checked) => {
                                                // Block linking in Auto Consumo Remoto if subscriber does not match generator unit's subscriber
                                                if (formData.modalidade === 'auto_consumo_remoto') {
                                                    const geradoraUC = resolveGeradoraUC(selectedUCs, availableUCs, formData.unidade_geradora);
                                                    if (geradoraUC && uc.titular_fatura_id !== geradoraUC.titular_fatura_id) {
                                                        showAlert('Bloqueio: No Auto Consumo Remoto, as UCs vinculadas devem pertencer ao mesmo titular da Unidade Geradora.', 'warning');
                                                        return;
                                                    }
                                                }

                                                // checked -> bind link
                                                const confirm = await showConfirm(
                                                    'Confirmar Vínculo',
                                                    `Deseja realmente vincular a UC ${uc.numero_uc} a esta usina?`,
                                                    'Sim, Vincular',
                                                    'Cancelar'
                                                );
                                                if (confirm) {
                                                    setSelectedUCs([...selectedUCs, uc]);
                                                    setIsUCsModified(true);
                                                }
                                            }}
                                        />
                                    ))
                                )}
                            </SortableContext>
                        </DroppableColumn>
                    </div>

                </div>
            </DndContext>
        );
    };

    const handleDelete = async () => {
        const confirmed = await showConfirm('Excluir esta usina?', 'Esta ação não pode ser desfeita.');
        if (!confirmed) return;

        setLoading(true);
        try {
            const { error } = await supabase.from('usinas').delete().eq('id', usina.id);
            if (error) throw error;
            if (onDelete) onDelete(usina.id);
            onClose();
        } catch (error) {
            showAlert('Erro ao excluir: ' + error.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    /**
     * O registro da usina como ele vai ao banco.
     *
     * Mora fora do `handleSubmit` porque "Gerar minuta" também grava a usina,
     * e duas listas de campos em paralelo envelheceriam separadas.
     */
    const montarPayloadUsina = () => {
        const valorInvestidoNum = parseCurrency(formData.valor_investido);

        return {
            supplier_id: formData.supplier_id || null,
            name: formData.name,
            concessionaria: formData.concessionaria,
            status: formData.status,
            cronograma_obra: formData.cronograma_obra || {},
            inversores_sn: inversoresParaGravar(formData.inversores_sn),
            alertas_whatsapp: alertasParaGravar(formData.alertas_whatsapp),
            alertas_tipos: formData.alertas_tipos || [],
            alertas_pausados: !!formData.alertas_pausados,
            // Só grava a data se ela mudou: a da Autentique tem hora, e
            // regravar o dia puro a truncaria a cada salvamento.
            ...((formData.compra_venda_assinada_em || '') !== (usina?.compra_venda_assinada_em?.slice(0, 10) || '')
                ? { compra_venda_assinada_em: formData.compra_venda_assinada_em || null }
                : {}),
            modalidade: formData.modalidade,
            modalidade_gd: formData.modalidade_gd,
            valor_investido: valorInvestidoNum,
            potencia_kwp: Number(potenciaKwp),
            qtd_modulos: Number(formData.qtd_modulos),
            potencia_modulos_w: Number(formData.potencia_modulos_w),
            fabricante_inversor: formData.fabricante_inversor,
            potencia_inversor_w: Number(formData.potencia_inversor_w),
            geracao_estimada_kwh: Number(formData.geracao_estimada_kwh),
            servicos_contratados: formData.servicos_contratados,
            service_values: formData.service_values,
            gestao_percentual: Number(formData.gestao_percentual),
            // String vazia num campo uuid e erro do Postgres, nao "sem plano".
            plano_usina_id: formData.plano_usina_id || null,
            // String vazia num campo uuid é erro do Postgres, não "sem valor".
            leased_area_id: formData.leased_area_id || null,
            // Parcelas, prazos e demais condições da aba Contratos. Antes só
            // o "Gerar e enviar" gravava isto: o que se digitava e salvava
            // pelo botão da usina se perdia ao fechar o modal.
            contract_terms: condicoesParaGravar(),
            ibge_code: formData.ibge_code,
            unidade_geradora: formData.unidade_geradora,
            cnpj_cpf: formData.cnpj_cpf,
            // Só o administrador muda; para os demais volta o valor carregado.
            prioridade_vinculo: podeDefinirPrioridade(profile?.role)
                ? (normalizarPrioridade(formData.prioridade_vinculo) ?? null)
                : (usina?.prioridade_vinculo ?? null),
            rateio_type: formData.rateio_type,
            grupo_tarifario: formData.grupo_tarifario,
            portal_credentials: semSenha(formData.portal_credentials),
            short_url: formData.short_url || null,
            a_venda: !!formData.a_venda,
            // String vazia num campo date e erro do Postgres, nao "sem data".
            previsao_entrega: formData.previsao_entrega || null,
            modelo_venda: formData.modelo_venda || 'integral',
            // Contador manual ate existir o cadastro de cotistas; alimenta "Usinas com cotas".
            cotas_vendidas: formData.modelo_venda === 'cotas'
                ? Math.min(10, Math.max(0, parseInt(formData.cotas_vendidas, 10) || 0)) : 0,
            address: {
                cep: formData.cep,
                rua: formData.rua,
                numero: formData.numero,
                bairro: formData.bairro,
                cidade: formData.cidade,
                uf: formData.uf,
                ibge: formData.ibge_code
            }
        };
    };

    const handleSubmit = async (e) => {
        e.preventDefault();

        if (podeDefinirPrioridade(profile?.role) && normalizarPrioridade(formData.prioridade_vinculo) === undefined) {
            showAlert(`A prioridade da usina tem de ser um número inteiro de ${PRIORIDADE_MIN} a ${PRIORIDADE_MAX}, ou ficar em branco.`, 'warning');
            setActiveTab('geral');
            return;
        }

        setLoading(true);

        try {
            const payload = montarPayloadUsina();

            let usinaId = usina?.id;
            let operationError = null;

            if (usina?.id) {
                const { data, error } = await supabase.from('usinas').update(payload).eq('id', usina.id).select().single();
                if (error) operationError = error;
                else if (data) usinaId = data.id;
            } else {
                const { data, error } = await supabase.from('usinas').insert(payload).select().single();
                if (error) operationError = error;
                else if (data) usinaId = data.id;
            }

            // A senha vai por fora, cifrada. Campo em branco não mexe na atual.
            if (!operationError && usinaId && senhaPortal) {
                try {
                    await salvarSenhaPortal('usinas', usinaId, senhaPortal);
                    setSenhaPortal('');
                    setTemSenhaGuardada(true);
                } catch (senhaErr) {
                    console.error('Falha ao guardar a senha do portal:', senhaErr.message);
                }
            }

            if (operationError) throw operationError;

            // Condições do contrato de Gestão digitadas na aba Contratos. São
            // do fornecedor (`suppliers.contract_terms`), não da usina, e o
            // update acima não as leva. Relidas antes para não apagar chave
            // que a tela não conhece.
            if (rascunhoGestao && rascunhoGestao.supplierId === formData.supplier_id) {
                const { data: forn, error: lerErr } = await supabase.from('suppliers')
                    .select('contract_terms').eq('id', rascunhoGestao.supplierId).maybeSingle();
                if (lerErr) throw lerErr;
                // `.select` porque update barrado pela RLS volta sem erro e
                // sem linha — a mesma perda silenciosa que este bloco corrige.
                const { data: gravado, error: gestaoErr } = await supabase.from('suppliers')
                    .update({ contract_terms: mesclarCondicoesGestao(forn?.contract_terms, rascunhoGestao.opts) })
                    .eq('id', rascunhoGestao.supplierId)
                    .select('id');
                if (gestaoErr || !gravado?.length) {
                    throw new Error('usina salva, mas as condições da Gestão de Créditos não: ' + (gestaoErr?.message || 'sem permissão para alterar o fornecedor'));
                }
                setRascunhoGestao(null);
            }

            if (usinaId && isUCsModified) {
                // Uma transação só, com a diferença: sai quem foi removido,
                // entra quem foi adicionado (UG primeiro), o resto só muda de
                // prioridade. O antigo "desvincula todas e revincula em
                // paralelo" perdeu 3 beneficiárias da Bom Jesus II em
                // 27/09/2026 e ainda assim mostrou "sucesso".
                const { error: vinculosError } = await supabase.rpc('fn_salvar_vinculos_usina', {
                    p_usina_id: usinaId,
                    p_uc_ids: selectedUCs.map(uc => uc.id)
                });
                if (vinculosError) throw vinculosError;

                // If monthly details are populated, save them to generation_production (only in month mode)
                if (monthlyDetails && !monthlyDetails.is_year_mode) {
                    const { 
                        details, 
                        id: prodId, 
                        created_at, 
                        geracao_real, 
                        updated_at, 
                        faturamento_pago,
                        faturamento_retido: _faturamentoRetido,
                        faturas_retidas_qtd: _faturasRetidasQtd,
                        faturamento_a_vencer,
                        faturamento_sem_faturamento,
                        faturamento_atrasado,
                        is_year_mode,
                        reference_year,
                        ug_data_ini,
                        ug_data_fim,
                        uc_periodo_ini: _ucPeriodoIni,
                        uc_periodo_fim: _ucPeriodoFim,
                        receita_fornecedor: _receitaFornecedor,
                        kwh_pago: _kwhPago,
                        faturas_pagas: _faturasPagas,
                        saldo_fechado: _saldoFechado,
                        ...mainData 
                    } = monthlyDetails;
                    const upsertData = {
                        ...mainData,
                        usina_id: usinaId,
                        mes_referencia: `${referenceMonth}-01`,
                        service_details: details || {},
                        status: mainData.status === 'pendente' || !mainData.status ? 'em_producao' : mainData.status
                    };
                    
                    if (prodId) {
                        upsertData.id = prodId;
                    }

                    const { error: prodError } = await supabase.from('generation_production')
                        .upsert(upsertData);
                    
                    if (prodError) throw prodError;
                }
            }

            onSave({ id: usinaId });
            onClose();
            showAlert('Usina salva com sucesso!', 'success');
        } catch (error) {
            console.error('Save error:', error);
            showAlert('Erro ao salvar usina: ' + (error.message || JSON.stringify(error)), 'error');
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="power-plant-modal" style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000,
            backdropFilter: 'blur(4px)'
        }}>
            <style>{modalStyles}</style>
            <div className="custom-scrollbar" style={{
                background: '#f8fafc',
                width: '100vw',
                height: '100dvh',
                overflowY: 'auto',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)'
            }}>
                {/* Header */}
                <div style={{
                    padding: '1.5rem',
                    background: 'white',
                    borderBottom: '1px solid #e2e8f0',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                }}>
                    <div>
                        <h3 style={{ fontSize: '1.5rem', color: '#1e293b', fontWeight: 'bold' }}>
                            {usina ? (usina.name || formData.name) : 'Nova Usina'}
                        </h3>
                        <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '0.2rem' }}>Configure os dados técnicos e comerciais da usina</p>
                    </div>
                    <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: '0.5rem' }}>
                        <X size={24} />
                    </button>
                </div>

                {/* Tab Navigation */}
                <div style={{ 
                    display: 'flex', 
                    overflowX: 'auto', 
                    background: 'white', 
                    borderBottom: '1px solid #e2e8f0',
                    padding: '0 1rem',
                    gap: '1rem',
                    scrollbarWidth: 'none',
                    msOverflowStyle: 'none'
                }}>
                    {[
                        { id: 'geral', label: 'Geral', icon: LayoutDashboard },
                        { id: 'endereco', label: 'Planta', icon: MapPin },
                        { id: 'tecnico', label: 'Técnico', icon: Activity },
                        { id: 'financeiro', label: 'Financeiro', icon: Wallet2 },
                        { id: 'ucs', label: 'UCs & Rateio', icon: Link },
                        { id: 'portal', label: 'Portal', icon: Globe },
                        { id: 'contratos', label: 'Contratos', icon: FileSignature },
                        { id: 'comunicacao', label: 'Comunicados', icon: MessageSquare }
                    ].map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveTab(tab.id)}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.6rem',
                                padding: '1rem 1.25rem',
                                border: 'none',
                                borderBottom: activeTab === tab.id ? '3px solid #3b82f6' : '3px solid transparent',
                                background: 'none',
                                color: activeTab === tab.id ? '#1d4ed8' : '#64748b',
                                fontWeight: activeTab === tab.id ? 700 : 500,
                                fontSize: '0.85rem',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease',
                                whiteSpace: 'nowrap'
                            }}
                        >
                            <tab.icon size={18} style={{ opacity: activeTab === tab.id ? 1 : 0.7 }} />
                            {tab.label}
                        </button>
                    ))}
                </div>

                {/* Barra de Status Operacional: visivel em todas as secoes */}
                {(() => {
                    const statusSalvo = usina?.status || 'pre_operacao';
                    const mudouStatus = (formData.status || 'pre_operacao') !== statusSalvo;
                    return (
                        <div style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', padding: '0.75rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>Status Operacional</span>
                            <div role="radiogroup" aria-label="Status Operacional" style={{ display: 'flex', gap: '0.5rem', overflowX: 'auto', scrollbarWidth: 'none' }}>
                                {statusOptions.map(o => {
                                    const ativo = (formData.status || 'pre_operacao') === o.value;
                                    return (
                                        <button
                                            key={o.value}
                                            type="button"
                                            role="radio"
                                            aria-checked={ativo}
                                            onClick={() => setFormData({ ...formData, status: o.value })}
                                            style={{
                                                padding: '0.4rem 0.9rem', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
                                                fontSize: '0.8rem', fontWeight: ativo ? 800 : 600,
                                                border: `1.5px solid ${ativo ? o.color : '#e2e8f0'}`,
                                                background: ativo ? o.bg : 'white',
                                                color: ativo ? o.color : '#64748b',
                                                transition: 'all 0.15s ease'
                                            }}
                                        >
                                            {o.label}
                                        </button>
                                    );
                                })}
                            </div>
                            {mudouStatus && (
                                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#b45309' }}>
                                    {formData.status === 'gerando'
                                        ? 'Ao salvar, as UCs vinculadas (exceto desconectadas, canceladas, em lista de rateio e em troca de titularidade) passam para Ativo.'
                                        : 'Alteração pendente: salve a usina para gravar o status.'}
                                </span>
                            )}
                        </div>
                    );
                })()}

                <form onSubmit={handleSubmit} style={{ padding: '2rem', minHeight: '750px' }}>

                    {/* Floating Summary Card (Técnico e Financeiro) */}
                    {['tecnico', 'financeiro'].includes(activeTab) && (
                        <>
                            <div style={{ 
                                background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)', 
                                padding: '1.25rem', 
                                borderRadius: '16px', 
                                marginBottom: '2rem', 
                                border: '1px solid #bbf7d0',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)',
                                animation: 'slideDown 0.3s ease-out'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                    <div style={{ padding: '0.6rem', background: 'white', borderRadius: '10px', color: '#166534', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                                        <Zap size={20} />
                                    </div>
                                    <div>
                                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Geração Média Mensal</span>
                                        <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#14532d' }}>
                                            {formData.geracao_estimada_kwh ? `${Number(formData.geracao_estimada_kwh).toLocaleString()} kWh/mês` : 'Calcule na aba Técnico'}
                                        </div>
                                    </div>
                                </div>
                                <div style={{ textAlign: 'right', display: 'flex', alignItems: 'center', gap: '1.5rem' }}>
                                    <div>
                                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Potência Instalada</span>
                                        <div style={{ fontSize: '1.1rem', fontWeight: 700, color: '#14532d' }}>{potenciaKwp} kWp</div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setShowTechnicalDetails(!showTechnicalDetails)}
                                        style={{
                                            background: 'white',
                                            border: '1px solid #bbf7d0',
                                            borderRadius: '50%',
                                            width: '40px',
                                            height: '40px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            color: '#166534',
                                            cursor: 'pointer',
                                            transition: '0.2s',
                                            boxShadow: '0 2px 4px rgba(0,0,0,0.05)'
                                        }}
                                        title={showTechnicalDetails ? "Ocultar Detalhes" : "Mostrar Detalhes"}
                                    >
                                        {showTechnicalDetails ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                                    </button>
                                </div>
                            </div>

                            {showTechnicalDetails && (
                                <div style={{ 
                                    display: 'grid', 
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', 
                                    gap: '1.5rem',
                                    animation: 'slideDown 0.3s ease-out',
                                    marginBottom: '2rem',
                                    padding: '1.5rem',
                                    background: '#f8fafc',
                                    borderRadius: '16px',
                                    border: '1px solid #e2e8f0'
                                }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Compra e Venda assinada em</label>
                                        <input
                                            type="date"
                                            value={formData.compra_venda_assinada_em}
                                            onChange={e => setFormData({ ...formData, compra_venda_assinada_em: e.target.value })}
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', background: 'white', outline: 'none', boxSizing: 'border-box' }}
                                        />
                                        <small style={{ display: 'block', marginTop: '0.35rem', color: '#64748b', fontSize: '0.75rem' }}>
                                            Preenchido sozinho quando a assinatura é pela Autentique. Leva o fornecedor a Contrato Assinado.
                                        </small>
                                    </div>

                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Modalidade</label>
                                        <select
                                            value={formData.modalidade}
                                            onChange={e => setFormData({ ...formData, modalidade: e.target.value })}
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', background: 'white', outline: 'none' }}
                                        >
                                            {modalidadeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                        </select>
                                    </div>

                                    <div style={{ height: '1px', background: '#f1f5f9', margin: '0.5rem 0', gridColumn: '1 / -1' }}></div>

                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Qtd. Módulos</label>
                                        <input
                                            type="number"
                                            value={formData.qtd_modulos}
                                            onChange={e => setFormData({ ...formData, qtd_modulos: e.target.value })}
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', outline: 'none' }}
                                        />
                                    </div>

                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Potência Módulo (W)</label>
                                        <select
                                            value={formData.potencia_modulos_w}
                                            onChange={e => setFormData({ ...formData, potencia_modulos_w: e.target.value })}
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', background: 'white', outline: 'none' }}
                                        >
                                            <option value="">Selecione...</option>
                                            {modulePowerOptions.map(v => <option key={v} value={v}>{v} W</option>)}
                                        </select>
                                    </div>

                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Fabricante Inversor</label>
                                        <select
                                            value={formData.fabricante_inversor}
                                            onChange={e => setFormData({ ...formData, fabricante_inversor: e.target.value })}
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', background: 'white', outline: 'none' }}
                                        >
                                            <option value="">Selecione...</option>
                                            {inverterBrands.map(b => <option key={b.name} value={b.name}>{b.name}</option>)}
                                        </select>
                                    </div>

                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Potência Inversor (W)</label>
                                        <select
                                            value={formData.potencia_inversor_w}
                                            onChange={e => setFormData({ ...formData, potencia_inversor_w: e.target.value })}
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', background: 'white', outline: 'none' }}
                                        >
                                            <option value="">Selecione...</option>
                                            {inverterPowerOptions.map(v => <option key={v} value={v}>{v} W</option>)}
                                        </select>
                                    </div>
                                </div>
                            )}
                        </>
                    )}

                    {/* Tab Content: Geral */}
                    {activeTab === 'geral' && (
                        <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}>
                                <div style={{ gridColumn: '1 / -1' }}>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Nome da Usina</label>
                                    <input
                                        required
                                        value={formData.name}
                                        onChange={e => setFormData({ ...formData, name: e.target.value })}
                                        style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', outline: 'none' }}
                                        placeholder="Ex: Usina Solar Norte 01"
                                    />
                                </div>

                                <div style={{ position: 'relative' }}>
                                     <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Fornecedor / Proprietário</label>
                                     <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                         <div style={{ position: 'relative', flex: 1 }}>
                                             <input
                                                 type="text"
                                                 required={!formData.supplier_id}
                                                 value={supplierSearchTerm}
                                                 onFocus={() => setShowSupplierDropdown(true)}
                                                 onBlur={() => setTimeout(() => setShowSupplierDropdown(false), 250)}
                                                 onChange={e => {
                                                     setSupplierSearchTerm(e.target.value);
                                                     setShowSupplierDropdown(true);
                                                 }}
                                                 placeholder={
                                                     formData.supplier_id 
                                                         ? suppliers.find(s => s.id === formData.supplier_id)?.name || "Buscar para trocar fornecedor..." 
                                                         : "Buscar fornecedor por nome, CNPJ..."
                                                 }
                                                 style={{ 
                                                     width: '100%', 
                                                     padding: '0.8rem 2.5rem 0.8rem 1rem', 
                                                     border: '1px solid #e2e8f0', 
                                                     borderRadius: '10px', 
                                                     outline: 'none',
                                                     fontSize: '1rem',
                                                     transition: 'border-color 0.2s',
                                                     borderColor: showSupplierDropdown ? 'var(--color-blue)' : '#e2e8f0',
                                                     background: 'white'
                                                 }}
                                             />
                                             <div style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#64748b', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                                                 <Search size={18} />
                                             </div>
                                         </div>
                                         {formData.supplier_id && (
                                             <button
                                                 type="button"
                                                 onClick={() => {
                                                     setFormData(prev => ({ ...prev, supplier_id: '' }));
                                                     setSupplierSearchTerm('');
                                                 }}
                                                 style={{
                                                     padding: '0.8rem 1rem',
                                                     background: '#ef4444',
                                                     color: 'white',
                                                     border: 'none',
                                                     borderRadius: '10px',
                                                     cursor: 'pointer',
                                                     fontSize: '0.9rem',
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
                                     {showSupplierDropdown && (
                                         <div className="custom-scrollbar" style={{
                                             position: 'absolute',
                                             top: '100%',
                                             left: 0,
                                             right: 0,
                                             background: 'white',
                                             border: '1px solid #e2e8f0',
                                             borderRadius: '10px',
                                             boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
                                             maxHeight: '200px',
                                             overflowY: 'auto',
                                             zIndex: 100,
                                             marginTop: '4px'
                                         }}>
                                             {suppliers
                                                 .filter(s => {
                                                     const term = supplierSearchTerm.toLowerCase().trim();
                                                     if (!term) return true;
                                                     return (
                                                         s.name?.toLowerCase().includes(term) ||
                                                         s.cnpj?.toLowerCase().includes(term) ||
                                                         s.email?.toLowerCase().includes(term) ||
                                                         s.phone?.toLowerCase().includes(term)
                                                     );
                                                 })
                                                 .map(s => (
                                                     <div
                                                         key={s.id}
                                                         onMouseDown={() => {
                                                             setFormData(prev => ({ ...prev, supplier_id: s.id }));
                                                             setSupplierSearchTerm('');
                                                             setShowSupplierDropdown(false);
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
                                                             {s.cnpj && <span>CNPJ: {s.cnpj}</span>}
                                                             {s.email && <span>E-mail: {s.email}</span>}
                                                         </div>
                                                     </div>
                                                 ))
                                             }
                                             {suppliers.filter(s => {
                                                 const term = supplierSearchTerm.toLowerCase().trim();
                                                 if (!term) return true;
                                                 return (
                                                     s.name?.toLowerCase().includes(term) ||
                                                     s.cnpj?.toLowerCase().includes(term) ||
                                                     s.email?.toLowerCase().includes(term) ||
                                                     s.phone?.toLowerCase().includes(term)
                                                 );
                                             }).length === 0 && (
                                                 <div style={{ padding: '1rem', color: '#64748b', fontSize: '0.85rem', textAlign: 'center' }}>
                                                     Nenhum fornecedor encontrado.
                                                 </div>
                                             )}
                                             <button
                                                 type="button"
                                                 onMouseDown={e => { e.preventDefault(); abrirCriacaoFornecedor(); }}
                                                 style={{
                                                     position: 'sticky', bottom: 0, width: '100%', display: 'flex', alignItems: 'center', gap: '0.5rem',
                                                     padding: '0.75rem 1rem', background: '#f8fafc', border: 'none', borderTop: '1px solid #e2e8f0',
                                                     color: '#1d4ed8', fontWeight: 700, fontSize: '0.8rem', letterSpacing: '0.03em', cursor: 'pointer', textAlign: 'left'
                                                 }}
                                                 onMouseEnter={e => e.currentTarget.style.background = '#eff6ff'}
                                                 onMouseLeave={e => e.currentTarget.style.background = '#f8fafc'}
                                             >
                                                 <Plus size={16} aria-hidden="true" />
                                                 CRIAR NOVO FORNECEDOR{supplierSearchTerm.trim() ? `: "${supplierSearchTerm.trim()}"` : ''}
                                             </button>
                                         </div>
                                     )}
                                 </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>CNPJ / CPF da Usina</label>
                                    <input
                                        value={formData.cnpj_cpf}
                                        onChange={e => setFormData({ ...formData, cnpj_cpf: e.target.value })}
                                        placeholder="00.000.000/0000-00"
                                        style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', outline: 'none' }}
                                    />
                                </div>

                                {(() => {
                                    const podeEditar = podeDefinirPrioridade(profile?.role);
                                    const valor = normalizarPrioridade(formData.prioridade_vinculo);
                                    const invalido = valor === undefined;
                                    return (
                                        <div>
                                            <label htmlFor="usina-prioridade-vinculo" style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Prioridade</label>
                                            <input
                                                id="usina-prioridade-vinculo"
                                                type="number"
                                                inputMode="numeric"
                                                min={PRIORIDADE_MIN}
                                                max={PRIORIDADE_MAX}
                                                step={1}
                                                value={formData.prioridade_vinculo}
                                                disabled={!podeEditar}
                                                onChange={e => setFormData({ ...formData, prioridade_vinculo: e.target.value })}
                                                placeholder="Sem prioridade"
                                                aria-describedby="usina-prioridade-ajuda"
                                                aria-invalid={invalido}
                                                style={{ width: '100%', padding: '0.8rem 1rem', border: `1px solid ${invalido ? '#ef4444' : '#e2e8f0'}`, borderRadius: '10px', fontSize: '1rem', outline: 'none', background: podeEditar ? '#fff' : '#f8fafc', color: podeEditar ? undefined : '#64748b' }}
                                            />
                                            <p id="usina-prioridade-ajuda" style={{ margin: '0.4rem 0 0', fontSize: '0.75rem', color: invalido ? '#b91c1c' : '#64748b', lineHeight: 1.4 }}>
                                                {invalido
                                                    ? `Use um número inteiro de ${PRIORIDADE_MIN} a ${PRIORIDADE_MAX}.`
                                                    : `Ordem no vínculo automático de UCs: ${PRIORIDADE_MIN} é a primeira, ${PRIORIDADE_MAX} a última. Em branco, a usina fica fora.${podeEditar ? '' : ' Só o administrador altera.'}`}
                                            </p>
                                            {!invalido && mesmaPrioridade.length > 0 && (
                                                <p role="status" style={{ margin: '0.35rem 0 0', fontSize: '0.75rem', color: '#92400e', lineHeight: 1.4 }}>
                                                    Mesma prioridade de {mesmaPrioridade.map(u => u.name).join(', ')}. Use números diferentes para a fila não empatar.
                                                </p>
                                            )}
                                        </div>
                                    );
                                })()}



                                <div style={{ gridColumn: '1 / -1' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                                        <label style={{ fontSize: '1rem', color: '#1e293b', fontWeight: 700 }}>Unidade Geradora Principal</label>
                                        {formData.unidade_geradora && (
                                            <span style={{ fontSize: '0.75rem', background: '#fef3c7', color: '#92400e', padding: '0.2rem 0.6rem', borderRadius: '12px', fontWeight: 600 }}>
                                                Selecionada: {formData.unidade_geradora}
                                            </span>
                                        )}
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(400px, 1fr))', gap: '1rem', maxHeight: '500px', overflowY: 'auto', padding: '1rem', border: '1px solid #f1f5f9', borderRadius: '12px', background: '#f8fafc' }}>
                                        {(() => {
                                            const selectedSupplier = fornecedorDaUsina;
                                            const filtrar = filtrarUGs;
                                            const geradoras = geradorasListadas;
                                            const ocultas = todasGeradoras.length - geradoras.length;

                                            return (
                                                <>
                                                    {(filtrar || mostrarTodasUGs) && (
                                                        <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', color: '#64748b' }}>
                                                            <span>
                                                                {mostrarTodasUGs
                                                                    ? 'Mostrando todas as UGs livres do sistema.'
                                                                    : `Mostrando só as UGs com titular de CPF/CNPJ igual ao do fornecedor${ocultas > 0 ? ` (${ocultas} de outros titulares oculta${ocultas > 1 ? 's' : ''})` : ''}.`}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => setMostrarTodasUGs(v => !v)}
                                                                style={{ background: 'none', border: 'none', color: '#2563eb', fontWeight: 600, cursor: 'pointer', fontSize: '0.8rem' }}
                                                            >
                                                                {mostrarTodasUGs ? 'Só do fornecedor' : 'Mostrar todas'}
                                                            </button>
                                                        </div>
                                                    )}
                                                    {selectedSupplier && (
                                                        <div
                                                            onClick={() => setActiveSupplierForModal(selectedSupplier)}
                                                            style={{
                                                                padding: '1.25rem',
                                                                background: 'linear-gradient(135deg, #eff6ff 0%, #ffffff 100%)',
                                                                border: '1.5px solid #bfdbfe',
                                                                borderRadius: '12px',
                                                                cursor: 'pointer',
                                                                position: 'relative',
                                                                transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                                                                boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
                                                                display: 'flex',
                                                                flexDirection: 'column',
                                                                gap: '0.75rem',
                                                                overflow: 'hidden'
                                                            }}
                                                            onMouseEnter={e => {
                                                                e.currentTarget.style.transform = 'scale(1.02) translateY(-2px)';
                                                                e.currentTarget.style.borderColor = 'var(--color-blue)';
                                                                e.currentTarget.style.boxShadow = '0 10px 15px -3px rgba(37, 99, 235, 0.1)';
                                                            }}
                                                            onMouseLeave={e => {
                                                                e.currentTarget.style.transform = 'none';
                                                                e.currentTarget.style.borderColor = '#bfdbfe';
                                                                e.currentTarget.style.boxShadow = '0 4px 6px -1px rgba(0, 0, 0, 0.05)';
                                                            }}
                                                        >
                                                            {/* Background accent line */}
                                                            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '4px', background: 'var(--color-blue)' }}></div>
                                                            
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: '0.25rem' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                    <User size={18} color="var(--color-blue)" style={{ minWidth: '18px' }} />
                                                                    <h5 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#1e293b' }}>{selectedSupplier.name}</h5>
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

                                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '0.6rem', fontSize: '0.8rem', color: '#475569', borderTop: '1px dashed #e2e8f0', paddingTop: '0.75rem' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <CreditCard size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span style={{ fontWeight: 500 }}>CNPJ: {selectedSupplier.cnpj || 'Sem CNPJ'}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <Smartphone size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span>Tel: {selectedSupplier.phone || 'Sem Telefone'}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <Mail size={14} color="#64748b" style={{ minWidth: '14px' }} />
                                                                    <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{selectedSupplier.email || 'Sem E-mail'}</span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {geradoras.length === 0 ? (
                                                        <div style={{ gridColumn: selectedSupplier ? 'auto' : '1 / -1', textAlign: 'center', padding: '2rem' }}>
                                                            <AlertCircle size={32} color="#94a3b8" style={{ marginBottom: '0.5rem' }} />
                                                            <p style={{ fontSize: '0.9rem', color: '#64748b' }}>Nenhuma UC do tipo "Geradora" encontrada.</p>
                                                        </div>
                                                    ) : (
                                                        geradoras.map(uc => {
                                                            // So marca o que esta escolhido de fato: antes, uma UG
                                                            // sozinha aparecia marcada sem estar vinculada.
                                                            const isSelected = !!formData.unidade_geradora && normUG(formData.unidade_geradora) === normUG(uc.numero_uc);
                                                            const subscriber = subscribers.find(s => s.id === uc.titular_fatura_id);

                                                            return (
                                                                <div
                                                                    key={uc.id}
                                                                    onClick={() => {
                                                                        if (isSelected) {
                                                                            setFormData({ ...formData, unidade_geradora: '', cnpj_cpf: '' });
                                                                            setIsUCsModified(true);
                                                                        } else {
                                                                            selecionarUG(uc);
                                                                        }
                                                                    }}
                                                                    style={{
                                                                        padding: '1.25rem',
                                                                        background: 'white',
                                                                        border: isSelected ? '2.5px solid #3b82f6' : '1px solid #e2e8f0',
                                                                        borderRadius: '12px',
                                                                        cursor: 'pointer',
                                                                        position: 'relative',
                                                                        transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                                                                        boxShadow: isSelected ? '0 10px 15px -3px rgba(59, 130, 246, 0.1)' : '0 1px 2px rgba(0,0,0,0.05)',
                                                                        transform: isSelected ? 'scale(1.02)' : 'none'
                                                                    }}
                                                                >
                                                                    <div style={{ position: 'absolute', top: '0.75rem', right: '0.75rem', display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                setEditingUC(uc);
                                                                            }}
                                                                            style={{
                                                                                background: '#f8fafc', 
                                                                                border: '1px solid #e2e8f0', 
                                                                                borderRadius: '8px', 
                                                                                padding: '0.4rem', 
                                                                                color: '#64748b', 
                                                                                cursor: 'pointer',
                                                                                transition: 'all 0.2s',
                                                                                display: 'flex', alignItems: 'center', justifyContent: 'center'
                                                                            }}
                                                                            onMouseEnter={(e) => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.color = '#3b82f6'; }}
                                                                            onMouseLeave={(e) => { e.currentTarget.style.background = '#f8fafc'; e.currentTarget.style.color = '#64748b'; }}
                                                                            title="Visualizar Detalhes"
                                                                        >
                                                                            <Eye size={16} />
                                                                        </button>
                                                                        <div style={{
                                                                            width: '20px', height: '20px', borderRadius: '50%',
                                                                            border: isSelected ? '6px solid #3b82f6' : '2px solid #cbd5e1',
                                                                            background: 'white', transition: '0.2s'
                                                                        }} />
                                                                    </div>
                                                                    <div style={{ fontWeight: 700, color: '#1e293b', fontSize: '1.1rem' }}>{uc.numero_uc}</div>
                                                                    <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '0.25rem' }}>{uc.titular_conta}</div>
                                                                    {subscriber && <div style={{ fontSize: '0.85rem', color: '#3b82f6', fontWeight: 600, marginTop: '0.5rem' }}>{subscriber.name}</div>}
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.75rem', borderTop: '1px solid #f1f5f9', paddingTop: '0.75rem' }}>
                                                                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', background: '#f8fafc', padding: '0.2rem 0.5rem', borderRadius: '4px' }}>{uc.concessionaria}</span>
                                                                        <span style={{ fontSize: '0.9rem', color: '#059669', fontWeight: 700 }}>{uc.franquia} kWh</span>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })
                                                    )}
                                                </>
                                            );
                                        })()}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Tab Content: Endereço */}
                    {activeTab === 'endereco' && (
                        <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', gridColumn: '1 / -1', background: '#f8fafc', padding: '1rem', borderRadius: '12px', border: '1px solid #eff6ff' }}>
                                    <div style={{ padding: '0.75rem', background: 'white', borderRadius: '10px', color: '#3b82f6', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                                        <MapPin size={24} />
                                    </div>
                                    <div>
                                        <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b' }}>Localização Geográfica</h4>
                                        <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748b' }}>Defina onde a usina está fisicamente instalada</p>
                                    </div>
                                </div>

                                <div style={{ maxWidth: '300px' }}>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>CEP</label>
                                    <div style={{ position: 'relative' }}>
                                        <input
                                            value={formData.cep}
                                            onChange={e => setFormData({ ...formData, cep: e.target.value })}
                                            onBlur={handleCepBlur}
                                            placeholder="00000-000"
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', background: searchingCep ? '#f0f9ff' : 'white', outline: 'none' }}
                                        />
                                        {searchingCep && <div style={{ position: 'absolute', right: '1rem', top: '1rem' }} className="animate-spin text-blue-500">🌀</div>}
                                    </div>
                                </div>

                                <div style={{ gridColumn: 'span 1' }}>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Concessionária</label>
                                    <input
                                        value={formData.concessionaria}
                                        onChange={e => setFormData({ ...formData, concessionaria: e.target.value })}
                                        placeholder="Ex: Cemig, Enel"
                                        style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', outline: 'none' }}
                                    />
                                </div>

                                <div style={{ gridColumn: '1 / -1' }}>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Endereço Completo</label>
                                    <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '1rem' }}>
                                        <input
                                            value={formData.rua || ''}
                                            onChange={e => setFormData({ ...formData, rua: e.target.value })}
                                            placeholder="Rua / Logradouro"
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', outline: 'none' }}
                                        />
                                        <input
                                            value={formData.numero || ''}
                                            onChange={e => setFormData({ ...formData, numero: e.target.value })}
                                            placeholder="Nº"
                                            style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', outline: 'none' }}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Bairro</label>
                                    <input
                                        value={formData.bairro || ''}
                                        onChange={e => setFormData({ ...formData, bairro: e.target.value })}
                                        placeholder="Bairro"
                                        style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', outline: 'none' }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Cidade / UF</label>
                                    <input
                                        value={formData.cidade && formData.uf ? `${formData.cidade} / ${formData.uf}` : ''}
                                        disabled
                                        placeholder="Preenchimento automático"
                                        style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #f1f5f9', borderRadius: '10px', fontSize: '1rem', color: '#64748b' }}
                                    />
                                </div>

                                <CronogramaObraUsina
                                    value={formData.cronograma_obra}
                                    onChange={cronograma => setFormData(prev => ({ ...prev, cronograma_obra: cronograma }))}
                                    statusUsina={formData.status}
                                    onStatusChange={status => setFormData(prev => ({ ...prev, status }))}
                                />

                                {/* O link da página pública sai do cronograma desta aba (etapas da obra) */}
                                <div style={{ gridColumn: '1 / -1', maxWidth: '640px' }}>
                                <div style={{ background: '#f8fafc', padding: '2rem', borderRadius: '20px', border: '1px solid #e2e8f0', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                                        <div style={{ width: '40px', height: '40px', background: 'white', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#3b82f6', boxShadow: '0 2px 4px rgba(59, 130, 246, 0.1)', border: '1px solid #e2e8f0' }}>
                                            <Globe size={20} />
                                        </div>
                                        <div>
                                            <h4 style={{ fontSize: '1.1rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>Página Pública da Usina</h4>
                                            <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0 }}>Link encurtado via YOURLS contendo métricas da usina</p>
                                        </div>
                                    </div>

                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                        {formData.short_url ? (
                                            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                                                <input
                                                    type="text"
                                                    readOnly
                                                    value={formData.short_url}
                                                    style={{ flex: 1, padding: '0.8rem 1rem', border: '1px solid #bbf7d0', borderRadius: '10px', fontSize: '0.9rem', outline: 'none', background: '#f0fdf4', color: '#166534', fontWeight: 600 }}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        navigator.clipboard.writeText(formData.short_url);
                                                        showAlert('Link encurtado copiado!', 'success');
                                                    }}
                                                    style={{
                                                        padding: '0.8rem 1.25rem',
                                                        background: '#16a34a',
                                                        color: 'white',
                                                        border: 'none',
                                                        borderRadius: '10px',
                                                        cursor: 'pointer',
                                                        fontWeight: 700,
                                                        fontSize: '0.85rem',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '0.5rem',
                                                        transition: '0.2s'
                                                    }}
                                                >
                                                    <Check size={16} /> Copiar
                                                </button>
                                            </div>
                                        ) : (
                                            <div style={{ color: '#64748b', fontSize: '0.85rem', fontStyle: 'italic', marginBottom: '0.5rem' }}>
                                                Nenhum link encurtado gerado ainda para esta usina.
                                            </div>
                                        )}

                                        <button
                                            type="button"
                                            disabled={isShortening}
                                            onClick={async () => {
                                                setIsShortening(true);
                                                try {
                                                    // A pagina da usina (v2) mora em b2winvest.com.br/paginas/usinasroiv2/ (repo b2winvest).
                                                    // O endereco antigo b2wenergia.com.br/usina? so' redireciona para ca.
                                                    const longUrl = `https://b2winvest.com.br/paginas/usinasroiv2/?${generateSlug()}`;
                                                    const keyword = `usina-${formData.name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 15)}-${Math.random().toString(36).substring(2, 6)}`;
                                                    const title = `Página da Usina - ${formData.name}`;
                                                    
                                                    const res = await shortenLink(longUrl, keyword, title);
                                                    if (res?.success && res?.shortUrl) {
                                                        setFormData(prev => ({ ...prev, short_url: res.shortUrl }));
                                                        showAlert('Link encurtado gerado com sucesso! Salve a usina para confirmar no banco.', 'success');
                                                    } else {
                                                        throw new Error('Falha ao encurtar o link.');
                                                    }
                                                } catch (err) {
                                                    console.error(err);
                                                    showAlert('Erro ao encurtar link: ' + err.message, 'error');
                                                } finally {
                                                    setIsShortening(false);
                                                }
                                            }}
                                            style={{
                                                padding: '0.8rem 1rem',
                                                background: '#3b82f6',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '10px',
                                                cursor: isShortening ? 'not-allowed' : 'pointer',
                                                fontWeight: 700,
                                                fontSize: '0.85rem',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: '0.5rem',
                                                opacity: isShortening ? 0.7 : 1,
                                                transition: '0.2s'
                                            }}
                                        >
                                            {isShortening ? <Loader2 size={16} className="animate-spin" /> : <Link size={16} />}
                                            {formData.short_url ? 'Atualizar Link Encurtado' : 'Gerar Link Encurtado'}
                                        </button>
                                    </div>
                                </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Tab Content: Técnico */}
                    {activeTab === 'tecnico' && (
                        <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                            {(() => {
                                // Só informativo: a manutenção é editada em Contratos, O&M.
                                const contratada = (formData.servicos_contratados || []).includes('Manutenção');
                                return (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', padding: '0.85rem 1.1rem', border: '1px solid #f1f5f9', borderRadius: '12px', background: '#f8fafc' }}>
                                        <div>
                                            <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#64748b' }}>Valor da manutenção (O&amp;M)</div>
                                            <div style={{ fontSize: '1rem', fontWeight: 700, color: contratada ? '#1e293b' : '#94a3b8' }}>
                                                {contratada ? `${formatCurrency(Number(formData.service_values?.['Manutenção']) || 0)} / mês` : 'não contratada'}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => { setActiveTab('contratos'); setTipoContrato('om'); setContractDraft(''); }}
                                            style={{ padding: '0.45rem 0.85rem', border: '1px solid #bfdbfe', borderRadius: '8px', background: 'white', color: '#2563eb', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
                                        >
                                            Editar em Contratos, O&amp;M
                                        </button>
                                    </div>
                                );
                            })()}

                            <div style={{ gridColumn: '1 / -1', marginTop: '1.5rem', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '1.75rem', background: '#fff' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                                        <div style={{ padding: '0.5rem', background: '#f0fdf4', borderRadius: '8px', color: '#166534' }}>
                                            <BarChart size={20} />
                                        </div>
                                        <div>
                                            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>Capacidade, disponibilidade e overbook</h3>
                                            <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '0.15rem' }}>
                                                Geração estimada × consumo projetado das UCs vinculadas, mês a mês, com o realizado do ano
                                            </div>
                                        </div>
                                    </div>
                                    <IrradianceChart
                                        ibgeCode={formData.ibge_code}
                                        potenciaKwp={potenciaKwp}
                                        usinaId={usina?.id}
                                        selectedUCs={selectedUCs}
                                        onCalculate={handleChartCalculation}
                                        resumoCapacidade={capacidadeMensalUsina}
                                        geracaoEstimada={formData.geracao_estimada_kwh}
                                        ucsOcupando={ucsOcupando}
                                        geracaoMensal={geracaoMensalUsina}
                                        rateioType={formData.rateio_type}
                                        statusUsina={formData.status}
                                    />
                                </div>

                                <AlertasWhatsappUsina
                                    marca={formData.fabricante_inversor}
                                    apiConectada={!!inverterBrands.find(b => b.name === formData.fabricante_inversor)?.api_monitoramento}
                                    inversores={formData.inversores_sn}
                                    statusInversores={statusInversores}
                                    onChangeInversores={sns => setFormData(prev => ({ ...prev, inversores_sn: sns }))}
                                    numeros={formData.alertas_whatsapp}
                                    tipos={formData.alertas_tipos}
                                    onChangeNumeros={numeros => setFormData(prev => ({ ...prev, alertas_whatsapp: numeros }))}
                                    onChangeTipos={tipos => setFormData(prev => ({ ...prev, alertas_tipos: tipos }))}
                                    pausados={formData.alertas_pausados}
                                    pausadosEm={usina?.alertas_pausados_em}
                                    onChangePausados={v => setFormData(prev => ({ ...prev, alertas_pausados: v }))}
                                />
                            </div>
                        )}

                        {/* Tab Content: Financeiro */}
                    {activeTab === 'financeiro' && (
                        <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Valor Investido</label>
                                    {/* Só leitura: é o Valor total do empreendimento, editado em Contratos, Compra e Venda. */}
                                    <div style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', fontWeight: 700, color: formData.valor_investido ? '#1e293b' : '#94a3b8', background: '#f8fafc', boxSizing: 'border-box' }}>
                                        {formData.valor_investido || 'não informado'}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => { setActiveTab('contratos'); setTipoContrato('compra_venda'); setContractDraft(''); }}
                                        style={{ marginTop: '0.4rem', padding: 0, border: 'none', background: 'none', color: '#2563eb', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}
                                    >
                                        Editar em Contratos, Compra e Venda
                                    </button>
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Classificação Tarifária</label>
                                    <select
                                        value={formData.grupo_tarifario || 'B1 Residencial'}
                                        onChange={e => setFormData({ ...formData, grupo_tarifario: e.target.value })}
                                        style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', outline: 'none', fontWeight: 700, color: '#1e293b', background: 'white' }}
                                    >
                                        <option value="B1 Residencial">B1 Residencial</option>
                                        <option value="B2 Rural">B2 Rural</option>
                                        <option value="B3 Comercial">B3 Comercial</option>
                                        <option value="Grupo A">Grupo A</option>
                                    </select>
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: '0.5rem', color: '#475569', fontWeight: 600 }}>Tipo de Usina (Enquadramento)</label>
                                    <select
                                        value={formData.modalidade_gd || 'GD1'}
                                        onChange={e => setFormData({ ...formData, modalidade_gd: e.target.value })}
                                        style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '1rem', outline: 'none', fontWeight: 700, color: '#1e293b', background: 'white' }}
                                    >
                                        <option value="GD1">GD1 (Isenta de Fio B)</option>
                                        <option value="GD2">GD2 (Sujeita a Fio B)</option>
                                    </select>
                                </div>
                            </div>

                            {/* Concessionaire Tariff Block */}
                            {formData.concessionaria && (
                                <div style={{
                                    marginTop: '1.5rem',
                                    background: '#f8fafc',
                                    padding: '1.5rem',
                                    borderRadius: '16px',
                                    border: '1px solid #e2e8f0',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '1rem',
                                    animation: 'slideDown 0.3s ease-out'
                                }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '1rem' }}>
                                        <div style={{ padding: '0.5rem', background: '#eff6ff', borderRadius: '10px', color: '#2563eb' }}>
                                            <Building2 size={20} />
                                        </div>
                                        <div>
                                            <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e3a8a', fontWeight: 700 }}>
                                                Detalhamento de Tarifas: {formData.concessionaria}
                                            </h4>
                                            <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748b' }}>
                                                Classe selecionada: {formData.grupo_tarifario || 'B1 Residencial'}
                                            </p>
                                        </div>
                                    </div>

                                    {concessionariaTarifas ? (() => {
                                        const values = getTariffValues();
                                        if (!values) return null;
                                        return (
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                                                <div style={{ background: 'white', padding: '1rem', borderRadius: '12px', border: '1px solid #f1f5f9' }}>
                                                    <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>TARIFA CONCESSIONÁRIA</span>
                                                    <span style={{ fontSize: '1.1rem', fontWeight: 800, color: '#0f172a' }}>
                                                        {values.tarifa.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 })}
                                                    </span>
                                                </div>

                                                <div style={{ background: 'white', padding: '1rem', borderRadius: '12px', border: '1px solid #f1f5f9' }}>
                                                    <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>DESCONTO CLIENTE ({values.descontoPercent}%)</span>
                                                    <span style={{ fontSize: '1.1rem', fontWeight: 800, color: '#dc2626' }}>
                                                        -{values.descontoReais.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 })}
                                                    </span>
                                                </div>

                                                <div style={{ background: 'white', padding: '1rem', borderRadius: '12px', border: '1px solid #f1f5f9' }}>
                                                    <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>FIO B{values.fioBIsento ? ' (ISENTO, GD1)' : ''}</span>
                                                    <span style={{ fontSize: '1.1rem', fontWeight: 800, color: '#d97706' }}>
                                                        {values.fioB.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 })}
                                                    </span>
                                                </div>

                                                {values.isCompartilhada && values.tributosPendentes && (
                                                    <div style={{ gridColumn: '1 / -1', background: '#fef2f2', padding: '0.9rem 1rem', borderRadius: '12px', border: '1px solid #fecaca' }}>
                                                        <span style={{ fontSize: '0.8rem', color: '#991b1b', fontWeight: 600 }}>
                                                            Geração Compartilhada sofre dedução de ICMS, PIS e COFINS, mas as alíquotas desta concessionária não estão cadastradas.
                                                            A tarifa líquida abaixo está incompleta. Cadastre em Configurações, Contas de Energia.
                                                        </span>
                                                    </div>
                                                )}

                                                {values.isCompartilhada && !values.tributosPendentes && (
                                                    <div style={{ background: 'white', padding: '1rem', borderRadius: '12px', border: '1px solid #f1f5f9' }}>
                                                        <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>ICMS ({values.icmsPercent}%)</span>
                                                        <span style={{ fontSize: '1.1rem', fontWeight: 800, color: '#dc2626' }}>
                                                            -{values.icmsReais.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 })}
                                                        </span>
                                                    </div>
                                                )}

                                                {values.isCompartilhada && !values.tributosPendentes && (
                                                    <div style={{ background: 'white', padding: '1rem', borderRadius: '12px', border: '1px solid #f1f5f9' }}>
                                                        <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>PIS + COFINS ({(Number(values.pisPercent) + Number(values.cofinsPercent)).toFixed(2)}%)</span>
                                                        <span style={{ fontSize: '1.1rem', fontWeight: 800, color: '#dc2626' }}>
                                                            -{values.pisCofinsReais.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 })}
                                                        </span>
                                                    </div>
                                                )}

                                                <div style={{ background: 'white', padding: '1rem', borderRadius: '12px', border: '1px solid #f1f5f9' }}>
                                                    <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, display: 'block', marginBottom: '0.25rem' }}>GESTÃO ({values.gestaoPercent}%)</span>
                                                    <span style={{ fontSize: '1.1rem', fontWeight: 800, color: '#16a34a' }}>
                                                        {values.gestaoReais.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 })}
                                                    </span>
                                                </div>

                                                <div style={{ gridColumn: '1 / -1', background: '#eff6ff', padding: '1rem 1.25rem', borderRadius: '12px', border: '1px solid #bfdbfe', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                                    <div>
                                                        <span style={{ fontSize: '0.7rem', color: '#1d4ed8', fontWeight: 800, display: 'block', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Fórmula da Gestão</span>
                                                        <span style={{ fontSize: '0.8rem', color: '#1e40af', fontWeight: 600 }}>
                                                            ({values.tarifa.toFixed(4)} - {values.descontoReais.toFixed(4)} - {values.fioB.toFixed(4)}{values.tributosReais ? ` - ${values.tributosReais.toFixed(4)}` : ''}) × {values.gestaoPercent}% = {values.gestaoReais.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 })}
                                                        </span>
                                                    </div>
                                                    <div style={{ textAlign: 'right' }}>
                                                        <span style={{ fontSize: '0.75rem', color: '#1d4ed8', fontWeight: 800, display: 'block', textTransform: 'uppercase', letterSpacing: '0.05em' }}>TARIFA LÍQUIDA</span>
                                                        <span style={{ fontSize: '1.25rem', fontWeight: 900, color: '#1e3a8a' }}>
                                                            {values.tarifaLiquida.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 4 })}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })() : (
                                        <div style={{ color: '#64748b', fontSize: '0.9rem', fontStyle: 'italic', padding: '0.5rem 0' }}>
                                            Carregando tarifas ou nenhuma tarifa configurada para esta concessionária.
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Exclusive Gestão Block */}
                            <div style={{ 
                                marginTop: '1.5rem',
                                background: '#f0fdf4', 
                                padding: '1.5rem', 
                                borderRadius: '16px', 
                                border: '1px solid #bbf7d0',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '1rem',
                                animation: 'slideDown 0.3s ease-out'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                        <div style={{ padding: '0.5rem', background: 'white', borderRadius: '10px', color: '#16a34a', boxShadow: '0 2px 4px rgba(22,163,74,0.1)' }}>
                                            <Settings size={20} />
                                        </div>
                                        <div>
                                            <h4 style={{ margin: 0, fontSize: '1rem', color: '#166534', fontWeight: 700 }}>Gestão e Operação B2W</h4>
                                            <p style={{ margin: 0, fontSize: '0.8rem', color: '#16a34a' }}>Defina a remuneração pela gestão da usina</p>
                                        </div>
                                    </div>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', background: 'white', padding: '0.4rem 0.8rem', borderRadius: '20px', border: '1px solid #bbf7d0' }}>
                                        <input
                                            type="checkbox"
                                            checked={formData.servicos_contratados.includes('Gestão')}
                                            onChange={() => handleServiceChange('Gestão')}
                                            style={{ width: '1.1rem', height: '1.1rem', accentColor: '#16a34a' }}
                                        />
                                        <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#166534' }}>Habilitar Gestão</span>
                                    </label>
                                </div>

                                {formData.servicos_contratados.includes('Gestão') && (
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', animation: 'fadeIn 0.2s' }}>
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#16a34a', textTransform: 'uppercase', marginBottom: '0.4rem' }}>Taxa Percentual (%)</label>
                                            <div style={{ position: 'relative', background: 'white', borderRadius: '10px', border: '1px solid #bbf7d0', padding: '0.6rem 1rem', display: 'flex', alignItems: 'center' }}>
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    value={formData.gestao_percentual || ''}
                                                    onChange={e => setFormData({ ...formData, gestao_percentual: e.target.value })}
                                                    placeholder="0.00"
                                                    style={{ width: '100%', border: 'none', fontSize: '1.1rem', fontWeight: 700, color: '#166534', outline: 'none' }}
                                                />
                                                <span style={{ fontWeight: 800, color: '#16a34a', fontSize: '1.1rem' }}>%</span>
                                            </div>
                                            <p style={{ margin: '0.4rem 0 0', fontSize: '0.7rem', color: '#16a34a' }}>*Calculado sobre o valor liquido pago pelo assinante.</p>
                                        </div>
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#16a34a', textTransform: 'uppercase', marginBottom: '0.4rem' }}>Taxa Fixa Extra (R$)</label>
                                            <div style={{ position: 'relative', background: 'white', borderRadius: '10px', border: '1px solid #bbf7d0', padding: '0.6rem 1rem', display: 'flex', alignItems: 'center' }}>
                                                <span style={{ fontWeight: 600, color: '#16a34a', marginRight: '0.4rem' }}>R$</span>
                                                <input
                                                    value={formatCurrency(formData.service_values?.['Gestão']).replace('R$', '').trim()}
                                                    onChange={(e) => handleServiceValueChange('Gestão', e.target.value)}
                                                    placeholder="0,00"
                                                    style={{ width: '100%', border: 'none', fontSize: '1.1rem', fontWeight: 700, color: '#166534', outline: 'none' }}
                                                />
                                            </div>
                                            <p style={{ margin: '0.4rem 0 0', fontSize: '0.7rem', color: '#16a34a' }}>*Adicionado ao valor percentual no fechamento</p>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Plano de Usina: liga o split desta usina (spec 2026-10-06) */}
                            {(() => {
                                const mudouPlano = (formData.plano_usina_id || '') !== (usina?.plano_usina_id || '');
                                const seletor = { width: '100%', padding: '0.6rem 0.8rem', borderRadius: '10px', border: '1px solid #bfdbfe', background: 'white', fontWeight: 600, color: '#1e3a8a' };
                                return (
                                    <div style={{ marginTop: '1.5rem', background: '#eff6ff', padding: '1.5rem', borderRadius: '16px', border: '1px solid #bfdbfe', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                        <div>
                                            <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e40af', fontWeight: 700 }}>Plano de Usina</h4>
                                            <p style={{ margin: 0, fontSize: '0.8rem', color: '#2563eb' }}>Gestão B2W, termos do contrato e recompensa do originador do fornecedor desta usina</p>
                                        </div>
                                        <select
                                            className="crm-input"
                                            value={formData.plano_usina_id || ''}
                                            onChange={e => {
                                                // Escolher o plano liga a Gestao e sugere a taxa percentual
                                                // de recorrencia dele; o campo continua editavel.
                                                const plano = planosUsina.find(pl => pl.id === e.target.value);
                                                setFormData(prev => ({
                                                    ...prev,
                                                    plano_usina_id: e.target.value,
                                                    ...(plano ? {
                                                        gestao_percentual: plano.percentual_recorrente != null ? String(Number(plano.percentual_recorrente)) : prev.gestao_percentual,
                                                        servicos_contratados: prev.servicos_contratados.includes('Gestão')
                                                            ? prev.servicos_contratados
                                                            : [...prev.servicos_contratados, 'Gestão']
                                                    } : {})
                                                }));
                                            }}
                                            style={seletor}
                                        >
                                            <option value="">Sem plano de usina</option>
                                            {planosUsina.map(pl => (
                                                <option key={pl.id} value={pl.id} disabled={!planoAceitaUsina(pl) && pl.id !== formData.plano_usina_id}>
                                                    {pl.nome} · gestão {Number(pl.percentual_recorrente)}%
                                                    {pl.status === 'somente_contratos' ? ' (somente contratos)' : ''}
                                                </option>
                                            ))}
                                        </select>
                                        {planoUsinaSel && (
                                            <p style={{ margin: 0, fontSize: '0.75rem', color: '#1e40af', lineHeight: 1.5 }}>
                                                Gestão B2W {Number(planoUsinaSel.percentual_recorrente)}% · administração R$ {Number(planoUsinaSel.taxa_admin_reais).toFixed(2).replace('.', ',')} por consumidor/mês · recuperação {Number(planoUsinaSel.taxa_recuperacao_pct)}%
                                                {` · originador da usina: ${Number(planoUsinaSel.originador_recorrente_pct)}% recorrente`}
                                                {` · Líder do originador ${Number(planoUsinaSel.originador_lider_recorrente_pct ?? 0)}%`}
                                                {(planoUsinaSel.originador_bonus_fechamentos || []).length > 0 ? `, bônus no(s) fechamento(s) ${planoUsinaSel.originador_bonus_fechamentos.join(', ')}` : ''}.
                                                {' '}Com plano, o razão usa a gestão do plano, não a "Taxa Percentual" acima, e o contrato de compra e venda sai com os termos do plano.
                                            </p>
                                        )}
                                        {mudouPlano && (
                                            <p style={{ margin: 0, fontSize: '0.75rem', fontWeight: 700, color: '#b45309' }}>
                                                {formData.plano_usina_id
                                                    ? 'Ao salvar, toda fatura paga a partir de agora das UCs desta usina passa a lançar a gestão B2W pelo plano de usina. Faturas já lançadas não mudam.'
                                                    : 'Ao salvar, a gestão B2W volta a sair do plano de assinatura de cada UC.'}
                                            </p>
                                        )}
                                        {(() => {
                                            // O originador mora no fornecedor e a usina herda
                                            // (spec, decisao 6b): aqui so se mostra.
                                            const forn = suppliers.find(f => f.id === formData.supplier_id);
                                            const orig = originadores.find(o => o.id === forn?.originator_id);
                                            return (
                                                <p style={{ margin: 0, fontSize: '0.8rem', color: '#1e40af' }}>
                                                    <strong>Originador da usina:</strong>{' '}
                                                    {orig
                                                        ? `${orig.name}${orig.ativo ? '' : ' (inativo — a parte dele fica para a associação)'}`
                                                        : 'nenhum — o previsto no plano fica para a associação'}
                                                    {' · '}herdado do fornecedor; altere no cadastro do fornecedor.
                                                </p>
                                            );
                                        })()}
                                    </div>
                                );
                            })()}

                            <div style={{ marginTop: '1.5rem' }}>
                                {/* Sub-tabs for Financeiro */}
                                <div style={{ display: 'flex', gap: '1rem', borderBottom: '1px solid #e2e8f0', marginBottom: '1.5rem', paddingBottom: '0.5rem' }}>
                                    <button 
                                        type="button" 
                                        onClick={() => setActiveFinanceTab('lancamentos')}
                                        style={{
                                            padding: '0.5rem 1rem', border: 'none', borderRadius: '8px', cursor: 'pointer',
                                            background: activeFinanceTab === 'lancamentos' ? '#eff6ff' : 'transparent',
                                            color: activeFinanceTab === 'lancamentos' ? '#2563eb' : '#64748b',
                                            fontWeight: 600, fontSize: '0.9rem', transition: '0.2s'
                                        }}
                                    >
                                        Extrato de Lançamentos
                                    </button>
                                    <button 
                                        type="button" 
                                        onClick={() => setActiveFinanceTab('servicos')}
                                        style={{
                                            padding: '0.5rem 1rem', border: 'none', borderRadius: '8px', cursor: 'pointer',
                                            background: activeFinanceTab === 'servicos' ? '#eff6ff' : 'transparent',
                                            color: activeFinanceTab === 'servicos' ? '#2563eb' : '#64748b',
                                            fontWeight: 600, fontSize: '0.9rem', transition: '0.2s'
                                        }}
                                    >
                                        Serviços Contratados
                                    </button>
                                </div>

                                {activeFinanceTab === 'servicos' && (
                                    <div style={{ animation: 'fadeIn 0.2s' }}>
                                        <label style={{ display: 'block', fontSize: '1rem', marginBottom: '1rem', color: '#1e293b', fontWeight: 700 }}>Parâmetros Mensais</label>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '1rem' }}>
                                            {serviceOptions.filter(s => s !== 'Gestão').map(s => {
                                                const isSelected = formData.servicos_contratados.includes(s);
                                                // Manutenção é editada em Contratos, O&M: aqui só aparece.
                                                const soLeitura = s === 'Manutenção';
                                                return (
                                                    <div key={s} style={{
                                                        border: isSelected ? '2px solid #16a34a' : '1px solid #e2e8f0',
                                                        borderRadius: '12px',
                                                        padding: '1rem',
                                                        background: isSelected ? '#f0fdf4' : 'white',
                                                        transition: 'all 0.2s',
                                                        boxShadow: isSelected ? '0 4px 6px -1px rgba(22, 163, 74, 0.1)' : 'none'
                                                    }}>
                                                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', cursor: soLeitura ? 'default' : 'pointer', marginBottom: isSelected || soLeitura ? '0.75rem' : '0' }}>
                                                            <input
                                                                type="checkbox"
                                                                checked={isSelected}
                                                                disabled={soLeitura}
                                                                onChange={() => handleServiceChange(s)}
                                                                style={{ width: '1.2rem', height: '1.2rem', accentColor: '#16a34a' }}
                                                            />
                                                            <span style={{ fontSize: '0.95rem', fontWeight: isSelected ? 700 : 500, color: isSelected ? '#166534' : '#64748b' }}>{s}</span>
                                                        </label>

                                                        {isSelected && (
                                                            <div style={{ animation: 'fadeIn 0.2s' }}>
                                                                <div style={{ position: 'relative' }}>
                                                                    <span style={{ position: 'absolute', left: '0.75rem', top: '0.6rem', fontSize: '0.8rem', color: '#166534', fontWeight: 600 }}>R$</span>
                                                                    <input
                                                                        placeholder="0,00"
                                                                        readOnly={soLeitura}
                                                                        value={formatCurrency(formData.service_values?.[s]).replace('R$', '').trim()}
                                                                        onChange={(e) => { if (!soLeitura) handleServiceValueChange(s, e.target.value); }}
                                                                        style={{ width: '100%', padding: '0.5rem 0.5rem 0.5rem 2rem', border: '1px solid #bbf7d0', borderRadius: '8px', fontSize: '0.9rem', outline: 'none', background: soLeitura ? '#f8fafc' : 'white' }}
                                                                    />
                                                                </div>
                                                            </div>
                                                        )}
                                                        {soLeitura && (
                                                            <button
                                                                type="button"
                                                                onClick={() => { setActiveTab('contratos'); setTipoContrato('om'); setContractDraft(''); }}
                                                                style={{ marginTop: '0.5rem', padding: 0, border: 'none', background: 'none', color: '#2563eb', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer' }}
                                                            >
                                                                Editar em Contratos, O&amp;M
                                                            </button>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {activeFinanceTab === 'lancamentos' && (
                                    <div className="relatorio-usina-print-container" style={{ animation: 'fadeIn 0.2s' }}>
                                        {(() => {
                                            const faturamentoPago = monthlyDetails?.faturamento_pago || 0;
                                            const totalContasEnergia = monthlyDetails?.custo_disponibilidade || 0;
                                            const faturamentoRetido = monthlyDetails?.faturamento_retido || 0;
                                            // Repasse pelo kWh PAGO (fn_usina_apuracao_mes): a receita do
                                            // fornecedor já vem líquida de gestão B2W, Fio B, recompensas e
                                            // faturas retidas, então a gestão não se desconta de novo.
                                            const receitaFornecedor = monthlyDetails?.receita_fornecedor;
                                            const apuracaoIndisponivel = monthlyDetails && receitaFornecedor == null;
                                            const subtotal = Number(receitaFornecedor) || 0;
                                            const gestaoPercentual = Number(formData.gestao_percentual) || 0;
                                            const outrosServicos = (monthlyDetails?.manutencao || 0) + 
                                                                   (monthlyDetails?.arrendamento || 0) + 
                                                                   (monthlyDetails?.servicos || 0);
                                            const totalServicos = outrosServicos;
                                            const saldoAReceber = monthlyDetails?.saldo_fechado != null
                                                ? monthlyDetails.saldo_fechado
                                                : subtotal - totalServicos;
                                            // Previsão: mês do calendário (01 ao último dia), pois a estimativa é mensal.
                                            const mesRefIni = parseISO(`${referenceMonth}-01`);
                                            const periodoHint_geracao_prevista = periodType === 'year'
                                                ? `Estimativa de jan a dez/${referenceYear || referenceMonth.slice(0, 4)}`
                                                : `Estimativa de ${format(mesRefIni, 'dd/MM/yyyy')} a ${format(endOfMonth(mesRefIni), 'dd/MM/yyyy')}`;
                                            const periodoHint_geracao_mensal_kwh = periodType === 'year'
                                                ? 'Contas da UG no ano'
                                                : `Leitura da UG de ${formatDateBR(monthlyDetails?.ug_data_ini)} a ${formatDateBR(monthlyDetails?.ug_data_fim)}`;
                                            const periodoHint_energia_compensada = periodType === 'year'
                                                ? 'Leituras das UCs no ano'
                                                : `Leituras das UCs de ${formatDateBR(monthlyDetails?.uc_periodo_ini)} a ${formatDateBR(monthlyDetails?.uc_periodo_fim)}`;

                                            return (
                                                <>
                                                    {/* Header Row (Mês/Ano de Referência + Saldo a Receber) */}
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', background: '#f8fafc', padding: '1.25rem', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                                            {/* Toggle Filtro Mês / Ano */}
                                                            <div style={{ display: 'flex', background: '#e2e8f0', padding: '3px', borderRadius: '10px', marginRight: '0.25rem' }}>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setPeriodType('month')}
                                                                    style={{
                                                                        padding: '0.35rem 0.75rem',
                                                                        border: 'none',
                                                                        borderRadius: '7px',
                                                                        fontSize: '0.75rem',
                                                                        fontWeight: 700,
                                                                        cursor: 'pointer',
                                                                        background: periodType === 'month' ? 'white' : 'transparent',
                                                                        color: periodType === 'month' ? '#1e293b' : '#64748b',
                                                                        boxShadow: periodType === 'month' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                                                        transition: 'all 0.2s'
                                                                    }}
                                                                >
                                                                    Mês
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setPeriodType('year')}
                                                                    style={{
                                                                        padding: '0.35rem 0.75rem',
                                                                        border: 'none',
                                                                        borderRadius: '7px',
                                                                        fontSize: '0.75rem',
                                                                        fontWeight: 700,
                                                                        cursor: 'pointer',
                                                                        background: periodType === 'year' ? 'white' : 'transparent',
                                                                        color: periodType === 'year' ? '#1e293b' : '#64748b',
                                                                        boxShadow: periodType === 'year' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                                                        transition: 'all 0.2s'
                                                                    }}
                                                                >
                                                                    Ano
                                                                </button>
                                                            </div>

                                                            <button 
                                                                type="button"
                                                                onClick={() => {
                                                                    if (periodType === 'month') {
                                                                        const [year, month] = referenceMonth.split('-').map(Number);
                                                                        const date = new Date(year, month - 2, 1);
                                                                        setReferenceMonth(date.toISOString().slice(0, 7));
                                                                    } else {
                                                                        const currentY = parseInt(referenceYear || referenceMonth.slice(0, 4));
                                                                        setReferenceYear(String(currentY - 1));
                                                                    }
                                                                }}
                                                                style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.5rem', cursor: 'pointer', color: '#64748b', transition: '0.2s' }}
                                                                title={periodType === 'month' ? 'Mês Anterior' : 'Ano Anterior'}
                                                            >
                                                                <ChevronUp style={{ transform: 'rotate(-90deg)' }} size={18} />
                                                            </button>
                                                            
                                                            <div style={{ textAlign: 'center', minWidth: '190px' }}>
                                                                <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.25rem' }}>
                                                                    {periodType === 'month' ? 'Mês de Referência' : 'Ano de Referência'}
                                                                </label>
                                                                <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#1e293b', textTransform: 'capitalize' }}>
                                                                    {periodType === 'month' 
                                                                        ? new Date(referenceMonth + '-02').toLocaleString('pt-BR', { month: 'long', year: 'numeric' })
                                                                        : `Ano ${referenceYear || referenceMonth.slice(0, 4)}`}
                                                                </div>
                                                                <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '0.1rem', fontWeight: 600 }}>
                                                                    {periodType === 'month' ? (() => {
                                                                        if (monthlyDetails?.ug_data_ini && monthlyDetails?.ug_data_fim) {
                                                                            return `${formatDateBR(monthlyDetails.ug_data_ini)} a ${formatDateBR(monthlyDetails.ug_data_fim)}`;
                                                                        }
                                                                        const baseDate = parseISO(`${referenceMonth}-01`);
                                                                        const mainUG = resolveGeradoraUC(selectedUCs, availableUCs, formData.unidade_geradora);
                                                                        const diaLeitura = formData.dia_leitura || mainUG?.dia_leitura;

                                                                        if (!diaLeitura) {
                                                                            return `01/${format(baseDate, 'MM/yyyy')} a ${format(endOfMonth(baseDate), 'dd/MM/yyyy')}`;
                                                                        }
                                                                        const day = parseInt(diaLeitura);
                                                                        const endD = new Date(baseDate.getFullYear(), baseDate.getMonth(), day);
                                                                        const startD = new Date(baseDate.getFullYear(), baseDate.getMonth() - 1, day + 1);
                                                                        return `${format(startD, 'dd/MM/yyyy')} a ${format(endD, 'dd/MM/yyyy')}`;
                                                                    })() : `Consolidado Anual (Jan - Dez ${referenceYear || referenceMonth.slice(0, 4)})`}
                                                                </div>
                                                            </div>

                                                            <button 
                                                                type="button"
                                                                onClick={() => {
                                                                    if (periodType === 'month') {
                                                                        const [year, month] = referenceMonth.split('-').map(Number);
                                                                        const date = new Date(year, month, 1);
                                                                        setReferenceMonth(date.toISOString().slice(0, 7));
                                                                    } else {
                                                                        const currentY = parseInt(referenceYear || referenceMonth.slice(0, 4));
                                                                        setReferenceYear(String(currentY + 1));
                                                                    }
                                                                }}
                                                                style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.5rem', cursor: 'pointer', color: '#64748b', transition: '0.2s' }}
                                                                title={periodType === 'month' ? 'Próximo Mês' : 'Próximo Ano'}
                                                            >
                                                                <ChevronUp style={{ transform: 'rotate(90deg)' }} size={18} />
                                                            </button>
                                                        </div>

                                                        <div style={{ textAlign: 'right', padding: '0.5rem 1.25rem', background: '#eff6ff', borderRadius: '14px', border: '1px solid #bfdbfe', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center' }}>
                                                            <span style={{ fontSize: '0.72rem', color: '#1e3a8a', textTransform: 'uppercase', fontWeight: 800, letterSpacing: '0.05em' }}>Saldo a Receber</span>
                                                            <div style={{ fontSize: '1.6rem', fontWeight: 900, color: '#1e3a8a', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                                                {apuracaoIndisponivel ? 'Indisponível' : formatCurrency(saldoAReceber)}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Dados de Operação e Performance (largura toda) */}
                                                    <div style={{ background: 'white', borderRadius: '20px', border: '1px solid #e2e8f0', padding: '1.5rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                                                                    <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                                        <div style={{ padding: '0.5rem', background: '#f0fdf4', borderRadius: '10px', color: '#16a34a' }}>
                                                                            <Activity size={20} />
                                                                        </div>
                                                                        Dados de Operação e Performance
                                                                    </h4>

                                                                    <button 
                                                                        type="button"
                                                                        onClick={handleGeneratePerformancePDF}
                                                                        disabled={isGeneratingPerformancePDF}
                                                                        title="Gerar Extrato em PDF com dados da UG e UCs compensadas no período"
                                                                        style={{
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: '0.45rem',
                                                                            background: isGeneratingPerformancePDF ? '#94a3b8' : '#2563eb',
                                                                            color: 'white',
                                                                            border: 'none',
                                                                            borderRadius: '10px',
                                                                            padding: '0.45rem 0.85rem',
                                                                            fontSize: '0.78rem',
                                                                            fontWeight: 700,
                                                                            cursor: isGeneratingPerformancePDF ? 'not-allowed' : 'pointer',
                                                                            transition: 'all 0.2s',
                                                                            boxShadow: '0 2px 4px rgba(37,99,235,0.18)'
                                                                        }}
                                                                    >
                                                                        {isGeneratingPerformancePDF ? (
                                                                            <>
                                                                                <Loader2 size={14} className="animate-spin" />
                                                                                Gerando...
                                                                            </>
                                                                        ) : (
                                                                            <>
                                                                                <Download size={14} />
                                                                                Extrato de Performance (PDF)
                                                                            </>
                                                                        )}
                                                                    </button>
                                                                </div>
                                                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '1rem' }}>
                                                                    <div>
                                                                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginBottom: '0.4rem', textTransform: 'uppercase' }}>
                                                                            {periodType === 'year' ? 'Geração Anual - Energia Injetada (kWh)' : 'Geração Mensal - Energia Injetada (kWh)'}
                                                                        </label>
                                                                        <input
                                                                            type="number"
                                                                            value={monthlyDetails?.geracao_mensal_kwh || ''}
                                                                            onChange={e => setMonthlyDetails({...monthlyDetails, geracao_mensal_kwh: Number(e.target.value)})}
                                                                            placeholder="0"
                                                                            style={{ width: '100%', padding: '0.6rem 1rem', border: '1px solid #e2e8f0', color: '#1e293b', borderRadius: '10px', fontSize: '1rem', fontWeight: 700, outline: 'none' }}
                                                                        />
                                                                        <div style={{ fontSize: '0.7rem', color: '#94a3b8', marginTop: '0.3rem', fontWeight: 600 }}>
                                                                            {periodoHint_geracao_mensal_kwh}
                                                                        </div>
                                                                    </div>
                                                                    <div>
                                                                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginBottom: '0.4rem', textTransform: 'uppercase' }}>
                                                                            {periodType === 'year' ? 'Geração Prevista Anual (kWh)' : 'Geração Prevista (kWh)'}
                                                                        </label>
                                                                        <input
                                                                            type="number"
                                                                            value={monthlyDetails?.geracao_prevista || ''}
                                                                            onChange={e => setMonthlyDetails({...monthlyDetails, geracao_prevista: Number(e.target.value)})}
                                                                            placeholder="0"
                                                                            style={{ width: '100%', padding: '0.6rem 1rem', border: '1px solid #dcfce7', color: '#166534', background: '#f0fdf4', borderRadius: '10px', fontSize: '1rem', fontWeight: 700, outline: 'none' }}
                                                                        />
                                                                        <div style={{ fontSize: '0.7rem', color: '#94a3b8', marginTop: '0.3rem', fontWeight: 600 }}>
                                                                            {periodoHint_geracao_prevista}
                                                                        </div>
                                                                    </div>
                                                                    <div>
                                                                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', marginBottom: '0.4rem', textTransform: 'uppercase' }}>
                                                                            {periodType === 'year' ? 'Energia Compensada nas UCs no Ano (kWh)' : 'Energia Compensada nas UCs (kWh)'}
                                                                        </label>
                                                                        <input
                                                                            type="number"
                                                                            value={monthlyDetails?.energia_compensada || ''}
                                                                            onChange={e => setMonthlyDetails({...monthlyDetails, energia_compensada: Number(e.target.value)})}
                                                                            placeholder="0"
                                                                            style={{ width: '100%', padding: '0.6rem 1rem', border: '1px solid #e2e8f0', color: '#1e293b', borderRadius: '10px', fontSize: '1rem', fontWeight: 700, outline: 'none' }}
                                                                        />
                                                                        <div style={{ fontSize: '0.7rem', color: '#94a3b8', marginTop: '0.3rem', fontWeight: 600 }}>
                                                                            {periodoHint_energia_compensada}
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </div>

                                                    {/* Apuração do repasse: faturamento, receitas, lançamentos e líquido
                                                        num bloco só, no mesmo período de leitura das UCs da Energia Compensada. */}
                                                    <div style={{ background: 'white', borderRadius: '20px', border: '1px solid #e2e8f0', padding: '1.5rem', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', margin: '1.5rem 0' }}>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1.25rem' }}>
                                                            <h4 style={{ margin: 0, fontSize: '1rem', color: '#1e293b', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                                <div style={{ padding: '0.5rem', background: '#eff6ff', borderRadius: '10px', color: '#3b82f6' }}>
                                                                    <FileText size={20} />
                                                                </div>
                                                                Apuração do Repasse ao Fornecedor
                                                            </h4>
                                                            <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600 }}>{periodoHint_energia_compensada}</span>
                                                        </div>

                                                        {/* (1) Faturamento Bruto Total */}
                                                        <div style={{ background: '#f0fdf4', borderRadius: '14px', border: '1.5px solid #bbf7d0', padding: '0.9rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                                                            <span style={{ fontSize: '0.9rem', fontWeight: 800, color: '#166534' }}>Faturamento Bruto Total no Período</span>
                                                            <span style={{ fontSize: '1.25rem', fontWeight: 900, color: '#166534' }}>{formatCurrency(monthlyDetails?.faturamento_mensal || 0)}</span>
                                                        </div>

                                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.5rem', alignItems: 'start' }}>
                                                            {/* (2) Detalhamento de Receitas */}
                                                            <div>
                                                                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#ea580c', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <CreditCard size={16} /> Detalhamento de Receitas
                                                                </div>
                                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                                                    {/* Breakdown rows */}
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: '10px', borderLeft: '4px solid #3b82f6' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                            <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#3b82f6' }} />
                                                                            <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>Faturamento A Vencer:</span>
                                                                        </div>
                                                                        <span style={{ fontSize: '0.95rem', fontWeight: 800, color: '#1e293b' }}>{formatCurrency(monthlyDetails?.faturamento_a_vencer || 0)}</span>
                                                                    </div>

                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: '10px', borderLeft: '4px solid #16a34a' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                            <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#16a34a' }} />
                                                                            <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>Faturamento Pago:</span>
                                                                        </div>
                                                                        <span style={{ fontSize: '0.95rem', fontWeight: 800, color: '#1e293b' }}>{formatCurrency(faturamentoPago)}</span>
                                                                    </div>

                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: '10px', borderLeft: '4px solid #94a3b8' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                            <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#94a3b8' }} />
                                                                            <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>Sem Faturamento:</span>
                                                                        </div>
                                                                        <span style={{ fontSize: '0.95rem', fontWeight: 800, color: '#1e293b' }}>{formatCurrency(monthlyDetails?.faturamento_sem_faturamento || 0)}</span>
                                                                    </div>

                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: '10px', borderLeft: '4px solid #dc2626' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                            <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#dc2626' }} />
                                                                            <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>Faturamento Atrasado:</span>
                                                                        </div>
                                                                        <span style={{ fontSize: '0.95rem', fontWeight: 800, color: '#1e293b' }}>{formatCurrency(monthlyDetails?.faturamento_atrasado || 0)}</span>
                                                                    </div>

                                                                    <div
                                                                        title="Informativo: soma das contas de energia das UCs no período. Não entra no repasse, que é calculado pela energia das faturas pagas."
                                                                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: '10px', border: '1px dashed #cbd5e1' }}
                                                                    >
                                                                        <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#64748b' }}>Contas de Energia no Período (informativo):</span>
                                                                        <span style={{ fontSize: '0.95rem', fontWeight: 800, color: '#64748b' }}>{formatCurrency(totalContasEnergia)}</span>
                                                                    </div>

                                                                    {faturamentoRetido !== 0 && (
                                                                        <div
                                                                            title="Primeiras faturas pagas de cada UC, retidas pelo contrato de Gestão: a parte do fornecedor vai à Associação para a comissão dos corretores de energia."
                                                                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#fff7ed', borderRadius: '10px', border: '1px dashed #fdba74' }}
                                                                        >
                                                                            <span style={{ fontSize: '0.85rem', fontWeight: 800, color: '#9a3412' }}>
                                                                                Faturas retidas para a Associação ({monthlyDetails?.faturas_retidas_qtd || 0}, fora do repasse):
                                                                            </span>
                                                                            <span style={{ fontSize: '0.95rem', fontWeight: 900, color: '#9a3412' }}>{formatCurrency(faturamentoRetido)}</span>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                                <div style={{ borderTop: '1px solid #e2e8f0', marginTop: '0.9rem', paddingTop: '0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                                    <span
                                                                        style={{ fontSize: '0.78rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}
                                                                        title="Soma da parte do fornecedor nas faturas PAGAS das UCs no período: kWh compensado × (tarifa com desconto − Fio B), já sem a gestão B2W e as recompensas do plano. Faturas a vencer, atrasadas e retidas ficam fora."
                                                                    >
                                                                        Receita do fornecedor (kWh pago)
                                                                    </span>
                                                                    <span style={{ fontSize: '1.15rem', fontWeight: 900, color: '#1e293b' }}>
                                                                        {apuracaoIndisponivel ? 'Indisponível' : formatCurrency(subtotal)}
                                                                    </span>
                                                                </div>
                                                                <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600, marginTop: '0.3rem', textAlign: 'right' }}>
                                                                    {apuracaoIndisponivel
                                                                        ? 'Não foi possível calcular a receita do fornecedor. Recarregue a aba.'
                                                                        : `${(monthlyDetails?.kwh_pago || 0).toLocaleString('pt-BR')} kWh em ${monthlyDetails?.faturas_pagas || 0} fatura(s) paga(s) · gestão B2W (${gestaoPercentual}%) já descontada`}
                                                                </div>
                                                            </div>

                                                            {/* (3) Extrato Detalhado de Lançamentos */}
                                                            <div>
                                                                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#3b82f6', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                    <FileText size={16} /> Extrato Detalhado de Lançamentos
                                                                </div>
                                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                                                        {/* Row: Manutenção */}
                                                                        {(monthlyDetails?.manutencao > 0) && (
                                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                                    <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#10b981' }} />
                                                                                    <span style={{ fontWeight: 700, color: '#475569', fontSize: '0.85rem' }}>Manutenção</span>
                                                                                </div>
                                                                                <div style={{ position: 'relative', width: '100px' }}>
                                                                                    <span style={{ position: 'absolute', left: '0.4rem', top: '50%', transform: 'translateY(-50%)', fontSize: '0.75rem', color: '#64748b', fontWeight: 700 }}>R$</span>
                                                                                    <input 
                                                                                        type="text"
                                                                                        value={formatCurrency(monthlyDetails?.manutencao).replace('R$', '').trim()}
                                                                                        onChange={e => setMonthlyDetails({...monthlyDetails, manutencao: parseCurrency(e.target.value)})}
                                                                                        style={{ width: '100%', padding: '0.3rem 0.4rem 0.3rem 1.6rem', border: 'none', background: 'white', borderRadius: '6px', textAlign: 'right', fontWeight: 800, color: '#1e293b', fontSize: '0.85rem', outline: 'none' }}
                                                                                    />
                                                                                </div>
                                                                            </div>
                                                                        )}

                                                                        {/* Row: Arrendamento */}
                                                                        {(monthlyDetails?.arrendamento > 0) && (
                                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                                    <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#f59e0b' }} />
                                                                                    <span style={{ fontWeight: 700, color: '#475569', fontSize: '0.85rem' }}>Arrendamento</span>
                                                                                </div>
                                                                                <div style={{ position: 'relative', width: '100px' }}>
                                                                                    <span style={{ position: 'absolute', left: '0.4rem', top: '50%', transform: 'translateY(-50%)', fontSize: '0.75rem', color: '#64748b', fontWeight: 700 }}>R$</span>
                                                                                    <input 
                                                                                        type="text"
                                                                                        value={formatCurrency(monthlyDetails?.arrendamento).replace('R$', '').trim()}
                                                                                        onChange={e => setMonthlyDetails({...monthlyDetails, arrendamento: parseCurrency(e.target.value)})}
                                                                                        style={{ width: '100%', padding: '0.3rem 0.4rem 0.3rem 1.6rem', border: 'none', background: 'white', borderRadius: '6px', textAlign: 'right', fontWeight: 800, color: '#1e293b', fontSize: '0.85rem', outline: 'none' }}
                                                                                    />
                                                                                </div>
                                                                            </div>
                                                                        )}

                                                                        {/* Individualized Services */}
                                                                        {Object.keys(monthlyDetails?.details || {}).map((serv) => {
                                                                            const val = monthlyDetails?.details?.[serv] || 0;
                                                                            if (val <= 0 || ['Manutenção', 'Arrendamento', 'Gestão'].includes(serv)) return null;
                                                                            return (
                                                                                <div key={serv} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.75rem', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                                                        <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#64748b' }} />
                                                                                        <span style={{ fontWeight: 700, color: '#475569', fontSize: '0.85rem' }}>
                                                                                            {serv === 'Energia' ? 'Energia - Custo de Disponibilidade' : serv}
                                                                                        </span>
                                                                                    </div>
                                                                                    <div style={{ position: 'relative', width: '100px' }}>
                                                                                        <span style={{ position: 'absolute', left: '0.4rem', top: '50%', transform: 'translateY(-50%)', fontSize: '0.75rem', color: '#64748b', fontWeight: 700 }}>R$</span>
                                                                                        <input 
                                                                                            type="text"
                                                                                            value={formatCurrency(val).replace('R$', '').trim()}
                                                                                            onChange={e => {
                                                                                                const newVal = parseCurrency(e.target.value);
                                                                                                const newDetails = { ...(monthlyDetails?.details || {}), [serv]: newVal };
                                                                                                const totalOthers = Object.values(newDetails).reduce((acc, curr) => acc + curr, 0);
                                                                                                setMonthlyDetails({
                                                                                                    ...monthlyDetails, 
                                                                                                    details: newDetails,
                                                                                                    servicos: totalOthers
                                                                                                });
                                                                                            }}
                                                                                            style={{ width: '100%', padding: '0.3rem 0.4rem 0.3rem 1.6rem', border: 'none', background: 'white', borderRadius: '6px', textAlign: 'right', fontWeight: 800, color: '#1e293b', fontSize: '0.85rem', outline: 'none' }}
                                                                                        />
                                                                                    </div>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                </div>
                                                                <div style={{ borderTop: '1px solid #e2e8f0', marginTop: '0.9rem', paddingTop: '0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                                    <span style={{ fontSize: '0.78rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                                                                        {periodType === 'year' ? 'Subtotal dos lançamentos do ano' : 'Subtotal dos lançamentos do mês'}
                                                                    </span>
                                                                    <span style={{ fontSize: '1.15rem', fontWeight: 900, color: '#1e293b' }}>{formatCurrency(totalServicos)}</span>
                                                                </div>
                                                            </div>
                                                        </div>

                                                        {/* Valor líquido do repasse */}
                                                        <div style={{ marginTop: '1.5rem', background: '#eff6ff', border: '1.5px solid #bfdbfe', borderRadius: '14px', padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                                            <div>
                                                                <div style={{ fontSize: '0.95rem', fontWeight: 900, color: '#1e3a8a' }}>Valor líquido do repasse ao fornecedor</div>
                                                                <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600 }}>Receita do fornecedor (kWh pago) − subtotal dos lançamentos</div>
                                                            </div>
                                                            <span style={{ fontSize: '1.6rem', fontWeight: 900, color: saldoAReceber < 0 ? '#b91c1c' : '#1e3a8a' }}>{apuracaoIndisponivel ? 'Indisponível' : formatCurrency(saldoAReceber)}</span>
                                                        </div>
                                                    </div>

                                                    {/* Action buttons centered at the bottom of the page */}
                                                    <div style={{ display: 'flex', flexDirection: 'row', justifyContent: 'center', gap: '1.25rem', marginTop: '2rem', width: '100%', flexWrap: 'wrap' }}>
                                                        <button 
                                                            type="button"
                                                            onClick={handleGeneratePerformancePDF}
                                                            disabled={isGeneratingPerformancePDF}
                                                            style={{ 
                                                                flex: '1 1 280px',
                                                                maxWidth: '360px',
                                                                display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: '1rem', padding: '1.15rem 1.75rem', 
                                                                background: isGeneratingPerformancePDF ? '#64748b' : '#2563eb', 
                                                                color: 'white', borderRadius: '18px', border: 'none', 
                                                                cursor: isGeneratingPerformancePDF ? 'not-allowed' : 'pointer', 
                                                                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                                                                boxShadow: '0 8px 18px -4px rgba(37, 99, 235, 0.35)'
                                                            }}>
                                                            {isGeneratingPerformancePDF ? (
                                                                <Loader2 size={26} className="animate-spin" />
                                                            ) : (
                                                                <Download size={26} />
                                                            )}
                                                            <div style={{ textAlign: 'left' }}>
                                                                <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>
                                                                    Extrato de Performance (PDF)
                                                                </div>
                                                                <div style={{ fontSize: '0.73rem', opacity: 0.9, marginTop: '0.1rem' }}>
                                                                    UG e UCs compensadas no período
                                                                </div>
                                                            </div>
                                                        </button>

                                                        <button 
                                                            type="button"
                                                            onClick={handlePrintRelatorio}
                                                            style={{ 
                                                                flex: '1 1 280px',
                                                                maxWidth: '360px',
                                                                display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: '1rem', padding: '1.15rem 1.75rem', 
                                                                background: '#1e293b', 
                                                                color: 'white', borderRadius: '18px', border: 'none', 
                                                                cursor: 'pointer', 
                                                                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                                                                boxShadow: '0 8px 18px -4px rgba(0, 0, 0, 0.15)'
                                                            }}>
                                                            <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                                                            <div style={{ textAlign: 'left' }}>
                                                                <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>
                                                                    Relatório de Lançamentos
                                                                </div>
                                                                <div style={{ fontSize: '0.73rem', opacity: 0.9, marginTop: '0.1rem' }}>
                                                                    Imprimir extrato financeiro geral
                                                                </div>
                                                            </div>
                                                        </button>
                                                    </div>
                                                </>
                                            );
                                        })()}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Tab Content: UCs */}
                    {activeTab === 'ucs' && (
                        <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                                <div style={{ background: '#ffffff', padding: '1.5rem', borderRadius: '24px', border: '1px solid #e2e8f0', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                            <div style={{ padding: '0.6rem', background: (branding?.primary_color || '#3b82f6') + '10', borderRadius: '12px', color: branding?.primary_color || '#3b82f6' }}>
                                                <Link size={24} />
                                            </div>
                                            <h4 style={{ margin: 0, fontSize: '1.25rem', color: '#1e293b', fontWeight: 800 }}>Dashboard de Rateio</h4>
                                        </div>
                                        <div style={{ display: 'flex', gap: '0.75rem' }}>
                                            <button
                                                type="button"
                                                onClick={() => fileInputDemonstrativoRef.current?.click()}
                                                disabled={isExtractingDemonstrativo}
                                                style={{ 
                                                    padding: '0.6rem 1rem', background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: '10px', 
                                                    cursor: isExtractingDemonstrativo ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', fontWeight: 700, color: '#475569',
                                                    opacity: isExtractingDemonstrativo ? 0.7 : 1
                                                }}
                                            >
                                                {isExtractingDemonstrativo ? <Loader2 size={16} className="spin" /> : <UploadCloud size={16} />}
                                                {isExtractingDemonstrativo ? 'Importando...' : 'Importar Demonstrativo'}
                                            </button>
                                            <input
                                                type="file"
                                                ref={fileInputDemonstrativoRef}
                                                style={{ display: 'none' }}
                                                accept="application/pdf"
                                                onChange={handleImportDemonstrativo}
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowExpandedUCs(true)}
                                                style={{ 
                                                    padding: '0.6rem 1rem', background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', 
                                                    cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', fontWeight: 700, color: '#475569'
                                                }}
                                            >
                                                <Maximize2 size={16} /> Gestor
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleGenerateExtratoPDF}
                                                style={{ 
                                                    padding: '0.6rem 1rem', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', 
                                                    cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', fontWeight: 700, color: '#166534'
                                                }}
                                            >
                                                <FileText size={16} /> Extrato
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleCreateRateioCard}
                                                style={{ 
                                                    padding: '0.6rem 1.25rem', background: branding?.primary_color || '#3b82f6', color: 'white', border: 'none', borderRadius: '10px', 
                                                    cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', fontWeight: 700
                                                }}
                                            >
                                                <FileText size={16} /> Processar lista agora
                                            </button>
                                        </div>
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                                        {/* Card 1: Geração Comprometida */}
                                        <div style={{ gridColumn: 'span 2', background: '#f8fafc', padding: '1.25rem', borderRadius: '20px', border: '1px solid #f1f5f9' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem', fontSize: '0.85rem', fontWeight: 800 }}>
                                                <span style={{ color: '#64748b' }}>Geração Comprometida</span>
                                                {(() => {
                                                    const pct = Math.min(100, (totalFranquiaVinculada / (formData.geracao_estimada_kwh || 1)) * 100);
                                                    const style = getCommitmentStyle(pct);
                                                    return (
                                                        <span style={{ color: style.color }}>{totalFranquiaVinculada.toFixed(0)} / {formData.geracao_estimada_kwh || 0} kWh</span>
                                                    );
                                                })()}
                                            </div>
                                            <div style={{ width: '100%', height: '10px', background: '#e2e8f0', borderRadius: '10px', overflow: 'hidden', display: 'flex', marginBottom: '0.75rem' }}>
                                                {(() => {
                                                    const pct = Math.min(100, (totalFranquiaVinculada / (formData.geracao_estimada_kwh || 1)) * 100);
                                                    const style = getCommitmentStyle(pct);
                                                    return (
                                                        <div style={{ 
                                                            width: `${pct}%`, height: '100%', background: style.gradient, borderRadius: '10px', transition: 'all 0.5s ease-out'
                                                        }} />
                                                    );
                                                })()}
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <span style={{ fontSize: '0.75rem', color: '#94a3b8', fontWeight: 600 }}>
                                                    {formData.geracao_estimada_kwh > 0 ? 
                                                        `${((totalFranquiaVinculada / formData.geracao_estimada_kwh) * 100).toFixed(1)}% do potencial` : 
                                                        'Defina a geração estimada'}
                                                </span>
                                                {capacidadeUsina.autoconsumoUG > 0 && (
                                                    <span style={{ fontSize: '0.75rem', color: '#94a3b8', fontWeight: 600 }}>
                                                        inclui consumo da UG: {capacidadeUsina.autoconsumoUG.toFixed(0)} kWh
                                                    </span>
                                                )}
                                            </div>
                                            {reservaUsina && (
                                                <div style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: '#6d28d9', fontWeight: 600 }} title="Franquias de UCs que ainda vão entrar nesta usina, já contadas na geração comprometida.">
                                                    {reservaUsina}
                                                </div>
                                            )}
                                        </div>

                                        {/* Card 2: Status Detalhado das UCs */}
                                        <div style={{ background: '#f8fafc', padding: '1.25rem', borderRadius: '20px', border: '1px solid #f1f5f9', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                                                <Users size={16} color="#64748b" />
                                                <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 800, textTransform: 'uppercase' }}>Resumo de Unidades</span>
                                            </div>
                                            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#1e293b' }}>
                                                <span style={{ color: '#64748b', fontSize: '1rem', fontWeight: 600 }}>Unidades : </span> {ucStats.total}
                                            </div>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginTop: '0.75rem' }}>
                                                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#166534', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                    <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#22c55e' }}></div>
                                                    {ucStats.ativos} Ativas - {ucStats.ativosKwh.toFixed(0)} kWh
                                                </div>
                                                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#1e40af', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                    <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#3b82f6' }}></div>
                                                    {ucStats.pendentes} Ag. Conexão - {ucStats.pendentesKwh.toFixed(0)} kWh
                                                </div>
                                                <div style={{ 
                                                    marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid #e2e8f0', 
                                                    fontSize: '0.85rem', fontWeight: 800, color: branding?.primary_color || '#3b82f6',
                                                    display: 'flex', alignItems: 'center', gap: '0.4rem'
                                                }}>
                                                    <Zap size={14} /> DISPONÍVEL : {geracaoDisponivel.toFixed(0)} kWh
                                                </div>
                                            </div>
                                        </div>

                                        {/* Card 3: ocupacao mes a mes (geracao do mes x franquia ocupada no mes) */}
                                        {formData.geracao_estimada_kwh > 0 && (
                                            <div style={{ gridColumn: '1 / -1' }}>
                                                <OcupacaoMensalUsina resumo={capacidadeMensalUsina} />
                                            </div>
                                        )}
                                    </div>
                                    
                                    {/* Regra de Rateio Premium Selector */}
                                    <div style={{ 
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '1rem', 
                                        marginBottom: '2rem', 
                                        padding: '1.5rem', 
                                        background: '#f8fafc', 
                                        borderRadius: '24px', 
                                        border: '1px solid #e2e8f0',
                                        boxShadow: '0 4px 18px -4px rgba(0,0,0,0.03)'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.75rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <SlidersHorizontal size={18} color={branding?.primary_color || '#3b82f6'} />
                                                <span style={{ fontSize: '0.8rem', color: '#1e293b', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Regra de Distribuição de Rateio</span>
                                            </div>
                                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                <span style={{ fontSize: '0.72rem', color: '#0f766e', fontWeight: 700, background: '#f0fdf4', padding: '0.2rem 0.6rem', borderRadius: '20px' }}>
                                                    {formData.modalidade === 'auto_consumo_remoto' ? 'Auto Consumo Remoto' : 'Geração Compartilhada'}
                                                </span>
                                                <span style={{ fontSize: '0.72rem', color: branding?.primary_color || '#3b82f6', fontWeight: 700, background: `${branding?.primary_color || '#3b82f6'}15`, padding: '0.2rem 0.6rem', borderRadius: '20px' }}>
                                                    {formData.rateio_type === 'prioridade' ? 'Modo Prioridade' : 'Modo Porcentagem'}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Modalidade Selector */}
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '0.25rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '1.25rem' }}>
                                            {/* Auto Consumo Remoto */}
                                            <div 
                                                onClick={async () => {
                                                    if (formData.modalidade === 'auto_consumo_remoto') return;
                                                    
                                                    // Validate UCs titularity before changing
                                                    const geradoraUC = resolveGeradoraUC(selectedUCs, availableUCs, formData.unidade_geradora);
                                                    if (geradoraUC) {
                                                        const hasDifferentTitular = selectedUCs.some(uc => uc.titular_fatura_id !== geradoraUC.titular_fatura_id);
                                                        if (hasDifferentTitular) {
                                                            showAlert('Não é possível alterar para Auto Consumo Remoto pois existem UCs vinculadas com titularidade diferente da Unidade Geradora.', 'warning');
                                                            return;
                                                        }
                                                    }

                                                    const confirm = await showConfirm(
                                                        'Alterar Modalidade',
                                                        'Deseja alterar a modalidade da usina para Auto Consumo Remoto? As contas de energia deverão ser do mesmo titular.',
                                                        'Sim, Alterar',
                                                        'Cancelar'
                                                    );
                                                    if (confirm) {
                                                        setFormData({...formData, modalidade: 'auto_consumo_remoto'});
                                                    }
                                                }}
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '0.75rem',
                                                    padding: '1.25rem',
                                                    borderRadius: '16px',
                                                    border: `2px solid ${formData.modalidade === 'auto_consumo_remoto' ? (branding?.primary_color || '#3b82f6') : '#e2e8f0'}`,
                                                    background: formData.modalidade === 'auto_consumo_remoto' ? 'white' : 'transparent',
                                                    boxShadow: formData.modalidade === 'auto_consumo_remoto' ? '0 10px 15px -3px rgba(0,0,0,0.05)' : 'none',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                                                    position: 'relative',
                                                    overflow: 'hidden'
                                                }}
                                            >
                                                {formData.modalidade === 'auto_consumo_remoto' && (
                                                    <div style={{
                                                        position: 'absolute',
                                                        top: 0,
                                                        right: 0,
                                                        width: '24px',
                                                        height: '24px',
                                                        background: branding?.primary_color || '#3b82f6',
                                                        borderBottomLeftRadius: '12px',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        color: 'white'
                                                    }}>
                                                        <Check size={12} strokeWidth={3} />
                                                    </div>
                                                )}
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                    <div style={{
                                                        width: '36px',
                                                        height: '36px',
                                                        borderRadius: '10px',
                                                        background: formData.modalidade === 'auto_consumo_remoto' ? `${branding?.primary_color || '#3b82f6'}15` : '#f1f5f9',
                                                        color: formData.modalidade === 'auto_consumo_remoto' ? (branding?.primary_color || '#3b82f6') : '#64748b',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        transition: 'all 0.2s'
                                                    }}>
                                                        <User size={18} />
                                                    </div>
                                                    <div>
                                                        <h5 style={{ margin: 0, fontSize: '0.9rem', color: formData.modalidade === 'auto_consumo_remoto' ? '#0f172a' : '#475569', fontWeight: 800 }}>Auto Consumo Remoto</h5>
                                                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', fontWeight: 600 }}>Mesmo Titular</span>
                                                    </div>
                                                </div>
                                                <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748b', lineHeight: '1.4', fontWeight: 500 }}>
                                                    As contas de energia devem ser do mesmo titular
                                                </p>
                                            </div>

                                            {/* Geração Compartilhada */}
                                            <div 
                                                onClick={async () => {
                                                    if (formData.modalidade === 'geracao_compartilhada') return;
                                                    const confirm = await showConfirm(
                                                        'Alterar Modalidade',
                                                        'Deseja alterar a modalidade da usina para Geração Compartilhada? As contas de energia poderão ser de titularidade diferente.',
                                                        'Sim, Alterar',
                                                        'Cancelar'
                                                    );
                                                    if (confirm) {
                                                        setFormData({...formData, modalidade: 'geracao_compartilhada'});
                                                    }
                                                }}
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '0.75rem',
                                                    padding: '1.25rem',
                                                    borderRadius: '16px',
                                                    border: `2px solid ${formData.modalidade === 'geracao_compartilhada' ? (branding?.primary_color || '#3b82f6') : '#e2e8f0'}`,
                                                    background: formData.modalidade === 'geracao_compartilhada' ? 'white' : 'transparent',
                                                    boxShadow: formData.modalidade === 'geracao_compartilhada' ? '0 10px 15px -3px rgba(0,0,0,0.05)' : 'none',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                                                    position: 'relative',
                                                    overflow: 'hidden'
                                                }}
                                            >
                                                {formData.modalidade === 'geracao_compartilhada' && (
                                                    <div style={{
                                                        position: 'absolute',
                                                        top: 0,
                                                        right: 0,
                                                        width: '24px',
                                                        height: '24px',
                                                        background: branding?.primary_color || '#3b82f6',
                                                        borderBottomLeftRadius: '12px',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        color: 'white'
                                                    }}>
                                                        <Check size={12} strokeWidth={3} />
                                                    </div>
                                                )}
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                    <div style={{
                                                        width: '36px',
                                                        height: '36px',
                                                        borderRadius: '10px',
                                                        background: formData.modalidade === 'geracao_compartilhada' ? `${branding?.primary_color || '#3b82f6'}15` : '#f1f5f9',
                                                        color: formData.modalidade === 'geracao_compartilhada' ? (branding?.primary_color || '#3b82f6') : '#64748b',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        transition: 'all 0.2s'
                                                    }}>
                                                        <Users size={18} />
                                                    </div>
                                                    <div>
                                                        <h5 style={{ margin: 0, fontSize: '0.9rem', color: formData.modalidade === 'geracao_compartilhada' ? '#0f172a' : '#475569', fontWeight: 800 }}>Geração Compartilhada</h5>
                                                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', fontWeight: 600 }}>Múltiplos Titulares</span>
                                                    </div>
                                                </div>
                                                <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748b', lineHeight: '1.4', fontWeight: 500 }}>
                                                    As contas de energia podem ser de titularidade diferente
                                                </p>
                                            </div>
                                        </div>

                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '1rem' }}>
                                            {/* Option 1: Prioridade */}
                                            <div 
                                                onClick={async () => {
                                                    if (formData.rateio_type === 'prioridade') return;
                                                    const confirm = await showConfirm(
                                                        'Alterar Regra de Rateio',
                                                        'Deseja alterar a regra de rateio para Prioridade? Os créditos abastecerão as UCs na ordem da lista.',
                                                        'Sim, Alterar',
                                                        'Cancelar'
                                                    );
                                                    if (confirm) {
                                                        setFormData({...formData, rateio_type: 'prioridade'});
                                                    }
                                                }}
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '0.75rem',
                                                    padding: '1.25rem',
                                                    borderRadius: '16px',
                                                    border: `2px solid ${formData.rateio_type === 'prioridade' ? (branding?.primary_color || '#3b82f6') : '#e2e8f0'}`,
                                                    background: formData.rateio_type === 'prioridade' ? 'white' : 'transparent',
                                                    boxShadow: formData.rateio_type === 'prioridade' ? '0 10px 15px -3px rgba(0,0,0,0.05)' : 'none',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                                                    position: 'relative',
                                                    overflow: 'hidden'
                                                }}
                                            >
                                                {formData.rateio_type === 'prioridade' && (
                                                    <div style={{
                                                        position: 'absolute',
                                                        top: 0,
                                                        right: 0,
                                                        width: '24px',
                                                        height: '24px',
                                                        background: branding?.primary_color || '#3b82f6',
                                                        borderBottomLeftRadius: '12px',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        color: 'white'
                                                    }}>
                                                        <Check size={12} strokeWidth={3} />
                                                    </div>
                                                )}
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                    <div style={{
                                                        width: '36px',
                                                        height: '36px',
                                                        borderRadius: '10px',
                                                        background: formData.rateio_type === 'prioridade' ? `${branding?.primary_color || '#3b82f6'}15` : '#f1f5f9',
                                                        color: formData.rateio_type === 'prioridade' ? (branding?.primary_color || '#3b82f6') : '#64748b',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        transition: 'all 0.2s'
                                                    }}>
                                                        <ArrowUpDown size={18} />
                                                    </div>
                                                    <div>
                                                        <h5 style={{ margin: 0, fontSize: '0.9rem', color: formData.rateio_type === 'prioridade' ? '#0f172a' : '#475569', fontWeight: 800 }}>Prioridade</h5>
                                                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', fontWeight: 600 }}>Sequencial Ordenado</span>
                                                    </div>
                                                </div>
                                                <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748b', lineHeight: '1.4', fontWeight: 500 }}>
                                                    Os créditos abastecem as UCs na ordem da lista. A próxima UC só recebe créditos se sobrar saldo da anterior.
                                                </p>
                                            </div>

                                            {/* Option 2: Porcentagem */}
                                            <div 
                                                onClick={async () => {
                                                    if (formData.rateio_type === 'porcentagem') return;
                                                    const confirm = await showConfirm(
                                                        'Alterar Regra de Rateio',
                                                        'Deseja alterar a regra de rateio para Porcentagem? Cada UC receberá uma fatia fixa da geração.',
                                                        'Sim, Alterar',
                                                        'Cancelar'
                                                    );
                                                    if (confirm) {
                                                        setFormData({...formData, rateio_type: 'porcentagem'});
                                                    }
                                                }}
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '0.75rem',
                                                    padding: '1.25rem',
                                                    borderRadius: '16px',
                                                    border: `2px solid ${formData.rateio_type === 'porcentagem' ? (branding?.primary_color || '#3b82f6') : '#e2e8f0'}`,
                                                    background: formData.rateio_type === 'porcentagem' ? 'white' : 'transparent',
                                                    boxShadow: formData.rateio_type === 'porcentagem' ? '0 10px 15px -3px rgba(0,0,0,0.05)' : 'none',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                                                    position: 'relative',
                                                    overflow: 'hidden'
                                                }}
                                            >
                                                {formData.rateio_type === 'porcentagem' && (
                                                    <div style={{
                                                        position: 'absolute',
                                                        top: 0,
                                                        right: 0,
                                                        width: '24px',
                                                        height: '24px',
                                                        background: branding?.primary_color || '#3b82f6',
                                                        borderBottomLeftRadius: '12px',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        color: 'white'
                                                    }}>
                                                        <Check size={12} strokeWidth={3} />
                                                    </div>
                                                )}
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                    <div style={{
                                                        width: '36px',
                                                        height: '36px',
                                                        borderRadius: '10px',
                                                        background: formData.rateio_type === 'porcentagem' ? `${branding?.primary_color || '#3b82f6'}15` : '#f1f5f9',
                                                        color: formData.rateio_type === 'porcentagem' ? (branding?.primary_color || '#3b82f6') : '#64748b',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        transition: 'all 0.2s'
                                                    }}>
                                                        <Percent size={18} />
                                                    </div>
                                                    <div>
                                                        <h5 style={{ margin: 0, fontSize: '0.9rem', color: formData.rateio_type === 'porcentagem' ? '#0f172a' : '#475569', fontWeight: 800 }}>Porcentagem</h5>
                                                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', fontWeight: 600 }}>Proporcional Fixo</span>
                                                    </div>
                                                </div>
                                                <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748b', lineHeight: '1.4', fontWeight: 500 }}>
                                                    Cada UC recebe uma fatia fixa da geração (ex: 20%). Ideal para sócios ou parceiros com participações fixas definidas.
                                                </p>
                                            </div>
                                        </div>
                                    </div>

                                    {loadingUCs ? (
                                        <div style={{ textAlign: 'center', padding: '4rem' }}>
                                            <RefreshCcw className="animate-spin" size={32} color={branding?.primary_color || '#3b82f6'} />
                                            <p style={{ marginTop: '1rem', color: '#64748b', fontWeight: 600 }}>Sincronizando unidades...</p>
                                        </div>
                                    ) : (
                                        <div style={{ maxHeight: '500px', overflowY: 'auto', paddingRight: '0.75rem' }} className="custom-scrollbar">
                                            {renderUCList()}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Tab Content: Portal */}
                    {activeTab === 'portal' && (
                        <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', maxWidth: '500px', margin: '0 auto' }}>
                                {/* Portal Creds Card */}
                                <div style={{ background: '#fff7ed', padding: '2rem', borderRadius: '20px', border: '1px solid #ffedd5' }}>
                                    <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
                                        <div style={{ width: '60px', height: '60px', background: 'white', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.25rem', color: '#f97316', boxShadow: '0 4px 6px -1px rgba(249, 115, 22, 0.1)' }}>
                                            <Globe size={32} />
                                        </div>
                                        <h4 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#9a3412', margin: 0 }}>Portal da Concessionária</h4>
                                        <p style={{ fontSize: '0.9rem', color: '#c2410c', marginTop: '0.5rem' }}>Credenciais para automação e extração de dados</p>
                                    </div>

                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                                        {/* A URL do portal não é cadastrada: ela vive no driver da
                                            concessionária (scraper/drivers/), junto com os seletores
                                            que dependem dela. Aqui só entra o que varia por titular. */}
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#9a3412', marginBottom: '0.5rem' }}>CPF / CNPJ do titular</label>
                                            <input
                                                type="text"
                                                value={formData.portal_credentials?.login || ''}
                                                onChange={e => setFormData({
                                                    ...formData,
                                                    portal_credentials: { ...formData.portal_credentials, login: e.target.value }
                                                })}
                                                placeholder="000.000.000-00 ou 00.000.000/0000-00"
                                                style={{ width: '100%', padding: '0.8rem 1rem', border: '1px solid #fed7aa', borderRadius: '10px', fontSize: '1rem', outline: 'none' }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#9a3412', marginBottom: '0.5rem' }}>Senha</label>
                                            <div style={{ position: 'relative' }}>
                                                <input
                                                    type={showPassword ? "text" : "password"}
                                                    value={senhaPortal}
                                                    onChange={e => setSenhaPortal(e.target.value)}
                                                    placeholder={temSenhaGuardada ? 'Senha guardada — preencha só para trocar' : 'Senha do portal da concessionária'}
                                                    style={{ width: '100%', padding: '0.8rem 1rem', paddingRight: '3rem', border: '1px solid #fed7aa', borderRadius: '10px', fontSize: '1rem', outline: 'none' }}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setShowPassword(!showPassword)}
                                                    style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#9a3412', cursor: 'pointer', opacity: 0.6 }}
                                                >
                                                    {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Tab Content: Comunicados / Histórico */}
                    {activeTab === 'contratos' && (
                        <div className="no-print" style={{ animation: 'fadeIn 0.3s ease-out' }}>
                            {(() => {
                                // Campos de contrato digitados em texto: o campo numérico
                                // do navegador recusa a vírgula do teclado brasileiro.
                                const estiloCampoContrato = { width: '100%', padding: '0.65rem', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '0.88rem', outline: 'none', boxSizing: 'border-box' };
                                const rotuloContrato = { display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#475569', marginBottom: '0.35rem' };
                                const subBloco = { marginTop: '1.25rem', padding: '1rem 1.1rem', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#fcfdff' };
                                const tituloSubBloco = { margin: '0 0 0.35rem 0', display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.92rem', color: '#1e293b' };
                                const reais = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                                const campoContrato = (campo) => (
                                    <div key={campo.key}>
                                        <label style={rotuloContrato}>{campo.label}</label>
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            style={estiloCampoContrato}
                                            value={contractOpts[campo.key] ?? ''}
                                            onChange={e => {
                                                setContractOpts({ ...contractOpts, [campo.key]: e.target.value.replace(/[^\d.,]/g, '') });
                                                setContractDraft('');
                                            }}
                                        />
                                    </div>
                                );
                                const seletorArea = (
                                    <div>
                                        <label style={rotuloContrato}>Área arrendada desta usina</label>
                                        <select
                                            style={estiloCampoContrato}
                                            value={formData.leased_area_id || ''}
                                            onChange={e => { setFormData({ ...formData, leased_area_id: e.target.value }); setContractDraft(''); }}
                                        >
                                            <option value="">— nenhuma vinculada —</option>
                                            {areasDisponiveis.map(a => <option key={a.id} value={a.id}>{a.nome}</option>)}
                                        </select>
                                        <p style={{ margin: '0.4rem 0 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                                            Cadastre em Configurações, Áreas Arrendadas. Salve a usina para gravar o vínculo.
                                        </p>
                                    </div>
                                );
                                const avisoSemArea = (texto) => (
                                    <div style={{ marginTop: '1rem', padding: '0.85rem 1rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', fontSize: '0.83rem', color: '#92400e', display: 'flex', gap: '0.5rem' }}>
                                        <AlertCircle size={18} style={{ flexShrink: 0 }} />
                                        {texto}
                                    </div>
                                );

                                return (
                            <div style={{ background: 'white', padding: '1.5rem', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '1.5rem' }}>
                                <h4 style={{ margin: '0 0 1rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#1e293b' }}>
                                    <FileSignature size={20} color="#3b82f6" /> Contrato a gerar
                                </h4>
                                <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}>
                                    {/*
                                      Gestão de Créditos é do fornecedor, não da usina: condições
                                      e minuta próprias em ContratoGestaoUsina, fora do fluxo dos
                                      três contratos da usina.
                                    */}
                                    {[...CONTRATOS_USINA, { tipo: 'gestao', rotulo: 'Gestão de Créditos' }].map(c => (
                                        <button
                                            key={c.tipo}
                                            type="button"
                                            onClick={() => { setTipoContrato(c.tipo); setContractDraft(''); }}
                                            style={{
                                                padding: '0.6rem 1.1rem', borderRadius: '10px', cursor: 'pointer', fontSize: '0.85rem',
                                                border: tipoContrato === c.tipo ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                                                background: tipoContrato === c.tipo ? '#eff6ff' : 'white',
                                                color: tipoContrato === c.tipo ? '#1d4ed8' : '#64748b',
                                                fontWeight: tipoContrato === c.tipo ? 700 : 500
                                            }}
                                        >
                                            {c.rotulo}
                                        </button>
                                    ))}
                                </div>

                                {/* ---------- Compra e Venda ---------- */}
                                {tipoContrato === 'compra_venda' && (() => {
                                    const total = valorInvestidoNumero();
                                    const somaParcelas = parseCurrency(contractOpts.parcela1) + parseCurrency(contractOpts.parcela2) + parseCurrency(contractOpts.parcela3);
                                    // Diferença de centavo é arredondamento, não erro de digitação.
                                    const divergeParcelas = total > 0 && somaParcelas > 0 && Math.abs(somaParcelas - total) > 0.01;
                                    return (
                                <>
                                    <div style={subBloco}>
                                        <h5 style={tituloSubBloco}>
                                            <DollarSign size={17} color="#3b82f6" /> Venda ao investidor
                                        </h5>
                                        <p style={{ margin: '0 0 1rem 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                                            Usina marcada como à venda entra em "Usinas à venda" do Agente Investidor no WhatsApp, com estágio, previsão, preço (Valor total do empreendimento) e o link da página da usina. Desmarque quando for vendida.
                                        </p>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', alignItems: 'end' }}>
                                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.88rem', fontWeight: 600, color: '#475569', cursor: 'pointer', paddingBottom: '0.65rem' }}>
                                                <input
                                                    type="checkbox"
                                                    checked={!!formData.a_venda}
                                                    onChange={e => setFormData({ ...formData, a_venda: e.target.checked })}
                                                />
                                                À venda
                                            </label>
                                            <div>
                                                <label style={rotuloContrato}>Previsão de entrega</label>
                                                <input
                                                    type="date"
                                                    style={estiloCampoContrato}
                                                    value={formData.previsao_entrega || ''}
                                                    onChange={e => setFormData({ ...formData, previsao_entrega: e.target.value })}
                                                />
                                            </div>
                                            <div>
                                                <label style={rotuloContrato}>Modelo de venda</label>
                                                <select
                                                    style={estiloCampoContrato}
                                                    value={formData.modelo_venda || 'integral'}
                                                    onChange={e => setFormData({ ...formData, modelo_venda: e.target.value })}
                                                >
                                                    <option value="integral">Integral</option>
                                                    <option value="cotas">Cotas</option>
                                                </select>
                                            </div>
                                            {formData.modelo_venda === 'cotas' && (
                                                <div>
                                                    <label style={rotuloContrato}>Cotas vendidas (de 10)</label>
                                                    <input
                                                        type="number" min="0" max="10" step="1"
                                                        style={estiloCampoContrato}
                                                        value={formData.cotas_vendidas ?? 0}
                                                        onChange={e => setFormData({ ...formData, cotas_vendidas: e.target.value })}
                                                    />
                                                </div>
                                            )}
                                        </div>
                                        {formData.a_venda && !formData.short_url && (
                                            <p style={{ margin: '0.75rem 0 0 0', fontSize: '0.78rem', color: '#92400e' }}>
                                                Sem link da página da usina: o agente vai dizer que o consultor envia o material.
                                            </p>
                                        )}
                                    </div>

                                    <div style={subBloco}>
                                        <h5 style={tituloSubBloco}>Valores do contrato</h5>
                                        <div style={{ maxWidth: '360px', marginTop: '0.75rem' }}>
                                            <label style={rotuloContrato}>Valor total do empreendimento</label>
                                            {/*
                                              É o Valor Investido da usina (`valor_investido`), editado
                                              só aqui. A aba Financeiro apenas mostra: dois lugares
                                              editando o mesmo número viravam duas verdades.
                                            */}
                                            <input
                                                value={formData.valor_investido}
                                                onChange={e => { handleValorInvestidoChange(e); setContractDraft(''); }}
                                                placeholder="R$ 0,00"
                                                style={{ ...estiloCampoContrato, fontSize: '1.05rem', fontWeight: 700, color: '#0f172a', borderColor: total > 0 ? '#e2e8f0' : '#fde68a', background: total > 0 ? 'white' : '#fffbeb' }}
                                            />
                                            <p style={{ margin: '0.4rem 0 0 0', fontSize: '0.78rem', color: total > 0 ? '#94a3b8' : '#92400e' }}>
                                                {total > 0
                                                    ? 'É o Valor Investido da usina: aparece na aba Financeiro e é o preço do Agente Investidor.'
                                                    : 'Sem o valor total o contrato de compra e venda não é enviado.'}
                                            </p>
                                        </div>

                                        {divergeParcelas && (
                                            <div style={{ marginTop: '0.75rem', padding: '0.85rem 1rem', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', fontSize: '0.83rem', color: '#92400e', display: 'flex', gap: '0.5rem' }}>
                                                <AlertCircle size={18} style={{ flexShrink: 0 }} />
                                                As três parcelas somam {reais(somaParcelas)} e o valor total é {reais(total)}. O contrato sai com as duas contas.
                                            </div>
                                        )}

                                        <div style={{ marginTop: '1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem' }}>
                                            {CAMPOS_COMPRA_VENDA.map(campoContrato)}
                                        </div>
                                    </div>

                                    {!areaArrendada && avisoSemArea('Sem área vinculada (subseção Arrendamento), as cláusulas 14 e 15 do compra e venda saem com o imóvel, o proprietário e o aluguel em branco.')}
                                    {areaArrendada && (
                                        <p style={{ margin: '0.85rem 0 0 0', fontSize: '0.78rem', color: '#64748b' }}>
                                            Cláusulas 14 e 15 (imóvel e opção de compra) saem da área "{areaArrendada.nome}", definida em Arrendamento.
                                        </p>
                                    )}
                                </>
                                    );
                                })()}

                                {/* ---------- Arrendamento ---------- */}
                                {tipoContrato === 'arrendamento' && (
                                    <div style={subBloco}>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', alignItems: 'start' }}>
                                            {seletorArea}
                                            <div>
                                                {campoContrato(CAMPO_OPCAO_IMOVEL)}
                                                <p style={{ margin: '0.4rem 0 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                                                    {Number(areaArrendada?.valor_opcao_imovel) > 0
                                                        ? `Em branco ou zero, vale o da área: ${reais(areaArrendada.valor_opcao_imovel)}. `
                                                        : ''}
                                                    Também entra na cláusula 15 do compra e venda.
                                                </p>
                                            </div>
                                        </div>
                                        {!areaArrendada && avisoSemArea('Sem área vinculada, o contrato de arrendamento sai com os campos do imóvel em branco.')}
                                    </div>
                                )}

                                {/* ---------- Locação da usina ---------- */}
                                {tipoContrato === 'locacao' && (
                                    <div style={subBloco}>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', alignItems: 'start' }}>
                                            {CAMPOS_LOCACAO.map(campoContrato)}
                                        </div>
                                        <p style={{ margin: '0.6rem 0 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                                            O fornecedor desta usina é o locador; a Associação é a locatária. O prazo corre da data da conexão e o primeiro pagamento sai depois da leitura da energia injetada. Os dados do imóvel vêm da área arrendada vinculada.
                                        </p>
                                    </div>
                                )}

                                {/* ---------- O&M ---------- */}
                                {tipoContrato === 'om' && (() => {
                                    const contratada = (formData.servicos_contratados || []).includes('Manutenção');
                                    const valorManutencao = Number(formData.service_values?.['Manutenção']) || 0;
                                    const modulos = Number(formData.qtd_modulos) || 0;
                                    const inversoresDigitados = paraNumero(contractOpts.qtdInversores);
                                    const qtdInv = Number.isFinite(inversoresDigitados) && inversoresDigitados > 0 ? inversoresDigitados : 1;
                                    const mensalContrato = modulos * (Number(servicoOM?.valorModulo) || 0) + qtdInv * (Number(servicoOM?.valorInversor) || 0);
                                    const diverge = contratada && valorManutencao > 0 && mensalContrato > 0 && Math.abs(valorManutencao - mensalContrato) > 0.01;
                                    return (
                                    <div style={subBloco}>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', alignItems: 'end' }}>
                                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.88rem', fontWeight: 600, color: '#475569', cursor: 'pointer', paddingBottom: '0.65rem' }}>
                                                <input type="checkbox" checked={contratada} onChange={() => handleServiceChange('Manutenção')} />
                                                Manutenção contratada
                                            </label>
                                            <div>
                                                <label style={rotuloContrato}>Valor da manutenção (R$/mês)</label>
                                                <input
                                                    placeholder="0,00"
                                                    disabled={!contratada}
                                                    value={formatCurrency(formData.service_values?.['Manutenção']).replace('R$', '').trim()}
                                                    onChange={e => handleServiceValueChange('Manutenção', e.target.value)}
                                                    style={{ ...estiloCampoContrato, background: contratada ? 'white' : '#f8fafc' }}
                                                />
                                            </div>
                                            {CAMPOS_OM.map(campoContrato)}
                                        </div>
                                        <p style={{ margin: '0.6rem 0 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
                                            O valor da manutenção é o lançado no fechamento mensal da usina. A aba Técnico e os Serviços Contratados do Financeiro só mostram.
                                        </p>
                                        <div style={{ marginTop: '1rem', padding: '0.85rem 1rem', background: diverge ? '#fffbeb' : '#f0f9ff', border: `1px solid ${diverge ? '#fde68a' : '#bae6fd'}`, borderRadius: '10px', fontSize: '0.83rem', color: diverge ? '#92400e' : '#0369a1', display: 'flex', gap: '0.5rem' }}>
                                            <AlertCircle size={18} style={{ flexShrink: 0 }} />
                                            <span>
                                                O contrato de O&amp;M calcula o valor pela tabela de Configurações, Serviços
                                                {servicoOM ? ` (${reais(servicoOM.valorModulo)} por módulo, ${reais(servicoOM.valorInversor)} por inversor): ${modulos} módulos e ${qtdInv} inversor(es) dão ${reais(mensalContrato)}/mês.` : '.'}
                                                {diverge && ` A manutenção lançada na usina é ${reais(valorManutencao)}/mês: confira antes de enviar.`}
                                            </span>
                                        </div>
                                    </div>
                                    );
                                })()}

                                {/* ---------- Gestão de Créditos ---------- */}
                                {tipoContrato === 'gestao' && (
                                    <p style={{ margin: '1rem 0 0 0', fontSize: '0.8rem', color: '#64748b' }}>
                                        O contrato de gestão é do fornecedor: condições comerciais, prazo de fidelidade e setup ficam no cadastro dele e valem para todas as usinas do mesmo fornecedor.
                                    </p>
                                )}
                            </div>
                                );
                            })()}

                            {!usina ? (
                                <div style={{ background: 'white', padding: '1.5rem', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '1.5rem' }}>Salve a usina para gerar a minuta e enviar contratos.</div>
                            ) : (
                                <>

                                    {tipoContrato === 'gestao' ? (
                                        <ContratoGestaoUsina
                                            usina={usina}
                                            supplierId={formData.supplier_id}
                                            registrarHistorico={addHistory}
                                            planoUsina={planoUsinaSel}
                                            rascunho={rascunhoGestao}
                                            onRascunho={setRascunhoGestao}
                                        />
                                    ) : (
                                    <>

                                    <div style={{ background: 'white', padding: '1.5rem', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '1.5rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                                            <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#1e293b', flexWrap: 'wrap' }}>
                                                Minuta
                                                {minutaEditada && (
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.6rem', borderRadius: '999px', background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: '0.72rem', fontWeight: 700 }}>
                                                        <AlertCircle size={13} /> editada à mão, não acompanha os campos
                                                    </span>
                                                )}
                                            </h4>
                                            <div style={{ display: 'flex', gap: '0.6rem' }}>
                                                {minutaEditada && (
                                                    <button type="button" onClick={descartarEdicoesMinuta} style={{ padding: '0.6rem 1rem', background: 'white', color: '#92400e', border: '1px solid #fde68a', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', fontSize: '0.85rem' }}>
                                                        Descartar edições
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    disabled={gerandoMinuta || enviandoContrato}
                                                    onClick={gerarMinutaUsina}
                                                    title="Salva a minuta como ela está na tela e baixa o PDF para análise"
                                                    style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', padding: '0.6rem 1rem', background: 'white', color: '#3b82f6', border: '1px solid #bfdbfe', borderRadius: '10px', fontWeight: 600, cursor: gerandoMinuta || enviandoContrato ? 'not-allowed' : 'pointer', fontSize: '0.85rem', opacity: gerandoMinuta || enviandoContrato ? 0.6 : 1 }}
                                                >
                                                    {gerandoMinuta ? <><Loader2 size={15} className="spin-animation" /> Gerando...</> : <><RefreshCcw size={15} /> Gerar minuta (salva e baixa PDF)</>}
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={enviandoContrato || gerandoMinuta}
                                                    onClick={enviarContratoUsina}
                                                    style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1.2rem', background: enviandoContrato ? '#94a3b8' : '#3b82f6', color: 'white', border: 'none', borderRadius: '10px', fontWeight: 700, cursor: enviandoContrato ? 'not-allowed' : 'pointer', fontSize: '0.85rem' }}
                                                >
                                                    {enviandoContrato ? <><Loader2 size={16} className="spin-animation" /> Enviando...</> : <><Send size={16} /> Gerar e enviar</>}
                                                </button>
                                            </div>
                                        </div>

                                        <textarea
                                            value={textoContratoAtual()}
                                            onChange={e => setContractDraft(e.target.value)}
                                            spellCheck={false}
                                            style={{ width: '100%', minHeight: '320px', padding: '1rem', border: '1px solid #e2e8f0', borderRadius: '12px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.76rem', lineHeight: 1.6, outline: 'none', resize: 'vertical' }}
                                        />
                                    </div>

                                    <div style={{ background: 'white', padding: '1.5rem', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginBottom: '1.5rem' }}>
                                        <h4 style={{ margin: '0 0 1rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#1e293b' }}>
                                            <History size={20} color="#3b82f6" /> Contratos desta usina
                                        </h4>
                                        {carregandoAssinaturas ? (
                                            <p style={{ color: '#94a3b8', fontSize: '0.9rem' }}>Carregando...</p>
                                        ) : assinaturas.length === 0 ? (
                                            <p style={{ color: '#94a3b8', fontSize: '0.9rem' }}>Nenhum contrato enviado para assinatura.</p>
                                        ) : (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                                {assinaturas.map(sig => {
                                                    const cor = sig.status === 'signed' ? '#16a34a' : (sig.status === 'rejected' || sig.status === 'canceled') ? '#dc2626' : '#d97706';
                                                    const rotuloTipo = (CONTRATOS_USINA.find(c => c.tipo === sig.document_type) || {}).rotulo || sig.document_type || 'Contrato';
                                                    return (
                                                        <div key={sig.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', padding: '0.9rem 1rem', border: '1px solid #f1f5f9', borderRadius: '12px', flexWrap: 'wrap' }}>
                                                            <div style={{ minWidth: 0 }}>
                                                                <div style={{ fontWeight: 600, fontSize: '0.88rem', color: '#1e293b' }}>{rotuloTipo}</div>
                                                                <div style={{ fontSize: '0.78rem', color: cor, fontWeight: 600 }}>
                                                                    {sig.status === 'signed' ? 'Assinado' : sig.status === 'pending' ? 'Aguardando assinatura' : sig.status === 'rejected' ? 'Recusado' : 'Cancelado'}
                                                                    {' - '}{new Date(sig.created_at).toLocaleDateString('pt-BR')}
                                                                </div>
                                                            </div>
                                                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                                <a href={sig.short_url || sig.autentique_url} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.8rem', border: '1px solid #e2e8f0', borderRadius: '10px', color: '#3b82f6', textDecoration: 'none', fontSize: '0.8rem', fontWeight: 600 }}>
                                                                    <ExternalLink size={14} /> Abrir
                                                                </a>
                                                                {sig.status === 'pending' && (
                                                                    <button type="button" disabled={cancelandoAssinatura === sig.id} onClick={() => cancelarContratoUsina(sig)} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 0.8rem', border: '1px solid #fecaca', borderRadius: '10px', background: '#fef2f2', color: '#b91c1c', cursor: cancelandoAssinatura === sig.id ? 'not-allowed' : 'pointer', fontSize: '0.8rem', fontWeight: 600 }}>
                                                                        {cancelandoAssinatura === sig.id ? <><Loader2 size={14} className="spin-animation" /> Cancelando...</> : <><Ban size={14} /> Cancelar</>}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                    </>
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    {activeTab === 'comunicacao' && (
                        <div style={{ animation: 'fadeIn 0.3s ease-out' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem', maxWidth: '1100px', margin: '0 auto' }}>
                                {usina?.id && <InformeRepasseUsina usinaId={usina.id} />}

                                {/* Send New Communication Section */}
                                <div style={{ 
                                    background: 'white', 
                                    padding: '2rem', 
                                    borderRadius: '16px', 
                                    border: '1px solid #e2e8f0',
                                    boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)'
                                }}>
                                    <h4 style={{ margin: '0 0 1.25rem 0', display: 'flex', alignItems: 'center', gap: '0.75rem', color: '#1e293b', fontSize: '1.1rem' }}>
                                        <MessageSquare size={20} color="#25D366" />
                                        Enviar Novo Comunicado (WhatsApp)
                                    </h4>

                                    <textarea
                                        value={manualMessage}
                                        onChange={(e) => setManualMessage(e.target.value)}
                                        placeholder="Digite a mensagem para o proprietário da usina..."
                                        style={{
                                            width: '100%',
                                            height: '140px',
                                            padding: '1rem',
                                            border: '1px solid #cbd5e1',
                                            borderRadius: '12px',
                                            fontSize: '0.95rem',
                                            outline: 'none',
                                            resize: 'vertical',
                                            marginBottom: '1.25rem',
                                            fontFamily: 'inherit',
                                            transition: 'border-color 0.2s'
                                        }}
                                        onFocus={(e) => e.target.style.borderColor = '#25D366'}
                                        onBlur={(e) => e.target.style.borderColor = '#cbd5e1'}
                                    />

                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                                            <label style={{ 
                                                display: 'flex', alignItems: 'center', gap: '0.5rem', 
                                                padding: '0.6rem 1.25rem', background: '#f1f5f9', 
                                                borderRadius: '8px', cursor: 'pointer', fontSize: '0.85rem',
                                                color: '#475569', fontWeight: 600, border: '1px solid #e2e8f0',
                                                transition: 'all 0.2s'
                                            }}>
                                                <Paperclip size={18} />
                                                {manualFile ? 'Alterar Arquivo' : 'Anexar Documento'}
                                                <input 
                                                    type="file" 
                                                    style={{ display: 'none' }} 
                                                    onChange={(e) => setManualFile(e.target.files[0])}
                                                />
                                            </label>
                                            {manualFile && (
                                                <div style={{ 
                                                    display: 'flex', alignItems: 'center', gap: '0.5rem',
                                                    fontSize: '0.85rem', color: '#0369a1', background: '#f0f9ff',
                                                    padding: '0.4rem 0.75rem', borderRadius: '6px', border: '1px solid #bae6fd'
                                                }}>
                                                    <span style={{ fontWeight: 600, maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {manualFile.name}
                                                    </span>
                                                    <span style={{ opacity: 0.7 }}>({(manualFile.size / 1024).toFixed(0)} KB)</span>
                                                    <button 
                                                        type="button"
                                                        onClick={() => setManualFile(null)}
                                                        style={{ border: 'none', background: 'none', color: '#ef4444', cursor: 'pointer', display: 'flex', padding: '2px' }}
                                                    >
                                                        <Trash2 size={16} />
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={handleSendManualWhatsApp}
                                            disabled={isSendingManualWA || (!manualMessage.trim() && !manualFile)}
                                            style={{
                                                display: 'flex', alignItems: 'center', gap: '0.75rem',
                                                background: '#25D366', color: 'white', border: 'none',
                                                padding: '0.75rem 2rem', borderRadius: '10px',
                                                fontWeight: 800, cursor: (isSendingManualWA || (!manualMessage.trim() && !manualFile)) ? 'not-allowed' : 'pointer',
                                                opacity: (isSendingManualWA || (!manualMessage.trim() && !manualFile)) ? 0.7 : 1,
                                                boxShadow: '0 4px 12px rgba(37, 211, 102, 0.3)',
                                                transition: 'all 0.2s',
                                                fontSize: '1rem'
                                            }}
                                        >
                                            {isSendingManualWA ? <Loader2 size={20} className="spin-animation" /> : <Send size={20} />}
                                            {isSendingManualWA ? 'Enviando...' : 'Enviar Mensagem'}
                                        </button>
                                    </div>
                                    
                                    <div style={{ marginTop: '1rem', padding: '0.75rem', background: '#f8fafc', borderRadius: '8px', border: '1px solid #f1f5f9' }}>
                                        <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <Info size={14} />
                                            Esta mensagem será enviada para o telefone cadastrado no proprietário da usina.
                                        </p>
                                    </div>
                                </div>

                                {/* History Section */}
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem', paddingLeft: '0.5rem' }}>
                                        <History size={20} color="#64748b" />
                                        <h4 style={{ margin: 0, fontSize: '0.95rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700 }}>
                                            Histórico de Comunicados e Eventos
                                        </h4>
                                    </div>
                                    <HistoryTimeline 
                                        entityType="usina"
                                        entityId={usina?.id}
                                        entityName={formData.name || usina?.name}
                                        isInline={true}
                                        refreshTrigger={historyRefreshKey}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Footer Actions */}
                    <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginTop: '3rem',
                        paddingTop: '2rem',
                        borderTop: '1px solid #e2e8f0'
                    }}>
                        <div>
                            {usina && onDelete && (
                                <button type="button" onClick={handleDelete} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.8rem 1.5rem', background: '#fff1f1', color: '#e11d48', borderRadius: '10px', border: '1px solid #ffe4e6', fontWeight: 700, cursor: 'pointer', transition: '0.2s' }}>
                                    <Trash2 size={18} /> Excluir Usina
                                </button>
                            )}
                        </div>
                        <div style={{ display: 'flex', gap: '1rem' }}>
                            <button type="button" onClick={onClose} style={{ padding: '0.8rem 2rem', background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', cursor: 'pointer', color: '#64748b', fontWeight: 600 }}>
                                Cancelar
                            </button>
                            <button type="submit" disabled={loading} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.8rem 2.5rem', background: '#2563eb', color: 'white', borderRadius: '10px', border: 'none', cursor: 'pointer', fontWeight: 800, boxShadow: '0 4px 14px 0 rgba(37, 99, 235, 0.39)', transition: '0.2s' }}>
                                {loading ? 'Salvando...' : <><Save size={20} /> Salvar Usina</>}
                            </button>
                        </div>
                    </div>
                </form>
            </div>

            {/* UC Detail Preview Modal */}
            {showPreviewModal && previewUC && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(8px)',
                    display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1200,
                    animation: 'fadeIn 0.2s ease-out'
                }}>
                    <div style={{
                        background: 'white', borderRadius: '16px', width: '95%', maxWidth: '600px',
                        padding: '2rem', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)',
                        position: 'relative', maxHeight: '90vh', overflowY: 'auto'
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', borderBottom: '1px solid #f1f5f9', paddingBottom: '1rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                                <div style={{ padding: '0.6rem', background: (branding?.primary_color || '#3b82f6') + '10', color: branding?.primary_color || '#3b82f6', borderRadius: '10px' }}>
                                    <Zap size={24} />
                                </div>
                                <div>
                                    <h4 style={{ fontSize: '1.2rem', fontWeight: 700, color: '#1e293b', margin: 0 }}>Detalhes da UC</h4>
                                    <p style={{ fontSize: '0.85rem', color: '#64748b', margin: 0 }}>
                                        Visualização básica - <strong>{subscribers.find(s => s.id === previewUC.subscriber_id)?.name || 'N/A'}</strong>
                                    </p>
                                </div>
                            </div>
                            <button onClick={() => setShowPreviewModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}>
                                <X size={24} />
                            </button>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Número da UC</label>
                                <div style={{ fontSize: '1rem', fontWeight: 600, color: '#1e293b' }}>{previewUC.numero_uc}</div>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Status</label>
                                {(() => {
                                    const map = {
                                        'ativo': { color: '#059669', bg: '#ecfdf5', label: 'Ativo' },
                                        'desconectado': { color: '#e11d48', bg: '#fff1f2', label: 'Desconectado' },
                                        'em_ativacao': { color: '#2563eb', bg: '#eff6ff', label: 'Aguardando Conexão' },
                                        'vinculado': { color: '#4f46e5', bg: '#e0e7ff', label: 'Vinculado a Usina' },
                                        'ativacao': { color: '#2563eb', bg: '#eff6ff', label: 'Ativação' },
                                        'em_atraso': { color: '#d97706', bg: '#fffbeb', label: 'Em Atraso' },
                                        'cancelado': { color: '#475569', bg: '#f1f5f9', label: 'Cancelado' },
                                        'cancelado_inadimplente': { color: '#475569', bg: '#f1f5f9', label: 'Cancelado Inad.' },
                                        'aguardando_conexao': { color: branding?.primary_color || '#3b82f6', bg: (branding?.primary_color || '#3b82f6') + '10', label: 'Lista de Rateio' },
                                        'sem_geracao': { color: '#64748b', bg: '#f8fafc', label: 'Sem Geração' },
                                        'em_transf_titularidade': { color: '#0ea5e9', bg: '#f0f9ff', label: 'Transf. Titularidade' },
                                    };
                                    const s = map[previewUC.status] || { color: '#64748b', bg: '#f8fafc', label: previewUC.status?.replace(/_/g, ' ').toUpperCase() || 'N/A' };
                                    return (
                                        <span style={{ fontSize: '0.85rem', padding: '0.2rem 0.6rem', borderRadius: '20px', background: s.bg, color: s.color, fontWeight: 700 }}>
                                            {s.label.toUpperCase()}
                                        </span>
                                    );
                                })()}
                            </div>
                            <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: '3fr 1fr', gap: '1rem' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Identificação da Fatura</label>
                                    <div style={{ fontSize: '1rem', color: '#1e293b' }}>{previewUC.titular_conta}</div>
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Vencimento</label>
                                    <div style={{ fontSize: '1rem', color: '#1e293b', fontWeight: 600 }}>Dia {previewUC.dia_vencimento || 'N/A'}</div>
                                </div>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Titular da Fatura</label>
                                <div style={{ fontSize: '0.9rem', color: '#475569' }}>
                                    {subscribers.find(s => s.id === previewUC.titular_fatura_id)?.name || 'N/A'}
                                </div>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>CPF/CNPJ do Titular</label>
                                <div style={{ fontSize: '0.9rem', color: '#475569' }}>{previewUC.cpf_cnpj_fatura || 'N/A'}</div>
                            </div>
                            <div style={{ height: '1px', background: '#f1f5f9', gridColumn: '1 / -1' }}></div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Tipo de Unidade</label>
                                <div style={{ fontSize: '0.9rem', color: '#475569', textTransform: 'capitalize' }}>{previewUC.tipo_unidade || 'Beneficiária'}</div>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Concessionária</label>
                                <div style={{ fontSize: '0.9rem', color: '#475569' }}>{previewUC.concessionaria}</div>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Franquia (kWh)</label>
                                <div style={{ fontSize: '1rem', fontWeight: 700, color: '#059669' }}>{previewUC.franquia} kWh</div>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Dia de Leitura</label>
                                <div style={{ fontSize: '0.9rem', color: '#475569' }}>{previewUC.dia_leitura || 'N/A'}</div>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Saldo Remanescente</label>
                                <div style={{ fontSize: '1rem', fontWeight: 'bold', color: previewUC.saldo_remanescente ? '#dc2626' : '#475569' }}>
                                    {previewUC.saldo_remanescente ? 'Sim' : 'Não'}
                                </div>
                            </div>
                        </div>

                        <div style={{ marginTop: '2rem', display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
                            <button
                                onClick={() => {
                                    setUcForInvoices(previewUC);
                                    setShowInvoicesModal(true);
                                }}
                                style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.7rem 1.5rem', background: (branding?.primary_color || '#3b82f6') + '10', color: branding?.primary_color || '#3b82f6', border: `1px solid ${branding?.primary_color || '#3b82f6'}`, borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}
                            >
                                <FileText size={18} /> Ver Faturas
                            </button>
                            <button
                                onClick={() => setShowPreviewModal(false)}
                                style={{ padding: '0.7rem 2rem', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}
                            >
                                Fechar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Expanded UC List Modal */}
            {showExpandedUCs && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    backgroundColor: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(8px)',
                    display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1200,
                    padding: '2rem'
                }}>
                    <div style={{
                        background: '#f8fafc', borderRadius: '16px', width: '95%', maxWidth: '1000px',
                        height: '90vh', display: 'flex', flexDirection: 'column',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                        overflow: 'hidden', animation: 'fadeIn 0.2s ease-out'
                    }}>
                        <div style={{ padding: '1.5rem', borderBottom: '1px solid #e2e8f0', background: 'white', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                                <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', margin: 0 }}>Gerenciamento de Unidades Consumidoras</h3>
                                <p style={{ fontSize: '0.85rem', color: '#64748b', marginTop: '0.25rem' }}>Ordene e gerencie as UCs vinculadas à usina</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowExpandedUCs(false)}
                                style={{ background: '#f1f5f9', border: 'none', borderRadius: '8px', padding: '0.5rem', color: '#64748b', cursor: 'pointer', transition: '0.2s' }}
                            >
                                <X size={24} />
                            </button>
                        </div>

                        <div style={{ padding: '1.5rem', background: '#fdfcfe', borderBottom: '1px solid #ede9fe', display: 'flex', gap: '2rem', alignItems: 'center' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                <label style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Tipo de Rateio</label>
                                <div style={{ display: 'flex', background: '#f1f5f9', padding: '0.2rem', borderRadius: '8px' }}>
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            const confirm = await showConfirm(
                                                'Alterar Rateio?',
                                                'Deseja alterar o tipo de rateio para Prioridade? A ordem das UCs será preservada.'
                                            );
                                            if (confirm) setFormData({ ...formData, rateio_type: 'prioridade' });
                                        }}
                                        style={{
                                            padding: '0.4rem 1rem', border: 'none', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600,
                                            background: formData.rateio_type === 'prioridade' ? 'white' : 'transparent',
                                            color: formData.rateio_type === 'prioridade' ? (branding?.primary_color || '#3b82f6') : '#64748b',
                                            boxShadow: formData.rateio_type === 'prioridade' ? '0 1px 2px rgba(0,0,0,0.05)' : 'none',
                                            cursor: 'pointer'
                                        }}
                                    >Prioridade</button>
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            const confirm = await showConfirm(
                                                'Alterar Rateio?',
                                                'Deseja alterar o tipo de rateio para Porcentagem?'
                                            );
                                            if (confirm) setFormData({ ...formData, rateio_type: 'porcentagem' });
                                        }}
                                        style={{
                                            padding: '0.4rem 1rem', border: 'none', borderRadius: '6px', fontSize: '0.85rem', fontWeight: 600,
                                            background: formData.rateio_type === 'porcentagem' ? 'white' : 'transparent',
                                            color: formData.rateio_type === 'porcentagem' ? (branding?.primary_color || '#3b82f6') : '#64748b',
                                            boxShadow: formData.rateio_type === 'porcentagem' ? '0 1px 2px rgba(0,0,0,0.05)' : 'none',
                                            cursor: 'pointer'
                                        }}
                                    >Porcentagem</button>
                                </div>
                            </div>

                            <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-end', gap: '1.5rem' }}>
                                <div style={{ textAlign: 'right' }}>
                                    <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Comprometido</div>
                                    <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#5b21b6' }}>{totalFranquiaVinculada.toFixed(0)} kWh</div>
                                </div>
                                <div style={{ textAlign: 'right' }}>
                                    <div style={{ fontSize: '0.7rem', color: '#059669', textTransform: 'uppercase', fontWeight: 700 }}>Disponível</div>
                                    <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#10b981' }}>{geracaoDisponivel.toFixed(0)} kWh</div>
                                </div>
                                <div style={{ textAlign: 'right' }}>
                                    <div style={{ fontSize: '0.7rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 700 }}>Total de UCs</div>
                                    <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#059669' }}>
                                        {selectedUCs.filter(u => u.status === 'ativo').length} / {selectedUCs.length}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem', background: '#f8fafc' }}>
                            {renderUCList()}
                        </div>

                        <div style={{ padding: '1.5rem', background: 'white', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                onClick={() => setShowExpandedUCs(false)}
                                style={{ padding: '0.8rem 2.5rem', background: 'var(--color-blue)', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(37, 99, 235, 0.2)' }}
                            >
                                Concluir Gerenciamento
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showInvoicesModal && ucForInvoices && (
                <UCInvoicesModal 
                    uc={ucForInvoices} 
                    onClose={() => setShowInvoicesModal(false)} 
                />
            )}

            {editingUC && (
                <ConsumerUnitModal
                    consumerUnit={editingUC}
                    onClose={() => setEditingUC(null)}
                    // Usina nova ainda nao tem id: so a lista de livres e recarregada.
                    // Sem essa guarda, excluir a UC apagava no banco e depois quebrava
                    // em "usina is null", exibindo "Erro ao excluir" sobre uma exclusao feita.
                    onSave={() => {
                        if (usina?.id) fetchLinkedUCs(usina.id);
                        fetchAvailableUCs();
                        setEditingUC(null);
                    }}
                    onDelete={(ucId) => {
                        const excluida = editingUC;
                        setSelectedUCs(prev => prev.filter(u => u.id !== ucId));
                        if (excluida && normUG(formData.unidade_geradora) === normUG(excluida.numero_uc)) {
                            setFormData(prev => ({ ...prev, unidade_geradora: '', cnpj_cpf: '' }));
                        }
                        if (usina?.id) fetchLinkedUCs(usina.id);
                        fetchAvailableUCs();
                        setEditingUC(null);
                    }}
                />
            )}

            {novoFornecedor && (
                <SupplierModal
                    supplier={novoFornecedor}
                    onClose={() => setNovoFornecedor(null)}
                    onSave={(criado) => {
                        fetchSuppliers();
                        // Já vincula o fornecedor recém-criado à usina.
                        if (criado?.id) {
                            setFormData(prev => ({ ...prev, supplier_id: criado.id }));
                            setSupplierSearchTerm('');
                        }
                        setNovoFornecedor(null);
                    }}
                    onDelete={() => setNovoFornecedor(null)}
                />
            )}
            {activeSupplierForModal && (
                <SupplierModal
                    supplier={activeSupplierForModal}
                    onClose={() => setActiveSupplierForModal(null)}
                    onSave={(updatedSupplier) => {
                        fetchSuppliers();
                        setActiveSupplierForModal(null);
                    }}
                    onDelete={(deletedId) => {
                        fetchSuppliers();
                        setFormData(prev => ({ ...prev, supplier_id: '' }));
                        setActiveSupplierForModal(null);
                    }}
                />
            )}
            {(enviandoContrato || gerandoMinuta) && usina && (
                <ContratoUsina
                    texto={textoContratoAtual()}
                    titulo={contratoAtual.titulo}
                    branding={branding}
                />
            )}

        </div>
    );
}
