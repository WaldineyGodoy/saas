import { useQuery } from '@tanstack/react-query';
import type { DocumentoAssinar } from './assinatura';
import type { ClienteEquipe, ParceiroEquipe } from './equipe';
import { bytesDoBase64 } from './captura';
import { DEMO, demoPix, demoRpc } from './demo';
import type { ExtratoParceiro } from './extrato';
import { estadoPix, type AcaoPix, type PixAutomatico } from './pixAutomatico';
import { supabase } from './supabase';
import type {
  EletropostoPublico, Indicado, MeuEletroposto, Perfil, Recarga,
  UcDetalhe, UcResumo, UsinaDetalhe, UsinaResumo,
} from './types';

// Toda leitura passa pelas funcoes `app_*` (migration 20261004a_app_mobile_rpcs),
// que filtram por auth.uid(). Nao consultar tabelas direto daqui: as policies
// delas liberam a base inteira para qualquer usuario logado.
async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (DEMO) return demoRpc(fn, args) as T;
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export type Notificacao = {
  id: string; tipo: string; titulo: string; corpo: string; rota: string | null; criada_em: string; lida_em: string | null;
};

/** Central de notificacoes (migracao 20261126b). */
export const useNotificacoes = (enabled = true) =>
  useQuery({ queryKey: ['notificacoes'], queryFn: () => rpc<Notificacao[]>('app_minhas_notificacoes', { p_limite: 100 }), enabled });

export const useNaoLidas = (enabled = true) =>
  useQuery({ queryKey: ['notificacoes-nao-lidas'], queryFn: () => rpc<number>('app_notificacoes_nao_lidas'), enabled, refetchInterval: 60_000 });

export const marcarLidas = (ids?: string[]) => rpc<void>('app_marcar_notificacoes_lidas', { p_ids: ids ?? null });

export const usePerfil = (enabled = true) =>
  useQuery({ queryKey: ['perfil'], queryFn: () => rpc<Perfil | null>('app_perfil'), enabled });

export const useMinhasUcs = (enabled = true) =>
  useQuery({ queryKey: ['ucs'], queryFn: () => rpc<UcResumo[]>('app_minhas_ucs'), enabled });

export const useUcDetalhe = (id?: string) =>
  useQuery({
    queryKey: ['uc', id],
    queryFn: () => rpc<UcDetalhe | null>('app_uc_detalhe', { p_uc: id }),
    enabled: Boolean(id),
  });

export const useMinhasUsinas = (enabled = true) =>
  useQuery({ queryKey: ['usinas'], queryFn: () => rpc<UsinaResumo[]>('app_minhas_usinas'), enabled });

export const useUsinaDetalhe = (id?: string) =>
  useQuery({
    queryKey: ['usina', id],
    queryFn: () => rpc<UsinaDetalhe | null>('app_usina_detalhe', { p_usina: id }),
    enabled: Boolean(id),
  });

export const useMinhaRede = (enabled = true) =>
  useQuery({ queryKey: ['rede'], queryFn: () => rpc<Indicado[]>('app_minha_rede'), enabled });

export const useMeusEletropostos = (enabled = true) =>
  useQuery({ queryKey: ['meus-eletropostos'], queryFn: () => rpc<MeuEletroposto[]>('app_meus_eletropostos'), enabled });

export const useEletropostosPublicos = () =>
  useQuery({ queryKey: ['eletropostos'], queryFn: () => rpc<EletropostoPublico[]>('app_eletropostos_publicos') });

export const useMinhasRecargas = () =>
  useQuery({ queryKey: ['recargas'], queryFn: () => rpc<Recarga[]>('app_minhas_recargas') });

// ---------------------------------------------------------------------------
// Nova UC pela conta de energia
// ---------------------------------------------------------------------------

const CONTA_DEMO: Record<string, unknown> = {
  numeroUc: '7000000001', codigoCliente: '7000000001', titular: 'CLIENTE DEMONSTRACAO', documentoTipo: 'CPF',
  documento: '123.4**.***-**', classificacao: 'B1 RESIDENCIAL', tipoFornecimento: 'Conv. Monômia - Monofásico',
  ligacao: 'monofasico', mediaKwh: 275, mesReferencia: '05/2026', consumoKwh: 166, valorTotal: 403.09,
  endereco: { logradouro: 'RUA DAS FLORES 100', bairro: 'CENTRO', cep: '59678-000', cidade: 'TIBAU', uf: 'RN', completo: 'RUA DAS FLORES 100, CENTRO, 59678-000 TIBAU RN' },
};

/** Le a conta (foto JPEG ou PDF, em base64) na Edge Function. Devolve a leitura
 *  ja com os campos derivados (numeroUc, ligacao, mediaKwh). */
export async function lerConta(base64: string, mediaType: 'image/jpeg' | 'application/pdf'): Promise<Record<string, unknown>> {
  if (DEMO) return CONTA_DEMO;
  const { data, error } = await supabase.functions.invoke('parse-invoice-image', {
    body: { imageBase64: base64, mediaType },
  });
  // functions.invoke devolve o erro em `error`; a mensagem util vem no corpo.
  if (error || !data?.ok) {
    let msg: string | undefined = data?.error;
    const ctx = (error as { context?: Response } | null)?.context;
    if (!msg && ctx?.json) {
      try { msg = (await ctx.json())?.error; } catch { /* corpo nao-JSON */ }
    }
    throw new Error(msg || 'Não foi possível ler a conta. Tente de novo.');
  }
  return data.dados as Record<string, unknown>;
}

export type IdentidadeLida = { tipoDocumento: string; nome: string; cpf: string; cpfLido: string; nascimento: string; observacoes: string };
export type EmpresaLida = { tipoDocumento: string; cnpj: string; cnpjLido: string; razaoSocial: string; observacoes: string };

/** Lê CNH/RG ('identidade') ou Cartão CNPJ/Contrato Social ('empresa') na
 *  Edge Function ler-documento-identidade, para preencher a adesão. */
export async function lerDocumentoAdesao(arquivo: { base64: string; tipo: string }, tipo: 'identidade'): Promise<IdentidadeLida>;
export async function lerDocumentoAdesao(arquivo: { base64: string; tipo: string }, tipo: 'empresa'): Promise<EmpresaLida>;
export async function lerDocumentoAdesao(arquivo: { base64: string; tipo: string }, tipo: 'identidade' | 'empresa') {
  if (DEMO) {
    return tipo === 'empresa'
      ? { tipoDocumento: 'CARTAO_CNPJ', cnpj: '11222333000181', cnpjLido: '11222333000181', razaoSocial: 'EXEMPLO COMERCIO LTDA', observacoes: '' }
      : { tipoDocumento: 'CNH', nome: 'Ana Exemplo Souza', cpf: '52998224725', cpfLido: '52998224725', nascimento: '1985-03-07', observacoes: '' };
  }
  const { data, error } = await supabase.functions.invoke('ler-documento-identidade', {
    body: { imageBase64: arquivo.base64, mediaType: arquivo.tipo, tipo },
  });
  if (error || !data?.ok) {
    let msg: string | undefined = data?.error;
    const ctx = (error as { context?: Response } | null)?.context;
    if (!msg && ctx?.json) {
      try { msg = (await ctx.json())?.error; } catch { /* corpo nao-JSON */ }
    }
    throw new Error(msg || 'Não foi possível ler o documento.');
  }
  return data.dados;
}

export type PlanoUc = { id: string; nome: string; desconto_assinante: number | null };

/** Planos ativos que valem para a distribuidora da UC (planos_distribuidoras). */
export const usePlanosParaUc = (concessionaria?: string) =>
  useQuery({
    queryKey: ['planos-uc', concessionaria],
    queryFn: () => rpc<PlanoUc[]>('app_planos_para_uc', { p_concessionaria: concessionaria }),
    enabled: Boolean(concessionaria),
  });

export type PedidoUc = {
  lead_id: string; numero_uc: string; plano: string | null; criado_em: string;
  situacao: 'em_preparo' | 'aguardando_assinatura' | 'assinado' | 'uc_criada' | 'encerrado';
  link_assinatura: string | null;
};

export const useMeusPedidosUc = (enabled = true) =>
  useQuery({ queryKey: ['pedidos-uc'], queryFn: () => rpc<PedidoUc[]>('app_meus_pedidos_uc'), enabled });

/** Gera o termo aditivo da UC nova com o plano escolhido e devolve o link de
 *  assinatura (Edge Function aditivo-nova-uc). A UC so nasce depois de assinado. */
export async function gerarTermoAditivo(conta: unknown, planoId: string): Promise<{ lead_id: string; link: string }> {
  if (DEMO) return { lead_id: 'demo', link: 'https://www.autentique.com.br/' };
  const { data, error } = await supabase.functions.invoke('aditivo-nova-uc', { body: { conta, plano_id: planoId } });
  if (error || !data?.ok) {
    let msg: string | undefined = data?.error;
    const ctx = (error as { context?: Response } | null)?.context;
    if (!msg && ctx?.json) {
      try { msg = (await ctx.json())?.error; } catch { /* corpo nao-JSON */ }
    }
    throw new Error(msg || 'Não foi possível gerar o termo. Tente de novo.');
  }
  return { lead_id: data.lead_id, link: data.link };
}

// ---------------------------------------------------------------------------
// Indicação e cadastro pelo app (migração 20261006d)
// ---------------------------------------------------------------------------

export type IndicadorPublico = { valido: boolean; id?: string; tipo?: 'assinante' | 'originador'; primeiro_nome?: string; motivo?: string };

/** Confere o código do link/QR e devolve só o primeiro nome de quem indicou. */
export const confirmarIndicador = (id: string) =>
  rpc<IndicadorPublico>('fn_indicador_publico', { p_id: id });

/** Líder do link de recrutamento: só o primeiro nome, e só se for Líder ativo. */
export const confirmarLider = (id: string) =>
  rpc<{ valido: boolean; primeiro_nome?: string | null }>('fn_lider_publico', { p_id: id });

/** Link curto do QR (encurtador): o destino só aparece seguindo o redirecionamento. */
export async function resolverLinkCurto(url: string): Promise<string> {
  if (DEMO) return '3f2b9c1e-8a4d-4e2f-9b1a-0c5d6e7f8a9b';
  const { data, error } = await supabase.functions.invoke('resolver-link-indicacao', { body: { url } });
  if (error || !data?.id) {
    let msg: string | undefined = data?.error;
    const ctx = (error as { context?: Response } | null)?.context;
    if (!msg && ctx?.json) {
      try { msg = (await ctx.json())?.error; } catch { /* corpo nao-JSON */ }
    }
    throw new Error(msg || 'Não foi possível abrir este link. Tente o QR Code.');
  }
  return data.id as string;
}

/** Registra o interesse (lead ligado ao login) e devolve o id da visita, que
 *  segue para a adesão: é ele que decide a indicação no contrato. */
export const registrarInteresse = (dados: { name: string; phone: string }, indicador: string | null, meio: 'qr' | 'app' | 'link') =>
  rpc<string>('app_registrar_interesse', { p_dados: dados, p_indicador: indicador, p_meio: meio === 'qr' ? 'qr' : 'app' });

// ---------------------------------------------------------------------------
// Opções da conta nova: parceiro e investidor (migração 20261011b)
// ---------------------------------------------------------------------------

export type DadosParceiro = {
  name: string; phone: string; cpf_cnpj: string;
  pix_key_type: 'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria'; pix_key: string;
  profession?: string;
  address: { cep: string; rua: string; numero: string; complemento?: string; bairro: string; cidade: string; uf: string };
  /** Líder do link de recrutamento (30/11/2026); o banco só aceita Líder ativo. */
  lider_id?: string | null;
};

/** Cadastro de parceiro (originador) feito pela própria conta: o id e o
 *  e-mail são os do login. O link de indicação sai pelo gatilho do banco. */
export const cadastrarParceiro = (dados: DadosParceiro) => rpc<string>('app_cadastrar_parceiro', { p_dados: dados });

export type CodigoInvestimento = 'usinas' | 'eletropostos' | 'cotas' | 'consorcio' | 'financiamento' | 'arrendamento' | 'vagas';

/** Interesse em investir: vira lead com as etiquetas do interesse e a
 *  qualificação, para a equipe comercial seguir a jornada no CRM. */
export const registrarInteresseInvestimento = (dados: {
  name?: string; phone: string; interesses: CodigoInvestimento[]; faixa?: string | null;
  cidade?: string; uf?: string; mensagem?: string;
}) => rpc<string>('app_registrar_interesse_investimento', { p_dados: dados });

// ---------------------------------------------------------------------------
// Adesão pelo app, etapa 3 (migração 20261011d). Conta -> plano -> dados ->
// documentos no app; o contrato abre no site já no passo final.
// ---------------------------------------------------------------------------

/** Planos da distribuidora para quem ainda não é assinante. */
export const usePlanosAdesao = (concessionaria?: string) =>
  useQuery({
    queryKey: ['planos-adesao', concessionaria],
    queryFn: () => rpc<PlanoUc[]>('app_planos_adesao', { p_concessionaria: concessionaria }),
    enabled: Boolean(concessionaria),
  });

export type FaltaDocumento = { tipo: 'identidade' | 'contrato_social' | 'conta_energia'; consumer_unit_id: string | null; numero_uc: string | null };

export type MinhaAdesao = {
  etapa: 'documentos' | 'contrato' | 'enviado' | 'assinado';
  token?: string;
  status?: string;
  faltantes?: FaltaDocumento[];
  ucs?: { id: string; numero_uc: string; desconto_assinante: number | null }[];
  signature_link?: string | null;
} | null;

/** Adesão da conta em andamento (ou null). O token é o do link de retomada do site. */
export const useMinhaAdesao = () =>
  useQuery({ queryKey: ['minha-adesao'], queryFn: () => rpc<MinhaAdesao>('app_minha_adesao') });

export type DadosAdesao = {
  name: string; cpf_cnpj: string; phone: string;
  cep: string; rua: string; numero: string; complemento?: string; bairro: string; cidade: string; uf: string; ibge?: string;
  dia_vencimento: number; aceite_versao: string;
  representante_nome?: string; representante_cpf?: string;
  ucs: {
    numero_uc: string; titular_conta?: string; cpf_cnpj_fatura: string; tipo_ligacao: string; concessionaria?: string;
    franquia?: number; plano_assinatura_id?: string | null;
    historico?: { mes: string; kwh: number; dias?: number }[];
    cep: string; rua: string; numero: string; complemento?: string; bairro: string; cidade: string; uf: string; ibge?: string;
  }[];
};

export const criarAdesao = (dados: DadosAdesao, visita: string | null) =>
  rpc<{ subscriber_id: string; onboarding_token: string }>('app_criar_adesao', { p_dados: dados, p_visita: visita });

/** Id da UC recém-criada, pelo estado da adesão (a criação não devolve). */
export async function idDaUcAdesao(token: string, numeroUc: string): Promise<string | null> {
  const estado = await rpc<{ ucs?: { id: string; numero_uc: string }[] } | null>('fn_onboarding_estado', { p_token: token });
  return estado?.ucs?.find((u) => u.numero_uc === numeroUc)?.id ?? null;
}

/** Documento da adesão: URL assinada de upload, envio direto ao Storage e
 *  registro (Edge Function onboarding-documentos, a mesma do site). */
export async function enviarDocumentoAdesao(
  token: string, tipo: FaltaDocumento['tipo'], arquivo: { base64: string; tipo: string }, consumerUnitId?: string | null,
) {
  if (DEMO) return;
  const bytes = bytesDoBase64(arquivo.base64);
  const base = { token, tipo, mime: arquivo.tipo, tamanho: bytes.length, consumer_unit_id: consumerUnitId ?? null };
  const chamar = async (corpo: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke('onboarding-documentos', { body: corpo });
    if (error || data?.error) {
      let msg: string | undefined = data?.error;
      const ctx = (error as { context?: Response } | null)?.context;
      if (!msg && ctx?.json) {
        try { msg = (await ctx.json())?.error; } catch { /* corpo nao-JSON */ }
      }
      throw new Error(msg || 'Não foi possível enviar o documento. Tente de novo.');
    }
    return data;
  };
  const { path, token_upload } = await chamar({ ...base, acao: 'url' });
  const { error } = await supabase.storage.from('documentos-assinante').uploadToSignedUrl(path, token_upload, bytes, { contentType: arquivo.tipo });
  if (error) throw new Error('Não foi possível enviar o arquivo. Confira a internet e tente de novo.');
  await chamar({ ...base, acao: 'registrar', path });
}

export type ContratoGerado = {
  /** Link (curto) do contrato: o mesmo que foi por WhatsApp e e-mail. Na
   *  adesão assistida o parceiro recebe só o endereço do app. */
  link: string;
  provedor: 'autentique' | 'documenso';
  /** Links diretos de cada documento, na ordem de assinar (contrato, procuração). */
  assinaturas: DocumentoAssinar[];
};

async function chamarFinalizar(corpo: Record<string, unknown>): Promise<ContratoGerado> {
  const { data, error } = await supabase.functions.invoke('onboarding-finalizar', { body: corpo });
  if (error || !data?.signature_link) {
    let msg: string | undefined = data?.error;
    const ctx = (error as { context?: Response } | null)?.context;
    if (!msg && ctx?.json) {
      try { msg = (await ctx.json())?.error; } catch { /* corpo nao-JSON */ }
    }
    if (msg === 'contrato_indisponivel') msg = 'A assinatura digital está indisponível agora. A equipe B2W foi avisada; tente de novo em alguns minutos.';
    throw new Error(msg || 'Não foi possível gerar o contrato. Tente de novo.');
  }
  const assinaturas: DocumentoAssinar[] = Array.isArray(data.assinaturas)
    ? data.assinaturas.filter((d: DocumentoAssinar) => d && typeof d.url === 'string')
    : [];
  return { link: data.signature_link as string, provedor: data.provedor === 'documenso' ? 'documenso' : 'autentique', assinaturas };
}

/** Gera o termo no servidor (mesmo texto do site), manda para o provedor de
 *  assinatura (Autentique ou Documenso, o que o CRM escolheu) e devolve os
 *  links. Também envia o link por WhatsApp e e-mail. */
export async function gerarContratoAdesao(token: string): Promise<ContratoGerado> {
  if (DEMO) return { link: 'https://www.autentique.com.br/', provedor: 'autentique', assinaturas: [] };
  return chamarFinalizar({ token, gerar_no_servidor: true });
}

/** Links do contrato já pendente, sem reenviar WhatsApp nem e-mail. Sem
 *  contrato pendente, o servidor gera um (como gerarContratoAdesao). */
export async function linksContratoAdesao(token: string): Promise<ContratoGerado> {
  if (DEMO) return { link: 'https://www.autentique.com.br/', provedor: 'autentique', assinaturas: [] };
  return chamarFinalizar({ token, gerar_no_servidor: true, apenas_links: true });
}

/** Cadastro de Parceiro Power da conta (id e link de indicação), ou null. */
export type MeuOriginador = { id: string; name: string; short_url: string | null; ativo: boolean; cargo?: string } | null;
export const useMeuOriginador = (enabled = true) =>
  useQuery({ queryKey: ['meu-originador'], queryFn: () => rpc<MeuOriginador>('app_meu_originador'), enabled });

// ---------------------------------------------------------------------------
// Convite de Parceiro Power pelo Líder (30/11/2026): o Líder cadastra nome,
// e-mail e WhatsApp; quem virar parceiro com esse e-mail ou WhatsApp, por
// qualquer caminho (app iOS/Android, site, CRM), entra na equipe dele.

export type ConviteParceiro = {
  id: string; nome: string; email: string | null; telefone: string | null;
  status: 'pendente' | 'aceito' | 'cancelado'; created_at: string; aceito_em: string | null;
};

export const useMeusConvitesParceiro = (enabled = true) =>
  useQuery({ queryKey: ['convites-parceiro'], queryFn: () => rpc<ConviteParceiro[]>('app_meus_convites_parceiro'), enabled });

export const convidarParceiro = (dados: { nome: string; email: string; telefone: string }) =>
  rpc<{ id: string; nome: string; email: string; telefone: string }>('app_convidar_parceiro',
    { p_nome: dados.nome, p_email: dados.email, p_telefone: dados.telefone });

export const cancelarConviteParceiro = (id: string) => rpc<void>('app_cancelar_convite_parceiro', { p_id: id });

/** Minha equipe do Líder (08/12/2026): parceiros por convite ou por link. */
export const useMinhaEquipe = (enabled = true) =>
  useQuery({ queryKey: ['minha-equipe'], queryFn: () => rpc<ParceiroEquipe[]>('app_minha_equipe'), enabled });

/** Clientes de um parceiro da equipe (sem CPF, telefone ou e-mail). */
export const useClientesEquipe = (parceiroId: string | undefined) =>
  useQuery({ queryKey: ['equipe-clientes', parceiroId], queryFn: () => rpc<ClienteEquipe[]>('app_equipe_clientes', { p_parceiro: parceiroId }), enabled: Boolean(parceiroId) });

// ---------------------------------------------------------------------------
// Adesão assistida: o Parceiro Power cadastra um novo assinante para a rede
// dele (Home Connect). O contrato é do cliente e vai para o WhatsApp e o
// e-mail dele; o originador é sempre o parceiro logado.

export type DadosAdesaoCliente = DadosAdesao & { email: string };

export const criarAdesaoCliente = (dados: DadosAdesaoCliente) =>
  rpc<{ subscriber_id: string; onboarding_token: string }>('app_criar_adesao_cliente', { p_dados: dados });

export type AdesaoCliente = (NonNullable<MinhaAdesao> & { nome?: string; email?: string | null; phone?: string | null }) | null;

/** Adesão de um cliente do parceiro (etapa, documentos que faltam, token). */
export const useAdesaoCliente = (subscriberId?: string) =>
  useQuery({
    queryKey: ['adesao-cliente', subscriberId],
    queryFn: () => rpc<AdesaoCliente>('app_adesao_cliente', { p_subscriber_id: subscriberId }),
    enabled: Boolean(subscriberId),
  });

export type ClienteParceiro = {
  id: string; tipo: 'assinante' | 'lead'; name: string; status: string;
  etapa: 'interessado' | 'adesao' | 'assinatura' | string;
  numero_uc: string | null; cidade: string | null; uf: string | null;
  consumo_kwh: number | null; comissao: number; criado_em: string;
  /** Para a busca da rede (migração 20261126c). */
  cpf_cnpj?: string | null; representante_cpf?: string | null; telefone?: string | null;
};

/** Rede do Parceiro Power: clientes (com etapa e comissão) e interessados. */
export const useRedeParceiro = (enabled = true) =>
  useQuery({ queryKey: ['rede-parceiro'], queryFn: () => rpc<ClienteParceiro[]>('app_rede_parceiro'), enabled });

/** Extrato de ganhos do Parceiro Power (razão 2.1.2 + faturas pagas dos indicados), 11/12/2026. */
export const useExtratoParceiro = (enabled = true) =>
  useQuery({ queryKey: ['extrato-parceiro'], queryFn: () => rpc<ExtratoParceiro>('app_extrato_parceiro'), enabled });

// ---------------------------------------------------------------------------
// Pix Automático (dono, 24/12/2026). O servidor tira o assinante do login; o
// app não manda subscriber_id.
export async function pixAutomatico(acao: AcaoPix): Promise<PixAutomatico> {
  if (DEMO) return demoPix(acao);
  const { data, error } = await supabase.functions.invoke('pix-automatico', { body: { acao } });
  if (error || !data?.success) {
    let msg: string | undefined = data?.error;
    const ctx = (error as { context?: Response } | null)?.context;
    if (!msg && ctx?.json) {
      try { msg = (await ctx.json())?.error; } catch { /* corpo nao-JSON */ }
    }
    throw new Error(msg || 'Não foi possível falar com o servidor. Confira a internet e tente de novo.');
  }
  return data as PixAutomatico;
}

/** Enquanto espera o pagamento, relê o estado a cada 15 s: quem paga pelo QR
 *  Code com outro aparelho não sai do app. 'status' lê só o nosso banco de
 *  dados (atualizado pelo webhook); não trocar por 'sincronizar', que chama a
 *  Asaas a cada vez. */
export const usePixAutomatico = (enabled = true) =>
  useQuery({
    queryKey: ['pix-automatico'],
    queryFn: () => pixAutomatico('status'),
    enabled,
    refetchInterval: (q) => (estadoPix(q.state.data?.autorizacao) === 'aguardando' ? 15_000 : false),
  });
