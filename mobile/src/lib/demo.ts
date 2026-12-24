// Modo demonstracao (EXPO_PUBLIC_DEMO=1): app inteiro com os dados de exemplo
// das telas do Stitch, sem login nem banco. Serve para revisar layout e para
// demo comercial. Nunca ligar em build de loja.
import type { AcaoPix, PixAutomatico } from './pixAutomatico';
import type { Fatura, Indicado, MeuEletroposto, Perfil, Producao, UcResumo, UsinaResumo } from './types';

export const DEMO = process.env.EXPO_PUBLIC_DEMO === '1';

const SUB = '11111111-1111-4111-8111-111111111111';
const end = (rua: string, numero: string, bairro: string, cidade: string, uf: string) => ({ rua, numero, bairro, cidade, uf });

const perfil: Perfil = {
  id: '00000000-0000-4000-8000-000000000000',
  name: 'Ana Beatriz Moura',
  email: 'ana@exemplo.com.br',
  role: 'subscriber',
  subscriber: { id: SUB, name: 'Ana Beatriz Moura', status: 'ativo', short_url: 'https://b2w.link/ana' },
  supplier: { id: '22222222-2222-4222-8222-222222222222', name: 'Ana Beatriz Moura' },
  originator: false,
};

const ucBase = (id: string, numero: string, address: Record<string, string>, consumo: number, valor: number, economia: number): UcResumo => ({
  id, numero_uc: numero, status: 'ativo', address, concessionaria: 'ENEL SP', desconto_assinante: 22.8, dia_vencimento: 15,
  consumo_kwh: consumo, valor_concessionaria: valor, economia_reais: economia, valor_a_pagar: valor - economia, mes_referencia: '2025-03-01',
});

const ucs: UcResumo[] = [
  ucBase('a1', '704.819.2043', end('Av. Paulista', '1842', 'Bela Vista', 'São Paulo', 'SP'), 1845, 1648, 375),
  ucBase('a2', '512.940.1832', end('Rua das Palmeiras', '340', 'Lourdes', 'Belo Horizonte', 'MG'), 850, 760, 173),
  ucBase('a3', '839.102.5741', end('Av. das Américas', '4200', 'Barra', 'Rio de Janeiro', 'RJ'), 2100, 1876, 427),
];

// Caixa de notificacoes da demonstracao (mesmos textos do catalogo do banco).
const notificacoes = [
  { id: 'n1', tipo: 'rede_novo_assinante', titulo: 'Novo assinante na sua rede', corpo: 'Carlos, de Natal, assinou com a B2W e entrou no nível 1 da sua rede.', rota: '/connect/home', criada_em: '2025-03-18T13:20:00Z', lida_em: null },
  { id: 'n2', tipo: 'recompensa_recebida', titulo: 'Você recebeu uma recompensa', corpo: 'R$ 18,40 de recompensa: um assinante do nível 2 da sua rede pagou a fatura.', rota: '/connect/home', criada_em: '2025-03-15T10:05:00Z', lida_em: null },
  { id: 'n3', tipo: 'bonus_recebido', titulo: 'Bônus Start recebido', corpo: 'R$ 60,00 de bônus pela primeira fatura paga de um assinante do nível 1 da sua rede.', rota: '/connect/home', criada_em: '2025-03-02T09:00:00Z', lida_em: '2025-03-02T12:00:00Z' },
  { id: 'n4', tipo: 'comunicado', titulo: 'Bandeira tarifária de março', corpo: 'A bandeira segue verde em março. Seu desconto continua o mesmo.', rota: null, criada_em: '2025-02-28T15:00:00Z', lida_em: '2025-03-01T08:00:00Z' },
];

const meses = ['2024-10-01', '2024-11-01', '2024-12-01', '2025-01-01', '2025-02-01', '2025-03-01'];
// Composicao coerente com o resumo do CRM: tarifa da conta 0,38951 + 0,64028,
// desconto de 20%, CIP fixa. Os valores fecham com resumoFatura().
const TE = 0.38951, TUSD = 0.64028, CIP = 55.27;
const r2 = (v: number) => Math.round(v * 100) / 100;
const faturas: Fatura[] = meses.map((m, i) => {
  const consumo = [1720, 1810, 2010, 2150, 2014, 1845][i]!;
  const comp = [1300, 1390, 1560, 1640, 1530, 1420][i]!;
  const t = TE + TUSD;
  const naoComp = r2((consumo - comp) * t);
  const comDesc = r2(comp * t * 0.8);
  return {
    id: `f${i}`, mes_referencia: m, vencimento: m.replace(/-01$/, '-15'), status: i === meses.length - 1 ? 'a_vencer' : 'pago',
    consumo_kwh: consumo, consumo_compensado: comp, energia_injetada: null,
    valor_concessionaria: r2(naoComp + CIP), economia_reais: r2(comp * t * 0.2),
    valor_a_pagar: r2(comDesc + naoComp + CIP), desconto_aplicado: 20,
    te_apurado: TE, tusd_apurado: TUSD, iluminacao_publica: CIP, outros_lancamentos: 0, parcelamento: 0,
    parcelamento_repassado: true, tarifa_minima: naoComp, consumo_reais: r2(comDesc + naoComp),
    asaas_boleto_url: 'https://b2wenergia.com.br', asaas_pdf_storage_url: null,
    linha_digitavel: '34191.79001 01043.510047 91020.150008 8 10270000127300', pix_string: '00020126580014br.gov.bcb.pix0136b2w-demo',
  };
}).reverse();

const usinas: UsinaResumo[] = [
  { id: 'u1', name: 'UFV - São Thomé', address: end('BR-304', 'Km 115', '', 'Mossoró', 'RN'), status: 'gerando', potencia_kwp: 75, valor_investido: 330000, geracao_estimada_kwh: 14375, geracao_mes_kwh: 14145, receita_mes: 7072.5, mes_referencia: '2025-03-01' },
  { id: 'u2', name: 'UFV - Alfa Solar', address: end('BR-101', 'Km 82', '', 'Parnamirim', 'RN'), status: 'gerando', potencia_kwp: 78, valor_investido: 345000, geracao_estimada_kwh: 14955, geracao_mes_kwh: 14820, receita_mes: 7410, mes_referencia: '2025-03-01' },
  { id: 'u3', name: 'UFV - Serra Dourada', address: end('RN-118', 'Km 45', '', 'Caicó', 'RN'), status: 'gerando', potencia_kwp: 72, valor_investido: 320000, geracao_estimada_kwh: 14090, geracao_mes_kwh: 13780, receita_mes: 6890, mes_referencia: '2025-03-01' },
];

const geracao = [12100, 12900, 13400, 13950, 14300, 14600, 14010, 13200, 12800, 13500, 13900, 14145];
const producao: Producao[] = geracao.map((g, i) => {
  const d = new Date(Date.UTC(2024, 3 + i, 1)).toISOString().slice(0, 10);
  return { id: `p${i}`, mes_referencia: d, geracao_mensal_kwh: g, geracao_prevista: 13630, faturamento_mensal: g * 0.55, total_despesas: g * 0.05, saldo_receber: r2(g * 0.9 * 0.58 - g * 0.05), status: 'liquidado',
    energia_compensada: Math.round(g * 0.93), faturamento_investidor: r2(g * 0.93 * 0.58), receita_fornecedor: r2(g * 0.9 * 0.58), kwh_pago: Math.round(g * 0.9),
    custos_fixos: { total: r2(g * 0.05) }, metodo: 'kwh_pago' as const, repasse_status: i === geracao.length - 1 ? 'em_processamento' : 'pago' };
}).reverse();

const rede: Indicado[] = [
  { subscriber_id: 'r1', name: 'Mariana Silveira', status: 'ativo', numero_uc: '704.819.2043', cidade: 'São Paulo', uf: 'SP', consumo_kwh: 1420, cashback: 42.6, fatura_status: 'pago', fatura_vencimento: null },
  { subscriber_id: 'r2', name: 'Carlos Eduardo Mendes', status: 'ativo', numero_uc: '512.940.1832', cidade: 'Belo Horizonte', uf: 'MG', consumo_kwh: 850, cashback: 25.5, fatura_status: 'pago', fatura_vencimento: null },
  { subscriber_id: 'r3', name: 'Fernanda Rocha', status: 'ativo', numero_uc: '839.102.5741', cidade: 'Rio de Janeiro', uf: 'RJ', consumo_kwh: 2100, cashback: 63, fatura_status: 'a_vencer', fatura_vencimento: null },
  { subscriber_id: 'r4', name: 'Lucas Martins', status: 'contrato_assinado', numero_uc: '320.481.9056', cidade: 'Santos', uf: 'SP', consumo_kwh: null, cashback: 0, fatura_status: null, fatura_vencimento: null },
  { subscriber_id: 'r5', name: 'Roberto Almeida', status: 'ativo', numero_uc: '641.728.3190', cidade: 'Curitiba', uf: 'PR', consumo_kwh: 680, cashback: 20.4, fatura_status: 'pago', fatura_vencimento: null },
  { subscriber_id: 'r6', name: 'Juliana Costa', status: 'ativo', numero_uc: '915.204.6827', cidade: 'Belo Horizonte', uf: 'MG', consumo_kwh: 1120, cashback: 33.5, fatura_status: 'atrasado', fatura_vencimento: '2025-10-12' },
];

const meusPostos: MeuEletroposto[] = [
  { id: 'e1', nome: 'Hub Jardins · B2W Fast Charge', endereco: end('Av. Brigadeiro Luís Antônio', '3200', 'Jardins', 'São Paulo', 'SP'), status: 'operando', potencia_kw: 150, qtd_carregadores: 6, percentual: 13.3, kwh_mes: 12450, receita_mes: 13800 },
];

export const demoRpc = (fn: string, args?: Record<string, unknown>): unknown => {
  switch (fn) {
    case 'app_minhas_notificacoes': return notificacoes;
    case 'app_notificacoes_nao_lidas': return notificacoes.filter((n) => !n.lida_em).length;
    case 'app_marcar_notificacoes_lidas': return null;
    case 'app_perfil': return perfil;
    case 'app_minhas_ucs': return ucs;
    case 'app_planos_para_uc': return [
      { id: '00000000-0000-4000-8000-000000000001', nome: 'Plano Sol 20%', desconto_assinante: 20 },
      { id: '00000000-0000-4000-8000-000000000002', nome: 'Plano Conect 15%', desconto_assinante: 15 },
    ];
    case 'app_meus_pedidos_uc': return [
      { lead_id: 'demo', numero_uc: '7000000001', plano: 'Plano Sol 20%', criado_em: '2026-10-05T10:00:00Z', situacao: 'aguardando_assinatura', link_assinatura: 'https://www.autentique.com.br/' },
    ];
    case 'app_uc_detalhe': {
      const uc = ucs.find((u) => u.id === args?.p_uc);
      return uc ? { uc, faturas } : null;
    }
    case 'app_minhas_usinas': return usinas;
    case 'app_usina_detalhe': {
      const u = usinas.find((x) => x.id === args?.p_usina);
      return u ? { usina: { ...u, fabricante_inversor: 'Sungrow 75K' }, producao,
        resumo: { valor_investido: u.valor_investido, pago_investidor: 61250, amortizado_pct: r2(61250 / Number(u.valor_investido) * 100), media_receita_liquida: 6700, meses_media: 10, payback_anos: r2(Number(u.valor_investido) / 6700 / 12) } } : null;
    }
    case 'app_minha_rede': return rede;
    case 'app_meus_eletropostos': return meusPostos;
    case 'app_eletropostos_publicos': return [
      { id: '3f2b9c1e-8a4d-4e2f-9b1a-0c5d6e7f8a9b', nome: 'Eletroposto B2W Hub Jardins', endereco: end('Av. Brigadeiro Luís Antônio', '3200', 'Jardins', 'São Paulo', 'SP'), status: 'operando', potencia_kw: 150, qtd_carregadores: 6, tarifa_kwh: 1.89 },
      { id: '4a2b9c1e-8a4d-4e2f-9b1a-0c5d6e7f8a9b', nome: 'B2W Faria Lima', endereco: end('Av. Brig. Faria Lima', '1500', 'Pinheiros', 'São Paulo', 'SP'), status: 'operando', potencia_kw: 60, qtd_carregadores: 2, tarifa_kwh: 1.79 },
    ];
    case 'app_minhas_recargas': return [
      { id: 'c1', eletroposto_id: null, eletroposto_nome: 'Hub Jardins', valor: 50, kwh_estimado: 26.4, status: 'paid', created_at: '2025-03-28T14:00:00Z' },
    ];
    case 'fn_indicador_publico': return { valido: true, id: args?.p_id, primeiro_nome: 'Maria' };
    case 'app_registrar_interesse': return '00000000-0000-4000-8000-0000000000aa';
    case 'app_cadastrar_parceiro': return perfil.id;
    case 'app_planos_adesao': return [
      { id: '00000000-0000-4000-8000-000000000001', nome: 'Plano Sol 20%', desconto_assinante: 20 },
      { id: '00000000-0000-4000-8000-000000000002', nome: 'Plano Conect 15%', desconto_assinante: 15 },
    ];
    case 'app_minha_adesao': return null;
    case 'app_meu_originador': return null;
    case 'app_criar_adesao': return { subscriber_id: SUB, onboarding_token: '00000000-0000-4000-8000-0000000000cc' };
    case 'app_registrar_interesse_investimento': return '00000000-0000-4000-8000-0000000000bb';
    case 'app_criar_adesao_cliente': return { subscriber_id: '00000000-0000-4000-8000-0000000000d1', onboarding_token: '00000000-0000-4000-8000-0000000000dd' };
    case 'app_adesao_cliente': return {
      etapa: 'documentos', token: '00000000-0000-4000-8000-0000000000dd', nome: 'Carla Mendes', email: 'carla@example.com', phone: '84999990001',
      faltantes: [{ tipo: 'identidade', consumer_unit_id: null, numero_uc: null }],
    };
    case 'app_rede_parceiro': return [
      { id: '00000000-0000-4000-8000-0000000000d1', tipo: 'assinante', name: 'Carla Mendes', status: 'ativacao', etapa: 'adesao', numero_uc: '7012345678', cidade: 'Natal', uf: 'RN', consumo_kwh: 320, comissao: 0, criado_em: '2025-04-10T12:00:00Z' },
      { id: '00000000-0000-4000-8000-0000000000d2', tipo: 'assinante', name: 'Pedro Alves', status: 'ativacao', etapa: 'assinatura', numero_uc: '7012345679', cidade: 'Parnamirim', uf: 'RN', consumo_kwh: 450, comissao: 0, criado_em: '2025-04-08T12:00:00Z' },
      { id: '00000000-0000-4000-8000-0000000000d3', tipo: 'assinante', name: 'Lúcia Ferreira', status: 'ativo', etapa: 'ativo', numero_uc: '7012345680', cidade: 'Natal', uf: 'RN', consumo_kwh: 610, comissao: 84.5, criado_em: '2025-02-01T12:00:00Z' },
      { id: '00000000-0000-4000-8000-0000000000d4', tipo: 'lead', name: 'Marcos Lima', status: 'novo', etapa: 'interessado', numero_uc: null, cidade: 'Mossoró', uf: 'RN', consumo_kwh: 280, comissao: 0, criado_em: '2025-04-11T12:00:00Z' },
    ];
    case 'app_extrato_parceiro': {
      const eu = perfil.id;
      const ben = (valor: number, regra: string, kwh = 0) => ({ participantes: [{ id: eu }], resultado: { beneficiarios: [{ id: eu, papel: 'ppf', regra, valor, kwh_start: kwh }] } });
      return {
        lancamentos: [
          { id: 'l1', transaction_id: 't1', amount: -84.5, description: 'Recompensa PPF (nível 1)', created_at: '2025-04-03T12:00:00Z', fatura_id: 'fd3' },
          { id: 'l2', transaction_id: 't2', amount: -412.3, description: 'Bônus Start PPF (nível 1) - UC 7012345680, 01-02/2025: 820 kWh', created_at: '2025-03-12T12:00:00Z', fatura_id: null },
          { id: 'l3', transaction_id: 't3', amount: -18.2, description: 'Recompensa Líder (nível 2)', created_at: '2025-04-05T12:00:00Z', fatura_id: 'fora' },
          { id: 'l4', transaction_id: 't4', amount: 300, description: 'Pagamento PIX ao originador', created_at: '2025-03-20T12:00:00Z', fatura_id: null },
        ],
        faturas: [
          { id: 'fd3', mes_referencia: '2025-03-01', uc_id: 'ud3', numero_uc: '7012345680', subscriber_id: '00000000-0000-4000-8000-0000000000d3', consumo_compensado: 610, recompensas_aplicadas: ben(84.5, 'recorrente') },
          { id: 'fd2', mes_referencia: '2025-02-01', uc_id: 'ud3', numero_uc: '7012345680', subscriber_id: '00000000-0000-4000-8000-0000000000d3', consumo_compensado: 420, recompensas_aplicadas: null },
          { id: 'fd1', mes_referencia: '2025-01-01', uc_id: 'ud3', numero_uc: '7012345680', subscriber_id: '00000000-0000-4000-8000-0000000000d3', consumo_compensado: 400, recompensas_aplicadas: null },
          { id: 'fd0', mes_referencia: '2024-12-01', uc_id: 'ud3', numero_uc: '7012345680', subscriber_id: '00000000-0000-4000-8000-0000000000d3', consumo_compensado: 0, recompensas_aplicadas: { participantes: [{ id: eu }], motivo: 'sem_compensacao' } },
        ],
      };
    }
    case 'app_minha_equipe': return [
      { id: '00000000-0000-4000-8000-0000000000e1', nome: 'Ana Ribeiro', cargo: 'ppf', entrou_em: '2025-04-02T12:00:00Z', ativo: true, licenca_status: 'ativa', origem: 'convite',
        clientes: { interessado: 1, adesao: 1, assinatura: 1, ativacao: 0, ativo: 2 }, comissao: 12.4 },
      { id: '00000000-0000-4000-8000-0000000000e2', nome: 'Bruno Costa', cargo: 'ppp', entrou_em: '2025-03-15T12:00:00Z', ativo: true, licenca_status: 'pendente', origem: 'link',
        clientes: { interessado: 0, adesao: 0, assinatura: 0, ativacao: 1, ativo: 0 }, comissao: 0 },
      { id: '00000000-0000-4000-8000-0000000000e3', nome: 'Clara Nunes', cargo: 'ppf', entrou_em: '2025-01-20T12:00:00Z', ativo: false, licenca_status: 'vencida', origem: 'link',
        clientes: { interessado: 0, adesao: 0, assinatura: 0, ativacao: 0, ativo: 0 }, comissao: 3.1 },
    ];
    case 'app_equipe_clientes': return [
      { id: '00000000-0000-4000-8000-0000000000f1', tipo: 'assinante', nome: 'Rita Gomes', etapa: 'ativo', numero_uc: '7012340001', cidade: 'Natal', uf: 'RN', consumo_kwh: 540, comissao: 7.2, criado_em: '2025-04-05T12:00:00Z', telefone: '84999990011', email: 'rita@example.com' },
      { id: '00000000-0000-4000-8000-0000000000f2', tipo: 'assinante', nome: 'Sérgio Melo', etapa: 'ativo', numero_uc: '7012340002', cidade: 'Natal', uf: 'RN', consumo_kwh: 410, comissao: 5.2, criado_em: '2025-04-04T12:00:00Z', telefone: '84999990012', email: 'sergio@example.com' },
      { id: '00000000-0000-4000-8000-0000000000f3', tipo: 'assinante', nome: 'Tânia Rocha', etapa: 'assinatura', numero_uc: '7012340003', cidade: 'Parnamirim', uf: 'RN', consumo_kwh: 300, comissao: 0, criado_em: '2025-04-09T12:00:00Z', telefone: '84999990013', email: 'tania@example.com' },
      { id: '00000000-0000-4000-8000-0000000000f4', tipo: 'assinante', nome: 'Ulisses Dias', etapa: 'adesao', numero_uc: null, cidade: 'Natal', uf: 'RN', consumo_kwh: null, comissao: 0, criado_em: '2025-04-10T12:00:00Z', telefone: '84999990014', email: null },
      { id: '00000000-0000-4000-8000-0000000000f5', tipo: 'lead', nome: 'Vera Lopes', etapa: 'interessado', numero_uc: null, cidade: 'Mossoró', uf: 'RN', consumo_kwh: 260, comissao: 0, criado_em: '2025-04-11T12:00:00Z', telefone: '84999990015', email: 'vera@example.com' },
    ];
    default: return null;
  }
};

// Pix Automático simulado: gerar, "pagar" (a segunda conferência confirma) e cancelar.
let pixDemo: PixAutomatico = { disponivel: true, ambiente: 'production', autorizacao: null };
let conferencias = 0;
export const demoPix = async (acao: AcaoPix): Promise<PixAutomatico> => {
  const emDias = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const a = pixDemo.autorizacao;
  if (acao === 'criar') {
    conferencias = 0;
    pixDemo = { ...pixDemo, autorizacao: {
      id: 'pix-demo', status: 'CREATED', valor_primeira: 1512.4, qr_payload: '00020126580014br.gov.bcb.pix0136b2w-demo-automatico5204000053039865802BR',
      qr_expira_em: emDias(3), inicio_vigencia: emDias(30).slice(0, 10), ativada_em: null,
    } };
  } else if (acao === 'sincronizar' && a?.status === 'CREATED' && ++conferencias > 1) {
    pixDemo = { ...pixDemo, autorizacao: { ...a, status: 'ACTIVE', qr_payload: null, ativada_em: emDias(0) } };
  } else if (acao === 'cancelar' && a) {
    pixDemo = { ...pixDemo, autorizacao: { ...a, status: 'CANCELLED', qr_payload: null } };
  }
  return pixDemo;
};
