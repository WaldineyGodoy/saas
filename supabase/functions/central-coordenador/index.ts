// deno-lint-ignore-file no-explicit-any
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { chamarFerramentaDeskcomm, configDeskcomm, type ConfigDeskcomm } from '../_shared/deskcomm-mcp.ts'
import {
    decidirVigia, dentroDoHorario, horaDeBrasilia,
    TEXTO_INICIO, TEXTO_LEMBRETE, TEXTO_RECOMECO,
} from './logica.ts'

/**
 * central-coordenador: fila, início e vigia das conversas do agente da central de
 * atendimento com a distribuidora (spec 2026-11-30-central-atendimento-distribuidora-design.md).
 *
 * Chamado pelo banco (`ponte_deskcomm.fn_chamar_funcao`): cron `central-coordenador`
 * a cada 5 min e na hora em que uma tarefa nasce ou termina. Token `x-ponte-token`
 * conferido pelo banco, como nas outras funções da ponte.
 *
 * Desligado enquanto central_config.ativo = false ou sem channel_session_id.
 * Corpo opcional: { ensaio: true } = só diz o que faria, sem enviar nem gravar.
 */

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const EM_CURSO = ['conversando', 'aguardando']

Deno.serve(async (req) => {
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

    const { data: confere } = await supabase.rpc('ponte_deskcomm_token_confere', {
        p_token: req.headers.get('x-ponte-token') ?? '',
    })
    if (confere !== true) return json(401, { error: 'token_invalido' })

    let corpo: any = {}
    try { corpo = await req.json() } catch { /* vazio */ }
    const ensaio = corpo?.ensaio === true

    const { data: cfgCentral } = await supabase.from('central_config').select('*').eq('id', 1).maybeSingle()
    if (!cfgCentral?.ativo || !cfgCentral.channel_session_id) return json(200, { ok: true, desligado: true })
    const cfg = configDeskcomm()
    if (!cfg) return json(200, { ok: false, motivo: 'deskcomm_nao_configurado' })

    const agora = new Date()
    const { data: roteiros } = await supabase.from('central_roteiros').select('*').eq('ativo', true)
    const relatorio: any[] = []

    for (const r of (roteiros ?? []) as any[]) {
        try {
            relatorio.push(await cuidarDoRoteiro(supabase, cfg, cfgCentral.channel_session_id, r, agora, ensaio))
        } catch (e) {
            relatorio.push({ roteiro: r.nome, erro: String((e as Error)?.message ?? e).slice(0, 300) })
        }
    }
    return json(200, { ok: true, ensaio, roteiros: relatorio })
})

async function evento(supabase: any, tarefa: string, tipo: string, detalhe: Record<string, unknown> = {}) {
    await supabase.rpc('central_evento', { p_tarefa: tarefa, p_tipo: tipo, p_detalhe: detalhe })
}
async function historico(supabase: any, tarefa: string, texto: string) {
    await supabase.rpc('central_historico', { p_tarefa: tarefa, p_texto: texto, p_meta: {} })
}

async function paraEquipe(supabase: any, t: any, motivo: string) {
    await supabase.from('central_tarefas')
        .update({ status: 'precisa_equipe', motivo_equipe: motivo, atualizado_em: new Date().toISOString() })
        .eq('id', t.id)
    // Cala o agente nesta conversa até a equipe devolver (central_devolver limpa).
    if (t.conversation_id) {
        await supabase.from('conversations')
            .update({ bot_silenced_until: new Date(Date.now() + 7 * 24 * 3600_000).toISOString() })
            .eq('id', t.conversation_id)
    }
    await evento(supabase, t.id, 'equipe', { motivo })
    await historico(supabase, t.id, `O atendimento com a distribuidora precisa da equipe: ${motivo}`)
}

async function cuidarDoRoteiro(supabase: any, cfg: ConfigDeskcomm, canal: string, r: any, agora: Date, ensaio: boolean) {
    // Tarefa com a equipe segura a fila: a conversa com a distribuidora é uma só.
    const { data: comEquipe } = await supabase.from('central_tarefas').select('id')
        .eq('roteiro_id', r.id).eq('status', 'precisa_equipe').limit(1)
    if (comEquipe?.length) return { roteiro: r.nome, acao: 'fila_parada_com_equipe' }

    const { data: emCurso } = await supabase.from('central_tarefas').select('*')
        .eq('roteiro_id', r.id).in('status', EM_CURSO).limit(1)
    const atual = emCurso?.[0]
    if (atual) return await vigiar(supabase, cfg, r, atual, agora, ensaio)

    // Linha livre: começa a próxima da fila, se estiver no horário e no limite do dia.
    if (!r.whatsapp) return { roteiro: r.nome, acao: 'sem_whatsapp' }
    if (!dentroDoHorario(r, agora)) return { roteiro: r.nome, acao: 'fora_do_horario' }

    const hoje = horaDeBrasilia(agora).data
    const { count } = await supabase.from('central_tarefas').select('id', { count: 'exact', head: true })
        .eq('roteiro_id', r.id).gte('iniciada_em', `${hoje}T03:00:00Z`)
    if ((count ?? 0) >= r.limite_dia) return { roteiro: r.nome, acao: 'limite_do_dia' }

    const { data: fila } = await supabase.from('central_tarefas').select('*')
        .eq('roteiro_id', r.id).eq('status', 'na_fila').order('criado_em').limit(1)
    const proxima = fila?.[0]
    if (!proxima) return { roteiro: r.nome, acao: 'fila_vazia' }
    if (ensaio) return { roteiro: r.nome, acao: 'iniciaria', tarefa: proxima.id }

    // Reserva a linha ANTES de enviar (índice único: uma em curso por roteiro).
    const { error: reserva } = await supabase.from('central_tarefas')
        .update({ status: 'conversando', iniciada_em: agora.toISOString(), atualizado_em: agora.toISOString() })
        .eq('id', proxima.id).eq('status', 'na_fila')
    if (reserva) return { roteiro: r.nome, acao: 'linha_ocupada' }

    try {
        const aberta = await chamarFerramentaDeskcomm(cfg, 'crm_start_conversation_and_send', {
            channel_session_id: canal,
            phone_number: r.whatsapp,
            name: `Central · ${r.nome}`,
            body: TEXTO_INICIO,
            idempotency_key: `central:${proxima.id}:inicio`,
        })
        // Uma conversa da central herdaria o silêncio de uma tarefa anterior: limpa.
        if (aberta?.conversation_id) {
            await supabase.from('conversations').update({ bot_silenced_until: null }).eq('id', aberta.conversation_id)
        }
        await supabase.from('central_tarefas').update({
            conversation_id: aberta?.conversation_id ?? null,
            contact_id: aberta?.contact_id ?? null,
            atualizado_em: new Date().toISOString(),
        }).eq('id', proxima.id)
        await evento(supabase, proxima.id, 'iniciada', { conversation_id: aberta?.conversation_id ?? null })
        await historico(supabase, proxima.id, `Agente da central iniciou o atendimento com a ${r.nome} pelo WhatsApp.`)
        return { roteiro: r.nome, acao: 'iniciada', tarefa: proxima.id }
    } catch (e) {
        const msg = String((e as Error)?.message ?? e).slice(0, 300)
        await supabase.from('central_tarefas').update({ erro: msg }).eq('id', proxima.id)
        await paraEquipe(supabase, proxima, `Não consegui abrir a conversa com a ${r.nome} (${msg}). Confira o número do roteiro e a linha das centrais.`)
        return { roteiro: r.nome, acao: 'falha_ao_iniciar', erro: msg }
    }
}

async function vigiar(supabase: any, cfg: ConfigDeskcomm, r: any, t: any, agora: Date, ensaio: boolean) {
    if (!t.conversation_id) {
        if (!ensaio) await paraEquipe(supabase, t, 'A tarefa ficou sem conversa aberta.')
        return { roteiro: r.nome, acao: 'sem_conversa', tarefa: t.id }
    }
    const desde = t.iniciada_em ?? t.criado_em
    const { data: msgs } = await supabase.from('messages')
        .select('direction, body, created_at')
        .eq('conversation_id', t.conversation_id).gte('created_at', desde)
        .order('created_at', { ascending: false }).limit(30)
    const lista = (msgs ?? []) as any[]
    const daB2W = lista.find((m) => m.direction === 'outbound')
    const daCentral = lista.find((m) => m.direction === 'inbound')

    const acao = decidirVigia({
        iniciadaEm: t.iniciada_em ? new Date(t.iniciada_em) : null,
        recomecos: t.recomecos ?? 0,
        lembretes: t.lembretes ?? 0,
        ultimaDaB2W: daB2W ? new Date(daB2W.created_at) : null,
        ultimaDaCentral: daCentral ? new Date(daCentral.created_at) : null,
        textoUltimaDaCentral: daCentral?.body ?? null,
    }, agora)

    if (ensaio || acao.tipo === 'nada') return { roteiro: r.nome, tarefa: t.id, acao }

    const enviar = (body: string, chave: string) => chamarFerramentaDeskcomm(cfg, 'crm_send_whatsapp_message', {
        conversation_id: t.conversation_id, type: 'text', body, idempotency_key: chave,
    })

    if (acao.tipo === 'aguardando_fila') {
        if (t.status !== 'aguardando') {
            await supabase.from('central_tarefas').update({ status: 'aguardando' }).eq('id', t.id)
            await evento(supabase, t.id, 'fila_da_distribuidora')
        }
    } else if (acao.tipo === 'lembrete') {
        await enviar(TEXTO_LEMBRETE, `central:${t.id}:lembrete:${t.recomecos}`)
        await supabase.from('central_tarefas').update({ lembretes: (t.lembretes ?? 0) + 1 }).eq('id', t.id)
        await evento(supabase, t.id, 'lembrete')
    } else if (acao.tipo === 'recomecar') {
        const n = (t.recomecos ?? 0) + 1
        await enviar(TEXTO_RECOMECO, `central:${t.id}:recomeco:${n}`)
        await supabase.from('central_tarefas')
            .update({ recomecos: n, lembretes: 0, status: 'conversando' }).eq('id', t.id)
        await evento(supabase, t.id, 'recomeco', { n })
        await historico(supabase, t.id, `A distribuidora parou de responder; o agente recomeçou o atendimento (${n}/2).`)
    } else if (acao.tipo === 'equipe') {
        await paraEquipe(supabase, t, acao.motivo)
    }
    return { roteiro: r.nome, tarefa: t.id, acao }
}
