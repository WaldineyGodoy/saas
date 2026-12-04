import { colors } from '../theme/tokens';

export type Tone = 'ok' | 'warn' | 'bad' | 'neutral' | 'info';

/** Situacao do pedido de nova UC (app_meus_pedidos_uc). */
export const pedidoUcStatus = (s: string): [string, Tone] => ({
  em_preparo: ['Em preparo', 'neutral'],
  aguardando_assinatura: ['Assinatura pendente', 'warn'],
  assinado: ['Assinado', 'info'],
  uc_criada: ['UC incluída', 'ok'],
  encerrado: ['Encerrado', 'neutral'],
} as Record<string, [string, Tone]>)[s] ?? ['Em análise', 'neutral'];

// Funcao, nao objeto: precisa ler a paleta do tema atual a cada render.
const coresDoTom = (): Record<Tone, string> => ({
  ok: colors.statusVerified,
  warn: colors.statusWarning,
  bad: colors.statusProvisional,
  neutral: colors.inkSecondary,
  info: colors.statusCalculated,
});
export const toneColor: Record<Tone, string> = new Proxy({} as Record<Tone, string>, {
  get: (_alvo, tom: string) => coresDoTom()[tom as Tone],
});

const UC: Record<string, [string, Tone]> = {
  ativo: ['Ativa', 'ok'],
  vinculado: ['Vinculada', 'ok'],
  ativacao: ['Ativação', 'info'],
  em_ativacao: ['Aguardando conexão', 'info'],
  aguardando_conexao: ['Lista de rateio', 'info'],
  em_transf_titularidade: ['Troca de titular', 'info'],
  em_atraso: ['Em atraso', 'bad'],
  sem_geracao: ['Sem geração', 'warn'],
  desconectado: ['Desconectada', 'warn'],
  desligado_por_tt: ['Desligada por troca de titular', 'neutral'],
  cancelado: ['Cancelada', 'neutral'],
  cancelado_inadimplente: ['Cancelada', 'neutral'],
};

const USINA: Record<string, [string, Tone]> = {
  gerando: ['Gerando', 'ok'],
  pre_operacao: ['Pré-operação', 'info'],
  em_conexao: ['Em conexão', 'info'],
  manutencao: ['Manutenção', 'warn'],
  inativa: ['Inativa', 'neutral'],
  cancelada: ['Cancelada', 'neutral'],
};

const FATURA: Record<string, [string, Tone]> = {
  pago: ['Paga', 'ok'],
  confirmado: ['Paga', 'ok'],
  a_vencer: ['A vencer', 'info'],
  ag_emissao_boleto: ['Em emissão', 'info'],
  atrasado: ['Atrasada', 'bad'],
  sem_faturamento: ['Sem cobrança', 'neutral'],
  erro: ['Em análise', 'warn'],
};

/** Status do assinante indicado, agrupado nas abas da tela Home Connect. */
export type GrupoRede = 'ativo' | 'cadastrado' | 'atrasado' | 'cancelado';
export const ROTULO_REDE: Record<GrupoRede, [string, Tone]> = {
  ativo: ['Ativo', 'ok'],
  cadastrado: ['Cadastrado', 'info'],
  atrasado: ['Em atraso', 'bad'],
  cancelado: ['Cancelado', 'neutral'],
};
export const grupoRede = (status: string, faturaStatus?: string | null): GrupoRede => {
  if (status === 'cancelado' || status === 'cancelado_inadimplente' || status === 'transferido') return 'cancelado';
  if (status === 'ativo_inadimplente' || faturaStatus === 'atrasado') return 'atrasado';
  if (status === 'ativo') return 'ativo';
  return 'cadastrado';
};

const ELETROPOSTO: Record<string, [string, Tone]> = {
  operando: ['Operando', 'ok'],
  pre_operacao: ['Pré-operação', 'info'],
  em_instalacao: ['Em instalação', 'info'],
  manutencao: ['Manutenção', 'warn'],
  inativo: ['Inativo', 'neutral'],
  cancelado: ['Cancelado', 'neutral'],
};

const pick = (map: Record<string, [string, Tone]>, s?: string | null): [string, Tone] =>
  (s && map[s]) || [s ? s.replace(/_/g, ' ') : '—', 'neutral'];

export const ucStatus = (s?: string | null) => pick(UC, s);
export const usinaStatus = (s?: string | null) => pick(USINA, s);
export const faturaStatus = (s?: string | null) => pick(FATURA, s);
export const eletropostoStatus = (s?: string | null) => pick(ELETROPOSTO, s);

/** Rede do Parceiro Power (app_rede_parceiro): onde cada cliente está. */
export type GrupoParceiro = 'interessado' | 'adesao' | 'assinatura' | 'ativacao' | 'ativo' | 'cancelado';
export const grupoParceiro = (etapa: string): GrupoParceiro => {
  switch (etapa) {
    case 'interessado':
    case 'adesao':
    case 'assinatura':
      return etapa;
    case 'contrato_assinado':
      return 'ativacao';
    case 'ativo':
    case 'ativo_inadimplente':
      return 'ativo';
    default:
      return 'cancelado';
  }
};
export const ROTULO_PARCEIRO: Record<GrupoParceiro, [string, Tone]> = {
  interessado: ['Interessado', 'neutral'],
  adesao: ['Em adesão', 'warn'],
  assinatura: ['Assinatura', 'info'],
  ativacao: ['Ativação', 'info'],
  ativo: ['Ativo', 'ok'],
  cancelado: ['Encerrado', 'bad'],
};
