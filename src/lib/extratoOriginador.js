/**
 * Extrato do originador na aba Rede (dono, 11/12/2026).
 *
 * Duas fontes, as mesmas que o motor usa:
 *   1. Razão, conta 2.1.2 (Comissões a Pagar), reference_type 'originator':
 *      crédito (valor negativo no razão) = ganho; débito = pagamento/baixa.
 *   2. Apuração de cada fatura paga em que ele participa
 *      (invoices.recompensas_aplicadas.participantes): mostra o que o motor
 *      calculou, inclusive QUANDO DEU ZERO e por quê. É isso que faltava para
 *      entender um parceiro "sem ganhos".
 */

const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

/** Lançamentos da 2.1.2: crédito (ganho) e débito (pagamento), com saldo. */
export const resumoRazao = (lancamentos = []) => {
    let creditado = 0;
    let pago = 0;
    const linhas = lancamentos.map((l) => {
        const valor = num(l.amount);
        if (valor < 0) creditado += -valor; else pago += valor;
        return {
            id: l.id,
            data: l.created_at || null,
            descricao: l.description || '',
            credito: valor < 0 ? -valor : 0,
            debito: valor > 0 ? valor : 0,
        };
    }).sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
    return {
        linhas,
        creditado: Math.round(creditado * 100) / 100,
        pago: Math.round(pago * 100) / 100,
        saldo: Math.round((creditado - pago) * 100) / 100,
    };
};

const MOTIVO_START = {
    start_esgotado: 'Start já esgotado: os kWh do Start desta UC já foram contados em faturas anteriores',
    start_em_andamento: 'Start em andamento',
};

const MOTIVO_FATURA = {
    sem_compensacao: 'Fatura sem energia compensada: não há base de recompensa',
    uc_sem_plano: 'UC sem plano de assinatura',
    plano_sem_matriz: 'Plano de assinatura sem matriz de recompensa',
    base_negativa: 'Base negativa (prejuízo compartilhado)',
    uc_sem_usina: 'UC sem usina vinculada',
};

const pctStart = (po) => {
    const n = po?.regras_start?.niveis?.L1;
    return n == null ? null : num(n);
};

/**
 * Explica, em português, a linha da apuração de uma fatura para um
 * originador. `ben` = entrada dele em resultado.beneficiarios (pode faltar);
 * `po` = recompensas_aplicadas.plano_originador[papel].
 */
export const explicarApuracao = (ra, ben, po) => {
    const motivoFatura = ra?.caminho || ra?.motivo;
    if (MOTIVO_FATURA[motivoFatura]) return MOTIVO_FATURA[motivoFatura];
    if (ben && num(ben.valor) > 0) {
        return ben.regra === 'start' ? `Bônus Start sobre ${num(ben.kwh_start).toLocaleString('pt-BR')} kWh` : 'Recompensa recorrente';
    }
    if (!ben) return 'Apurada sem o parceiro entre os beneficiários (versão antiga do cálculo)';
    if (ben.regra === 'start' && pctStart(po) === 0) {
        return 'O Start foi apurado, mas o percentual do cargo no plano é 0%: valor zero';
    }
    if (po?.motivo_start && MOTIVO_START[po.motivo_start] && po.motivo_start !== 'start_em_andamento') {
        return MOTIVO_START[po.motivo_start];
    }
    if (ra?.tipo_recompensa === 'start' || ra?.bonus_start?.tipo_recompensa === 'start') {
        return 'Plano só paga Start, e esta fatura está fora da janela do Start';
    }
    return 'Sem valor para este parceiro nesta fatura';
};

/**
 * Uma linha por fatura apurada em que o originador participa.
 * `faturas`: { id, mes_referencia, uc_id, recompensas_aplicadas, uc? }.
 */
export const montarApuracao = (faturas = [], originadorId) => faturas.map((f) => {
    const ra = f.recompensas_aplicadas || {};
    const bens = ra?.resultado?.beneficiarios || ra?.split?.beneficiarios || [];
    const ben = bens.find((b) => b?.id === originadorId) || null;
    const part = (ra.participantes || []).find((p) => p?.id === originadorId) || null;
    const papel = ben?.papel || part?.papel || null;
    const po = papel ? ra?.plano_originador?.[papel] || null : null;
    return {
        id: f.id,
        mes: f.mes_referencia || null,
        uc: f.uc || null,
        papel,
        nivel: ben?.nivel ?? part?.nivel ?? null,
        regra: ben?.regra || null,
        kwhStart: num(ben?.kwh_start),
        valor: Math.round(num(ben?.valor) * 100) / 100,
        lancado: ra?.lancado === true || ra?.lancado === 'true',
        explicacao: explicarApuracao(ra, ben, po),
    };
}).sort((a, b) => String(b.mes || '').localeCompare(String(a.mes || '')));

/** Busca razão e apuração do originador. */
export const carregarExtrato = async (supabase, originadorId) => {
    const [razao, faturas] = await Promise.all([
        supabase
            .from('ledger_entries')
            .select('id, amount, description, created_at, ledger_accounts!inner(code)')
            .eq('ledger_accounts.code', '2.1.2')
            .eq('reference_type', 'originator')
            .eq('reference_id', originadorId)
            .order('created_at', { ascending: false }),
        supabase
            .from('invoices')
            .select('id, mes_referencia, uc_id, recompensas_aplicadas')
            .filter('recompensas_aplicadas->participantes', 'cs', JSON.stringify([{ id: originadorId }]))
            .order('mes_referencia', { ascending: false })
            .limit(300),
    ]);
    if (razao.error) throw razao.error;
    if (faturas.error) throw faturas.error;

    const ucIds = [...new Set((faturas.data || []).map((f) => f.uc_id).filter(Boolean))];
    let ucs = new Map();
    if (ucIds.length) {
        const { data, error } = await supabase
            .from('consumer_units')
            .select('id, numero_uc, subscribers!consumer_units_subscriber_id_fkey(name)')
            .in('id', ucIds);
        if (!error) ucs = new Map((data || []).map((u) => [u.id, u]));
    }
    const comUc = (faturas.data || []).map((f) => {
        const u = ucs.get(f.uc_id);
        return { ...f, uc: u ? { numero: u.numero_uc || '', cliente: u.subscribers?.name || '' } : null };
    });
    return { razao: resumoRazao(razao.data || []), apuracao: montarApuracao(comUc, originadorId) };
};

export const brl = (v) => num(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** 2026-11-01 → 11/2026 */
export const mesAno = (iso) => {
    const m = /^(\d{4})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[2]}/${m[1]}` : '—';
};
