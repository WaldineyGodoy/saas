import React, { useState, useEffect, useRef } from 'react';
import { deriveReadingStatus } from '../lib/readingStatus';
import { X, FileText, CreditCard, ExternalLink, Info, CheckCircle2, AlertCircle, Pencil, Trash2, Save, RotateCcw, Clock, Loader2, Search, Link as LinkIcon, QrCode } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { naoCompensado } from '../lib/geracaoPropria';
import { valorDoCodigoDeBarras } from '../lib/codigoBarras';
import { pagarContaPorPix } from '../lib/pixConcessionaria';
import { getSecurePdfUrl } from '../lib/pdfHelper';
import { createAsaasCharge, cancelAsaasCharge, mergePdf, sendCombinedNotification } from '../lib/api';
import HistoryTimeline, { CollapsibleSection } from './HistoryTimeline';
import html2canvas from 'html2canvas';
import ProtocolModal from './ProtocolModal';
import AcionarDistribuidoraModal from './AcionarDistribuidoraModal';
import { jsPDF } from 'jspdf';
import './InvoicesModal.css';

import { useBranding } from '../contexts/BrandingContext';
import { useUI } from '../contexts/UIContext';
import { useAuth } from '../contexts/AuthContext';
import { ehPapelInterno } from '../lib/papeis';
import { ENERGY_PAID_DIVERGENT, pagamentoEmAndamento, PROCESSANDO_PAGTO_ESTILO as PROCESSANDO_SELO } from '../lib/energyBillStatus';

const energyStatusColors = { 
    'a_vencer': { color: '#2563eb', bg: '#eff6ff', label: 'A Vencer' }, 
    'inconsistente': { color: '#ea580c', bg: '#ffedd5', label: 'Inconsistente' },
    'contestada': { color: '#7c3aed', bg: '#f3e8ff', label: 'Contestada' },
    'inconsistente_pago': { color: ENERGY_PAID_DIVERGENT.inconsistente_pago.color, bg: ENERGY_PAID_DIVERGENT.inconsistente_pago.bg, label: 'Inconsistente Pago' },
    'contestada_pago': { color: ENERGY_PAID_DIVERGENT.contestada_pago.color, bg: ENERGY_PAID_DIVERGENT.contestada_pago.bg, label: 'Contestado Pago' },
    'parcelada': { color: '#ca8a04', bg: '#fef9c3', label: 'Parcelada' }, 
    'atrasada': { color: '#dc2626', bg: '#fee2e2', label: 'Atrasada' },
    'pago': { color: '#166534', bg: '#dcfce7', label: 'Paga' }
};

const getEnergyStatus = (inv) => {
    if (!inv) return 'a_vencer';
    const ebStatus = inv.energy_bill_status || 'pendente';
    const today = new Date();
    today.setHours(0,0,0,0);
    const dueDateStr = inv.vencimento_concessionaria || inv.vencimento;
    const dueDate = dueDateStr ? new Date(dueDateStr + 'T12:00:00') : null;
    const isPastDue = dueDate && dueDate < today;

    // 'atrasado' e valor de `invoices.status` que vazou para `energy_bill_status`;
    // sem ele nesta lista a conta vencida era rotulada como pendente.
    if (['pendente', 'a_vencer', 'atrasada', 'atrasado'].includes(ebStatus)) {
        return isPastDue ? 'atrasada' : 'a_vencer';
    }
    return ebStatus;
};

/**
 * Decompoe a fatura a partir do que esta gravado.
 *
 * CUIDADO com consumo_reais: ele JA E LIQUIDO de desconto. A fn_calcular_fatura
 * grava "energia compensada COM desconto + tarifa minima". Tres pontos desta
 * tela tratavam esse numero como bruto e aplicavam os 20% de novo -- a UC
 * 7030004129 aparecia com "Consumo total R$ 757,05" menos "R$ 151,41",
 * fechando R$ 724,62, que nao era nem o cobrado nem o devido.
 *
 * O desconto verdadeiro esta em economia_reais, gravado pela mesma funcao que
 * calculou o valor. Derivar dele, em vez de recalcular, mantem a tela e o
 * boleto contando a mesma historia.
 */
const decomporFatura = (dados, descontoPadrao = 0) => {
    const num = (v) => Number(v) || 0;

    const consumoKwh = num(dados.consumo_kwh);
    const compensadoKwh = num(dados.consumo_compensado);
    // Geração própria do assinante: nem cobrada, nem "não compensada".
    const proprioKwh = num(dados.compensado_proprio_kwh);
    const naoCompensadoKwh = Math.max(0, consumoKwh - compensadoKwh - proprioKwh);

    const consumoReais = num(dados.consumo_reais);
    const ip = num(dados.iluminacao_publica);
    const parcelamento = num(dados.parcelamento);
    const valorConcessionaria = num(dados.valor_concessionaria);

    let tarifaMinima = num(dados.tarifa_minima);
    let outros = num(dados.outros_lancamentos);

    // Compatibilidade com faturas antigas que nao separavam os encargos.
    const sobra = valorConcessionaria - consumoReais - ip - parcelamento;
    if (sobra > 0 && tarifaMinima === 0 && outros === 0) outros = sobra;

    const desconto = num(dados.economia_reais);
    const compensadaComDesconto = Math.max(0, consumoReais - tarifaMinima);
    const compensadaBruta = compensadaComDesconto + desconto;

    // A parcela fica na conta (e na `sobra` acima), mas so vai ao boleto
    // quando repassada -- mesma regra da fn_calcular_fatura (20261103d).
    const parcelamentoBoleto = dados.parcelamento_repassado === false ? 0 : parcelamento;
    const total = compensadaBruta - desconto + tarifaMinima + ip + outros + parcelamentoBoleto;

    // Confere a composicao -- mas so onde existe invariante.
    //
    // SEM compensacao o assinante paga a conta da concessionaria (repasse):
    // ai a soma das linhas TEM que dar `valor_concessionaria`. Foi assim que a
    // UC 7030765391 (08/2026) se denunciou: `consumo_reais` nulo fez a tabela
    // exibir R$ 73,44 -- so iluminacao publica e encargos -- para uma conta de
    // R$ 509,06, com os R$ 435,62 da energia sumindo sem aviso. Na UC vizinha
    // 7030765324 o erro era o oposto: R$ 6.021,32 numa conta de R$ 1.954,82.
    //
    // COM compensacao nao ha invariante nenhum: o assinante paga a energia
    // compensada com desconto, e a conta da concessionaria fica so com Fio B,
    // iluminacao e encargos. Divergir e o normal -- em 01/09/2026 eram 51 das
    // 75 faturas com conta. Alertar nelas seria pintar de vermelho a base
    // inteira e ensinar todo mundo a ignorar o alerta.
    // So vale como defeito se existe conta. Registro vazio -- conta que a
    // concessionaria nunca postou -- tambem tem `consumo_reais` nulo, e ali
    // "nao calculada" e o estado correto, nao um alerta. Sao 8 na base.
    const naoApurada = (dados.consumo_reais === null || dados.consumo_reais === undefined)
        && valorConcessionaria > 0;
    const semCompensacaoNaConta = compensadoKwh === 0 && valorConcessionaria > 0;
    const diferenca = semCompensacaoNaConta ? valorConcessionaria - total : 0;

    return {
        consumoKwh, compensadoKwh, naoCompensadoKwh,
        compensadaBruta, desconto, compensadaComDesconto,
        tarifaMinima, ip, outros, parcelamento,
        total,
        valorConcessionaria,
        naoApurada,
        diferenca,
        confere: !naoApurada && (!semCompensacaoNaConta || Math.abs(diferenca) <= 0.02),
        percentualDesconto: compensadaBruta > 0
            ? Math.round((desconto / compensadaBruta) * 100)
            : num(descontoPadrao),
    };
};

export default function InvoiceSummaryModal({ invoice, consumerUnit, onClose, onPaymentSuccess, onViewInvoice, onOpenSandbox }) {
    const { branding } = useBranding();
    const { showAlert, showConfirm } = useUI();
    // Protocolo de contestação recém-criado que a equipe quer mandar ao agente da central.
    const [acionarCentral, setAcionarCentral] = useState(null);
    const { profile } = useAuth();

    // C3 — este modal chega ao fornecedor por Protocolos (ProtocolModal, botao
    // "Ver Conta de Energia"), e ate agora vinha com todos os botoes de escrita
    // ligados. Desde a migracao 20260922h so papel interno grava em `invoices`,
    // e a politica de DELETE e restritiva (USING fn_papel_interno()): o comando
    // do fornecedor atingia ZERO linhas e voltava sem erro, entao handleDelete
    // anunciava "Fatura e conta de energia excluidas com sucesso!" com a fatura
    // intacta no banco. Mentira silenciosa e pior do que a recusa.
    //
    // Mesma guarda das outras quatro telas (Dashboard, ConsumerUnitModal,
    // SubscriberModal, ProtocolModal, AuditGraphViewInvoiceSummary): a lista de
    // papeis vem de src/lib/papeis.js, espelho de public.fn_papel_interno().
    // Isto e' so' a tela; quem decide e' o banco.
    const podeEscrever = ehPapelInterno(profile?.role);

    // Resolve robustly the full UUID of the UC to prevent truncated ID query crashes
    const resolvedUcId = (invoice?.uc_id && invoice.uc_id.length === 36)
        ? invoice.uc_id
        : (consumerUnit?.id || invoice?.uc_id || '');

    const [loading, setLoading] = useState(false);
    const [updatingStatus, setUpdatingStatus] = useState(false);
    const [energyStatus, setEnergyStatus] = useState(() => getEnergyStatus(invoice));
    
    const [updatingFaturaStatus, setUpdatingFaturaStatus] = useState(false);
    const [faturaStatus, setFaturaStatus] = useState(
        invoice?.status === 'ag_emissao_boleto' 
            ? 'sem_faturamento' 
            : (['cancelado', 'cancelada'].includes(invoice?.status) ? 'cancelado' : (invoice?.status || 'sem_faturamento'))
    );

    const [paymentStatus, setPaymentStatus] = useState(null); // 'success' | 'error'
    // Qual forma de pagamento esta em curso, para so' o botao clicado dizer
    // "Processando..." enquanto o outro apenas fica desabilitado.
    const [pagandoPor, setPagandoPor] = useState(null); // 'boleto' | 'pix' | null
    const [conferindoPix, setConferindoPix] = useState(false);
    // Boleto enviado nesta abertura do modal: o `invoice` recebido é uma foto
    // de antes do envio e não traz o id nem o status do boleto na Asaas.
    const [boletoEnviado, setBoletoEnviado] = useState(null); // { id, status }
    const [isEditing, setIsEditing] = useState(false);
    const [editData, setEditData] = useState(null);

    const hiddenRef = React.useRef(null);
    const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
    const [invoiceToDownload, setInvoiceToDownload] = useState(null);

    const [childInvoices, setChildInvoices] = useState([]);
    const [loadingChildren, setLoadingChildren] = useState(false);
    const [searchChild, setSearchChild] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [isSearchingChild, setIsSearchingChild] = useState(false);
    const [subscriberBillingMode, setSubscriberBillingMode] = useState('individualizada');

    const [linkedProtocol, setLinkedProtocol] = useState(null);
    const [loadingProtocol, setLoadingProtocol] = useState(false);
    const [isProtocolModalOpen, setIsProtocolModalOpen] = useState(false);

    useEffect(() => {
        if (!invoice) return;
        
        const fetchBillingMode = async () => {
            try {
                let subId = consumerUnit?.subscriber_id;
                
                // Fallback: fetch subscriber_id if not present in the prop
                if (!subId && resolvedUcId) {
                    const { data: ucData } = await supabase
                        .from('consumer_units')
                        .select('subscriber_id')
                        .eq('id', resolvedUcId)
                        .single();
                    if (ucData?.subscriber_id) {
                        subId = ucData.subscriber_id;
                    }
                }
                
                if (subId) {
                    const { data } = await supabase
                        .from('subscribers')
                        .select('billing_mode')
                        .eq('id', subId)
                        .single();
                    if (data?.billing_mode) {
                        setSubscriberBillingMode(data.billing_mode);
                    }
                }
            } catch (err) {
                console.error('Error fetching billing mode:', err);
            }
        };
        fetchBillingMode();

        const fetchChildren = async () => {
            setLoadingChildren(true);
            try {
                const { data, error } = await supabase
                    .from('invoices')
                    .select('*, consumer_units(*)')
                    .eq('parent_invoice_id', invoice.id);
                if (error) throw error;
                setChildInvoices(data || []);
            } catch (err) {
                console.error('Error fetching children:', err);
            } finally {
                setLoadingChildren(false);
            }
        };
        fetchChildren();

        const fetchLinkedProtocol = async () => {
            if (!invoice?.id) return;
            setLoadingProtocol(true);
            try {
                const { data, error } = await supabase
                    .from('protocols')
                    .select('*')
                    .eq('linked_entity_type', 'conta_energia')
                    .eq('linked_entity_id', invoice.id)
                    .order('created_at', { ascending: false });

                if (error) throw error;
                if (data && data.length > 0) {
                    setLinkedProtocol(data[0]);
                } else {
                    setLinkedProtocol(null);
                }
            } catch (err) {
                console.error('Error fetching linked protocol:', err);
            } finally {
                setLoadingProtocol(false);
            }
        };
        fetchLinkedProtocol();
    }, [invoice]);

    const handleSearchChild = async () => {
        if (!searchChild.trim()) return;
        setIsSearchingChild(true);
        try {
            let formattedSearch = searchChild.trim();
            if (formattedSearch.includes('/')) {
                const [month, year] = formattedSearch.split('/');
                if (month && year) {
                    formattedSearch = `${year.trim()}-${month.trim().padStart(2, '0')}`;
                }
            }

            const isYearMonth = /^\d{4}-\d{2}$/.test(formattedSearch);
            let query = supabase
                .from('invoices')
                .select('id, mes_referencia, vencimento, vencimento_concessionaria, valor_concessionaria, status, energy_bill_status, parent_invoice_id')
                .eq('uc_id', resolvedUcId)
                .is('parent_invoice_id', null)
                .neq('id', invoice.id);

            if (isYearMonth) {
                const [year, month] = formattedSearch.split('-').map(Number);
                const lastDay = new Date(year, month, 0).getDate();
                const startDate = `${formattedSearch}-01`;
                const endDate = `${formattedSearch}-${String(lastDay).padStart(2, '0')}`;
                query = query.gte('mes_referencia', startDate).lte('mes_referencia', endDate);
            } else if (/^\d{4}$/.test(formattedSearch)) {
                query = query.gte('mes_referencia', `${formattedSearch}-01-01`).lte('mes_referencia', `${formattedSearch}-12-31`);
            } else {
                showAlert('Formato inválido. Use MM/AAAA (ex: 03/2026)', 'warning');
                setIsSearchingChild(false);
                return;
            }

            const { data, error } = await query;
            
            if (error) throw error;
            setSearchResults(data || []);
            if (data?.length === 0) {
                showAlert('Nenhuma conta encontrada ou já vinculada.', 'info');
            }
        } catch (err) {
            console.error(err);
            showAlert('Erro na busca', 'error');
        } finally {
            setIsSearchingChild(false);
        }
    };

    const handleLinkChild = async (childId) => {
        try {
            const { error } = await supabase
                .from('invoices')
                .update({ parent_invoice_id: invoice.id })
                .eq('id', childId);
            if (error) throw error;
            showAlert('Conta vinculada com sucesso.', 'success');
            
            const linkedChild = searchResults.find(c => c.id === childId);
            setChildInvoices([...childInvoices, linkedChild]);
            setSearchResults(searchResults.filter(c => c.id !== childId));
            setSearchChild('');
        } catch (err) {
            console.error(err);
            showAlert('Erro ao vincular', 'error');
        }
    };

    const handleUnlinkChild = async (childId) => {
        if (!await showConfirm('Deseja realmente desvincular esta conta?')) return;
        try {
            const { error } = await supabase
                .from('invoices')
                .update({ parent_invoice_id: null })
                .eq('id', childId);
            if (error) throw error;
            showAlert('Conta desvinculada com sucesso.', 'success');
            setChildInvoices(childInvoices.filter(c => c.id !== childId));
        } catch (err) {
            console.error(err);
            showAlert('Erro ao desvincular', 'error');
        }
    };

    if (!invoice) return null;

    const formatCurrency = (val) => {
        return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(val) || 0);
    };

    const handleViewPdf = async () => {
        if (invoice.concessionaria_pdf_url) {
            const secureUrl = await getSecurePdfUrl(supabase, invoice.concessionaria_pdf_url);
            if (secureUrl) {
                window.open(secureUrl, '_blank');
            } else {
                showAlert('Não foi possível gerar a URL de acesso ao PDF.', 'error');
            }
        } else {
            showAlert('PDF da concessionária não disponível para esta fatura.', 'warning');
        }
    };

    const handlePay = async () => {
        const andamento = pagamentoEmAndamento(invoice);
        if (andamento || boletoEnviado) {
            showAlert('Já há um pagamento em andamento nesta conta na Asaas. Autorize no app e aguarde a confirmação.', 'warning');
            return;
        }
        const utilityValue = Number(invoice.valor_concessionaria) || 0;
        if (utilityValue <= 0) {
            showAlert('Conta sem valor apurado. Confira a fatura antes de pagar.', 'warning');
            return;
        }

        // O valor a debitar esta dentro do proprio codigo de barras
        // (arrecadacao FEBRABAN, posicoes 5 a 15). Divergiu do que o CRM
        // registrou, alguma das duas leituras esta errada e nao se paga por
        // nenhuma das duas. A Edge Function confere de novo no servidor.
        const valorBarras = valorDoCodigoDeBarras(invoice.linha_digitavel);
        if (valorBarras !== null && Math.abs(valorBarras - utilityValue) > 0.02) {
            showAlert(
                `O código de barras cobra ${formatCurrency(valorBarras)}, mas a conta registrada é ${formatCurrency(utilityValue)}. `
                + 'Confira a conta antes de pagar.',
                'error'
            );
            return;
        }

        const confirmed = await showConfirm(`Deseja pagar a conta de energia da concessionária no valor de ${formatCurrency(utilityValue)}?`, 'Confirmar Pagamento');
        if (!confirmed) return;

        setLoading(true);
        setPagandoPor('boleto');
        setPaymentStatus(null);

        try {
            // Com invoiceId a Edge Function lê linha digitável e valor do
            // banco, trava a conta contra segundo envio e guarda o boleto. A
            // conta fica "Processando Pagto" até o webhook BILL_PAID marcá-la
            // paga e lançar a baixa no razão. Nada é gravado daqui: a tela
            // lançava a baixa antes de o dinheiro sair.
            const { data, error } = await supabase.functions.invoke('pay-asaas-bill', {
                body: { invoiceId: invoice.id }
            });

            if (error) throw error;
            if (!data?.success) throw new Error(data?.message || 'Falha ao processar pagamento');

            if (data.conta === 'pago') {
                setEnergyStatus('pago');
                setPaymentStatus('success');
                if (onPaymentSuccess) onPaymentSuccess();
                setTimeout(() => { onClose(); }, 3000);
                return;
            }

            setBoletoEnviado({ id: data.data?.id, status: data.data?.status || 'PENDING' });
            showAlert(
                'O boleto foi aceito pela Asaas e aguarda autorização no aplicativo da Asaas. '
                + 'Depois de autorizar, o CRM marca a conta como paga e lança a baixa no razão sozinho.',
                'warning'
            );
            if (onPaymentSuccess) onPaymentSuccess();
        } catch (error) {
            console.error('Erro no pagamento:', error);
            setPaymentStatus('error');
            showAlert(`Falha no pagamento: ${error.message}`, 'error');
        } finally {
            setLoading(false);
            setPagandoPor(null);
        }
    };

    // Pix pelo QR "PAGUE COM PIX" da conta. A Edge Function pagar-conta-pix
    // confere valor, codigo de barras e CNPJ do recebedor antes de pagar.
    const handlePayPix = async () => {
        const utilityValue = Number(invoice.valor_concessionaria) || 0;
        if (utilityValue <= 0) {
            showAlert('Conta sem valor apurado. Confira a fatura antes de pagar.', 'warning');
            return;
        }

        setLoading(true);
        setPagandoPor('pix');
        setPaymentStatus(null);
        try {
            const r = await pagarContaPorPix({ supabase, invoice, showConfirm });
            if (r.cancelado) return;

            if (r.pendente) {
                showAlert(
                    'O Pix foi aceito pela Asaas e aguarda autorização no aplicativo da Asaas. '
                    + 'Depois de autorizar, o CRM marca a conta como paga e lança a baixa no razão sozinho (em até 10 minutos).',
                    'warning'
                );
                if (onPaymentSuccess) onPaymentSuccess();
                return;
            }

            // Pix concluído na hora: a Edge Function já conciliou (conta paga
            // e baixa no razão). Não repetir aqui, ou a baixa sai em dobro.
            setEnergyStatus('pago');
            setPaymentStatus('success');
            if (onPaymentSuccess) onPaymentSuccess();
            setTimeout(() => { onClose(); }, 3000);
        } catch (error) {
            console.error('Erro no pagamento por Pix:', error);
            setPaymentStatus('error');
            showAlert(`Falha no pagamento por Pix: ${error.message}`, 'error');
        } finally {
            setLoading(false);
            setPagandoPor(null);
        }
    };

    // Pergunta à Asaas o andamento do Pix já enviado. A Edge Function marca a
    // conta paga e lança a baixa no razão quando o Pix conclui; o cron faz o
    // mesmo a cada 10 minutos, este botão só antecipa.
    const handleConferirPix = async () => {
        setConferindoPix(true);
        try {
            const { data, error } = await supabase.functions.invoke('conciliar-pix-concessionaria', {
                body: { invoiceId: invoice.id }
            });
            if (error || !data?.success) throw new Error(data?.error || error?.message || 'Falha ao consultar a Asaas.');
            const r = (data.resultados || [])[0];
            if (r?.erro) throw new Error(r.erro);
            if (r?.resultado === 'pago') {
                setEnergyStatus('pago');
                setBoletoEnviado(null);
                showAlert('Pagamento concluído: conta marcada como paga e baixa lançada no razão.', 'success');
            } else if (r?.resultado === 'falhou') {
                setBoletoEnviado(null);
                showAlert(`A Asaas não concluiu o pagamento (${r.status}). A conta foi liberada para novo pagamento.`, 'warning');
            } else if (r?.resultado === 'divergente') {
                showAlert('Pagamento concluído com valor diferente da conta. Baixa não lançada: confira o histórico.', 'warning');
            } else {
                showAlert('O pagamento ainda não foi concluído na Asaas. Autorize no aplicativo da Asaas.', 'info');
            }
            if (onPaymentSuccess) onPaymentSuccess();
        } catch (e) {
            showAlert(`Não foi possível conferir o pagamento: ${e.message}`, 'error');
        } finally {
            setConferindoPix(false);
        }
    };

    const handleUpdateFaturaStatus = async (newStatus) => {
        if (updatingFaturaStatus) return;
        setUpdatingFaturaStatus(true);
        try {
            const { error } = await supabase
                .from('invoices')
                .update({ 
                    status: newStatus,
                    reading_status: deriveReadingStatus(newStatus, invoice.energy_bill_status, {
                        valorConcessionaria: invoice.valor_concessionaria,
                        concessionariaPdfUrl: invoice.concessionaria_pdf_url,
                        isPlaceholder: invoice.is_placeholder
                    }),
                    reading_checked_at: new Date().toISOString()
                })
                .eq('id', invoice.id);

            if (error) throw error;
            setFaturaStatus(newStatus);
            if (onPaymentSuccess) onPaymentSuccess();
        } catch (error) {
            console.error('Erro ao atualizar status da fatura:', error);
            showAlert('Falha ao atualizar status da fatura.', 'error');
        } finally {
            setUpdatingFaturaStatus(false);
        }
    };

    const handleUpdateEnergyStatus = async (newStatus) => {
        if (updatingStatus) return;
        setUpdatingStatus(true);
        try {
            const { error } = await supabase
                .from('invoices')
                .update({ 
                    energy_bill_status: newStatus,
                    reading_status: deriveReadingStatus(invoice.status, newStatus, {
                        valorConcessionaria: invoice.valor_concessionaria,
                        concessionariaPdfUrl: invoice.concessionaria_pdf_url,
                        isPlaceholder: invoice.is_placeholder
                    }),
                    reading_checked_at: new Date().toISOString()
                })
                .eq('id', invoice.id);

            if (error) throw error;
            setEnergyStatus(newStatus);
            if (onPaymentSuccess) onPaymentSuccess();

            let protoCreated = false;
            let returnedProtocolId = null;
            if (newStatus === 'inconsistente') {
                const wantProtocol = await showConfirm(
                    'Deseja abrir um protocolo de contestação para esta conta de energia?',
                    'Criar Protocolo de Contestação'
                );
                if (wantProtocol) {
                    try {
                        const { data: { user } } = await supabase.auth.getUser();
                        const refMonthFormatted = invoice.mes_referencia ? invoice.mes_referencia.substring(0, 7).split('-').reverse().join('/') : '';
                        const ucNumber = consumerUnit?.numero_uc || invoice.consumer_units?.numero_uc || '';
                        const title = `Contestação UC ${ucNumber} - Ref ${refMonthFormatted}`;

                        const { data: returnedProtocol, error: protoError } = await supabase
                            .from('protocols')
                            .insert({
                                title: title,
                                status: 'gerar',
                                linked_entity_type: 'conta_energia',
                                linked_entity_id: invoice.id,
                                created_by: user?.id,
                                created_at: new Date().toISOString(),
                                updated_at: new Date().toISOString()
                            })
                            .select()
                            .single();

                        if (protoError) throw protoError;
                        setLinkedProtocol(returnedProtocol);
                        returnedProtocolId = returnedProtocol.id;

                        const contentLog = `Novo protocolo de contestação criado automaticamente: "${title}"`;
                        await supabase.from('crm_history').insert({
                            entity_type: 'invoice',
                            entity_id: invoice.id,
                            content: contentLog,
                            created_by: user?.id,
                            metadata: {
                                protocol_id: returnedProtocol.id,
                                message: contentLog
                            }
                        });
                        protoCreated = true;
                    } catch (protoErr) {
                        console.error('Erro ao criar protocolo automático:', protoErr);
                        showAlert('Status atualizado, mas houve um erro ao criar o protocolo.', 'warning');
                    }
                }
            }

            if (protoCreated) {
                showAlert('Status atualizado e protocolo de contestação gerado!', 'success');
                const ucId = consumerUnit?.id || invoice.uc_id;
                if (ucId && podeEscrever) {
                    const querAgente = await showConfirm(
                        'Quer que o agente da central abra a contestação na distribuidora agora? Ele conversa pelo WhatsApp como B2W procuradora do titular e registra o protocolo da distribuidora aqui.',
                        'Abrir e acionar a distribuidora'
                    );
                    if (querAgente) setAcionarCentral({ ucId, protocolId: returnedProtocolId });
                }
            } else {
                showAlert('Status da conta atualizado com sucesso!', 'success');
            }
        } catch (error) {
            console.error('Erro ao atualizar status da conta:', error);
            showAlert('Erro ao atualizar status: ' + error.message, 'error');
        } finally {
            setUpdatingStatus(false);
        }
    };

    const getBoletoDueDate = () => {
        const refMonth = invoice.mes_referencia; // e.g. "2026-04-01"
        const dueDay = consumerUnit?.dia_vencimento; // e.g. 5
        
        if (!refMonth || !dueDay) {
            return invoice.vencimento || new Date().toISOString().split('T')[0];
        }
        
        const [yStr, mStr] = refMonth.split('-');
        let year = parseInt(yStr, 10);
        let month = parseInt(mStr, 10);
        
        let nextMonth = month + 1;
        let nextYear = year;
        if (nextMonth > 12) {
            nextMonth = 1;
            nextYear = year + 1;
        }
        
        const formattedDay = String(dueDay).padStart(2, '0');
        let formattedMonth = String(nextMonth).padStart(2, '0');
        
        let calculatedDateStr = `${nextYear}-${formattedMonth}-${formattedDay}`; // YYYY-MM-DD
        
        // Evitar retroatividade: Se a data calculada for menor que hoje, avança para o próximo mês
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        const calculatedDate = new Date(calculatedDateStr + 'T12:00:00');
        
        if (calculatedDate < today) {
            nextMonth += 1;
            if (nextMonth > 12) {
                nextMonth = 1;
                nextYear += 1;
            }
            formattedMonth = String(nextMonth).padStart(2, '0');
            calculatedDateStr = `${nextYear}-${formattedMonth}-${formattedDay}`;
        }
        
        return calculatedDateStr; // YYYY-MM-DD
    };

    const handleDownloadCombined = async (invToUse, forcedBoletoUrl = null, forceRegenerate = false) => {
        const inv = invToUse || invoice;
        const currentBoletoUrl = forcedBoletoUrl || invoice.asaas_boleto_url; 
        
        if (!inv || !currentBoletoUrl) {
            showAlert('Boleto não disponível para esta fatura.', 'warning');
            return null;
        }

        setIsGeneratingPdf(true);
        setInvoiceToDownload(inv);
        console.log('Generating Combined PDF for invoice:', inv.id);

        try {
            const monthYear = inv.mes_referencia ? inv.mes_referencia.substring(0, 7).split('-').reverse().join('_') : '';
            const cleanName = (consumerUnit?.titular_conta || 'Fatura').normalize('NFD').replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, '_').replace(/[^\w]/g, '');
            const ucNumber = consumerUnit?.numero_uc || '';
            const fileName = `Fatura_${cleanName}_${ucNumber}_${monthYear}.pdf`;

            // OTIMIZAÇÃO: Tentar baixar direto do Storage se já existir
            const isRawAsaas = inv.asaas_pdf_storage_url?.includes('bankSlipUrl') || 
                              inv.asaas_pdf_storage_url?.includes('invoiceUrl') ||
                              inv.asaas_pdf_storage_url?.includes('asaas.com');
            
            /*
            if (inv.asaas_pdf_storage_url && !isRawAsaas && !forceRegenerate) {
                console.log("Obtendo URL assinada para PDF individual...");
                const { data: signedData, error: signedError } = await supabase.storage
                    .from('invoices_pdfs')
                    .createSignedUrl(`${inv.id}.pdf`, 60);

                if (!signedError && signedData?.signedUrl) {
                    // Se estivermos gerando para notificação, precisamos do blob
                    const { data: fileBlob } = await supabase.storage.from('invoices_pdfs').download(`${inv.id}.pdf`);
                    return fileBlob;
                }
            }
            */

            // Fallback: Gerar novo - Wait for DOM with retry
            let element = null;
            for (let attempt = 0; attempt < 10; attempt++) {
                await new Promise(resolve => setTimeout(resolve, 500));
                element = hiddenRef.current;
                if (element && element.querySelector && element.innerHTML.length > 100) break;
                console.log(`Aguardando hiddenRef render (tentativa ${attempt + 1}/10)...`);
            }
            if (!element || element.innerHTML.length < 100) {
                console.error("Ref hiddenRef ainda é null após tentativas no Modal de Fatura Individual.");
                throw new Error("Elemento de captura não encontrado no DOM.");
            }

            const canvas = await html2canvas(element, {
                scale: 2,
                useCORS: true,
                allowTaint: true,
                logging: false,
                backgroundColor: "#f8fafc"
            });

            const imgData = canvas.toDataURL('image/png');
            const pdfSummary = new jsPDF('p', 'mm', 'a4');
            const pdfWidth = pdfSummary.internal.pageSize.getWidth();
            const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
            pdfSummary.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);

            const summaryBase64 = pdfSummary.output('datauristring');
            const asaasUrl = currentBoletoUrl; 
            
            let secureEnergyBillUrl = inv.concessionaria_pdf_url;
            if (secureEnergyBillUrl) {
                secureEnergyBillUrl = await getSecurePdfUrl(supabase, secureEnergyBillUrl);
            }
            
            const mergedBlob = await mergePdf(summaryBase64, asaasUrl, fileName, secureEnergyBillUrl, null);

            /*
            // OTIMIZAÇÃO: Fazer upload para o Storage para os próximos downloads serem instantâneos
            try {
                const storagePath = `${inv.id}.pdf`;
                console.log(`Subindo PDF individual para o Storage: ${storagePath}`);
                
                const { error: uploadError } = await supabase.storage
                    .from('invoices_pdfs')
                    .upload(storagePath, mergedBlob, {
                        upsert: true,
                        contentType: 'application/pdf'
                    });

                if (!uploadError) {
                    const { data: { publicUrl } } = supabase.storage
                        .from('invoices_pdfs')
                        .getPublicUrl(storagePath);
                    
                    const authenticatedUrl = publicUrl.replace('/public/', '/authenticated/');

                    await supabase
                        .from('invoices')
                        .update({ asaas_pdf_storage_url: authenticatedUrl })
                        .eq('id', inv.id);
                        
                    console.log("Storage e Banco de Dados atualizados para PDF Individual (Modal Fatura).");
                }
            } catch (storageErr) {
                console.warn("Erro ao processar persistência no Storage:", storageErr);
            }
            */

            return mergedBlob;
        } catch (error) {
            console.error('Erro ao gerar PDF combinado:', error);
            return null;
        } finally {
            setIsGeneratingPdf(false);
            setInvoiceToDownload(null);
        }
    };

    const handleGenerateBilling = async () => {
        const boletoDueDate = getBoletoDueDate();
        const formattedBoletoDueDate = new Date(boletoDueDate + 'T12:00:00').toLocaleDateString('pt-BR');

        const confirmed = await showConfirm(
            `Deseja gerar faturamento e emitir cobrança (Asaas) para esta conta no valor de ${formatCurrency(invoice.valor_a_pagar)} com vencimento do boleto em ${formattedBoletoDueDate}?`, 
            'Gerar Faturamento'
        );
        if (!confirmed) return;

        setLoading(true);
        try {
            const result = await createAsaasCharge(invoice.id, 'invoice', { dueDate: boletoDueDate });

            // Sem boleto (quitada pelo crédito ou adiada): o banco já deixou a
            // fatura no estado certo; forçar 'a_vencer' aqui desfaria isso.
            if (result.semBoleto) {
                showAlert(result.mensagem, 'info');
                onClose?.();
                return;
            }

            if (!result.success && !result.url) {
                throw new Error('Falha ao gerar cobrança no Asaas.');
            }

            const { error: updateError } = await supabase
                .from('invoices')
                .update({ 
                    status: 'a_vencer',
                    asaas_boleto_url: result.url || null,
                    asaas_status: 'PENDING',
                    reading_status: deriveReadingStatus('a_vencer', invoice.energy_bill_status, {
                        valorConcessionaria: invoice.valor_concessionaria,
                        concessionariaPdfUrl: invoice.concessionaria_pdf_url,
                        isPlaceholder: invoice.is_placeholder
                    }),
                    reading_checked_at: new Date().toISOString()
                })
                .eq('id', invoice.id);

            if (updateError) throw updateError;

            // Let's resolve the subscriber phone/email robustly on-demand!
            let subEmail = consumerUnit?.subscribers?.email;
            let subPhone = consumerUnit?.subscribers?.phone;
            let subName = consumerUnit?.subscribers?.name;
            let subId = consumerUnit?.subscribers?.id;

            if (!subEmail || !subPhone || !subId) {
                console.log("Resolvendo dados do Assinante sob demanda no Modal Resumo...");
                try {
                    const { data: ucData } = await supabase
                        .from('consumer_units')
                        .select('id, subscriber_id, subscribers!consumer_units_subscriber_id_fkey(id, name, email, phone)')
                        .eq('id', resolvedUcId)
                        .single();
                    
                    if (ucData?.subscribers) {
                        subEmail = ucData.subscribers.email;
                        subPhone = ucData.subscribers.phone;
                        subName = ucData.subscribers.name;
                        subId = ucData.subscribers.id;
                        console.log("Dados resolvidos sob demanda com sucesso:", subName, subEmail, subPhone);
                    }
                } catch (resolveErr) {
                    console.error("Erro ao resolver dados do assinante:", resolveErr);
                }
            }

            // 2. Chamar o merger de PDF e as notificações automáticas
            const monthYear = invoice.mes_referencia ? invoice.mes_referencia.substring(0, 7).split('-').reverse().join('_') : '';
            const cleanName = (subName || consumerUnit?.titular_conta || 'Fatura').normalize('NFD').replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, '_').replace(/[^\w]/g, '');
            const ucNumber = consumerUnit?.numero_uc || '';
            const fileName = `Fatura_${cleanName}_${ucNumber}_${monthYear}.pdf`;

            // Construct a finalized invoice object copy with updated status and vencimento so the PDF details are rendered correctly!
            const updatedInvoiceForPdf = {
                ...invoice,
                status: 'a_vencer',
                vencimento: boletoDueDate,
                asaas_boleto_url: result.url || null,
                asaas_status: 'PENDING'
            };
            const pdfBlob = await handleDownloadCombined(updatedInvoiceForPdf, result.url, true);
            
            if (pdfBlob) {
                await sendCombinedNotification({
                    recipientEmail: subEmail,
                    recipientPhone: subPhone,
                    subscriberName: subName || consumerUnit?.titular_conta || 'Assinante',
                    dueDate: formattedBoletoDueDate,
                    value: Number(invoice.valor_a_pagar).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
                    pdfBlob: pdfBlob,
                    fileName: fileName,
                    subscriberId: subId,
                    ucId: resolvedUcId,
                    profileId: profile?.id,
                    invoiceId: invoice.id
                });
                showAlert('Faturamento gerado, PDF combinado mesclado e notificações enviadas com sucesso!', 'success');
            } else {
                showAlert('Faturamento gerado com sucesso, mas houve um problema ao gerar o PDF combinado para envio.', 'warning');
            }

            if (result.url) {
                window.open(result.url, '_blank');
            }
            if (onPaymentSuccess) onPaymentSuccess();
            onClose();

        } catch (error) {
            console.error('Erro ao gerar faturamento:', error);
            showAlert(`Falha ao gerar faturamento: ${error.message}`, 'error');
        } finally {
            setLoading(false);
        }
    };

    const handleToggleEdit = () => {
        if (isEditing) {
            setIsEditing(false);
            setEditData(null);
        } else {
            setEditData({
                mes_referencia: invoice.mes_referencia ? invoice.mes_referencia.substring(0, 7) : '',
                vencimento: invoice.vencimento || '',
                vencimento_concessionaria: invoice.vencimento_concessionaria || invoice.vencimento || '',
                data_leitura_anterior: invoice.data_leitura_anterior || '',
                data_leitura: invoice.data_leitura || '',
                consumo_kwh: invoice.consumo_kwh || 0,
                energia_injetada: invoice.energia_injetada || 0,
                consumo_compensado: invoice.consumo_compensado || 0,
                compensado_proprio_kwh: invoice.compensado_proprio_kwh ?? '',
                consumo_reais: invoice.consumo_reais || 0,
                iluminacao_publica: invoice.iluminacao_publica || 0,
                tarifa_minima: invoice.tarifa_minima || 0,
                outros_lancamentos: invoice.outros_lancamentos || 0,
                // Faltava aqui: o campo abria vazio com o valor gravado e
                // somado ao boleto (UC 130179303270, 08/2026).
                parcelamento: invoice.parcelamento || 0,
                parcelamento_repassado: invoice.parcelamento_repassado !== false,
                valor_concessionaria: invoice.valor_concessionaria || 0,
                valor_a_pagar: invoice.valor_a_pagar || 0
            });
            setIsEditing(true);
        }
    };

    const handleEditChange = (field, value) => {
        const newData = { ...editData, [field]: value };
        
        if (field === 'vencimento_concessionaria') {
            if (['sem_faturamento', 'ag_emissao_boleto'].includes(invoice.status)) {
                newData.vencimento = value;
            }
        }
        
        // Recalcular Total Concessionária se algum valor financeiro mudar
        if (['consumo_reais', 'iluminacao_publica', 'tarifa_minima', 'outros_lancamentos', 'parcelamento'].includes(field)) {
            newData.valor_concessionaria = 
                (Number(newData.consumo_reais) || 0) + 
                (Number(newData.iluminacao_publica) || 0) + 
                (Number(newData.tarifa_minima) || 0) + 
                (Number(newData.outros_lancamentos) || 0) +
                (Number(newData.parcelamento) || 0);
        }

        // Recalcular Valor do Assinante (Boleto)
        if (['consumo_reais', 'iluminacao_publica', 'tarifa_minima', 'outros_lancamentos', 'parcelamento', 'parcelamento_repassado', 'consumo_compensado', 'valor_concessionaria', 'consumo_kwh'].includes(field)) {
            const discount = invoice.desconto_aplicado !== undefined ? invoice.desconto_aplicado : (consumerUnit?.desconto_assinante || 0);
            // consumo_reais ja vem liquido de desconto -- ver decomporFatura.
            const d = decomporFatura(newData, discount);
            newData.valor_a_pagar = Math.max(0, d.total).toFixed(2);
        }
        
        setEditData(newData);
    };

    // Exceção à trava da UC não conectada: a B2W pagou a conta e vai repassar.
    // Só tira a trava; quem calcula o valor é a ponte no banco.
    const handleLiberarCobranca = async () => {
        const ok = await showConfirm(
            'A UC ainda não recebia energia da usina nesta conta. Liberar vai calcular o valor e permitir a cobrança do assinante. Continuar?',
            'Liberar cobrança'
        );
        if (!ok) return;
        setLoading(true);
        try {
            const { error } = await supabase.from('invoices').update({ antes_da_conexao: false }).eq('id', invoice.id);
            if (error) throw error;
            showAlert('Cobrança liberada. O valor já foi calculado.', 'success');
            onPaymentSuccess?.();
            onClose();
        } catch (error) {
            showAlert('Não foi possível liberar a cobrança: ' + error.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const handleSaveEdit = async () => {
        if (!editData.vencimento_concessionaria || !editData.mes_referencia) {
            showAlert('Por favor, preencha o vencimento e o mês de referência.', 'warning');
            return;
        }

        setLoading(true);
        try {
            const numericFields = [
                'consumo_kwh', 'energia_injetada', 'consumo_compensado', 'compensado_proprio_kwh',
                'consumo_reais', 'iluminacao_publica', 'tarifa_minima', 
                'outros_lancamentos', 'parcelamento', 'valor_concessionaria', 'valor_a_pagar'
            ];
            
            const sanitizedData = { ...editData };
            for (const field of numericFields) {
                if (sanitizedData[field] === '') {
                    sanitizedData[field] = null;
                } else if (sanitizedData[field] !== null) {
                    sanitizedData[field] = Number(sanitizedData[field]);
                }
            }

            const dateFields = [
                'vencimento', 'vencimento_concessionaria', 
                'data_leitura', 'data_leitura_anterior'
            ];
            for (const field of dateFields) {
                if (sanitizedData[field] === '') {
                    sanitizedData[field] = null;
                }
            }

            const payload = {
                ...sanitizedData,
                // Garantir que mes_referencia tenha o dia 01 se for apenas YYYY-MM
                mes_referencia: sanitizedData.mes_referencia?.length === 7 ? `${sanitizedData.mes_referencia}-01` : sanitizedData.mes_referencia,
                reading_status: deriveReadingStatus(
                    sanitizedData.status || invoice.status,
                    sanitizedData.energy_bill_status || invoice.energy_bill_status,
                    {
                        valorConcessionaria: sanitizedData.valor_concessionaria ?? invoice.valor_concessionaria,
                        concessionariaPdfUrl: sanitizedData.concessionaria_pdf_url ?? invoice.concessionaria_pdf_url,
                        isPlaceholder: sanitizedData.is_placeholder ?? invoice.is_placeholder
                    }
                ),
                reading_checked_at: new Date().toISOString()
            };

            const { error } = await supabase
                .from('invoices')
                .update(payload)
                .eq('id', invoice.id);

            if (error) throw error;
            
            if (onPaymentSuccess) await onPaymentSuccess();
            showAlert('Fatura atualizada com sucesso!', 'success');
            setIsEditing(false);
            onClose(); 
        } catch (error) {
            console.error('Erro ao salvar edição:', error);
            showAlert('Erro ao salvar: ' + (error.message || 'Erro desconhecido'), 'error');
        } finally {
            setLoading(false);
        }
    };

    const MSG_SEM_PERMISSAO = 'Faturas e contas de energia são alteradas pela equipe interna. Seu perfil não tem permissão para esta ação.';

    const handleDelete = async () => {
        // Ultima linha de defesa: o botao ja' some para quem nao e' papel
        // interno, mas o modal e' aberto por varios caminhos.
        if (!podeEscrever) {
            showAlert(MSG_SEM_PERMISSAO, 'info');
            return;
        }

        const confirmCancel = await showConfirm(
            'Tem certeza que deseja cancelar esta fatura?', 
            'Cancelar Fatura', 
            'Sim, Continuar', 
            'Cancelar'
        );
        if (!confirmCancel) return;
        
        const deleteConcessionaria = await showConfirm(
            'Deseja excluir também a conta de energia da concessionária vinculada? (Se escolher NÃO, a conta será mantida com status "Sem Faturamento" e você poderá refaturá-la).', 
            'Excluir Conta de Energia?', 
            'Sim, Excluir Tudo', 
            'Não, Apenas Refaturar'
        );
        
        setLoading(true);
        try {
            // Cancel in Asaas if payment exists
            if (invoice.asaas_payment_id) {
                console.log('Cancelando cobrança no Asaas:', invoice.asaas_payment_id);
                await cancelAsaasCharge(invoice.id);
            }
            
            if (deleteConcessionaria) {
                // `.select()` faz o PostgREST devolver as linhas efetivamente
                // apagadas. Sem isso um DELETE barrado por RLS volta sem erro e
                // com zero linhas — e a tela dizia "excluidas com sucesso".
                const { data: apagadas, error } = await supabase
                    .from('invoices')
                    .delete()
                    .eq('id', invoice.id)
                    .select('id');
                if (error) throw error;
                if (!apagadas || apagadas.length === 0) {
                    showAlert(MSG_SEM_PERMISSAO, 'error');
                    return;
                }
                showAlert('Fatura e conta de energia excluídas com sucesso!', 'success');
            } else {
                // Reset status to sem_faturamento and clear asaas fields in database
                const { error } = await supabase
                    .from('invoices')
                    .update({
                        status: 'sem_faturamento',
                        asaas_status: null,
                        asaas_payment_id: null,
                        asaas_boleto_url: null,
                        asaas_pdf_storage_url: null,
                        linha_digitavel: null,
                        pix_string: null
                    })
                    .eq('id', invoice.id);
                if (error) throw error;
                showAlert('Cobrança cancelada. A conta de energia foi preservada para refaturamento!', 'success');
            }
            
            if (onPaymentSuccess) onPaymentSuccess();
            onClose();
        } catch (error) {
            console.error('Erro ao processar cancelamento/exclusão da fatura:', error);
            showAlert('Erro ao processar ação: ' + error.message, 'error');
        } finally {
            setLoading(false);
        }
    };

    const renderHiddenInvoiceDetail = (inv) => {
        if (!inv) return null;
        const uc = consumerUnit;
        const statusColorsPdf = {
            pago: { color: '#27ae60', label: 'PAGO' },
            a_vencer: { color: '#2563eb', label: 'A VENCER' },
            sem_faturamento: { color: '#64748b', label: 'SEM FATURAMENTO' },
            ag_emissao_boleto: { color: '#64748b', label: 'SEM FATURAMENTO' },
            aguardando: { color: '#64748b', label: 'SEM FATURAMENTO' },
            atrasado: { color: '#dc2626', label: 'ATRASADO' },
            cancelado: { color: '#64748b', label: 'CANCELADO' }
        };
        const currentPdfStatus = statusColorsPdf[inv.status] || statusColorsPdf.a_vencer;
        const statusLabel = currentPdfStatus.label;
        const statusColor = currentPdfStatus.color;
        const subscriber = consumerUnit?.subscribers;

        const rawConsumo = Number(inv.consumo_kwh) || 0;
        const rawCompensado = Number(inv.consumo_compensado) || 0;
        const rawTarifa = Number(uc?.tarifa_concessionaria) || 0;
        const discountSnapshot = inv.desconto_aplicado !== undefined ? Number(inv.desconto_aplicado) : (Number(uc?.desconto_assinante) || 0);
        const multiplier = discountSnapshot > 1 ? discountSnapshot / 100 : discountSnapshot;
        
        // Calculations
        const consumoTotalReais = rawConsumo * rawTarifa;
        const economiaReais = rawCompensado * rawTarifa * multiplier;
        const energiaCompensadaReais = rawCompensado * rawTarifa * (1 - multiplier);
        const ip = Number(inv.iluminacao_publica) || 0;
        const tarifaMinimaExcedentes = naoCompensado(inv, rawTarifa).reais;
        const outros = Number(inv.outros_lancamentos) || 0;
        // Parcela nao repassada fica com a B2W: fora do PDF do assinante.
        const parcelamento = inv.parcelamento_repassado === false ? 0 : (Number(inv.parcelamento) || 0);
        const outrosTotal = tarifaMinimaExcedentes + outros + parcelamento;
        const totalCalculado = energiaCompensadaReais + ip + outrosTotal;

        const formatCurrency = (val) => {
            return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(val) || 0);
        };

        return (
            <div style={{
                width: '800px',
                minWidth: '800px',
                padding: '40px',
                background: '#f8fafc',
                boxSizing: 'border-box',
                fontFamily: "'Inter', 'Montserrat', 'Helvetica', 'Arial', sans-serif"
            }}>
                <div style={{
                    background: '#ffffff',
                    borderRadius: '16px',
                    border: '1px solid #e2e8f0',
                    overflow: 'hidden',
                    boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
                    width: '100%'
                }}>
                    <div style={{
                        padding: '16px 24px',
                        borderBottom: '1px solid #f1f5f9',
                        display: 'flex',
                        justifyContent: 'flex-start',
                        alignItems: 'center',
                        background: '#ffffff'
                    }}>
                        {branding?.logo_url ? (
                            <img src={branding.logo_url} alt={branding.company_name} style={{ maxHeight: '48px', maxWidth: '180px', objectFit: 'contain' }} />
                        ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontWeight: '700', color: '#003366', fontSize: '1.1rem' }}>
                                <FileText size={24} color="#FF6600" />
                                <span>{branding?.company_name || 'B2W Energia'}</span>
                            </div>
                        )}
                    </div>
                    <div style={{
                        backgroundColor: branding?.primary_color || '#003366',
                        padding: '20px 24px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <Info size={20} color="#ffffff" />
                            <h3 style={{ margin: 0, color: '#ffffff', fontSize: '1.1rem', fontWeight: 600 }}>Detalhamento da Fatura</h3>
                        </div>
                        <div style={{
                            height: '28px',
                            lineHeight: '28px',
                            padding: '0 16px',
                            borderRadius: '30px',
                            color: '#ffffff',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            backgroundColor: statusColor,
                            textAlign: 'center',
                            boxSizing: 'border-box',
                            display: 'block'
                        }}>
                            {statusLabel}
                        </div>
                    </div>
 
                    <div style={{
                        display: 'flex',
                        flexDirection: 'column',
                        padding: '24px',
                        gap: '24px',
                        boxSizing: 'border-box',
                        width: '100%',
                        background: '#ffffff'
                    }}>
                        {/* Subscriber Block (full width) */}
                        <div style={{
                            backgroundColor: '#f1f5f9',
                            padding: '20px 24px',
                            borderRadius: '12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                            boxSizing: 'border-box',
                            width: '100%',
                            fontSize: '0.85rem',
                            color: '#1e293b'
                        }}>
                            {/* Linha 1: UC */}
                            <div style={{ display: 'flex', gap: '4px' }}>
                                <span style={{ fontWeight: 700, color: '#64748b', textTransform: 'uppercase', minWidth: '130px' }}>Número da UC:</span>
                                <span style={{ fontWeight: 800, color: '#0f172a' }}>{uc?.numero_uc || 'N/A'}</span>
                            </div>
                            {/* Linha 2: Mês de Ref e Vencimento */}
                            <div style={{ display: 'flex', gap: '24px' }}>
                                <div style={{ display: 'flex', gap: '4px' }}>
                                    <span style={{ fontWeight: 700, color: '#64748b', textTransform: 'uppercase', minWidth: '130px' }}>Mês Referência:</span>
                                    <span style={{ fontWeight: 700 }}>{inv.mes_referencia ? `${inv.mes_referencia.split('-')[1]}/${inv.mes_referencia.split('-')[0]}` : 'N/A'}</span>
                                </div>
                                <div style={{ display: 'flex', gap: '4px' }}>
                                    <span style={{ fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Vencimento:</span>
                                    <span style={{ fontWeight: 800, color: '#dc2626' }}>
                                        {(() => {
                                            const rawVenc = inv.status !== 'sem_faturamento' ? getBoletoDueDate() : inv.vencimento;
                                            return rawVenc ? new Date(rawVenc + 'T12:00:00').toLocaleDateString('pt-BR') : 'N/A';
                                        })()}
                                    </span>
                                </div>
                            </div>
                            {/* Linha 3: Assinante */}
                            <div style={{ display: 'flex', gap: '4px' }}>
                                <span style={{ fontWeight: 700, color: '#64748b', textTransform: 'uppercase', minWidth: '130px' }}>Assinante:</span>
                                <span style={{ fontWeight: 800, color: '#0f172a', textTransform: 'uppercase' }}>
                                    {subscriber?.name || uc?.subscribers?.name || uc?.titular_conta || 'Assinante'}
                                </span>
                            </div>
                            {/* Linha 4: Endereço da UC Rua ou Avenida e numero */}
                            <div style={{ display: 'flex', gap: '4px' }}>
                                <span style={{ fontWeight: 700, color: '#64748b', textTransform: 'uppercase', minWidth: '130px' }}>Endereço:</span>
                                <span style={{ fontWeight: 600 }}>
                                    {uc?.address?.rua ? `${uc.address.rua}${uc.address.numero ? `, Nº ${uc.address.numero}` : ''}${uc.address.complemento ? ` - ${uc.address.complemento}` : ''}` : 'N/A'}
                                </span>
                            </div>
                            {/* Linha 5: Bairro */}
                            <div style={{ display: 'flex', gap: '4px' }}>
                                <span style={{ fontWeight: 700, color: '#64748b', textTransform: 'uppercase', minWidth: '130px' }}>Bairro:</span>
                                <span style={{ fontWeight: 600 }}>{uc?.address?.bairro || 'N/A'}</span>
                            </div>
                            {/* Linha 6: Cidade e UF */}
                            <div style={{ display: 'flex', gap: '4px' }}>
                                <span style={{ fontWeight: 700, color: '#64748b', textTransform: 'uppercase', minWidth: '130px' }}>Cidade/UF:</span>
                                <span style={{ fontWeight: 600 }}>{uc?.address?.cidade ? `${uc.address.cidade} - ${uc.address.uf || ''}` : 'N/A'}</span>
                            </div>
                            {/* Linha 7: Identificação */}
                            <div style={{ display: 'flex', gap: '4px' }}>
                                <span style={{ fontWeight: 700, color: '#64748b', textTransform: 'uppercase', minWidth: '130px' }}>Identificação:</span>
                                <span style={{ fontWeight: 600 }}>
                                    {(() => {
                                        const ident = uc?.identification || uc?.titular_conta || 'Unidade Consumidora';
                                        const parts = ident.split(/\s+/).filter(Boolean);
                                        return parts.length <= 2 ? ident : `${parts[0]} ${parts[1]}`;
                                    })()}
                                </span>
                            </div>
                        </div>

                        {/* Composição da Fatura (extending full width) */}
                        <div style={{ width: '100%' }}>
                            <h4 style={{ fontSize: '0.85rem', fontWeight: 800, color: '#1e293b', textTransform: 'uppercase', marginTop: 0, marginBottom: '8px', borderBottom: '2px solid #cbd5e1', paddingBottom: '4px' }}>
                                Composição da Fatura
                            </h4>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                                <thead>
                                    <tr style={{ borderBottom: '1px solid #cbd5e1', textAlign: 'left', color: '#64748b', fontWeight: 700 }}>
                                        <th style={{ padding: '6px 0', fontSize: '0.72rem', textTransform: 'uppercase' }}>Descrição do Lançamento</th>
                                        <th style={{ padding: '6px 0', textAlign: 'center', fontSize: '0.72rem', textTransform: 'uppercase' }}>Quantitativo</th>
                                        <th style={{ padding: '6px 0', textAlign: 'right', fontSize: '0.72rem', textTransform: 'uppercase' }}>Valores</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '8px 0' }}>
                                            <div style={{ fontWeight: 'bold', color: '#1e293b' }}>Consumo total</div>
                                            <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '2px' }}>({rawConsumo} x R$ {rawTarifa.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })})</div>
                                        </td>
                                        <td style={{ padding: '8px 0', textAlign: 'center', color: '#1e293b', fontWeight: '600' }}>{rawConsumo} kwh</td>
                                        <td style={{ padding: '8px 0', textAlign: 'right', fontWeight: 'bold', color: '#1e293b' }}>{formatCurrency(consumoTotalReais)}*</td>
                                    </tr>
                                    <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '8px 0' }}>
                                            <div style={{ fontWeight: 'bold', color: '#1e293b' }}>Energia Compensada</div>
                                        </td>
                                        <td style={{ padding: '8px 0', textAlign: 'center', color: '#166534', fontWeight: '600' }}>- {rawCompensado} kwh</td>
                                        <td style={{ padding: '8px 0', textAlign: 'right', fontWeight: 'bold', color: '#166534' }}>{formatCurrency(energiaCompensadaReais)}</td>
                                    </tr>
                                    <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '8px 0' }}>
                                            <div style={{ fontWeight: 'bold', color: '#1e293b' }}>Iluminação Pública</div>
                                        </td>
                                        <td style={{ padding: '8px 0', textAlign: 'center', color: '#64748b' }}>—</td>
                                        <td style={{ padding: '8px 0', textAlign: 'right', fontWeight: 'bold', color: '#1e293b' }}>{formatCurrency(ip)}</td>
                                    </tr>
                                    <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '8px 0' }}>
                                            <div style={{ fontWeight: 'bold', color: '#1e293b' }}>Tarifa Mínima / Excedentes</div>
                                        </td>
                                        <td style={{ padding: '8px 0', textAlign: 'center', color: '#64748b' }}>—</td>
                                        <td style={{ padding: '8px 0', textAlign: 'right', fontWeight: 'bold', color: '#1e293b' }}>{formatCurrency(tarifaMinimaExcedentes)}</td>
                                    </tr>
                                    <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '8px 0' }}>
                                            <div style={{ fontWeight: 'bold', color: '#1e293b' }}>Multas / Juros / Bandeiras / Outros</div>
                                        </td>
                                        <td style={{ padding: '8px 0', textAlign: 'center', color: '#64748b' }}>—</td>
                                        <td style={{ padding: '8px 0', textAlign: 'right', fontWeight: 'bold', color: '#1e293b' }}>{formatCurrency(outros)}</td>
                                    </tr>
                                    {parcelamento > 0 && (
                                        <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                            <td style={{ padding: '8px 0' }}>
                                                <div style={{ fontWeight: 'bold', color: '#1e293b' }}>Parcelamento</div>
                                            </td>
                                            <td style={{ padding: '8px 0', textAlign: 'center', color: '#64748b' }}>—</td>
                                            <td style={{ padding: '8px 0', textAlign: 'right', fontWeight: 'bold', color: '#1e293b' }}>{formatCurrency(parcelamento)}</td>
                                        </tr>
                                    )}
                                    {/* Summary Rows Inside Table */}
                                    <tr style={{ borderBottom: '1px solid #cbd5e1', fontWeight: 'bold', background: '#f8fafc' }}>
                                        <td style={{ padding: '8px 8px' }}>Consumo R$</td>
                                        <td style={{ padding: '8px 0', textAlign: 'center', color: '#64748b' }}>—</td>
                                        <td style={{ padding: '8px 8px', textAlign: 'right' }}>{formatCurrency(totalCalculado + economiaReais)}</td>
                                    </tr>
                                    <tr style={{ borderBottom: '1px solid #cbd5e1', fontWeight: 'bold', color: '#166534', background: '#f8fafc' }}>
                                        <td style={{ padding: '8px 8px' }}>Desconto R$</td>
                                        <td style={{ padding: '8px 0', textAlign: 'center' }}>—</td>
                                        <td style={{ padding: '8px 8px', textAlign: 'right' }}>-{formatCurrency(economiaReais)}</td>
                                    </tr>
                                    <tr style={{ fontWeight: '900', color: '#1e3a8a', background: '#eff6ff' }}>
                                        <td style={{ padding: '8px 8px', borderRadius: '4px 0 0 4px' }}>Valor a Pagar R$</td>
                                        <td style={{ padding: '8px 0', textAlign: 'center' }}>—</td>
                                        <td style={{ padding: '8px 8px', textAlign: 'right', borderRadius: '0 4px 4px 0' }}>{formatCurrency(totalCalculado)}</td>
                                    </tr>
                                </tbody>
                            </table>
                            <div style={{ fontSize: '0.65rem', color: '#64748b', fontStyle: 'italic', marginTop: '6px', borderBottom: '1px solid #cbd5e1', paddingBottom: '6px' }}>
                                * Valor calculado com base na tarifa cheia da concessionária.
                            </div>
                        </div>

                        {/* Valor a Pagar Box (extending full width) */}
                        <div style={{
                            marginTop: '8px',
                            padding: '16px 20px',
                            borderRadius: '12px',
                            background: '#eff6ff',
                            border: '1.5px solid #bfdbfe',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                            boxSizing: 'border-box',
                            width: '100%'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', fontWeight: 'bold', color: '#1e3a8a' }}>
                                <span>Consumo R$</span>
                                <span>{formatCurrency(totalCalculado + economiaReais)}</span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', fontWeight: 'bold', color: '#166534' }}>
                                <span>Desconto {discountSnapshot}% R$</span>
                                <span>-{formatCurrency(economiaReais)}</span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.2rem', fontWeight: '900', color: '#1e3a8a', borderTop: '1px dashed #bfdbfe', paddingTop: '8px', marginTop: '4px' }}>
                                <span>Valor a Pagar R$</span>
                                <span>{formatCurrency(totalCalculado)}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    const statusColors = {
        pago: { bg: '#dcfce7', text: '#166534', label: 'PAGO' },
        a_vencer: { bg: '#eff6ff', text: '#1d4ed8', label: 'A VENCER' },
        atrasado: { bg: '#fee2e2', text: '#991b1b', label: 'ATRASADO' },
        cancelado: { bg: '#f1f5f9', text: '#475569', label: 'CANCELADO' },
        cancelada: { bg: '#f1f5f9', text: '#475569', label: 'CANCELADO' },
        sem_faturamento: { bg: '#f3f4f6', text: '#6b7280', label: 'SEM FATURAMENTO' },
        ag_emissao_boleto: { bg: '#f3f4f6', text: '#6b7280', label: 'SEM FATURAMENTO' },
        aguardando: { bg: '#f3f4f6', text: '#6b7280', label: 'SEM FATURAMENTO' }
    };

        const getUtilityDueDate = () => {
            const dateStr = invoice.vencimento_concessionaria || invoice.vencimento;
            if (!dateStr) return 'N/A';
            // Mostrar a data exata da fatura, sem forçar o dia do cadastro da UC
            // Isso evita confusão quando o usuário edita a data e a UI continua mostrando a antiga
            return new Date(dateStr + 'T12:00:00').toLocaleDateString('pt-BR');
        };

        return (
            <div className="modal-overlay" style={{
                position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center',
                justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(4px)'
            }}>
                <div className="modal-content" style={{
                    // Mais largo para os blocos irem lado a lado: os dois status,
                    // as quatro datas numa linha e os dois valores. Abaixo de
                    // ~900px a grade volta a empilhar (auto-fit).
                    //
                    // maxWidth precisa vir aqui: a regra global `.modal-content`
                    // (src/index.css) limita todo modal a 600px, e sem este
                    // override o resumo encolhia para uma coluna estreita.
                    backgroundColor: 'white', borderRadius: '20px', width: '96vw', maxWidth: '1240px',
                    maxHeight: '94vh', overflowY: 'auto', position: 'relative', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)'
                }}>
                    <div style={{ position: 'absolute', top: '1.5rem', right: '1.5rem', display: 'flex', gap: '0.75rem', zIndex: 10, alignItems: 'center' }}>
                        {onOpenSandbox && (
                            <button 
                                onClick={() => onOpenSandbox(resolvedUcId, invoice.mes_referencia)}
                                title="Fazer Leitura OCR (Sandbox)"
                                style={{ 
                                    background: '#f0fdf4', 
                                    border: '1.5px solid #bbf7d0', 
                                    borderRadius: '8px', 
                                    padding: '0.5rem 0.75rem', 
                                    cursor: 'pointer', 
                                    color: '#16a34a', 
                                    display: 'flex', 
                                    alignItems: 'center', 
                                    gap: '0.4rem', 
                                    fontWeight: 'bold', 
                                    fontSize: '0.85rem',
                                    transition: 'all 0.2s'
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.background = '#dcfce7';
                                    e.currentTarget.style.borderColor = '#86efac';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.background = '#f0fdf4';
                                    e.currentTarget.style.borderColor = '#bbf7d0';
                                }}
                            >
                                <FileText size={18} />
                                Fazer Leitura OCR
                            </button>
                        )}
                        {podeEscrever && (
                        <button
                            onClick={handleDelete}
                            title="Excluir Fatura"
                            style={{ background: '#fee2e2', border: 'none', borderRadius: '8px', padding: '0.5rem', cursor: 'pointer', color: '#dc2626', display: 'flex', alignItems: 'center' }}
                        >
                            <Trash2 size={20} />
                        </button>
                        )}
                        {podeEscrever && (
                        <button
                            onClick={handleToggleEdit}
                            title={isEditing ? "Cancelar Edição" : "Editar Fatura"}
                            style={{ background: isEditing ? '#f1f5f9' : '#eff6ff', border: 'none', borderRadius: '8px', padding: '0.5rem', cursor: 'pointer', color: isEditing ? '#64748b' : '#2563eb', display: 'flex', alignItems: 'center' }}
                        >
                            {isEditing ? <RotateCcw size={20} /> : <Pencil size={20} />}
                        </button>
                        )}
                        <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                            <X size={24} />
                        </button>
                    </div>
    
                    <div style={{ padding: '2rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' }}>
                            <div style={{ padding: '0.5rem', background: (branding?.primary_color || '#003366') + '10', borderRadius: '10px' }}>
                                <FileText size={24} color={branding?.primary_color || '#003366'} />
                            </div>
                            <div>
                                <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1e293b', margin: 0 }}>
                                    {isEditing ? 'Editando Fatura de Energia' : 'Resumo da Conta de Energia'}
                                </h2>
                                <p style={{ fontSize: '0.875rem', color: '#64748b', margin: 0 }}>
                                    {isEditing ? 'Altere os dados técnicos e financeiros abaixo' : 'Detalhamento técnico e financeiro'}
                                </p>
                            </div>
                        </div>

                        {/* Os dois status lado a lado: conta de energia (o que a B2W deve
                            a concessionaria) e fatura do assinante (o que ele deve a B2W). */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '1rem', marginBottom: '1.5rem', alignItems: 'stretch' }}>
                        {/* Status da Conta de Energia (Bloco 1) */}
                        <div style={{ 
                            background: '#f1f5f9', 
                            padding: '1rem', 
                            borderRadius: '16px', 
                            border: '1px solid #e2e8f0'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Status da Conta de energia</span>
                                {updatingStatus && <span style={{ fontSize: '0.7rem', color: '#3b82f6' }}>Salvando...</span>}
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.25rem', background: 'white', padding: '0.25rem', borderRadius: '12px', marginBottom: '1rem' }}>
                                 {(() => {
                                     const today = new Date();
                                     today.setHours(0, 0, 0, 0);
                                     // Parse as local date to avoid timezone issues with YYYY-MM-DD
                                     const dueDateStr = invoice.vencimento_concessionaria || invoice.vencimento;
                                     const dueDate = dueDateStr ? new Date(dueDateStr + 'T12:00:00') : null;
                                     const isPastDue = dueDate && dueDate < today;
                                     
                                     const pendenteOption = isPastDue 
                                         ? { id: 'atrasada', label: 'Atrasada', color: '#dc2626' }
                                         : { id: 'a_vencer', label: 'A Vencer', color: '#2563eb' };

                                     return [
                                         pendenteOption,
                                         { id: 'inconsistente', label: 'Inconsistente', color: '#ea580c' },
                                         { id: 'contestada', label: 'Contestada', color: '#7c3aed' },
                                         { id: 'inconsistente_pago', label: 'Inconsistente Pago', color: ENERGY_PAID_DIVERGENT.inconsistente_pago.color },
                                         { id: 'contestada_pago', label: 'Contestado Pago', color: ENERGY_PAID_DIVERGENT.contestada_pago.color },
                                         { id: 'parcelada', label: 'Parcelada', color: '#ca8a04' },
                                         { id: 'pago', label: 'Pago', color: '#166534' }
                                     ].map(s => (
                                         <button
                                             key={s.id}
                                         onClick={() => handleUpdateEnergyStatus(s.id)}
                                         // Inclui "marcar conta como paga": escrita em
                                         // `invoices`, fechada ao papel nao interno.
                                         disabled={updatingStatus || !podeEscrever}
                                         style={{
                                             padding: '0.5rem 0.1rem',
                                             borderRadius: '8px',
                                             border: 'none',
                                             fontSize: '0.75rem',
                                             fontWeight: energyStatus === s.id ? '800' : '600',
                                             cursor: 'pointer',
                                             transition: 'all 0.2s',
                                             background: energyStatus === s.id ? s.color : 'transparent',
                                             color: energyStatus === s.id ? 'white' : '#64748b',
                                             boxShadow: energyStatus === s.id ? `0 4px 12px ${s.color}40` : 'none',
                                             whiteSpace: 'nowrap',
                                             textAlign: 'center'
                                         }}
                                     >
                                         {s.label}
                                     </button>
                                 ))})()}
                             </div>

                             {/* Titular e UC Info */}
                             <div style={{ padding: '0.75rem', background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                 <div>
                                     <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginRight: '0.5rem' }}>Titular da conta de energia na concessionária:</span>
                                     <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.9rem' }}>
                                         {consumerUnit?.titular_fatura?.name || consumerUnit?.titular_conta || 'Não informado'}
                                     </span>
                                 </div>
                                 <div>
                                     <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginRight: '0.5rem' }}>CPF/CNPJ:</span>
                                     <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.9rem' }}>
                                         {consumerUnit?.titular_fatura?.cpf_cnpj || 'Não informado'}
                                     </span>
                                 </div>
                                 <div style={{ marginTop: '0.25rem', paddingTop: '0.5rem', borderTop: '1px solid #e2e8f0' }}>
                                     <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginRight: '0.5rem' }}>UC:</span>
                                     <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.9rem' }}>{consumerUnit?.numero_uc || 'Não informado'}</span>
                                 </div>
                             </div>

                             {['inconsistente', 'inconsistente_pago'].includes(energyStatus) && linkedProtocol && (
                                 <div style={{ marginTop: '0.85rem', borderTop: '1px dashed #e2e8f0', paddingTop: '0.85rem', display: 'flex', justifyContent: 'center' }}>
                                     <button
                                         onClick={() => setIsProtocolModalOpen(true)}
                                         style={{
                                             display: 'inline-flex',
                                             alignItems: 'center',
                                             gap: '0.5rem',
                                             background: '#fff7ed',
                                             border: '1px solid #fed7aa',
                                             borderRadius: '8px',
                                             padding: '0.5rem 1rem',
                                             color: '#ea580c',
                                             fontSize: '0.8rem',
                                             fontWeight: 'bold',
                                             cursor: 'pointer',
                                             boxShadow: '0 2px 4px rgba(234, 88, 12, 0.05)',
                                             transition: 'all 0.2s',
                                             width: '100%',
                                             justifyContent: 'center'
                                         }}
                                         onMouseEnter={e => {
                                             e.currentTarget.style.background = '#ffedd5';
                                             e.currentTarget.style.borderColor = '#fdba74';
                                         }}
                                         onMouseLeave={e => {
                                             e.currentTarget.style.background = '#fff7ed';
                                             e.currentTarget.style.borderColor = '#fed7aa';
                                         }}
                                     >
                                         <ExternalLink size={14} />
                                         Validar e Complementar Informações
                                     </button>
                                 </div>
                             )}
                        </div>

                        {/* Status da Fatura do Assinante (Bloco 2) */}
                        <div style={{ 
                            background: '#f8fafc', 
                            padding: '1rem', 
                            borderRadius: '16px', 
                            border: '1px solid #e2e8f0'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Status da Fatura do Assinante</span>
                                {updatingFaturaStatus && <span style={{ fontSize: '0.7rem', color: '#3b82f6' }}>Salvando...</span>}
                            </div>
                            
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.25rem', background: 'white', padding: '0.25rem', borderRadius: '12px', marginBottom: '1rem' }}>
                                {[
                                    { id: 'sem_faturamento', label: 'Sem Faturamento', color: '#2563eb' },
                                    { id: 'a_vencer', label: 'A Vencer', color: '#854d0e' },
                                    { id: 'atrasado', label: 'Atrasado', color: '#dc2626' },
                                    { id: 'confirmado', label: 'Confirmado', color: '#0891b2' },
                                    { id: 'pago', label: 'Pago', color: '#166534' },
                                    { id: 'cancelado', label: 'Cancelado', color: '#64748b' }
                                ].map(s => (
                                    <button
                                        key={s.id}
                                        onClick={() => handleUpdateFaturaStatus(s.id)}
                                        // As faixas de status ficam visiveis para todo mundo
                                        // (sao a leitura do estado da fatura), mas so' papel
                                        // interno clica. O banco recusa a escrita de qualquer
                                        // forma; aqui o botao apenas nao finge que aceita.
                                        disabled={updatingFaturaStatus || !podeEscrever}
                                        style={{
                                            padding: '0.5rem 0.1rem',
                                            borderRadius: '8px',
                                            border: 'none',
                                            fontSize: '0.75rem',
                                            fontWeight: faturaStatus === s.id ? '800' : '600',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s',
                                            background: faturaStatus === s.id ? s.color : 'transparent',
                                            color: faturaStatus === s.id ? 'white' : '#64748b',
                                            boxShadow: faturaStatus === s.id ? `0 4px 12px ${s.color}40` : 'none',
                                            whiteSpace: 'nowrap',
                                            textAlign: 'center'
                                        }}
                                    >
                                        {s.label}
                                    </button>
                                ))}
                            </div>

                            {/* Assinante, Identificação e Endereço Info */}
                            <div style={{ padding: '0.75rem', background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                <div>
                                    <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginRight: '0.5rem' }}>Nome do Assinante:</span>
                                    <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.9rem' }}>{consumerUnit?.subscribers?.name || 'Assinante'}</span>
                                </div>
                                
                                <div>
                                    <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginRight: '0.5rem' }}>Identificação da Fatura:</span>
                                    <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.9rem' }}>
                                        {(() => {
                                            const ident = consumerUnit?.identification || consumerUnit?.titular_conta || 'Unidade Consumidora';
                                            const parts = ident.split(/\s+/).filter(Boolean);
                                            return parts.length <= 2 ? ident : `${parts[0]} ${parts[1]}`;
                                        })()}
                                    </span>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'flex-start' }}>
                                    <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginRight: '0.5rem', marginTop: '0.15rem' }}>Endereço da UC:</span>
                                    <span style={{ fontWeight: 600, color: '#475569', fontSize: '0.85rem' }}>
                                        {consumerUnit?.address?.rua ? `${consumerUnit.address.rua}${consumerUnit.address.numero ? `, Nº ${consumerUnit.address.numero}` : ''}${consumerUnit.address.complemento ? ` - ${consumerUnit.address.complemento}` : ''} - ${consumerUnit.address.bairro || ''} - ${consumerUnit.address.cidade ? `${consumerUnit.address.cidade}/${consumerUnit.address.uf || ''}` : ''}` : 'Não informado'}
                                    </span>
                                </div>
                            </div>
                        </div>
                        </div>
    
                        {/* Datas: vencimento, referencia e as duas leituras numa linha */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                            <div style={{ background: '#f8fafc', padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '0.65rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Vencimento</div>
                                {isEditing ? (
                                    <input 
                                        type="date" 
                                        value={editData.vencimento_concessionaria} 
                                        onChange={e => handleEditChange('vencimento_concessionaria', e.target.value)}
                                        style={{ width: '100%', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '0.2rem 0.5rem', fontSize: '0.9rem', marginTop: '0.25rem' }}
                                    />
                                ) : (
                                    <div style={{ fontWeight: 800, color: '#ef4444', fontSize: '1.1rem' }}>
                                        {getUtilityDueDate()}
                                    </div>
                                )}
                            </div>
                            <div style={{ background: '#f0fdf4', padding: '1rem', borderRadius: '12px', border: '1px solid #dcfce7' }}>
                                <div style={{ fontSize: '0.65rem', color: '#166534', fontWeight: 700, textTransform: 'uppercase' }}>Mês Referência</div>
                                {isEditing ? (
                                    <input 
                                        type="month" 
                                        value={editData.mes_referencia} 
                                        onChange={e => handleEditChange('mes_referencia', e.target.value)}
                                        style={{ width: '100%', border: '1px solid #bbf7d0', borderRadius: '6px', padding: '0.2rem 0.5rem', fontSize: '0.9rem', marginTop: '0.25rem' }}
                                    />
                                ) : (
                                    <div style={{ fontWeight: 800, color: '#166534', fontSize: '1.1rem' }}>
                                        {invoice.mes_referencia ? (() => {
                                            const [year, month] = invoice.mes_referencia.split('-');
                                            return new Date(year, parseInt(month) - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
                                        })() : 'N/A'}
                                    </div>
                                )}
                            </div>
                            <div style={{ background: '#f8fafc', padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '0.65rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Leitura Anterior</div>
                                {isEditing ? (
                                    <input 
                                        type="date" 
                                        value={editData.data_leitura_anterior || ''} 
                                        onChange={e => handleEditChange('data_leitura_anterior', e.target.value)}
                                        style={{ width: '100%', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '0.2rem 0.5rem', fontSize: '0.9rem', marginTop: '0.25rem' }}
                                    />
                                ) : (
                                    <div style={{ fontWeight: 800, color: '#1e293b', fontSize: '1.1rem' }}>
                                        {invoice.data_leitura_anterior ? new Date(invoice.data_leitura_anterior + 'T12:00:00').toLocaleDateString('pt-BR') : 'N/A'}
                                    </div>
                                )}
                            </div>
                            <div style={{ background: '#f8fafc', padding: '1rem', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '0.65rem', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Leitura Atual</div>
                                {isEditing ? (
                                    <input 
                                        type="date" 
                                        value={editData.data_leitura || ''} 
                                        onChange={e => handleEditChange('data_leitura', e.target.value)}
                                        style={{ width: '100%', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '0.2rem 0.5rem', fontSize: '0.9rem', marginTop: '0.25rem' }}
                                    />
                                ) : (
                                    <div style={{ fontWeight: 800, color: '#1e293b', fontSize: '1.1rem' }}>
                                        {invoice.data_leitura ? new Date(invoice.data_leitura + 'T12:00:00').toLocaleDateString('pt-BR') : 'N/A'}
                                    </div>
                                )}
                            </div>
                        </div>

                    {/* Detalhamento de Consumo */}
                    <div style={{ 
                        background: 'white', padding: '1.5rem', borderRadius: '16px', 
                        border: '1px solid #e2e8f0', marginBottom: '2rem',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                    }}>
                        <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.85rem', color: '#475569', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            Composição da Fatura
                        </h4>
                        
                        {isEditing ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748b', alignItems: 'center' }}>
                                    <span>Consumo Total (kWh):</span>
                                    <input type="number" value={editData.consumo_kwh} onChange={e => handleEditChange('consumo_kwh', e.target.value)} style={{ width: '80px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem' }} />
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748b', alignItems: 'center' }}>
                                    <span>Energia Injetada:</span>
                                    <input type="number" value={editData.energia_injetada} onChange={e => handleEditChange('energia_injetada', e.target.value)} style={{ width: '80px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem' }} />
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748b', alignItems: 'center' }}>
                                    <span>Energia Compensada:</span>
                                    <input type="number" value={editData.consumo_compensado} onChange={e => handleEditChange('consumo_compensado', e.target.value)} style={{ width: '80px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem' }} />
                                </div>
                                {(consumerUnit?.geracao_propria || Number(invoice.compensado_proprio_kwh) > 0) && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748b', alignItems: 'center' }}>
                                        <label htmlFor="resumo-compensado-proprio">Geração Própria:</label>
                                        <input id="resumo-compensado-proprio" type="number" value={editData.compensado_proprio_kwh} onChange={e => handleEditChange('compensado_proprio_kwh', e.target.value)} style={{ width: '80px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem 0.4rem' }} />
                                    </div>
                                )}
                                <hr style={{ border: 'none', borderTop: '1px dashed #e2e8f0', margin: '0.25rem 0' }} />
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748b', alignItems: 'center' }}>
                                    <span>Consumo em Reais:</span>
                                    <input type="number" step="0.01" value={editData.consumo_reais} onChange={e => handleEditChange('consumo_reais', e.target.value)} style={{ width: '100px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem' }} />
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748b', alignItems: 'center' }}>
                                    <span>Iluminação Pública:</span>
                                    <input type="number" step="0.01" value={editData.iluminacao_publica} onChange={e => handleEditChange('iluminacao_publica', e.target.value)} style={{ width: '100px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem' }} />
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748b', alignItems: 'center' }}>
                                    <span>Tarifa Mínima / Multas / Juros / Bandeiras / Outros:</span>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                        <input type="number" step="0.01" value={editData.tarifa_minima} onChange={e => handleEditChange('tarifa_minima', e.target.value)} style={{ width: '80px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem' }} placeholder="Min" title="Tarifa Mínima" />
                                        <input type="number" step="0.01" value={editData.outros_lancamentos} onChange={e => handleEditChange('outros_lancamentos', e.target.value)} style={{ width: '80px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem' }} placeholder="Outros" title="Outros Lançamentos (Multas, Juros, Bandeiras)" />
                                    </div>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#64748b', alignItems: 'center', marginTop: '0.5rem' }}>
                                    <span>Parcelamento:</span>
                                    <input type="number" step="0.01" value={editData.parcelamento} onChange={e => handleEditChange('parcelamento', e.target.value)} style={{ width: '100px', border: '1px solid #cbd5e1', borderRadius: '4px', textAlign: 'right', padding: '0.2rem' }} />
                                </div>
                                {Number(editData.parcelamento) > 0 && (
                                    <label style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.4rem', fontSize: '0.8rem', color: '#64748b', alignItems: 'center', cursor: 'pointer' }}>
                                        <input type="checkbox" checked={editData.parcelamento_repassado} onChange={e => handleEditChange('parcelamento_repassado', e.target.checked)} />
                                        Repassar parcelamento ao assinante
                                    </label>
                                )}
                            </div>
                        ) : (() => {
                            const discount = invoice.desconto_aplicado !== undefined ? invoice.desconto_aplicado : (consumerUnit?.desconto_assinante || 0);
                            
                            const consumoKwh = Number(invoice.consumo_kwh) || 0;
                            const consumoReais = Number(invoice.consumo_reais) || 0;
                            const ip = Number(invoice.iluminacao_publica) || 0;
                            const valorConcessionaria = Number(invoice.valor_concessionaria) || 0;
                            const parcelamentoVal = Number(invoice.parcelamento) || 0;
                            
                            const tarifaMinimaVal = Number(invoice.tarifa_minima) || 0;
                            const outrosVal = Number(invoice.outros_lancamentos) || 0;
                            
                            // "Outros": se valor_concessionaria for maior que consumo+IP, a diferença é algum encargo extra (ex: Bandeira).
                            // Se for menor, a diferença negativa é a Energia Injetada, então usamos os valores reais do banco.
                            let calcOutros = valorConcessionaria - consumoReais - ip - parcelamentoVal;
                            let finalTarifaMinima = tarifaMinimaVal;
                            let finalOutros = outrosVal;
                            
                            if (calcOutros > 0 && tarifaMinimaVal === 0 && outrosVal === 0) {
                                // Backward compatibility if db doesn't have them split
                                finalOutros = calcOutros;
                            }
                            // O assinante deve receber desconto ESTRITAMENTE sobre a energia compensada informada.
                            // Se a concessionária não compensou por erro, a B2W deve editar a fatura manualmente e informar o valor.
                            const consumoCompensadoKwh = Number(invoice.consumo_compensado) || 0;
                            
                            const d = decomporFatura(invoice, discount);
                            const valorDesconto = d.desconto;
                            const compensadaBruta = d.compensadaBruta;
                            const consumoNaoCompensadoKwh = d.naoCompensadoKwh;
                            const calcConcessionariaSum = d.total;

                            // Sem compensacao a energia nao foi compensada coisa
                            // nenhuma -- e consumo puro, pago a tarifa cheia. A
                            // tabela chamava tudo de "energia compensada" e
                            // mostrava "0 kwh" ao lado do valor, enquanto os kWh
                            // reais apareciam na linha da tarifa minima, essa com
                            // R$ 0,00. Na UC 7030765391 dava "0 kwh / R$ 435,62"
                            // e "421 kwh / R$ 0,00" na linha de baixo.
                            const semCompensacao = d.compensadoKwh === 0 && compensadaBruta > 0;
                            const rotuloEnergia = semCompensacao ? 'Energia (sem compensação)' : 'Energia compensada';
                            const qtdEnergia = semCompensacao ? d.consumoKwh : d.compensadoKwh;

                            return (
                                <div style={{ marginBottom: '1.5rem' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '0.5rem' }}>
                                        <thead>
                                            <tr style={{ borderBottom: '2px solid #e2e8f0', textAlign: 'left' }}>
                                                <th style={{ padding: '0.5rem 0', color: '#475569', fontSize: '0.75rem', fontWeight: '800', textTransform: 'uppercase', verticalAlign: 'middle' }}>Descrição do lançamento</th>
                                                <th style={{ padding: '0.5rem 0', color: '#475569', fontSize: '0.75rem', fontWeight: '800', textTransform: 'uppercase', textAlign: 'center', verticalAlign: 'middle' }}>Quantitativo</th>
                                                <th style={{ padding: '0.5rem 0', color: '#475569', fontSize: '0.75rem', fontWeight: '800', textTransform: 'uppercase', textAlign: 'right', verticalAlign: 'middle' }}>Valores</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', fontWeight: '500', verticalAlign: 'middle' }}>
                                                    <div>
                                                        <span style={{ color: '#1e293b', fontWeight: '600' }}>{rotuloEnergia}</span>
                                                    </div>
                                                </td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#1e293b', fontWeight: '700', textAlign: 'center', verticalAlign: 'middle' }}>{qtdEnergia} kwh</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#1e293b', fontWeight: '700', textAlign: 'right', verticalAlign: 'middle' }}>
                                                    {formatCurrency(compensadaBruta)}
                                                </td>
                                            </tr>
                                            <tr style={{ borderBottom: '1px solid #f1f5f9', display: valorDesconto > 0 ? undefined : 'none' }}>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', fontWeight: '500', verticalAlign: 'middle' }}>Energia Compensada Desc. {discount}% -</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#16a34a', fontWeight: '700', textAlign: 'center', verticalAlign: 'middle' }}>- {consumoCompensadoKwh} kwh</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#16a34a', fontWeight: '700', textAlign: 'right', verticalAlign: 'middle' }}>- {formatCurrency(valorDesconto)}</td>
                                            </tr>
                                            {Number(invoice.compensado_proprio_kwh) > 0 && (
                                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                                    <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', fontWeight: '500', verticalAlign: 'middle' }}>Geração própria no imóvel</td>
                                                    <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#1e293b', fontWeight: '700', textAlign: 'center', verticalAlign: 'middle' }}>{Number(invoice.compensado_proprio_kwh)} kwh</td>
                                                    <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', textAlign: 'right', verticalAlign: 'middle' }}>não cobrada</td>
                                                </tr>
                                            )}
                                            <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', fontWeight: '500', verticalAlign: 'middle' }}>Iluminação Pública</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', textAlign: 'center', verticalAlign: 'middle' }}>—</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#1e293b', fontWeight: '700', textAlign: 'right', verticalAlign: 'middle' }}>{formatCurrency(ip)}</td>
                                            </tr>
                                            <tr style={{ borderBottom: '1px solid #f1f5f9', display: finalTarifaMinima > 0 ? undefined : 'none' }}>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', fontWeight: '500', verticalAlign: 'middle' }}>Tarifa Mínima / Excedentes</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#1e293b', fontWeight: '700', textAlign: 'center', verticalAlign: 'middle' }}>{finalTarifaMinima > 0 && consumoNaoCompensadoKwh > 0 ? `${consumoNaoCompensadoKwh} kwh` : '—'}</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#1e293b', fontWeight: '700', textAlign: 'right', verticalAlign: 'middle' }}>{formatCurrency(finalTarifaMinima)}</td>
                                            </tr>
                                            <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', fontWeight: '500', verticalAlign: 'middle' }}>Multas / Juros / Bandeiras / Outros</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', textAlign: 'center', verticalAlign: 'middle' }}>—</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#1e293b', fontWeight: '700', textAlign: 'right', verticalAlign: 'middle' }}>{formatCurrency(finalOutros)}</td>
                                            </tr>
                                            {parcelamentoVal > 0 && invoice.parcelamento_repassado !== false && (
                                                <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
                                                    <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', fontWeight: '500', verticalAlign: 'middle' }}>Parcelamento</td>
                                                    <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', textAlign: 'center', verticalAlign: 'middle' }}>—</td>
                                                    <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#1e293b', fontWeight: '700', textAlign: 'right', verticalAlign: 'middle' }}>{formatCurrency(parcelamentoVal)}</td>
                                                </tr>
                                            )}
                                            <tr style={{ borderBottom: '2px solid #e2e8f0', background: '#f8fafc' }}>
                                                <td style={{ padding: '0.75rem 0 0.75rem 0.5rem', fontSize: '0.85rem', color: '#0f172a', fontWeight: '800', verticalAlign: 'middle' }}>Total de Lançamentos</td>
                                                <td style={{ padding: '0.75rem 0', fontSize: '0.85rem', color: '#64748b', textAlign: 'center', verticalAlign: 'middle' }}>—</td>
                                                <td style={{ padding: '0.75rem 0.5rem 0.75rem 0', fontSize: '0.9rem', color: d.confere ? '#0f172a' : '#b91c1c', fontWeight: '800', textAlign: 'right', verticalAlign: 'middle' }}>{formatCurrency(calcConcessionariaSum)}</td>
                                            </tr>
                                        </tbody>
                                    </table>

                                    {!d.confere && (
                                        <div style={{
                                            marginTop: '0.75rem', padding: '0.75rem 0.9rem',
                                            background: '#fef2f2', border: '1px solid #fecaca',
                                            borderRadius: '10px', fontSize: '0.8rem', color: '#7f1d1d'
                                        }}>
                                            <strong style={{ display: 'block', marginBottom: '0.25rem' }}>
                                                {d.naoApurada
                                                    ? 'Fatura ainda não calculada.'
                                                    : 'A composição não fecha com a conta da concessionária.'}
                                            </strong>
                                            {d.naoApurada
                                                ? 'A energia não tem valor apurado, então a soma abaixo é apenas parcial.'
                                                : `Soma das linhas ${formatCurrency(d.total)} contra ${formatCurrency(d.valorConcessionaria)} da conta — diferença de ${formatCurrency(Math.abs(d.diferenca))}. Esta UC não teve compensação no período, então as duas deveriam ser iguais.`}
                                            {' '}Não emita boleto por este número.
                                        </div>
                                    )}

                                    <div style={{ marginTop: '0.5rem', fontSize: '0.72rem', color: '#94a3b8', fontStyle: 'italic' }}>
                                        * A composição reflete o desconto de {discount}% aplicado sobre a energia compensada.
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Os dois valores lado a lado: o que a B2W paga a concessionaria e o
                            que o assinante paga a B2W. Nunca se misturam (PRODUCT.md).

                            Cada bloco tem as mesmas quatro linhas -- titulo, valor, acoes,
                            nota -- e herda as linhas da grade de fora (subgrid). Assim o
                            valor e os botoes ficam na mesma altura nos dois blocos mesmo
                            quando um titulo quebra em duas linhas e o outro nao. */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', columnGap: '1rem', rowGap: '1rem', alignItems: 'start' }}>
                        {(() => {
                            const cartao = {
                                padding: '1.25rem',
                                borderRadius: '16px',
                                background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)',
                                border: '1px solid #e2e8f0',
                                boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)',
                                display: 'grid',
                                gridTemplateRows: 'subgrid',
                                gridRow: 'span 4',
                                rowGap: '0.6rem',
                                alignSelf: 'stretch'
                            };
                            const titulo = {
                                fontSize: '0.8rem', fontWeight: 800, color: '#475569',
                                letterSpacing: '0.05em', textTransform: 'uppercase', lineHeight: 1.4,
                                alignSelf: 'end'
                            };
                            const valor = (cor) => ({
                                fontSize: '1.85rem', fontWeight: 800, color: cor, lineHeight: 1.1,
                                letterSpacing: '-0.01em', fontVariantNumeric: 'tabular-nums'
                            });
                            const linhaAcoes = {
                                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                gap: '0.5rem', flexWrap: 'wrap', alignSelf: 'start', marginTop: '0.35rem'
                            };
                            const grupo = { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' };
                            // Mesmo tamanho para todo botao dos dois blocos.
                            const botaoBase = {
                                display: 'inline-flex', alignItems: 'center', gap: '0.4rem',
                                padding: '0.5rem 0.85rem', borderRadius: '8px',
                                fontSize: '0.78rem', fontWeight: 700, lineHeight: 1.2,
                                textDecoration: 'none', whiteSpace: 'nowrap',
                                transition: 'background 0.2s, border-color 0.2s, color 0.2s'
                            };
                            const selo = (bg, cor, borda) => ({
                                ...botaoBase, background: bg, color: cor, border: `1.5px solid ${borda}`, cursor: 'default'
                            });
                            const nota = { margin: 0, fontSize: '0.74rem', lineHeight: 1.5, color: '#64748b' };
                            const editInput = (cor) => ({
                                width: '160px', border: '1px solid #cbd5e1', borderRadius: '8px',
                                padding: '0.4rem 0.6rem', fontSize: '1.2rem', fontWeight: 700, color: cor
                            });

                            const valorConta = Number(invoice.valor_concessionaria) || 0;
                            const valorAssinante = Number(invoice.valor_a_pagar) || 0;
                            const corConta = '#dc2626';
                            // Zero nao e' valor cobrado: fica neutro, e a nota diz qual zero e'.
                            const corAssinante = valorAssinante === 0 ? '#94a3b8' : '#047857';

                            // ---- Acoes da conta de energia ----
                            const acoesConta = (() => {
                                if (energyStatus === 'pago') {
                                    return (
                                        <span style={selo('#dcfce7', '#15803d', '#bbf7d0')}>
                                            <CheckCircle2 size={14} /> Conta paga
                                        </span>
                                    );
                                }
                                // Pix ja' enviado: a trava da Edge Function nao deixa pagar de
                                // novo, entao a tela mostra o estado em vez dos botoes.
                                if (invoice.pix_concessionaria_transacao_id) {
                                    const st = invoice.pix_concessionaria_status;
                                    const rotulo = st === 'DONE' ? 'Pix pago'
                                        : st === 'AWAITING_CRITICAL_ACTION_AUTHORIZATION' ? 'Pix aguardando autorização no app da Asaas'
                                        : st === 'SCHEDULED' ? 'Pix agendado'
                                        : 'Pix em processamento na Asaas';
                                    return (
                                        <div style={grupo}>
                                            <span style={selo('#fffbeb', '#92400e', '#fde68a')}>
                                                <Clock size={14} /> {rotulo}
                                            </span>
                                            {podeEscrever && st !== 'DONE' && (
                                                <button
                                                    onClick={handleConferirPix}
                                                    disabled={conferindoPix}
                                                    title="Consultar a Asaas agora (o CRM também confere sozinho a cada 10 minutos)"
                                                    style={{ ...botaoBase, border: '1.5px solid #cbd5e1', background: '#fff', color: '#475569', cursor: conferindoPix ? 'wait' : 'pointer' }}
                                                >
                                                    {conferindoPix ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                                                    {conferindoPix ? 'Consultando...' : 'Atualizar'}
                                                </button>
                                            )}
                                        </div>
                                    );
                                }
                                // Boleto ja' enviado (pay-asaas-bill trava a conta): mostra o
                                // estado ate' o webhook BILL_PAID, em vez dos botoes.
                                const andamentoBoleto = boletoEnviado
                                    || (pagamentoEmAndamento(invoice)?.via === 'boleto'
                                        ? { status: invoice.boleto_concessionaria_status } : null);
                                if (andamentoBoleto) {
                                    const st = andamentoBoleto.status;
                                    const rotulo = st === 'enviando' ? 'Boleto sendo enviado à Asaas'
                                        : st === 'PAID' ? 'Boleto pago com valor diferente: conferir histórico'
                                        : st === 'BANK_PROCESSING' ? 'Boleto em processamento no banco'
                                        : 'Boleto aguardando autorização no app da Asaas';
                                    return (
                                        <div style={grupo}>
                                            <span style={selo(PROCESSANDO_SELO.bg, PROCESSANDO_SELO.color, PROCESSANDO_SELO.border)}>
                                                <Clock size={14} /> {rotulo}
                                            </span>
                                            {podeEscrever && (
                                                <button
                                                    onClick={handleConferirPix}
                                                    disabled={conferindoPix}
                                                    title="Consultar a Asaas agora (o CRM também confere sozinho a cada 10 minutos)"
                                                    style={{ ...botaoBase, border: '1.5px solid #cbd5e1', background: '#fff', color: '#475569', cursor: conferindoPix ? 'wait' : 'pointer' }}
                                                >
                                                    {conferindoPix ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                                                    {conferindoPix ? 'Consultando...' : 'Atualizar'}
                                                </button>
                                            )}
                                        </div>
                                    );
                                }
                                // Pagar a conta da concessionaria move dinheiro e grava em
                                // `invoices`: nao e' acao de fornecedor nem de assinante.
                                if (!podeEscrever) return null;

                                const podeBoleto = !!invoice.linha_digitavel;
                                // Pix pelo QR "PAGUE COM PIX" da conta: liquida a qualquer
                                // hora. Boleto de conta vencida so' passa em dia util ate 22h.
                                const podePix = !!invoice.concessionaria_pdf_url
                                    && !['parcelada', 'contestada', 'inconsistente_pago', 'contestada_pago'].includes(energyStatus);
                                if (!podeBoleto && !podePix) return null;

                                const travado = loading || paymentStatus === 'success';
                                return (
                                    <div style={grupo}>
                                        {podePix && (
                                            <button
                                                type="button"
                                                onClick={handlePayPix}
                                                disabled={travado}
                                                title="Paga pelo QR Code impresso na conta. Funciona a qualquer dia e hora."
                                                style={{
                                                    ...botaoBase,
                                                    border: '1.5px solid #10b981',
                                                    background: pagandoPor === 'pix' ? '#ecfdf5' : 'white',
                                                    color: '#047857',
                                                    cursor: travado ? 'not-allowed' : 'pointer',
                                                    opacity: travado && pagandoPor !== 'pix' ? 0.5 : 1
                                                }}
                                                onMouseEnter={e => { if (!travado) e.currentTarget.style.background = '#ecfdf5'; }}
                                                onMouseLeave={e => { if (!travado) e.currentTarget.style.background = 'white'; }}
                                            >
                                                {pagandoPor === 'pix'
                                                    ? <><Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> Lendo QR...</>
                                                    : <><QrCode size={14} /> Pagar com Pix</>}
                                            </button>
                                        )}
                                        {podeBoleto && (
                                            <button
                                                type="button"
                                                onClick={handlePay}
                                                disabled={travado}
                                                title="Paga pela linha digitável. Conta vencida só em dia útil, até as 22h."
                                                style={{
                                                    ...botaoBase,
                                                    border: '1.5px solid transparent',
                                                    background: paymentStatus === 'success' ? '#22c55e' : '#10b981',
                                                    color: 'white',
                                                    cursor: travado ? 'not-allowed' : 'pointer',
                                                    boxShadow: '0 2px 4px rgba(16, 185, 129, 0.2)',
                                                    opacity: travado && pagandoPor !== 'boleto' && paymentStatus !== 'success' ? 0.5 : 1
                                                }}
                                                onMouseEnter={e => { if (!travado) e.currentTarget.style.background = '#059669'; }}
                                                onMouseLeave={e => { if (!travado) e.currentTarget.style.background = '#10b981'; }}
                                            >
                                                {pagandoPor === 'boleto'
                                                    ? <><Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> Processando...</>
                                                    : <><CreditCard size={14} /> Pagar Conta</>}
                                            </button>
                                        )}
                                    </div>
                                );
                            })();

                            // ---- Acoes da fatura do assinante ----
                            const boletoEmitido = invoice.asaas_boleto_url
                                && !['sem_faturamento', 'ag_emissao_boleto', 'aguardando'].includes(invoice.status);
                            const semBoleto = ['sem_faturamento', 'cancelado', 'ag_emissao_boleto', 'aguardando'].includes(invoice.status);
                            const consolidada = semBoleto && subscriberBillingMode === 'consolidada';

                            const acaoAssinante = (() => {
                                if (invoice.status === 'pago') {
                                    return (
                                        <span style={selo('#dcfce7', '#15803d', '#bbf7d0')}>
                                            <CheckCircle2 size={14} /> Fatura paga
                                        </span>
                                    );
                                }
                                // Emitir boleto cria cobranca no Asaas e grava na fatura:
                                // so' papel interno. Consolidada emite pelo assinante.
                                if (!semBoleto || consolidada || !podeEscrever) return null;
                                return (
                                    <button
                                        type="button"
                                        onClick={handleGenerateBilling}
                                        disabled={loading}
                                        style={{
                                            ...botaoBase,
                                            border: '1.5px solid transparent',
                                            background: '#0284c7',
                                            color: 'white',
                                            cursor: loading ? 'not-allowed' : 'pointer',
                                            boxShadow: '0 2px 4px rgba(2, 132, 199, 0.2)'
                                        }}
                                        onMouseEnter={e => { if (!loading) e.currentTarget.style.background = '#0369a1'; }}
                                        onMouseLeave={e => { if (!loading) e.currentTarget.style.background = '#0284c7'; }}
                                    >
                                        {loading && pagandoPor === null ? 'Gerando...' : <><FileText size={14} /> Gerar Fatura</>}
                                    </button>
                                );
                            })();

                            return (
                                <>
                                {/* VALOR DA CONTA DE ENERGIA (CONCESSIONÁRIA) */}
                                <div style={cartao}>
                                    <span style={titulo}>Valor da conta de energia (concessionária)</span>

                                    {isEditing ? (
                                        <input
                                            type="number"
                                            step="0.01"
                                            value={editData.valor_concessionaria}
                                            onChange={e => handleEditChange('valor_concessionaria', e.target.value)}
                                            style={editInput(corConta)}
                                        />
                                    ) : (
                                        // O valor da conta e um FATO: esta impresso no PDF da
                                        // concessionaria e confere com o codigo de barras. Nao se
                                        // recalcula. (Um "conserto de exibicao" antigo trocava a
                                        // conta pela soma das parcelas e escondia erro de extracao:
                                        // UC 7030765324, 08/2026, R$ 6.021,32 no lugar de R$ 1.954,82.)
                                        <span style={valor(corConta)}>{formatCurrency(valorConta)}</span>
                                    )}

                                    {!isEditing ? (
                                        <div style={linhaAcoes}>
                                            <button
                                                type="button"
                                                onClick={handleViewPdf}
                                                style={{ ...botaoBase, border: '1.5px solid #cbd5e1', background: 'white', color: '#475569', cursor: 'pointer' }}
                                                onMouseEnter={e => { e.currentTarget.style.borderColor = branding?.primary_color || '#003366'; e.currentTarget.style.color = branding?.primary_color || '#003366'; }}
                                                onMouseLeave={e => { e.currentTarget.style.borderColor = '#cbd5e1'; e.currentTarget.style.color = '#475569'; }}
                                            >
                                                <ExternalLink size={14} /> Visualizar Conta
                                            </button>
                                            {acoesConta}
                                        </div>
                                    ) : <div />}

                                    {!isEditing && podeEscrever && energyStatus !== 'pago' && !invoice.pix_concessionaria_transacao_id
                                        && !boletoEnviado && !pagamentoEmAndamento(invoice)
                                        && invoice.concessionaria_pdf_url && invoice.linha_digitavel ? (
                                        <p style={nota}>
                                            Pix paga a qualquer dia e hora. O boleto de conta vencida só passa em dia útil, até as 22h.
                                        </p>
                                    ) : <div />}
                                </div>

                                {/* VALOR DO ASSINANTE (BOLETO) */}
                                <div style={cartao}>
                                    <span style={titulo}>Valor do assinante (boleto)</span>

                                    {isEditing ? (
                                        <input
                                            type="number"
                                            step="0.01"
                                            value={editData.valor_a_pagar}
                                            onChange={e => handleEditChange('valor_a_pagar', e.target.value)}
                                            style={editInput('#047857')}
                                        />
                                    ) : (
                                        // O que o assinante paga e o que esta GRAVADO em
                                        // valor_a_pagar -- o numero que a fn_calcular_fatura apurou
                                        // e que vai para o boleto. A tela nao recalcula. (Nas UCs
                                        // sombra de troca de titularidade valor_a_pagar e' 0 de
                                        // proposito; recalcular aqui ja' mostrou R$ 509,06 onde a
                                        // lista mostrava R$ 0,00.)
                                        <span style={valor(corAssinante)}>{formatCurrency(valorAssinante)}</span>
                                    )}

                                    {!isEditing ? (
                                        <div style={linhaAcoes}>
                                            <div style={grupo}>
                                                {boletoEmitido && invoice.status !== 'pago' && (
                                                    <a
                                                        href={invoice.asaas_boleto_url}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        style={{ ...botaoBase, border: '1.5px solid #bbf7d0', background: '#dcfce7', color: '#15803d' }}
                                                        onMouseEnter={e => { e.currentTarget.style.background = '#bbf7d0'; }}
                                                        onMouseLeave={e => { e.currentTarget.style.background = '#dcfce7'; }}
                                                    >
                                                        <ExternalLink size={14} /> Abrir Boleto
                                                    </a>
                                                )}
                                                {boletoEmitido && (
                                                    <button
                                                        type="button"
                                                        onClick={async () => {
                                                            const blob = await handleDownloadCombined(invoice, invoice.asaas_boleto_url);
                                                            if (blob) {
                                                                const url = URL.createObjectURL(blob);
                                                                const a = document.createElement('a');
                                                                a.href = url;
                                                                const monthYear = invoice.mes_referencia ? invoice.mes_referencia.substring(0, 7).split('-').reverse().join('_') : '';
                                                                const cleanName = (consumerUnit?.titular_conta || 'Fatura').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_').replace(/[^\w]/g, '');
                                                                a.download = `Fatura_${cleanName}_${consumerUnit?.numero_uc || ''}_${monthYear}.pdf`;
                                                                document.body.appendChild(a);
                                                                a.click();
                                                                document.body.removeChild(a);
                                                                URL.revokeObjectURL(url);
                                                            }
                                                        }}
                                                        disabled={isGeneratingPdf}
                                                        style={{
                                                            ...botaoBase,
                                                            border: '1.5px solid #bae6fd', background: '#e0f2fe', color: '#0369a1',
                                                            cursor: isGeneratingPdf ? 'not-allowed' : 'pointer'
                                                        }}
                                                        onMouseEnter={e => { if (!isGeneratingPdf) e.currentTarget.style.background = '#bae6fd'; }}
                                                        onMouseLeave={e => { if (!isGeneratingPdf) e.currentTarget.style.background = '#e0f2fe'; }}
                                                    >
                                                        <FileText size={14} /> {isGeneratingPdf ? 'Gerando...' : 'Visualizar Fatura (PDF)'}
                                                    </button>
                                                )}
                                            </div>
                                            {acaoAssinante}
                                        </div>
                                    ) : <div />}

                                    {!isEditing && (valorAssinante === 0 || consolidada) ? (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                                            {/* Zero sem explicacao parece defeito. Diz qual dos dois zeros e'. */}
                                            {valorAssinante === 0 && (
                                                <p style={{ ...nota, fontWeight: 600, color: consumerUnit?.nao_faturavel ? '#7c3aed' : '#64748b' }}>
                                                    {consumerUnit?.nao_faturavel
                                                        ? 'UC não faturável — conta não é cobrada do assinante.'
                                                        : invoice.antes_da_conexao
                                                            ? 'UC ainda não conectada à usina — esta conta não é cobrada do assinante.'
                                                            : invoice.calculo_pendente
                                                                ? `Fatura ainda não calculada: ${invoice.calculo_pendente}.`
                                                                : 'Fatura ainda não calculada.'}
                                                </p>
                                            )}
                                            {invoice.antes_da_conexao && invoice.status !== 'cancelado' && (
                                                <button
                                                    type="button"
                                                    onClick={handleLiberarCobranca}
                                                    disabled={loading}
                                                    style={{ alignSelf: 'flex-start', padding: '0.35rem 0.75rem', border: '1.5px solid #cbd5e1', borderRadius: '8px', background: 'white', color: '#334155', fontSize: '0.8rem', fontWeight: 700, cursor: loading ? 'not-allowed' : 'pointer' }}
                                                >
                                                    Liberar cobrança desta conta
                                                </button>
                                            )}
                                            {consolidada && (
                                                <p style={{ ...nota, color: '#c2410c' }}>
                                                    Assinante de fatura consolidada: gere o boleto pelo menu do Assinante.
                                                </p>
                                            )}
                                        </div>
                                    ) : <div />}
                                </div>
                                </>
                            );
                        })()}
                        </div>

                        <hr style={{ margin: '1.5rem 0', border: 'none', borderTop: '2px solid #f1f5f9' }} />

                        {/* Contas Incorporadas / Parcelamento */}
                        {!isEditing && (
                            <div style={{ marginBottom: '1.5rem' }}>
                                <CollapsibleSection title="Contas Incorporadas / Parcelamento" icon={LinkIcon} defaultOpen={true} noGrid={true}>
                                    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                        {/* Validate Parcelamento */}
                                        {Number(invoice.parcelamento) > 0 && childInvoices.length === 0 && (
                                            <div style={{ padding: '0.8rem 1rem', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '8px', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                                                <AlertCircle size={20} color="#ea580c" style={{ flexShrink: 0 }} />
                                                <span style={{ fontSize: '0.85rem', color: '#9a3412', fontWeight: '500' }}>
                                                    Esta fatura possui um lançamento de <strong>Parcelamento (R$ {formatCurrency(invoice.parcelamento)})</strong>, mas nenhuma conta original (conta filha) foi vinculada. Arraste-a no Kanban ou pesquise abaixo.
                                                </span>
                                            </div>
                                        )}
                                        {Number(invoice.parcelamento) > 0 && childInvoices.length > 0 && (() => {
                                            const sumChildren = childInvoices.reduce((acc, curr) => acc + (Number(curr.valor_concessionaria) || 0), 0);
                                            const diff = Math.abs(sumChildren - Number(invoice.parcelamento));
                                            if (diff > 5.00) { // Tolerância de R$ 5,00 para juros/multas
                                                return (
                                                    <div style={{ padding: '0.8rem 1rem', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                                                        <AlertCircle size={20} color="#dc2626" style={{ flexShrink: 0 }} />
                                                        <span style={{ fontSize: '0.85rem', color: '#991b1b', fontWeight: '500' }}>
                                                            <strong>Atenção:</strong> A soma das contas filhas (R$ {formatCurrency(sumChildren)}) difere do parcelamento cobrado (R$ {formatCurrency(invoice.parcelamento)}). Confirme se os juros justificam a diferença.
                                                        </span>
                                                    </div>
                                                );
                                            }
                                            return null;
                                        })()}

                                        {loadingChildren ? (
                                            <div style={{ fontSize: '0.85rem', color: '#64748b' }}>Carregando contas vinculadas...</div>
                                        ) : childInvoices.length > 0 ? (
                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', background: '#f8fafc', padding: '1.5rem', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                                                {/* Parent Node */}
                                                <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '12px', padding: '0.85rem 1.25rem', minWidth: '320px', textAlign: 'center', zIndex: 2, position: 'relative', boxShadow: '0 4px 6px rgba(0,0,0,0.05)' }}>
                                                    <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.5rem' }}>
                                                        <span style={{ 
                                                            padding: '0.2rem 0.6rem', borderRadius: '99px', fontSize: '0.65rem', fontWeight: 800,
                                                            background: (energyStatusColors[getEnergyStatus(invoice)] || energyStatusColors.a_vencer).bg, 
                                                            color: (energyStatusColors[getEnergyStatus(invoice)] || energyStatusColors.a_vencer).color, 
                                                            border: `1px solid ${(energyStatusColors[getEnergyStatus(invoice)] || energyStatusColors.a_vencer).color}20`,
                                                            textTransform: 'uppercase'
                                                        }}>
                                                            {(energyStatusColors[getEnergyStatus(invoice)] || energyStatusColors.a_vencer).label}
                                                        </span>
                                                    </div>
                                                    <div style={{ fontSize: '0.7rem', opacity: 0.8, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#1e3a8a', fontWeight: 700 }}>
                                                        {invoice.parent_invoice_id ? 'CONTA INCORPORADA (Atual)' : 'CONTA PRINCIPAL'}
                                                    </div>
                                                    <div style={{ marginTop: '0.25rem', fontSize: '0.85rem', color: '#1e3a8a', fontWeight: 700 }}>UC: {consumerUnit?.numero_uc || '-'}</div>
                                                    <div style={{ fontSize: '0.85rem', color: '#1e3a8a', fontWeight: 700 }}>Ref: {invoice.mes_referencia ? invoice.mes_referencia.substring(0, 7).split('-').reverse().join('/') : '-'}</div>
                                                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#1e3a8a', margin: '0.25rem 0' }}>{formatCurrency(invoice.valor_concessionaria)}</div>
                                                    <div style={{ fontSize: '0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', color: '#1e3a8a' }}>
                                                        <Clock size={12} />
                                                        Venc: {invoice.vencimento_concessionaria ? invoice.vencimento_concessionaria.split('-').reverse().join('/') : (invoice.vencimento ? invoice.vencimento.split('-').reverse().join('/') : '-')}
                                                    </div>
                                                </div>

                                                {/* Spacer line */}
                                                <div style={{ position: 'relative', height: '1.5rem', width: '100%' }}>
                                                    <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: '2px', backgroundColor: '#94a3b8' }} />
                                                </div>

                                                {/* Children container */}
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', width: '100%', position: 'relative' }}>
                                                    {childInvoices.map((child, index) => {
                                                        const isLast = index === childInvoices.length - 1;
                                                        const childStatus = energyStatusColors[getEnergyStatus(child)] || energyStatusColors.a_vencer;
                                                        return (
                                                            <div key={child.id} style={{ position: 'relative', display: 'flex', justifyContent: 'flex-end', paddingLeft: '50%' }}>
                                                                {/* Elbow line */}
                                                                <div style={{ position: 'absolute', left: '50%', top: '50%', width: '15px', height: '2px', backgroundColor: '#94a3b8', transform: 'translateY(-50%)' }} />
                                                                {/* Vertical line continuation */}
                                                                {!isLast && <div style={{ position: 'absolute', left: '50%', top: 0, bottom: '-1rem', width: '2px', backgroundColor: '#94a3b8' }} />}
                                                                {/* Top half line */}
                                                                <div style={{ position: 'absolute', left: '50%', top: 0, height: '50%', width: '2px', backgroundColor: '#94a3b8' }} />

                                                                {/* Sub Node Card */}
                                                                <div 
                                                                    onClick={() => onViewInvoice && onViewInvoice(child)}
                                                                    style={{ 
                                                                        width: 'calc(100% - 15px)', background: '#0f172a', borderRadius: '12px', padding: '0.85rem 1.25rem', color: 'white', position: 'relative', boxShadow: '0 4px 6px rgba(0,0,0,0.1)',
                                                                        cursor: onViewInvoice ? 'pointer' : 'default', transition: 'transform 0.2s',
                                                                        display: 'flex', flexDirection: 'column'
                                                                    }}
                                                                    onMouseEnter={e => { if(onViewInvoice) e.currentTarget.style.transform = 'translateY(-2px)'; }}
                                                                    onMouseLeave={e => { if(onViewInvoice) e.currentTarget.style.transform = 'none'; }}
                                                                >
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                                                        <span style={{ 
                                                                            padding: '0.2rem 0.6rem', borderRadius: '99px', fontSize: '0.65rem', fontWeight: 800,
                                                                            background: childStatus.bg, color: childStatus.color, border: `1px solid ${childStatus.color}20`,
                                                                            textTransform: 'uppercase', marginBottom: '0.5rem'
                                                                        }}>
                                                                            {childStatus.label}
                                                                        </span>
                                                                        {podeEscrever && (
                                                                        <button
                                                                            onClick={(e) => { e.stopPropagation(); handleUnlinkChild(child.id); }}
                                                                            style={{ background: 'rgba(255,255,255,0.1)', border: 'none', borderRadius: '6px', padding: '0.25rem', cursor: 'pointer', color: '#fca5a5', display: 'flex' }}
                                                                            title="Desvincular"
                                                                        >
                                                                            <Trash2 size={16} />
                                                                        </button>
                                                                        )}
                                                                    </div>
                                                                    <div style={{ fontSize: '0.65rem', opacity: 0.8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>CONTA INCORPORADA</div>
                                                                    <div style={{ marginTop: '0.25rem', fontSize: '0.85rem', fontWeight: 600 }}>UC: {consumerUnit?.numero_uc || '-'}</div>
                                                                    <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>Ref: {child.mes_referencia ? child.mes_referencia.substring(0, 7).split('-').reverse().join('/') : '-'}</div>
                                                                    <div style={{ fontSize: '1.2rem', fontWeight: 800, margin: '0.25rem 0' }}>{formatCurrency(child.valor_concessionaria)}</div>
                                                                    <div style={{ fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#cbd5e1' }}>
                                                                        <Clock size={12} />
                                                                        Venc: {child.vencimento_concessionaria ? child.vencimento_concessionaria.split('-').reverse().join('/') : (child.vencimento ? child.vencimento.split('-').reverse().join('/') : '-')}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        ) : (
                                            <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontStyle: 'italic' }}>
                                                Nenhuma conta vinculada.
                                            </div>
                                        )}

                                        {/* Vincular/desvincular conta filha reescreve
                                            `parent_invoice_id` em `invoices`: escrita, e
                                            portanto so' papel interno. A lista acima
                                            continua visivel. */}
                                        {podeEscrever && (
                                        <div style={{ marginTop: '0.5rem', display: 'flex', gap: '0.5rem', alignItems: 'flex-start', flexDirection: 'column' }}>
                                            <div style={{ fontSize: '0.8rem', fontWeight: '600', color: '#475569' }}>Pesquisar e vincular manualmente:</div>
                                            <div style={{ display: 'flex', gap: '0.5rem', width: '100%', maxWidth: '400px' }}>
                                                <input 
                                                    type="text" 
                                                    value={searchChild} 
                                                    onChange={e => setSearchChild(e.target.value)} 
                                                    placeholder="Mês de ref. (ex: 03/2026)" 
                                                    style={{ flex: 1, padding: '0.5rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '0.85rem' }} 
                                                    onKeyDown={e => e.key === 'Enter' && handleSearchChild()}
                                                />
                                                <button 
                                                    onClick={handleSearchChild}
                                                    disabled={isSearchingChild}
                                                    style={{ background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '0.5rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                                >
                                                    {isSearchingChild ? <Loader2 size={18} className="animate-spin" color="#64748b" /> : <Search size={18} color="#64748b" />}
                                                </button>
                                            </div>

                                            {searchResults.length > 0 && (
                                                <div style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '8px', marginTop: '0.5rem', overflow: 'hidden' }}>
                                                    {searchResults.map(res => (
                                                        <div key={res.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.75rem 1rem', background: 'white', borderBottom: '1px solid #f1f5f9' }}>
                                                            <div>
                                                                <div style={{ fontSize: '0.85rem', fontWeight: '600', color: '#334155' }}>Ref: {res.mes_referencia ? res.mes_referencia.substring(0, 7).split('-').reverse().join('/') : '-'}</div>
                                                                <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Valor: {formatCurrency(res.valor_concessionaria)}</div>
                                                            </div>
                                                            <button 
                                                                onClick={() => handleLinkChild(res.id)}
                                                                style={{ background: '#eff6ff', color: '#2563eb', border: 'none', padding: '0.4rem 0.75rem', borderRadius: '6px', fontSize: '0.75rem', fontWeight: 'bold', cursor: 'pointer' }}
                                                            >
                                                                Vincular
                                                            </button>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                        )}
                                    </div>
                                </CollapsibleSection>
                            </div>
                        )}

                        <hr style={{ margin: '1.5rem 0', border: 'none', borderTop: '2px solid #f1f5f9' }} />

                        {/* Saldo Display */}
                        {!isEditing && (
                            <div style={{ 
                                padding: '1rem', borderRadius: '12px', 
                                background: (invoice.valor_a_pagar - (Number(invoice.valor_concessionaria) || ((Number(invoice.iluminacao_publica) || 0) + (Number(invoice.tarifa_minima) || 0) + (Number(invoice.outros_lancamentos) || 0) + (Number(invoice.consumo_reais) || 0)))) >= -0.01 ? '#f0fdf4' : '#fef2f2',
                                border: `1px solid ${(invoice.valor_a_pagar - (Number(invoice.valor_concessionaria) || ((Number(invoice.iluminacao_publica) || 0) + (Number(invoice.tarifa_minima) || 0) + (Number(invoice.outros_lancamentos) || 0) + (Number(invoice.consumo_reais) || 0)))) >= -0.01 ? '#bbf7d0' : '#fecaca'}`,
                                display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                            }}>
                                <span style={{ fontSize: '1rem', fontWeight: 800, color: (invoice.valor_a_pagar - (Number(invoice.valor_concessionaria) || ((Number(invoice.iluminacao_publica) || 0) + (Number(invoice.tarifa_minima) || 0) + (Number(invoice.outros_lancamentos) || 0) + (Number(invoice.consumo_reais) || 0)))) >= -0.01 ? '#166534' : '#dc2626' }}>SALDO (MARGEM)</span>
                                <span style={{ fontSize: '1.5rem', fontWeight: 900, color: (invoice.valor_a_pagar - (Number(invoice.valor_concessionaria) || ((Number(invoice.iluminacao_publica) || 0) + (Number(invoice.tarifa_minima) || 0) + (Number(invoice.outros_lancamentos) || 0) + (Number(invoice.consumo_reais) || 0)))) >= -0.01 ? '#166534' : '#dc2626' }}>
                                    {formatCurrency(invoice.valor_a_pagar - (Number(invoice.valor_concessionaria) || ((Number(invoice.iluminacao_publica) || 0) + (Number(invoice.tarifa_minima) || 0) + (Number(invoice.outros_lancamentos) || 0) + (Number(invoice.consumo_reais) || 0))))}
                                </span>
                            </div>
                        )}
                    </div>

                    {!isEditing && (
                        <div style={{ marginBottom: '1.5rem' }}>
                            <CollapsibleSection title="Histórico e Observações" icon={Clock} defaultOpen={false} noGrid={true}>
                                <div style={{ width: '100%' }}>
                                    <HistoryTimeline
                                        entityType="invoice"
                                        entityId={invoice.id}
                                        entityName={`Fatura ${invoice.mes_referencia} - UC ${consumerUnit?.numero_uc}`}
                                        isInline={true}
                                        compact={true}
                                        hideHeader={true}
                                    />
                                </div>
                            </CollapsibleSection>
                        </div>
                    )}

                    {/* Ações */}
                    {isEditing && (
                        <div style={{ display: 'flex', gap: '1rem', marginTop: '1.5rem' }}>
                            <button 
                                onClick={handleToggleEdit}
                                style={{ flex: 1, padding: '1rem', borderRadius: '12px', border: '2px solid #e2e8f0', background: 'white', color: '#475569', fontWeight: 700, cursor: 'pointer' }}
                            >
                                Cancelar
                            </button>
                            <button 
                                onClick={handleSaveEdit}
                                disabled={loading}
                                style={{ flex: 1, padding: '1rem', borderRadius: '12px', border: 'none', background: branding?.primary_color || '#003366', color: 'white', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
                            >
                                {loading ? 'Salvando...' : <><Save size={18} /> Salvar Alterações</>}
                            </button>
                        </div>
                    )}

                    {paymentStatus === 'success' && (
                        <div style={{ 
                            marginTop: '1.5rem', 
                            padding: '1.25rem', 
                            background: '#f0fdf4', 
                            border: '1px solid #22c55e', 
                            borderRadius: '16px', 
                            display: 'flex', 
                            alignItems: 'center', 
                            gap: '0.75rem', 
                            color: '#166534', 
                            fontSize: '0.9rem',
                            animation: 'slideUp 0.3s ease-out'
                        }}>
                            <div style={{ background: '#22c55e', color: 'white', borderRadius: '50%', padding: '4px', display: 'flex' }}>
                                <CheckCircle2 size={16} />
                            </div>
                            <span style={{ fontWeight: 600 }}>Pagamento processado e status atualizado com sucesso!</span>
                        </div>
                    )}

                    {/* Hidden wrapper for PDF capture */}
                    <div style={{ position: 'absolute', left: '-9999px', top: '-9999px', pointerEvents: 'none' }}>
                        <div ref={hiddenRef}>
                            {invoiceToDownload && renderHiddenInvoiceDetail(invoiceToDownload)}
                        </div>
                    </div>

                    {isGeneratingPdf && (
                        <div className="generation-overlay" style={{
                            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                            backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center',
                            justifyContent: 'center', zIndex: 1050, color: 'white', flexDirection: 'column'
                        }}>
                            <Loader2 size={48} className="spin-animation" style={{ color: branding?.secondary_color || '#ff6600', animation: 'spin 1s linear infinite' }} />
                            <p style={{ marginTop: '1rem', fontWeight: 600, fontSize: '1.1rem' }}>Gerando PDF combinado...</p>
                            <p style={{ fontSize: '0.875rem', opacity: 0.8 }}>Mesclando Detalhamento com Boleto Asaas.</p>
                        </div>
                    )}

                    {acionarCentral && (
                        <AcionarDistribuidoraModal
                            consumerUnitId={acionarCentral.ucId}
                            invoiceId={invoice.id}
                            protocolId={acionarCentral.protocolId}
                            tiposPermitidos={['reclamacao']}
                            tipoInicial="reclamacao"
                            titulo="Contestar a conta na distribuidora"
                            onClose={() => setAcionarCentral(null)}
                            onAcionado={() => { if (onPaymentSuccess) onPaymentSuccess(); }}
                        />
                    )}

                    {isProtocolModalOpen && linkedProtocol && (
                        <ProtocolModal
                            protocol={linkedProtocol}
                            onClose={() => setIsProtocolModalOpen(false)}
                            onUpdated={(updatedProto) => {
                                if (!updatedProto) {
                                    setLinkedProtocol(null);
                                } else {
                                    setLinkedProtocol(updatedProto);
                                }
                                if (onPaymentSuccess) onPaymentSuccess();
                            }}
                        />
                    )}

                    <style>{`
                        @keyframes spin { to { transform: rotate(360deg); } }
                    `}</style>
                </div>
            </div>
        </div>
    );
}
