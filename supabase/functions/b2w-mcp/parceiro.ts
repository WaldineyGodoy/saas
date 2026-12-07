/**
 * Ferramentas da Paula · Parceiros no servidor MCP da B2W
 * (spec docs/superpowers/specs/2026-12-07-paula-parceiros-design.md §5).
 *
 *   b2w_parceiro            — os dados do PARCEIRO (originador) dono do telefone da conversa:
 *                             cargo, licença, links, comissões e rede. O telefone vem do cabeçalho
 *                             X-Deskcomm-Contato-Telefone; não há argumento, então o agente não
 *                             consegue perguntar por outro parceiro.
 *   b2w_programa_parceiros  — regras vigentes dos Planos do Originador (percentuais de Start e
 *                             recorrência por cargo e nível, preço da licença), já no formato que
 *                             o agente lê sem interpretar JSON cru do banco.
 *
 * Sem dependência de Deno nem de Supabase: roda na Edge Function e no vitest.
 */

export interface DependenciasParceiro {
    /** RPC b2w_mcp_parceiro (telefone já normalizado). */
    parceiro(telefone: string): Promise<Record<string, unknown>>
    /** RPC b2w_mcp_programa_parceiros: planos ativos com as configurações cruas. */
    programa(): Promise<{ planos: PlanoCru[] }>
}

export interface PlanoCru {
    nome: string
    descricao?: string | null
    padrao: boolean
    tipo_recompensa: string
    start_config?: any
    recorrente_config?: any
    licenca_config?: Record<string, number | string> | null
}

export const CARGOS = ['lider', 'ppe', 'ppp', 'ppf'] as const
const NOME_CARGO: Record<string, string> = {
    lider: 'Líder', ppe: 'PPE', ppp: 'PPP', ppf: 'PPF',
}
const NOME_RECOMPENSA: Record<string, string> = {
    start: 'Start (paga no início do cliente)',
    recorrente: 'Recorrência (paga todo mês)',
    ambos: 'Híbrido (Start no início; depois recorrência)',
}

export const NOMES_PARCEIRO = new Set(['b2w_parceiro', 'b2w_programa_parceiros'])

export const FERRAMENTAS_PARCEIRO = [
    {
        name: 'b2w_parceiro',
        title: 'Dados do parceiro desta conversa',
        description:
            'Dados do PARCEIRO (originador) dono do telefone desta conversa: primeiro nome, cargo, se está ativo, ' +
            'plano, licença (situação, vencimento, preço pago, preço de renovação, boleto em aberto), links ' +
            '(indicar_cliente e convidar_parceiro), comissões (acumulado, pago, a_receber e últimos lançamentos) ' +
            'e rede (parceiros diretos com primeiro nome e cargo, indicações em andamento com primeiro nome e etapa, ' +
            'quantidade de assinantes ativos). encontrado=false: o telefone não é de parceiro; com ' +
            'motivo=varios_cadastros, há mais de um cadastro neste telefone (passe para a equipe). ' +
            'Não recebe argumentos: usa o telefone da conversa.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: 'b2w_programa_parceiros',
        title: 'Regras do programa de parceiros',
        description:
            'Regras vigentes do programa de parceiros da B2W Energia, por plano: tipo de recompensa (Start, ' +
            'recorrência ou híbrido), multiplicador do Start, percentuais por cargo (Líder, PPE, PPP, PPF) e por ' +
            'nível (L1 = cliente indicado pelo próprio parceiro; L2 = cliente indicado por um parceiro da equipe ' +
            'dele; L3 = um nível abaixo) e preço da licença anual por cargo. O plano com padrao=true é o que ' +
            'vale para quem se cadastra. Use para explicar quanto se ganha; não recebe argumentos.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
] as const

const numero = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN
    return Number.isFinite(n) ? n : null
}

/** Percentuais de um cargo ({L1:'50',...}, max_niveis) -> {L1: 50, L2: 10} só até max_niveis e > 0. */
export function niveisDoCargo(regra: any): Record<string, number> {
    const max = numero(regra?.max_niveis) ?? 0
    const saida: Record<string, number> = {}
    for (let i = 1; i <= Math.min(max, 4); i++) {
        const pct = numero(regra?.niveis?.[`L${i}`])
        if (pct !== null && pct > 0) saida[`L${i}`] = pct
    }
    return saida
}

/** Plano cru do banco -> regras legíveis por cargo. Start/recorrência só quando o tipo do plano usa. */
export function formatarPlano(p: PlanoCru) {
    const usaStart = p.tipo_recompensa === 'start' || p.tipo_recompensa === 'ambos'
    const usaRec = p.tipo_recompensa === 'recorrente' || p.tipo_recompensa === 'ambos'
    const cargos = CARGOS.map((cargo) => ({
        cargo,
        nome_cargo: NOME_CARGO[cargo],
        licenca_anual: numero(p.licenca_config?.[cargo]) ?? null,
        ...(usaStart ? { start_pct: niveisDoCargo(p.start_config?.regras_multinivel?.[cargo]) } : {}),
        ...(usaRec ? { recorrencia_pct: niveisDoCargo(p.recorrente_config?.regras_multinivel?.[cargo]) } : {}),
    }))
    return {
        nome: p.nome,
        padrao: !!p.padrao,
        descricao: p.descricao ?? null,
        tipo_recompensa: p.tipo_recompensa,
        como_paga: NOME_RECOMPENSA[p.tipo_recompensa] ?? p.tipo_recompensa,
        ...(usaStart ? { start_multiplicador: numero(p.start_config?.multiplicador) ?? 1 } : {}),
        cargos,
    }
}

export const COMO_LER_O_PROGRAMA =
    'Base de cálculo (Start e recorrência): energia compensada do cliente (kWh) × tarifa cheia da ' +
    'concessionária impressa na conta, sem descontos, × o percentual. Start: pago sobre a energia ' +
    'compensada até completar start_multiplicador × o consumo mediano do cliente; no híbrido, a ' +
    'recorrência começa na fatura seguinte. Recorrência: todo mês, enquanto o cliente e o parceiro ' +
    'estiverem ativos. Sem licença paga, o parceiro ganha como PPF. Percentual ausente = 0.'

export async function chamarParceiro(
    nome: string,
    telefone: string | null,
    deps: DependenciasParceiro | undefined,
): Promise<{ dados: unknown; erro: boolean }> {
    if (!deps) return { dados: { erro: 'Consulta indisponível no momento.' }, erro: true }
    if (nome === 'b2w_parceiro') {
        if (!telefone) return { dados: { encontrado: false }, erro: false }
        return { dados: await deps.parceiro(telefone), erro: false }
    }
    // b2w_programa_parceiros
    const { planos } = await deps.programa()
    return {
        dados: { como_ler: COMO_LER_O_PROGRAMA, planos: (planos ?? []).map(formatarPlano) },
        erro: false,
    }
}
