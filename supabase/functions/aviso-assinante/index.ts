// deno-lint-ignore-file no-explicit-any
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { chamarFerramentaDeskcomm, configDeskcomm, type ConfigDeskcomm } from '../_shared/deskcomm-mcp.ts'
import { decidirFalha, dentroDaJanela } from './logica.ts'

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

    const cfg = configDeskcomm()
    if (!cfg) return json(200, { ok: false, motivo: 'deskcomm_nao_configurado' })

    const clara = await agenteClara(supabase)
    if (!clara) return json(200, { ok: false, motivo: 'clara_nao_publicada' })

    let ids: string[] = []
    if (typeof corpo?.log_id === 'string') {
        ids = [corpo.log_id]
    } else if (corpo?.varrer === true) {
        const { data } = await supabase.from('notification_logs')
            .select('id, trigger_id, status, created_at, notification_triggers!inner(enviar_por)')
            .eq('channel', 'whatsapp')
            .eq('notification_triggers.enviar_por', 'deskcomm')
            .or(`status.eq.retry,and(status.eq.pending,created_at.lt.${new Date(Date.now() - 10 * 60_000).toISOString()})`)
            .order('created_at', { ascending: true })
            .limit(50)
        ids = (data ?? []).map((l: any) => l.id)
    }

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

async function agenteClara(supabase: any): Promise<{ agente: string; canal: string } | null> {
    const { data } = await supabase.from('ai_agents')
        .select('id, published_version_id, ai_agent_versions!ai_agents_published_version_id_fkey(channel_session_id)')
        .eq('name', 'Clara · Assinantes').is('archived_at', null).maybeSingle()
    const canal = data?.ai_agent_versions?.channel_session_id
    if (!data?.published_version_id || !canal) return null
    return { agente: data.id, canal }
}

async function processar(supabase: any, cfg: ConfigDeskcomm, clara: { agente: string; canal: string }, id: string) {
    const { data: log } = await supabase.from('notification_logs')
        .select('id, status, recipient, body, metadata, entity_type, entity_id, trigger_id, notification_triggers(name, start_time, end_time, allowed_days, enviar_por)')
        .eq('id', id).maybeSingle()
    if (!log) return { log: id, pulado: 'nao_existe' }
    if (!['pending', 'retry'].includes(log.status)) return { log: id, pulado: log.status }
    const g = log.notification_triggers
    if (g?.enviar_por !== 'deskcomm') return { log: id, pulado: 'gatilho_nao_e_deskcomm' }

    const tentativas = Number(log.metadata?.tentativas ?? 0)
    if (!dentroDaJanela(g, new Date())) {
        await supabase.rpc('aviso_assinante_marcar', { p_log: id, p_status: 'retry', p_meta: { aguardando_janela: true } })
        return { log: id, status: 'retry', motivo: 'fora_da_janela' }
    }

    try {
        const r = await chamarFerramentaDeskcomm(cfg, 'crm_start_conversation_and_send', {
            channel_session_id: clara.canal,
            phone_number: String(log.recipient ?? '').replace(/\D/g, ''),
            body: log.body,
            idempotency_key: `aviso:${id}`,
        })
        const conversa: string | null = r?.conversation_id ?? null
        if (conversa) await marcarParaClara(supabase, conversa, clara.agente)
        await supabase.rpc('aviso_assinante_marcar', {
            p_log: id, p_status: 'sent',
            p_meta: { via: 'deskcomm', conversation_id: conversa, tentativas: tentativas + 1, aguardando_janela: false },
        })
        return { log: id, status: 'sent', conversa }
    } catch (e) {
        const erro = String((e as Error)?.message ?? e).slice(0, 300)
        const status = decidirFalha(tentativas + 1, erro)
        await supabase.rpc('aviso_assinante_marcar', {
            p_log: id, p_status: status, p_meta: { erro, tentativas: tentativas + 1 },
        })
        if (status === 'failed') await avisarFalha(supabase, log, erro)
        return { log: id, status, erro }
    }
}

/** Passagem explícita para a Clara (#4318), só se a conversa não está com a equipe. */
async function marcarParaClara(supabase: any, conversa: string, agente: string) {
    const agora = new Date().toISOString()
    await supabase.from('conversations')
        .update({ active_ai_agent_id: agente, active_intent: 'Assinantes', active_agent_set_at: agora, active_agent_transfer_at: agora })
        .eq('id', conversa)
        .is('assigned_to_user_id', null)
        .or(`bot_silenced_until.is.null,bot_silenced_until.lt.${agora}`)
}

/** Falha definitiva: registra no histórico da entidade (fatura/UC/assinante) para a equipe ver. */
async function avisarFalha(supabase: any, log: any, erro: string) {
    const tipo = log.entity_type === 'invoice' ? 'invoice' : log.entity_type === 'consumer_unit' ? 'uc' : 'subscriber'
    const texto = `Aviso "${log.notification_triggers?.name ?? 'régua'}" não foi entregue pelo número principal: ${erro}`
    await supabase.from('crm_history').insert({
        entity_type: tipo, entity_id: log.entity_id, content: texto,
        metadata: { origem: 'aviso_assinante', notification_log_id: log.id, message: texto },
    })
}
