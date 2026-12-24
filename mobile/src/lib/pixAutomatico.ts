import type { Tone } from './status';

/** Autorização de débito do assinante, como a função `pix-automatico` devolve. */
export type AutorizacaoPix = {
  id: string;
  status: 'CREATED' | 'ACTIVE' | 'CANCELLED' | 'REFUSED' | 'EXPIRED';
  valor_primeira: number;
  /** Pix copia e cola. Só vem enquanto espera o pagamento. */
  qr_payload: string | null;
  qr_expira_em: string | null;
  inicio_vigencia: string | null;
  ativada_em: string | null;
};

export type PixAutomatico = {
  disponivel: boolean;
  ambiente?: 'sandbox' | 'production';
  autorizacao?: AutorizacaoPix | null;
};

export type AcaoPix = 'status' | 'criar' | 'sincronizar' | 'cancelar';

/**
 * O que a tela mostra:
 *   desligado   nunca ativou, ou cancelou;
 *   aguardando  código gerado, falta pagar no banco;
 *   vencido     o código passou da validade sem pagamento;
 *   recusado    o banco não autorizou;
 *   ativo       as próximas faturas são debitadas.
 */
export type EstadoPix = 'desligado' | 'aguardando' | 'vencido' | 'recusado' | 'ativo';

export function estadoPix(a: AutorizacaoPix | null | undefined, agora = new Date()): EstadoPix {
  switch (a?.status) {
    case 'ACTIVE': return 'ativo';
    case 'REFUSED': return 'recusado';
    case 'EXPIRED': return 'vencido';
    case 'CREATED':
      // Sem o código não há o que pagar: trata como vencido e deixa gerar outro.
      return a.qr_payload && !(a.qr_expira_em && new Date(a.qr_expira_em) <= agora) ? 'aguardando' : 'vencido';
    default: return 'desligado';
  }
}

export const rotuloPix = (e: EstadoPix): [string, Tone] => ({
  desligado: ['Desligado', 'neutral'],
  aguardando: ['Falta pagar', 'warn'],
  vencido: ['Código vencido', 'neutral'],
  recusado: ['Não autorizado', 'bad'],
  ativo: ['Ativo', 'ok'],
} as Record<EstadoPix, [string, Tone]>)[e];

const p2 = (n: number) => String(n).padStart(2, '0');

/** "27/12 às 14:30", no horário do aparelho. Para instantes; datas puras usam fmtData. */
export function fmtQuando(iso?: string | null): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)} às ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
