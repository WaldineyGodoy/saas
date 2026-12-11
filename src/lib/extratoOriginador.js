/**
 * Extrato do originador na aba Rede (dono, 11/12/2026).
 *
 * Fonte do dinheiro: razão, conta 2.1.2 (Comissões a Pagar),
 * reference_type 'originator'. Crédito (valor negativo) = ganho; débito =
 * pagamento. Nenhum valor desta tela é recalculado: o que aparece como ganho
 * de uma fatura é o lançamento que o razão tem para ela.
 *
 * Ligação lançamento → fatura:
 *   - lançamento do motor: a mesma transação tem uma perna com
 *     reference_type 'invoice' (o recebimento da fatura);
 *   - ajuste manual: a descrição traz "UC <número>, <MM[-MM]/AAAA>". O valor
 *     fica na fatura mais recente do intervalo; as demais mostram que estão
 *     incluídas nele (sem dividir o valor na tela).
 */

const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
const r2 = (v) => Math.round(num(v) * 100) / 100;

/** Totais do razão: ganhos, pagamentos e saldo. */
export const resumoRazao = (lancamentos = []) => {
    let creditado = 0;
    let pago = 0;
    let ultimoPagamento = null;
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

/** "UC 197911803202, 07-08/2026" → { uc, meses: ['2026-07','2026-08'] } */
export const lerAjuste = (descricao = '') => {
    const m = /UC (\d+), (\d{2})(?:-(\d{2}))?\/(\d{4})/.exec(String(descricao));
    if (!m) return null;
    const ini = Number(m[2]);
    const fim = Number(m[3] || m[2]);
    const meses = [];
    for (let i = ini; i <= fim; i += 1) meses.push(`${m[4]}-${String(i).padStart(2, '0')}`);
    return { uc: m[1], meses };
};

/**
 * Créditos (ganhos) do originador já ligados à origem.
 * `lancamentos`: entradas 2.1.2 dele; `faturaDaTransacao`: Map transação → fatura.
 */
export const montarCreditos = (lancamentos = [], faturaDaTransacao = new Map()) => lancamentos
    .filter((l) => num(l.amount) < 0)
    .map((l) => {
        const ajuste = faturaDaTransacao.has(l.transaction_id) ? null : lerAjuste(l.description);
        return {
            id: l.id,
            valor: r2(-num(l.amount)),
            data: l.created_at || null,
            descricao: l.description || '',
            faturaId: faturaDaTransacao.get(l.transaction_id) || null,
            ajuste,
        };
    });

const MOTIVO_START = {
    start_esgotado: 'Start já esgotado: os kWh do Start desta UC já foram contados em faturas anteriores',
};

const MOTIVO_FATURA = {
    sem_compensacao: 'Sem energia compensada: não há base de recompensa',
    uc_sem_plano: 'UC sem plano de assinatura',
    plano_sem_matriz: 'Plano de assinatura sem matriz de recompensa',
    base_negativa: 'Base negativa (prejuízo compartilhado)',
    uc_sem_usina: 'UC sem usina vinculada',
};

const pctStart = (po) => {
    const n = po?.regras_start?.niveis?.L1;
    return n == null ? null : num(n);
};

/** O que o cálculo automático registrou na fatura para este originador. */
export const explicarApuracao = (fatura, originadorId) => {
    const ra = fatura?.recompensas_aplicadas;
    if (!ra || typeof ra !== 'object' || !Object.keys(ra).length) {
        return num(fatura?.consumo_compensado) > 0
            ? 'Fatura anterior ao cálculo automático de recompensas'
            : 'Sem energia compensada';
    }
    const motivoFatura = ra.caminho || ra.motivo;
    if (MOTIVO_FATURA[motivoFatura]) return MOTIVO_FATURA[motivoFatura];
    const bens = ra?.resultado?.beneficiarios || ra?.split?.beneficiarios || [];
    const ben = bens.find((b) => b?.id === originadorId) || null;
    const part = (ra.participantes || []).find((p) => p?.id === originadorId) || null;
    if (!ben && !part) return 'Parceiro fora do cálculo desta fatura';
    if (ben && num(ben.valor) > 0) {
        return ben.regra === 'start' ? `Bônus Start sobre ${num(ben.kwh_start).toLocaleString('pt-BR')} kWh` : 'Recompensa recorrente';
    }
    if (!ben) return 'Calculada sem o parceiro entre os beneficiários (versão antiga do cálculo)';
    const po = ra?.plano_originador?.[ben.papel] || null;
    if (ben.regra === 'start' && pctStart(po) === 0) return 'Start apurado, mas o plano dava 0% ao cargo';
    if (po?.motivo_start && MOTIVO_START[po.motivo_start]) return MOTIVO_START[po.motivo_start];
    if (ra.tipo_recompensa === 'start' || ra?.bonus_start?.tipo_recompensa === 'start') {
        return 'Plano só paga Start, e esta fatura está fora da janela do Start';
    }
    return 'Sem valor para este parceiro nesta fatura';
};

const mesIso = (d) => String(d || '').slice(0, 7);

/**
 * Faturas pagas de uma indicação, cada uma com o motivo do cálculo (1ª linha)
 * e o lançamento no razão (2ª linha).
 * `faturas`: { id, mes_referencia, uc_id, consumo_compensado, recompensas_aplicadas }.
 * `ucs`: Map uc_id → número da UC.
 */
export const montarFaturasIndicacao = (faturas = [], ucs = new Map(), creditos = [], originadorId) => {
    const ordenadas = [...faturas].sort((a, b) => String(b.mes_referencia || '').localeCompare(String(a.mes_referencia || '')));
    // Ajuste manual: fica na fatura mais recente do intervalo, desta UC.
    const donoAjuste = new Map(); // credito.id → fatura.id
    const cobertas = new Map(); // fatura.id → crédito que a inclui
    for (const c of creditos) {
        if (!c.ajuste) continue;
        const doIntervalo = ordenadas.filter((f) => ucs.get(f.uc_id) === c.ajuste.uc && c.ajuste.meses.includes(mesIso(f.mes_referencia)));
        if (!doIntervalo.length) continue;
        donoAjuste.set(c.id, doIntervalo[0].id);
        doIntervalo.slice(1).forEach((f) => cobertas.set(f.id, { credito: c, mesDono: doIntervalo[0].mes_referencia }));
    }
    return ordenadas.map((f) => {
        const proprios = creditos.filter((c) => c.faturaId === f.id || donoAjuste.get(c.id) === f.id);
        const coberta = cobertas.get(f.id);
        const valor = proprios.length ? r2(proprios.reduce((s, c) => s + c.valor, 0)) : (coberta ? null : 0);
        let lancamento;
        if (proprios.length) {
            lancamento = proprios.map((c) => `${c.ajuste ? 'Ajuste lançado' : 'Lançado'} em ${dataBr(c.data)}: ${brl(c.valor)}`).join(' · ');
        } else if (coberta) {
            lancamento = `Incluída no ajuste lançado na fatura de ${mesAno(coberta.mesDono)} (${brl(coberta.credito.valor)} no total)`;
        } else {
            lancamento = 'Nenhum lançamento no razão';
        }
        const motivo = explicarApuracao(f, originadorId);
        const porAjuste = proprios.some((c) => c.ajuste) || Boolean(coberta);
        return {
            id: f.id,
            mes: f.mes_referencia || null,
            uc: ucs.get(f.uc_id) || '',
            valor,
            lancado: proprios.length > 0 || Boolean(coberta),
            semCompensacao: num(f.consumo_compensado) <= 0,
            // Com ajuste manual, a 1a linha diz o que o calculo automatico fez.
            motivo: porAjuste && !/^Fatura anterior/.test(motivo)
                ? `Cálculo automático: ${/^Start/.test(motivo) ? motivo : motivo.charAt(0).toLowerCase() + motivo.slice(1)}`
                : motivo,
            lancamento,
        };
    });
};

/** Créditos que não caem em nenhuma UC das indicações mostradas. */
export const creditosForaDasIndicacoes = (creditos = [], ucsDasIndicacoes = new Set(), faturasDasIndicacoes = new Set()) => creditos
    .filter((c) => (c.ajuste ? !ucsDasIndicacoes.has(c.ajuste.uc) : !c.faturaId || !faturasDasIndicacoes.has(c.faturaId)));

/** Razão do originador + ligação de cada crédito à fatura de origem. */
export const carregarExtrato = async (supabase, originadorId) => {
    const { data, error } = await supabase
        .from('ledger_entries')
        .select('id, transaction_id, amount, description, created_at, ledger_accounts!inner(code)')
        .eq('ledger_accounts.code', '2.1.2')
        .eq('reference_type', 'originator')
        .eq('reference_id', originadorId)
        .order('created_at', { ascending: false });
    if (error) throw error;
    const lancamentos = data || [];
    const transacoes = [...new Set(lancamentos.filter((l) => num(l.amount) < 0).map((l) => l.transaction_id))];
    const faturaDaTransacao = new Map();
    for (let i = 0; i < transacoes.length; i += 100) {
        const { data: irmaos, error: e2 } = await supabase
            .from('ledger_entries')
            .select('transaction_id, reference_id')
            .eq('reference_type', 'invoice')
            .in('transaction_id', transacoes.slice(i, i + 100));
        if (e2) throw e2;
        (irmaos || []).forEach((x) => faturaDaTransacao.set(x.transaction_id, x.reference_id));
    }
    return { resumo: resumoRazao(lancamentos), creditos: montarCreditos(lancamentos, faturaDaTransacao) };
};

/** UCs dos assinantes indicados: Map assinante → [{id, numero}]. */
export const carregarUcsDasIndicacoes = async (supabase, assinanteIds = []) => {
    const ids = [...new Set(assinanteIds.filter(Boolean))];
    const porAssinante = new Map();
    if (!ids.length) return porAssinante;
    const { data, error } = await supabase.from('consumer_units').select('id, numero_uc, subscriber_id').in('subscriber_id', ids);
    if (error) throw error;
    (data || []).forEach((u) => {
        const lista = porAssinante.get(u.subscriber_id) || [];
        lista.push({ id: u.id, numero: u.numero_uc || '' });
        porAssinante.set(u.subscriber_id, lista);
    });
    return porAssinante;
};

/** Faturas pagas das UCs informadas. */
export const carregarFaturasPagas = async (supabase, ucIds = []) => {
    if (!ucIds.length) return [];
    const { data, error } = await supabase
        .from('invoices')
        .select('id, mes_referencia, uc_id, consumo_compensado, recompensas_aplicadas')
        .in('uc_id', ucIds)
        .eq('status', 'pago')
        .order('mes_referencia', { ascending: false })
        .limit(500);
    if (error) throw error;
    return data || [];
};

export const brl = (v) => num(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const dataBr = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');

/** 2026-11-01 → 11/2026 */
export const mesAno = (iso) => {
    const m = /^(\d{4})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[2]}/${m[1]}` : '—';
};
