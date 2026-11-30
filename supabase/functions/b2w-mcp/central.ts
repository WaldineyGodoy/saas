/**
 * Ferramentas `central_*` do servidor MCP da B2W: o agente "Central · Distribuidora"
 * conversa com a central de atendimento da distribuidora e registra o resultado no CRM
 * (spec docs/superpowers/specs/2026-11-30-central-atendimento-distribuidora-design.md).
 *
 * O Deskcomm tem UM servidor MCP externo por organização, então estas ferramentas
 * aparecem para todos os agentes. A trava é o telefone: só valem quando o telefone
 * da conversa (cabeçalho X-Deskcomm-Contato-Telefone, montado pelo Deskcomm, que o
 * modelo não controla) é o WhatsApp de um roteiro com tarefa em curso. Numa conversa
 * de cliente elas respondem erro e não fazem nada.
 *
 * Sem dependência de Deno nem de Supabase: roda na Edge Function e no vitest.
 */

export type TipoDocumento = 'procuracao' | 'conta' | 'identidade' | 'contrato_social'

export interface DependenciasCentral {
    /** Tarefa em curso para este telefone (null = não é conversa de central). */
    tarefaDoTelefone(telefone: string): Promise<string | null>
    contexto(tarefaId: string): Promise<Record<string, unknown> | null>
    registrarProtocolo(tarefaId: string, numero: string, prazoDias: number | null, observacao: string | null): Promise<Record<string, unknown>>
    enviarDocumento(tarefaId: string, tipo: TipoDocumento): Promise<Record<string, unknown>>
    pedirAjuda(tarefaId: string, motivo: string): Promise<Record<string, unknown>>
    concluir(tarefaId: string, resumo: string, resolvido: boolean | null): Promise<Record<string, unknown>>
}

const SO_CENTRAL =
    ' Só funciona na conversa com a central de atendimento da distribuidora (agente da central); ' +
    'em conversa com cliente responde erro.'

export const FERRAMENTAS_CENTRAL = [
    {
        name: 'central_ler_tarefa',
        title: 'Tarefa atual com a distribuidora',
        description:
            'Lê o pedido que a equipe da B2W deu para esta conversa com a distribuidora: tipo (consulta, ' +
            'reclamacao, acompanhar), o pedido em texto, a UC (número, titular, CPF/CNPJ do titular), a conta ' +
            'e o mês quando houver, o protocolo anterior (acompanhamento), como se apresentar (falar_como) e ' +
            'quais documentos existem para enviar. Chame no começo e sempre que precisar de um dado.' + SO_CENTRAL,
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: 'central_registrar_protocolo',
        title: 'Registrar protocolo da distribuidora',
        description:
            'Grava no CRM o número de protocolo (ou de atendimento/reclamação) que a distribuidora informou, ' +
            'e o prazo em dias se ela disse. Chame NA HORA em que o número aparecer.' + SO_CENTRAL,
        inputSchema: {
            type: 'object',
            properties: {
                numero: { type: 'string', description: 'O número exatamente como a distribuidora escreveu.' },
                prazo_dias: { type: 'number', description: 'Prazo de resposta em dias, se a distribuidora informou.' },
                observacao: { type: 'string', description: 'Opcional: o que o protocolo registra, em poucas palavras.' },
            },
            required: ['numero'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, openWorldHint: false },
    },
    {
        name: 'central_enviar_documento',
        title: 'Enviar documento à distribuidora',
        description:
            'Envia nesta conversa, como anexo, um documento guardado no CRM: procuracao, conta (a conta da ' +
            'distribuidora da tarefa), identidade (do titular) ou contrato_social. Use só quando a distribuidora ' +
            'pedir, um por vez. Você não vê o arquivo. Se não existir, volta erro: chame a equipe.' + SO_CENTRAL,
        inputSchema: {
            type: 'object',
            properties: {
                tipo: { type: 'string', enum: ['procuracao', 'conta', 'identidade', 'contrato_social'] },
            },
            required: ['tipo'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, openWorldHint: true },
    },
    {
        name: 'central_pedir_ajuda',
        title: 'Chamar a equipe da B2W',
        description:
            'Pausa a tarefa e avisa a equipe da B2W pelo CRM, com o motivo. Use quando a distribuidora pedir algo ' +
            'que muda o pedido (acordo, parcelamento, visita com data), um documento que não existe, quando ' +
            'negar o pedido, recusar a procuração, ou quando você não entender a resposta duas vezes ou cair ' +
            'em laço de menu. Depois avise a distribuidora que vai verificar e passe a conversa para humano.' + SO_CENTRAL,
        inputSchema: {
            type: 'object',
            properties: { motivo: { type: 'string', description: 'O motivo, em uma ou duas frases.' } },
            required: ['motivo'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, openWorldHint: false },
    },
    {
        name: 'central_concluir',
        title: 'Encerrar a tarefa',
        description:
            'Encerra a tarefa com o resumo: o que foi pedido, o que a distribuidora respondeu, o protocolo e o ' +
            'próximo passo. Informe resolvido=true só numa consulta que teve a resposta pedida. Depois disso ' +
            'agradeça e encerre a conversa.' + SO_CENTRAL,
        inputSchema: {
            type: 'object',
            properties: {
                resumo: { type: 'string', description: 'Resumo para a equipe, em 2 a 6 frases.' },
                resolvido: { type: 'boolean', description: 'Consulta respondida? (reclamação: omita)' },
            },
            required: ['resumo'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, openWorldHint: false },
    },
] as const

export const NOMES_CENTRAL = new Set<string>(FERRAMENTAS_CENTRAL.map((f) => f.name))

const TIPOS_DOC = new Set<TipoDocumento>(['procuracao', 'conta', 'identidade', 'contrato_social'])

/** Prazo em dias: inteiro de 1 a 365, ou null. Aceita "15", "15 dias", 15. */
export function lerPrazo(valor: unknown): number | null {
    const n = typeof valor === 'number' ? valor : Number(String(valor ?? '').replace(/[^\d]/g, ''))
    if (!Number.isFinite(n)) return null
    const i = Math.round(n)
    return i >= 1 && i <= 365 ? i : null
}

/**
 * Executa uma ferramenta central_*. Devolve { dados, erro } para o chamador montar o
 * resultado MCP. `telefone` já normalizado (só dígitos, com 55) ou null.
 */
export async function chamarCentral(
    nome: string,
    args: any,
    telefone: string | null,
    deps: DependenciasCentral | undefined,
): Promise<{ dados: Record<string, unknown>; erro: boolean }> {
    if (!deps) return { dados: { erro: 'Central de atendimento indisponível.' }, erro: true }
    const tarefa = telefone ? await deps.tarefaDoTelefone(telefone) : null
    if (!tarefa) {
        return {
            dados: { erro: 'Esta conversa não é com uma central de atendimento em tarefa ativa. Não use central_*.' },
            erro: true,
        }
    }

    if (nome === 'central_ler_tarefa') {
        const ctx = await deps.contexto(tarefa)
        return ctx ? { dados: ctx, erro: false } : { dados: { erro: 'Tarefa não encontrada.' }, erro: true }
    }
    if (nome === 'central_registrar_protocolo') {
        const numero = typeof args?.numero === 'string' ? args.numero.trim() : String(args?.numero ?? '').trim()
        if (!numero) return { dados: { erro: 'Informe o número do protocolo.' }, erro: true }
        const obs = typeof args?.observacao === 'string' && args.observacao.trim() ? args.observacao.trim().slice(0, 200) : null
        const r = await deps.registrarProtocolo(tarefa, numero.slice(0, 60), lerPrazo(args?.prazo_dias), obs)
        return { dados: r, erro: 'erro' in r }
    }
    if (nome === 'central_enviar_documento') {
        const tipo = args?.tipo as TipoDocumento
        if (!TIPOS_DOC.has(tipo)) return { dados: { erro: 'Tipo de documento inválido.' }, erro: true }
        const r = await deps.enviarDocumento(tarefa, tipo)
        return { dados: r, erro: 'erro' in r }
    }
    if (nome === 'central_pedir_ajuda') {
        const motivo = typeof args?.motivo === 'string' ? args.motivo.trim() : ''
        if (!motivo) return { dados: { erro: 'Informe o motivo.' }, erro: true }
        const r = await deps.pedirAjuda(tarefa, motivo.slice(0, 500))
        return { dados: r, erro: 'erro' in r }
    }
    if (nome === 'central_concluir') {
        const resumo = typeof args?.resumo === 'string' ? args.resumo.trim() : ''
        if (resumo.length < 10) return { dados: { erro: 'Escreva o resumo para a equipe.' }, erro: true }
        const resolvido = typeof args?.resolvido === 'boolean' ? args.resolvido : null
        const r = await deps.concluir(tarefa, resumo.slice(0, 3000), resolvido)
        return { dados: r, erro: 'erro' in r }
    }
    return { dados: { erro: `Ferramenta desconhecida: ${nome}` }, erro: true }
}
