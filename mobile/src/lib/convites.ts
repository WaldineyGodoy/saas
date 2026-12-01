/** Convites de Parceiro Power do Líder (30/11/2026): busca e situação. */

export type SituacaoConvite = 'pendente' | 'aceito' | 'cancelado';
export type FiltroConvite = 'todos' | SituacaoConvite;

export const FILTROS_CONVITE: { valor: FiltroConvite; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'pendente', rotulo: 'Aguardando' },
  { valor: 'aceito', rotulo: 'Na equipe' },
  { valor: 'cancelado', rotulo: 'Cancelados' },
];

export const SITUACAO_CONVITE: Record<SituacaoConvite, { rotulo: string; tom: 'warn' | 'ok' | 'neutral' }> = {
  pendente: { rotulo: 'Aguardando', tom: 'warn' },
  aceito: { rotulo: 'Na equipe', tom: 'ok' },
  cancelado: { rotulo: 'Cancelado', tom: 'neutral' },
};

const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Busca por nome, e-mail ou telefone (dígitos, com ou sem máscara). */
export const casaConvite = (c: { nome: string; email: string | null; telefone: string | null }, busca: string) => {
  const q = busca.trim();
  if (!q) return true;
  const digitos = q.replace(/\D/g, '');
  if (digitos.length >= 3 && String(c.telefone ?? '').includes(digitos)) return true;
  const t = semAcento(q);
  return semAcento(c.nome).includes(t) || semAcento(c.email ?? '').includes(t);
};

/** (84) 98888-1111 a partir dos dígitos do banco. */
export const foneConvite = (d: string | null) => {
  const n = String(d ?? '');
  return n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`
    : n.length === 10 ? `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}` : n;
};
