// deno-lint-ignore-file no-explicit-any
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { chamarFerramentaDeskcomm, configDeskcomm, type ConfigDeskcomm } from '../_shared/deskcomm-mcp.ts'
import { idDoDocumenso, lerConfigDocumenso, statusDocumentoDocumenso } from '../_shared/documenso.ts'
import {
    chaveDaParte, conversaLivreParaAgente, decidirFalha, dentroDaJanela, expirado, impedimentoNoDocumenso, jaEnviado,
    partesDoAviso, respondeuDepois, telefoneParaEnvio,
} from './logica.ts'

/**
 * aviso-assinante: envia pelo número principal (Deskcomm) os avisos da régua do CRM cujo gatilho
 * tem enviar_por = 'deskcomm', e marca a conversa para a Clara · Assinantes (passagem explícita),
 * para que a resposta do assinante caia nela (spec 2026-12-11-clara-assinantes-design.md §6 e §10).
 *
 * Quem chama é o banco (ponte_deskcomm.fn_chamar_funcao), com o token do Vault em x-ponte-token:
 *   - fn_dispatch_notification, com { log_id }, quando o log nasce;
 *   - cron aviso-assinante-varrer, a cada 10 min, com { varrer: true }, para retry e pending antigo.
 * Fora da janela do gatilho, o log fica em retry e sai quando a janela abrir. Idempotência pela
 * chave aviso:<log_id> no crm_start_conversation_and_send: nunca sai em dobro.
 *
 * Sequência (metadata.partes): uma mensagem por vez, com pausa; para se a pessoa responder.
 * Lembrete de assinatura (metadata.tipo): confere no banco e no Documenso, antes de enviar,
 * se o documento ainda está pendente.
 */

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

    const { data: confere } = await supabase.rpc('ponte_deskcomm_token_confere', {
        p_token: req.headers.get('x-ponte-token') ?? '',
    })
    if (confere !== true) return json(401, { error: 'token_invalido' })

    let corpo: any = {}
    try { corpo = await req.json() } catch { /* vazio */ }

    let ids: string[] = []
    if (typeof corpo?.log_id === 'string') {
        ids = [corpo.log_id]
    } else if (corpo?.varrer === true) {
        const { data, error } = await supabase.from('notification_logs')
            .select('id, trigger_id, status, created_at, updated_at, notification_triggers!inner(enviar_por)')
            .eq('channel', 'whatsapp')
            .eq('notification_triggers.enviar_por', 'deskcomm')
            .or(`status.eq.retry,and(status.eq.pending,created_at.lt.${new Date(Date.now() - 10 * 60_000).toISOString()})`)
            .order('updated_at', { ascending: true })
            .limit(20)
        if (error) return json(500, { ok: false, erro: error.message })
        ids = (data ?? []).map((l: any) => l.id)
    }

    // Nada a enviar: não confere config nem Clara e não alerta a base.
    if (ids.length === 0) return json(200, { ok: true, processados: [] })

    const cfg = configDeskcomm()
    if (!cfg) return await alertaBase(supabase, 'deskcomm_nao_configurado')

    const clara = await agenteClara(supabase)
    if (!clara) return await alertaBase(supabase, 'clara_nao_publicada')

    const relatorio: any[] = []
    for (const id of ids) {
        try {
            relatorio.push(await processar(supabase, cfg, clara, id))
        } catch (e) {
            relatorio.push({ log: id, erro: String((e as Error)?.message ?? e).slice(0, 300) })
        }
    }
    return json(200, { ok: true, processados: relatorio })
})

async function alertaBase(supabase: any, motivo: string) {
    await supabase.rpc('ponte_deskcomm_erro_base', { p_onde: 'aviso-assinante', p_mensagem: motivo })
    return json(200, { ok: false, motivo })
}

/** Lança se a chamada ao Supabase devolveu erro. */
function exige<T extends { error?: { message?: string } | null }>(r: T, ctx: string): T {
    if (r?.error) throw new Error(`${ctx}: ${r.error.message ?? 'erro'}`)
    return r
}

async function agenteClara(supabase: any): Promise<{ agente: string; canal: string } | null> {
    const { data, error } = await supabase.from('ai_agents')
        .select('id, published_version_id, ai_agent_versions!ai_agents_published_version_id_fkey(channel_session_id)')
        .eq('name', 'Clara · Assinantes').is('archived_at', null).maybeSingle()
    if (error) return null
    const canal = data?.ai_agent_versions?.channel_session_id
    if (!data?.published_version_id || !canal) return null
    return { agente: data.id, canal }
}

async function processar(supabase: any, cfg: ConfigDeskcomm, clara: { agente: string; canal: string }, id: string) {
    const { data: log, error: eLog } = await supabase.from('notification_logs')
        .select('id, status, created_at, recipient, body, metadata, entity_type, entity_id, trigger_id, notification_triggers(name, start_time, end_time, allowed_days, enviar_por)')
        .eq('id', id).maybeSingle()
    if (eLog) throw new Error(`ler log: ${eLog.message}`)
    if (!log) return { log: id, pulado: 'nao_existe' }
    if (!['pending', 'retry'].includes(log.status)) return { log: id, pulado: log.status }
    const g = log.notification_triggers
    if (g?.enviar_por !== 'deskcomm') {
        // O gatilho voltou para a Evolution: este log não será mais enviado por aqui.
        exige(await supabase.rpc('aviso_assinante_marcar', { p_log: id, p_status: 'failed', p_meta: { erro: 'gatilho_voltou_para_evolution' } }), 'marcar gatilho voltou')
        try { await avisarFalha(supabase, log, 'gatilho_voltou_para_evolution') } catch { /* já está failed no log */ }
        return { log: id, status: 'failed', erro: 'gatilho_voltou_para_evolution' }
    }

    const tentativas = Number(log.metadata?.tentativas ?? 0)
    const progresso: any = {}
    try {
        if (expirado(log.created_at, new Date())) {
            exige(await supabase.rpc('aviso_assinante_marcar', { p_log: id, p_status: 'failed', p_meta: { erro: 'expirado' } }), 'marcar expirado')
            try { await avisarFalha(supabase, log, 'expirado') } catch { /* já está failed no log */ }
            return { log: id, status: 'failed', erro: 'expirado' }
        }

        if (!dentroDaJanela(g, new Date())) {
            exige(await supabase.rpc('aviso_assinante_marcar', { p_log: id, p_status: 'retry', p_meta: { aguardando_janela: true } }), 'marcar janela')
            return { log: id, status: 'retry', motivo: 'fora_da_janela' }
        }

        const telefone = telefoneParaEnvio(log.recipient)
        if (!telefone) {
            exige(await supabase.rpc('aviso_assinante_marcar', { p_log: id, p_status: 'failed', p_meta: { erro: 'telefone_invalido' } }), 'marcar telefone')
            try { await avisarFalha(supabase, log, 'telefone_invalido') } catch { /* já está failed no log */ }
            return { log: id, status: 'failed', erro: 'telefone_invalido' }
        }

        const reservou = exige(await supabase.rpc('aviso_assinante_reservar', { p_log: id }), 'reservar')
        if (reservou.data !== true) return { log: id, pulado: 'reservado' }

        const lembrete = log.metadata?.tipo === 'lembrete_assinatura'
        if (lembrete) {
            const motivo = await impedimentoDoLembrete(supabase, log)
            if (motivo) {
                exige(await supabase.rpc('aviso_assinante_marcar', { p_log: id, p_status: 'failed', p_meta: { erro: motivo } }), 'marcar impedimento')
                return { log: id, status: 'failed', erro: motivo }
            }
        }

        const partes = partesDoAviso(log.body, log.metadata)
        const inicio = String(log.metadata?.sequencia_inicio ?? new Date().toISOString())
        progresso.sequencia_inicio = inicio
        progresso.partes_enviadas = Number(log.metadata?.partes_enviadas ?? 0)
        progresso.conversation_id = log.metadata?.conversation_id ?? null
        progresso.marcou_clara = log.metadata?.marcou_clara ?? false

        for (let i = progresso.partes_enviadas; i < partes.length; i++) {
            if (i > 0) {
                await new Promise((ok) => setTimeout(ok, 2500))
                if (progresso.conversation_id && await respondeu(supabase, progresso.conversation_id, inicio)) {
                    progresso.interrompida = 'pessoa_respondeu'
                    break
                }
            }
            try {
                const r = await chamarFerramentaDeskcomm(cfg, 'crm_start_conversation_and_send', {
                    channel_session_id: clara.canal,
                    phone_number: telefone,
                    body: partes[i],
                    idempotency_key: chaveDaParte(id, i, partes.length),
                })
                // Contato pessoal: a ferramenta recusa sem lançar erro.
                if (r?.permitido === false) throw new Error(`nao_permitido: ${r.motivo ?? ''}`)
                progresso.conversation_id = r?.conversation_id ?? progresso.conversation_id
            } catch (e) {
                const erro = String((e as Error)?.message ?? e).slice(0, 300)
                if (!jaEnviado(erro)) throw e
                progresso.obs = 'idempotency_conflict'
            }
            progresso.partes_enviadas = i + 1
            // Marca logo na primeira: se a pessoa responder no meio, já cai na Clara.
            if (progresso.conversation_id && !progresso.marcou_clara) {
                try { progresso.marcou_clara = await marcarParaClara(supabase, progresso.conversation_id, clara.agente) } catch (e) {
                    progresso.erro_marcar = String((e as Error)?.message ?? e).slice(0, 300)
                }
            }
        }

        const conversa = progresso.conversation_id
        const marcou = progresso.marcou_clara
        exige(await supabase.rpc('aviso_assinante_marcar', {
            p_log: id, p_status: 'sent',
            p_meta: { via: 'deskcomm', ...progresso, tentativas: tentativas + 1, aguardando_janela: false },
        }), 'marcar enviado')
        if (lembrete) await historicoDoLembrete(supabase, log)
        return { log: id, status: 'sent', conversa, marcou_clara: marcou }
    } catch (e) {
        const erro = String((e as Error)?.message ?? e).slice(0, 300)
        const status = decidirFalha(tentativas + 1, erro)
        exige(await supabase.rpc('aviso_assinante_marcar', {
            p_log: id, p_status: status, p_meta: { ...progresso, erro, tentativas: tentativas + 1 },
        }), 'marcar falha')
        if (status === 'failed') {
            try { await avisarFalha(supabase, log, erro) } catch { /* já está failed no log */ }
        }
        return { log: id, status, erro }
    }
}

/** Motivo para não lembrar (já assinou, saiu da ativação...). Lança se o Documenso não responder: vira retry. */
async function impedimentoDoLembrete(supabase: any, log: any): Promise<string | null> {
    const banco = exige(await supabase.rpc('lembrete_assinatura_impedimento', { p_log: log.id }), 'conferir lembrete')
    if (banco.data) return banco.data
    const docs = exige(await supabase.rpc('assinante_documentos_pendentes', { p_assinante: log.entity_id }), 'ler documentos')
    const noDocumenso = (docs.data ?? []).filter((d: any) => d.provedor === 'documenso' && d.doc_id)
    if (!noDocumenso.length) return null
    const cfg = await lerConfigDocumenso(supabase)
    for (const d of noDocumenso) {
        const motivo = impedimentoNoDocumenso(await statusDocumentoDocumenso(cfg, idDoDocumenso(d.doc_id)))
        if (motivo) return motivo
    }
    return null
}

async function respondeu(supabase: any, conversa: string, inicio: string): Promise<boolean> {
    const { data, error } = await supabase.from('conversations').select('last_inbound_at').eq('id', conversa).maybeSingle()
    if (error) throw new Error(`ler resposta: ${error.message}`)
    return respondeuDepois(data?.last_inbound_at, inicio)
}

/** Registra o lembrete no histórico do assinante. Falha aqui não desfaz o envio. */
async function historicoDoLembrete(supabase: any, log: any) {
    const n = Number(log.metadata?.numero ?? 1)
    const texto = `Clara enviou o lembrete ${n} de 3 para assinar contrato/procuração (WhatsApp, número principal).`
        + (n >= 3 ? ' Foi o último lembrete automático: se não assinar, a equipe precisa falar com o assinante.' : '')
    try {
        await supabase.from('crm_history').insert({
            entity_type: 'subscriber', entity_id: log.entity_id, content: texto,
            metadata: { origem: 'lembrete_assinatura', notification_log_id: log.id, message: texto },
        })
    } catch { /* o envio já foi registrado no log */ }
}

/** Passagem explícita para a Clara (#4318), só se a conversa está livre de atendimento humano. */
async function marcarParaClara(supabase: any, conversa: string, agente: string): Promise<boolean> {
    const { data: c, error } = await supabase.from('conversations')
        .select('assigned_to_user_id, assignee_kind, contato_trava_humano, bot_silenced_until')
        .eq('id', conversa).maybeSingle()
    if (error) throw new Error(`ler conversa: ${error.message}`)
    if (!c || !conversaLivreParaAgente(c, new Date())) return false
    const agora = new Date().toISOString()
    const { error: eUp } = await supabase.from('conversations')
        .update({ active_ai_agent_id: agente, active_intent: 'Assinantes', active_agent_set_at: agora, active_agent_transfer_at: agora })
        .eq('id', conversa)
        .is('assigned_to_user_id', null)
    if (eUp) throw new Error(`marcar conversa: ${eUp.message}`)
    return true
}

/** Falha definitiva: registra no histórico da entidade (fatura/UC/assinante) para a equipe ver. */
async function avisarFalha(supabase: any, log: any, erro: string) {
    const tipo = log.entity_type === 'invoice' ? 'invoice' : log.entity_type === 'consumer_unit' ? 'uc' : 'subscriber'
    const texto = `Aviso "${log.notification_triggers?.name ?? 'régua'}" não foi entregue pelo número principal: ${erro}`
    const { error } = await supabase.from('crm_history').insert({
        entity_type: tipo, entity_id: log.entity_id, content: texto,
        metadata: { origem: 'aviso_assinante', notification_log_id: log.id, message: texto },
    })
    if (error) throw new Error(`histórico: ${error.message}`)
}
