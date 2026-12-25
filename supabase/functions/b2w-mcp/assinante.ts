/**
 * Ferramentas da Clara · Assinantes no servidor MCP da B2W
 * (spec docs/superpowers/specs/2026-12-11-clara-assinantes-design.md §3 e §10).
 *
 *   b2w_assinante         — tudo do titular dono do telefone: UCs, plano, desconto, vencimento,
 *                           últimas faturas com detalhamento e o último aviso da régua.
 *   b2w_segunda_via       — boleto, Pix e linha digitável. Titular: por fatura_id. Outro telefone:
 *                           CPF/CNPJ + número da UC, e só os dados de pagamento (até 3 em aberto).
 *   b2w_registrar_pedido  — abre protocolo (contestação, parcelamento, vencimento, cancelamento,
 *                           pagamento não compensado, outro) numa UC do titular do telefone.
 *
 * O telefone vem do cabeçalho X-Deskcomm-Contato-Telefone. Sem dependência de Deno nem de
 * Supabase: roda na Edge Function e no vitest.
 */

export const TIPOS_PEDIDO = [
    'contestacao', 'parcelamento', 'alteracao_vencimento', 'cancelamento', 'pagamento_nao_compensado', 'outro',
] as const
export type TipoPedido = typeof TIPOS_PEDIDO[number]

export interface PedidoValido {
    tipo: TipoPedido
    uc_id: string
    fatura_id: string | null
    resumo: string
    prioridade: 'normal' | 'alta'
    conta: 'b2w' | 'concessionaria' | null
}

export interface DependenciasAssinante {
    assinante(telefone: string): Promise<Record<string, unknown>>
    segundaVia(telefone: string, a: { fatura_id: string | null; cpf_cnpj: string | null; numero_uc: string | null }):
        Promise<Record<string, unknown>>
    registrarPedido(telefone: string, a: PedidoValido): Promise<Record<string, unknown>>
}

export const NOMES_ASSINANTE = new Set(['b2w_assinante', 'b2w_segunda_via', 'b2w_registrar_pedido'])

export const FERRAMENTAS_ASSINANTE = [
    {
        name: 'b2w_assinante',
        title: 'Dados do assinante desta conversa',
        description:
            'Dados do ASSINANTE (titular) dono do telefone desta conversa. assinante=false: o telefone não é de ' +
            'assinante. assinante=true: primeiro_nome e titulares[], cada um com ucs[] (uc_id, numero_uc, endereco, ' +
            'cidade, concessionaria, status, desconto_pct, dia_vencimento) e faturas[] das últimas 6 (fatura_id, ' +
            'mes_referencia, valor, vencimento, vencida, paga, status, status_asaas, link_boleto, linha_digitavel, ' +
            'pix_copia_e_cola, pdf e o detalhamento: consumo_kwh, consumo_compensado_kwh, tarifa_concessionaria, ' +
            'desconto_aplicado, economia, iluminacao_publica, outros_lancamentos, valor_conta_concessionaria, saldo_kwh). ' +
            'ultimo_aviso: o último aviso automático enviado a este telefone nos últimos 7 dias (gatilho, entidade ' +
            'invoice/consumer_unit/subscriber, entidade_id, enviado_em) ou null. Não recebe argumentos.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: 'b2w_segunda_via',
        title: 'Segunda via da fatura',
        description:
            'Segunda via (link do boleto, Pix copia e cola, linha digitável, PDF, valor e vencimento). Se o telefone é ' +
            'do titular (b2w_assinante deu assinante=true), passe fatura_id. Se não é, passe cpf_cnpj do titular e ' +
            'numero_uc: volta só pagamento das faturas em aberto (até 3), sem detalhamento. ok=false com motivo: ' +
            'fatura_nao_e_deste_titular, dados_incompletos, nao_confere (CPF/CNPJ ou UC não batem) ou bloqueado ' +
            '(3 tentativas erradas na última hora: passe para a equipe). vencida=true: a fatura está em aberto e já passou do vencimento.',
        inputSchema: {
            type: 'object',
            properties: {
                fatura_id: { type: 'string', description: 'Id da fatura (de b2w_assinante), quando o telefone é do titular.' },
                cpf_cnpj: { type: 'string', description: 'CPF ou CNPJ do titular da conta, quando o telefone não é do titular.' },
                numero_uc: { type: 'string', description: 'Número da unidade consumidora, quando o telefone não é do titular.' },
            },
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: 'b2w_registrar_pedido',
        title: 'Registrar pedido do assinante',
        description:
            'Abre um protocolo para a equipe numa UC do titular deste telefone e registra no histórico. tipo: ' +
            'contestacao (exige conta = b2w ou concessionaria), parcelamento, alteracao_vencimento, cancelamento, ' +
            'pagamento_nao_compensado ou outro. resumo: o que a pessoa pediu e os dados que ela deu. prioridade = alta ' +
            'para cliente irritado ou que fala em Procon/advogado. Devolve protocolo (8 caracteres), prazo_dias_uteis e ' +
            'prazo_ate; ja_existia=true quando o mesmo pedido já estava aberto. Só funciona para o titular do telefone.',
        inputSchema: {
            type: 'object',
            properties: {
                tipo: { type: 'string', enum: [...TIPOS_PEDIDO] },
                uc_id: { type: 'string', description: 'uc_id de b2w_assinante.' },
                fatura_id: { type: 'string', description: 'fatura_id de b2w_assinante, quando o pedido é sobre uma fatura.' },
                resumo: { type: 'string', description: 'Resumo do pedido, em português.' },
                prioridade: { type: 'string', enum: ['normal', 'alta'] },
                conta: { type: 'string', enum: ['b2w', 'concessionaria'], description: 'Só na contestação: qual conta está errada.' },
            },
            required: ['tipo', 'uc_id', 'resumo'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
] as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function soDigitos(v: unknown): string | null {
    if (typeof v !== 'string' && typeof v !== 'number') return null
    const d = String(v).replace(/\D/g, '')
    return d ? d : null
}

const uuidOuNull = (v: unknown): string | null | false => {
    if (v === undefined || v === null || v === '') return null
    return typeof v === 'string' && UUID.test(v) ? v : false
}

export function validarPedido(a: any): { ok: true; valor: PedidoValido } | { ok: false; erro: string } {
    if (!TIPOS_PEDIDO.includes(a?.tipo)) return { ok: false, erro: `tipo deve ser um de: ${TIPOS_PEDIDO.join(', ')}.` }
    const uc = uuidOuNull(a?.uc_id)
    if (!uc) return { ok: false, erro: 'uc_id inválido: use o uc_id de b2w_assinante.' }
    const fatura = uuidOuNull(a?.fatura_id)
    if (fatura === false) return { ok: false, erro: 'fatura_id inválido: use o fatura_id de b2w_assinante.' }
    const resumo = typeof a?.resumo === 'string' ? a.resumo.trim() : ''
    if (!resumo) return { ok: false, erro: 'Escreva o resumo do pedido.' }
    const conta = a?.conta === 'b2w' || a?.conta === 'concessionaria' ? a.conta : null
    if (a.tipo === 'contestacao' && !conta) {
        return { ok: false, erro: 'Na contestação, diga qual conta está errada: conta = b2w ou concessionaria.' }
    }
    return {
        ok: true,
        valor: { tipo: a.tipo, uc_id: uc, fatura_id: fatura, resumo, prioridade: a?.prioridade === 'alta' ? 'alta' : 'normal', conta },
    }
}

export async function chamarAssinante(
    nome: string,
    args: any,
    telefone: string | null,
    deps: DependenciasAssinante | undefined,
): Promise<{ dados: unknown; erro: boolean }> {
    if (!deps) return { dados: { erro: 'Consulta indisponível no momento.' }, erro: true }

    if (nome === 'b2w_assinante') {
        if (!telefone) return { dados: { assinante: false }, erro: false }
        return { dados: await deps.assinante(telefone), erro: false }
    }

    if (!telefone) return { dados: { erro: 'Telefone da conversa indisponível: passe para a equipe.' }, erro: true }

    if (nome === 'b2w_segunda_via') {
        const fatura = uuidOuNull(args?.fatura_id)
        if (fatura === false) return { dados: { erro: 'fatura_id inválido: use o fatura_id de b2w_assinante.' }, erro: true }
        const cpf = soDigitos(args?.cpf_cnpj)
        const uc = soDigitos(args?.numero_uc)
        if (!fatura && (!cpf || !uc)) {
            return { dados: { erro: 'Passe fatura_id (titular) ou cpf_cnpj e numero_uc (outro telefone).' }, erro: true }
        }
        return {
            dados: await deps.segundaVia(telefone, { fatura_id: fatura, cpf_cnpj: fatura ? null : cpf, numero_uc: fatura ? null : uc }),
            erro: false,
        }
    }

    // b2w_registrar_pedido
    const v = validarPedido(args)
    if (!v.ok) return { dados: { erro: v.erro }, erro: true }
    return { dados: await deps.registrarPedido(telefone, v.valor), erro: false }
}
