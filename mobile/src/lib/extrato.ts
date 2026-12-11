/**
 * Extrato de ganhos do Parceiro Power (dono, 11/12/2026): a aba Rede do CRM
 * levada ao app. Mesma lógica de src/lib/extratoOriginador.js do CRM.
 *
 * Fonte do dinheiro: razão, conta 2.1.2, reference_type 'originator' (RPC
 * app_extrato_parceiro). Crédito (valor negativo) = ganho; débito = pagamento.
 * Nada é recalculado: o ganho de uma fatura é o lançamento que o razão tem
 * para ela.
 *
 * Ligação lançamento → fatura:
 *   - lançamento do motor: a RPC já traz a fatura da mesma transação;
 *   - ajuste manual: a descrição traz "UC <número>, <MM[-MM]/AAAA>". O valor
 *     fica na fatura mais recente do intervalo; as demais mostram que estão
 *     incluídas nele.
 */
import { fmtBRL, fmtCiclo, fmtData } from './format';

export type LancamentoExtrato = {
  id: string; transaction_id: string | null; amount: number | string;
  description: string | null; created_at: string | null; fatura_id: string | null;
};

type Beneficiario = { id?: string; papel?: string; regra?: string; valor?: number | string; kwh_start?: number | string };
export type RecompensasDoParceiro = {
  caminho?: string; motivo?: string; tipo_recompensa?: string;
  bonus_start?: { tipo_recompensa?: string };
  resultado?: { beneficiarios?: Beneficiario[] };
  split?: { beneficiarios?: Beneficiario[] };
  participantes?: { id?: string }[];
  plano_originador?: Record<string, { motivo_start?: string; regras_start?: { niveis?: { L1?: number | string } } }>;
};

export type FaturaExtrato = {
  id: string; mes_referencia: string | null; uc_id: string; numero_uc: string | null;
  subscriber_id: string | null; consumo_compensado: number | string | null;
  recompensas_aplicadas: RecompensasDoParceiro | null;
};

export type ExtratoParceiro = { lancamentos: LancamentoExtrato[]; faturas: FaturaExtrato[] };

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r2 = (v: unknown) => Math.round(num(v) * 100) / 100;

export type ResumoRazao = { creditado: number; pago: number; saldo: number; ultimoPagamento: string | null };

/** Totais do razão: ganhos, pagamentos e saldo. */
export const resumoRazao = (lancamentos: LancamentoExtrato[] = []): ResumoRazao => {
  let creditado = 0;
  let pago = 0;
  let ultimoPagamento: string | null = null;
  for (const l of lancamentos) {
    const v = num(l.amount);
    if (v < 0) creditado += -v;
    else {
      pago += v;
      if (!ultimoPagamento || String(l.created_at) > ultimoPagamento) ultimoPagamento = l.created_at || null;
    }
  }
  return { creditado: r2(creditado), pago: r2(pago), saldo: r2(creditado - pago), ultimoPagamento };
};

export type Ajuste = { uc: string; meses: string[] };

/** "UC 197911803202, 07-08/2026" → { uc, meses: ['2026-07','2026-08'] } */
export const lerAjuste = (descricao = ''): Ajuste | null => {
  const m = /UC (\d+), (\d{2})(?:-(\d{2}))?\/(\d{4})/.exec(String(descricao));
  if (!m) return null;
  const ini = Number(m[2]);
  const fim = Number(m[3] || m[2]);
  const meses: string[] = [];
  for (let i = ini; i <= fim; i += 1) meses.push(`${m[4]}-${String(i).padStart(2, '0')}`);
  return { uc: m[1], meses };
};

export type Credito = { id: string; valor: number; data: string | null; descricao: string; faturaId: string | null; ajuste: Ajuste | null };

/** Créditos (ganhos) já ligados à fatura de origem. */
export const montarCreditos = (lancamentos: LancamentoExtrato[] = []): Credito[] => lancamentos
  .filter((l) => num(l.amount) < 0)
  .map((l) => ({
    id: l.id,
    valor: r2(-num(l.amount)),
    data: l.created_at || null,
    descricao: l.description || '',
    faturaId: l.fatura_id || null,
    ajuste: l.fatura_id ? null : lerAjuste(l.description ?? ''),
  }));

const MOTIVO_START: Record<string, string> = {
  start_esgotado: 'Start já esgotado: os kWh do Start desta UC já foram contados em faturas anteriores',
};

const MOTIVO_FATURA: Record<string, string> = {
  sem_compensacao: 'Sem energia compensada: não há base de recompensa',
  uc_sem_plano: 'UC sem plano de assinatura',
  plano_sem_matriz: 'Plano de assinatura sem matriz de recompensa',
  base_negativa: 'Base negativa (prejuízo compartilhado)',
  uc_sem_usina: 'UC sem usina vinculada',
};

/** O que o cálculo automático registrou na fatura para este parceiro. */
export const explicarApuracao = (fatura: Pick<FaturaExtrato, 'recompensas_aplicadas' | 'consumo_compensado'>, parceiroId: string) => {
  const ra = fatura?.recompensas_aplicadas;
  if (!ra || typeof ra !== 'object' || !Object.keys(ra).length) {
    return num(fatura?.consumo_compensado) > 0 ? 'Fatura anterior ao cálculo automático de recompensas' : 'Sem energia compensada';
  }
  const motivoFatura = ra.caminho || ra.motivo;
  if (motivoFatura && MOTIVO_FATURA[motivoFatura]) return MOTIVO_FATURA[motivoFatura];
  const bens = ra.resultado?.beneficiarios || ra.split?.beneficiarios || [];
  const ben = bens.find((b) => b?.id === parceiroId) || null;
  const part = (ra.participantes || []).find((p) => p?.id === parceiroId) || null;
  if (!ben && !part) return 'Você não entrou no cálculo desta fatura';
  if (ben && num(ben.valor) > 0) {
    return ben.regra === 'start' ? `Bônus Start sobre ${num(ben.kwh_start).toLocaleString('pt-BR')} kWh` : 'Recompensa recorrente';
  }
  if (!ben) return 'Calculada sem você entre os beneficiários (versão antiga do cálculo)';
  const po = (ben.papel && ra.plano_originador?.[ben.papel]) || null;
  const l1 = po?.regras_start?.niveis?.L1;
  if (ben.regra === 'start' && l1 != null && num(l1) === 0) return 'Start apurado, mas o plano dava 0% ao seu cargo';
  if (po?.motivo_start && MOTIVO_START[po.motivo_start]) return MOTIVO_START[po.motivo_start];
  if (ra.tipo_recompensa === 'start' || ra.bonus_start?.tipo_recompensa === 'start') {
    return 'Plano só paga Start, e esta fatura está fora da janela do Start';
  }
  return 'Sem valor para você nesta fatura';
};

const mesIso = (d?: string | null) => String(d || '').slice(0, 7);

export type LinhaFatura = {
  id: string; mes: string | null; uc: string; valor: number | null; lancado: boolean;
  semCompensacao: boolean; motivo: string; lancamento: string;
};

/** Faturas pagas de uma indicação, com o motivo do cálculo e o lançamento no razão. */
export const montarFaturasIndicacao = (faturas: FaturaExtrato[] = [], creditos: Credito[] = [], parceiroId: string): LinhaFatura[] => {
  const ordenadas = [...faturas].sort((a, b) => String(b.mes_referencia || '').localeCompare(String(a.mes_referencia || '')));
  const donoAjuste = new Map<string, string>();
  const cobertas = new Map<string, { credito: Credito; mesDono: string | null }>();
  for (const c of creditos) {
    if (!c.ajuste) continue;
    const { uc, meses } = c.ajuste;
    const doIntervalo = ordenadas.filter((f) => f.numero_uc === uc && meses.includes(mesIso(f.mes_referencia)));
    if (!doIntervalo.length) continue;
    donoAjuste.set(c.id, doIntervalo[0].id);
    doIntervalo.slice(1).forEach((f) => cobertas.set(f.id, { credito: c, mesDono: doIntervalo[0].mes_referencia }));
  }
  return ordenadas.map((f) => {
    const proprios = creditos.filter((c) => c.faturaId === f.id || donoAjuste.get(c.id) === f.id);
    const coberta = cobertas.get(f.id);
    const valor = proprios.length ? r2(proprios.reduce((s, c) => s + c.valor, 0)) : (coberta ? null : 0);
    let lancamento: string;
    if (proprios.length) {
      lancamento = proprios.map((c) => `${c.ajuste ? 'Ajuste lançado' : 'Lançado'} em ${fmtData(c.data)}: ${fmtBRL(c.valor)}`).join(' · ');
    } else if (coberta) {
      lancamento = `Incluída no ajuste lançado na fatura de ${fmtCiclo(coberta.mesDono)} (${fmtBRL(coberta.credito.valor)} no total)`;
    } else {
      lancamento = 'Nenhum lançamento no razão';
    }
    const motivo = explicarApuracao(f, parceiroId);
    const porAjuste = proprios.some((c) => c.ajuste) || Boolean(coberta);
    return {
      id: f.id,
      mes: f.mes_referencia || null,
      uc: f.numero_uc || '',
      valor,
      lancado: proprios.length > 0 || Boolean(coberta),
      semCompensacao: num(f.consumo_compensado) <= 0,
      motivo: porAjuste && !/^Fatura anterior/.test(motivo)
        ? `Cálculo automático: ${/^Start/.test(motivo) ? motivo : motivo.charAt(0).toLowerCase() + motivo.slice(1)}`
        : motivo,
      lancamento,
    };
  });
};

/** Créditos que não caem em nenhuma fatura das indicações (ex.: nível 2 da rede). */
export const creditosForaDasIndicacoes = (creditos: Credito[], faturas: FaturaExtrato[]) => {
  const ucs = new Set(faturas.map((f) => f.numero_uc).filter(Boolean) as string[]);
  const ids = new Set(faturas.map((f) => f.id));
  return creditos.filter((c) => (c.ajuste ? !ucs.has(c.ajuste.uc) : !c.faturaId || !ids.has(c.faturaId)));
};

/** Tudo o que a tela precisa, por assinante indicado. */
export const montarExtrato = (dados: ExtratoParceiro | null | undefined, parceiroId: string) => {
  const lancamentos = dados?.lancamentos ?? [];
  const faturas = dados?.faturas ?? [];
  const creditos = montarCreditos(lancamentos);
  const porAssinante = new Map<string, LinhaFatura[]>();
  const assinantes = [...new Set(faturas.map((f) => f.subscriber_id).filter(Boolean) as string[])];
  for (const sid of assinantes) {
    porAssinante.set(sid, montarFaturasIndicacao(faturas.filter((f) => f.subscriber_id === sid), creditos, parceiroId));
  }
  return {
    resumo: resumoRazao(lancamentos),
    porAssinante,
    outros: creditosForaDasIndicacoes(creditos, faturas),
  };
};

/** Soma do que o razão lançou nas faturas de um assinante. */
export const ganhoDoAssinante = (linhas: LinhaFatura[] = []) => r2(linhas.reduce((s, l) => s + (l.valor || 0), 0));
