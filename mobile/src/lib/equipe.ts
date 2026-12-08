/** Minha equipe do Líder (08/12/2026): parceiros com lider_id = Líder. */

export type EtapasEquipe = { interessado: number; adesao: number; assinatura: number; ativacao: number; ativo: number };

export type ParceiroEquipe = {
  id: string;
  nome: string;
  cargo: string | null;
  entrou_em: string;
  ativo: boolean;
  licenca_status: string | null;
  /** convite = pelo botão Cadastrar Parceiro Power; link = link de recrutamento ou equipe B2W. */
  origem: 'convite' | 'link';
  clientes: EtapasEquipe;
  /** Comissão que o Líder já recebeu sobre os clientes deste parceiro. */
  comissao: number;
};

/** Cliente de um parceiro da equipe: telefone e e-mail sim, CPF/CNPJ não (dono, 08/12/2026). */
export type ClienteEquipe = {
  id: string; tipo: 'assinante' | 'lead'; nome: string; etapa: string;
  numero_uc: string | null; cidade: string | null; uf: string | null;
  consumo_kwh: number | null; comissao: number; criado_em: string;
  telefone?: string | null; email?: string | null;
};

export type FiltroEquipe = 'todos' | 'ativos' | 'inativos';
export const FILTROS_EQUIPE: { valor: FiltroEquipe; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'ativos', rotulo: 'Ativos' },
  { valor: 'inativos', rotulo: 'Inativos' },
];

export const CARGO_PARCEIRO: Record<string, string> = {
  ppe: 'Parceiro Power Empresa',
  ppp: 'Parceiro Power Profissional',
  ppf: 'Parceiro Power',
  lider: 'Líder',
};

/** Clientes em andamento (adesão + assinatura + ativação). */
export const emAndamento = (k: EtapasEquipe) => (k.adesao || 0) + (k.assinatura || 0) + (k.ativacao || 0);

export const totalClientes = (k: EtapasEquipe) => emAndamento(k) + (k.ativo || 0) + (k.interessado || 0);

export const resumoEquipe = (lista: ParceiroEquipe[]) => ({
  parceiros: lista.length,
  ativos: lista.filter((p) => p.ativo).length,
  clientesAtivos: lista.reduce((a, p) => a + (p.clientes?.ativo || 0), 0),
  comissao: lista.reduce((a, p) => a + (Number(p.comissao) || 0), 0),
});

const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const casaParceiro = (p: { nome: string }, busca: string) => {
  const q = busca.trim();
  return !q || semAcento(p.nome).includes(semAcento(q));
};

export const filtraEquipe = (lista: ParceiroEquipe[], filtro: FiltroEquipe, busca: string) =>
  lista.filter((p) => (filtro === 'todos' || (filtro === 'ativos') === p.ativo) && casaParceiro(p, busca));
