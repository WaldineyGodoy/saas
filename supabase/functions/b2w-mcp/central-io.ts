// deno-lint-ignore-file no-explicit-any
/**
 * Lado Supabase/Deskcomm das ferramentas central_* (a lógica pura mora em central.ts).
 * As ações no banco são RPCs restritas a service_role
 * (migration 20261130a_central_atendimento.sql). O envio de documento sai pelo MCP do
 * Deskcomm (crm_send_whatsapp_message) com um link assinado de 10 minutos: o arquivo
 * não passa pelo modelo.
 */
import { chamarFerramentaDeskcomm, configDeskcomm } from '../_shared/deskcomm-mcp.ts'
import type { DependenciasCentral, TipoDocumento } from './central.ts'

const VALIDADE_LINK_S = 600

/** "https://…/object/public/energy-bills/invoices/x.pdf" ou "invoices/x.pdf" -> { bucket, caminho }. */
export function localDoArquivo(valor: string, bucketPadrao: string): { bucket: string; caminho: string } | null {
    const v = (valor ?? '').trim()
    if (!v) return null
    const m = v.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/([^?]+)/)
    if (m) return { bucket: m[1], caminho: decodeURIComponent(m[2]) }
    if (/^https?:\/\//i.test(v)) return null
    return { bucket: bucketPadrao, caminho: v.replace(/^\/+/, '') }
}

const NOME_ARQUIVO: Record<TipoDocumento, string> = {
    procuracao: 'procuracao',
    conta: 'conta-de-energia',
    identidade: 'documento-titular',
    contrato_social: 'contrato-social',
}

export function criarDependenciasCentral(supabase: any): DependenciasCentral {
    const rpc = async (nome: string, args: Record<string, unknown>) => {
        const { data, error } = await supabase.rpc(nome, args)
        if (error) throw error
        return data
    }

    async function arquivoDoDocumento(tarefaId: string, tipo: TipoDocumento) {
        const { data: t } = await supabase.from('central_tarefas')
            .select('id, consumer_unit_id, invoice_id, conversation_id').eq('id', tarefaId).maybeSingle()
        if (!t) return { erro: 'Tarefa não encontrada.' }
        const { data: uc } = await supabase.from('consumer_units')
            .select('id, subscriber_id').eq('id', t.consumer_unit_id).maybeSingle()

        if (tipo === 'conta' && t.invoice_id) {
            const { data: inv } = await supabase.from('invoices')
                .select('concessionaria_pdf_url').eq('id', t.invoice_id).maybeSingle()
            const local = inv?.concessionaria_pdf_url ? localDoArquivo(inv.concessionaria_pdf_url, 'energy-bills') : null
            if (local) return { t, local, mime: 'application/pdf' }
        }
        const tipoBanco = tipo === 'conta' ? 'conta_energia' : tipo
        let q = supabase.from('subscriber_documents').select('storage_path, mime, consumer_unit_id')
            .eq('tipo', tipoBanco).order('criado_em', { ascending: false }).limit(5)
        q = tipo === 'conta'
            ? q.eq('consumer_unit_id', t.consumer_unit_id)
            : q.eq('subscriber_id', uc?.subscriber_id ?? '00000000-0000-0000-0000-000000000000')
        const { data: docs } = await q
        // Documento da própria UC primeiro; depois o do assinante.
        const doc = (docs ?? []).find((d: any) => d.consumer_unit_id === t.consumer_unit_id) ?? (docs ?? [])[0]
        if (!doc) return { erro: `Não há ${NOME_ARQUIVO[tipo].replace('-', ' ')} no CRM para esta UC. Chame a equipe.` }
        return { t, local: { bucket: 'documentos-assinante', caminho: doc.storage_path }, mime: doc.mime || 'application/pdf' }
    }

    return {
        async tarefaDoTelefone(telefone) {
            return (await rpc('central_tarefa_do_telefone', { p_telefone: telefone })) ?? null
        },
        async contexto(tarefaId) {
            return (await rpc('central_contexto', { p_tarefa: tarefaId })) ?? null
        },
        async registrarProtocolo(tarefaId, numero, prazoDias, observacao) {
            return await rpc('central_registrar_protocolo', {
                p_tarefa: tarefaId, p_numero: numero, p_prazo_dias: prazoDias, p_observacao: observacao,
            })
        },
        async pedirAjuda(tarefaId, motivo) {
            return await rpc('central_pedir_ajuda', { p_tarefa: tarefaId, p_motivo: motivo })
        },
        async concluir(tarefaId, resumo, resolvido) {
            return await rpc('central_concluir', { p_tarefa: tarefaId, p_resumo: resumo, p_resolvido: resolvido })
        },
        async enviarDocumento(tarefaId, tipo) {
            const achado: any = await arquivoDoDocumento(tarefaId, tipo)
            if (achado.erro) {
                await rpc('central_evento', { p_tarefa: tarefaId, p_tipo: 'documento_faltando', p_detalhe: { tipo } })
                return { erro: achado.erro }
            }
            if (!achado.t.conversation_id) return { erro: 'A conversa ainda não foi aberta.' }
            const cfg = configDeskcomm()
            if (!cfg) return { erro: 'Envio indisponível (Deskcomm não configurado).' }

            const { data: assinado, error } = await supabase.storage
                .from(achado.local.bucket).createSignedUrl(achado.local.caminho, VALIDADE_LINK_S)
            if (error || !assinado?.signedUrl) return { erro: 'Não consegui abrir o arquivo no CRM. Chame a equipe.' }

            const ext = achado.mime === 'application/pdf' ? 'pdf' : achado.mime === 'image/png' ? 'png' : 'jpg'
            await chamarFerramentaDeskcomm(cfg, 'crm_send_whatsapp_message', {
                conversation_id: achado.t.conversation_id,
                type: achado.mime === 'application/pdf' ? 'document' : 'image',
                media_url: assinado.signedUrl,
                media_mime: achado.mime,
                media_filename: `${NOME_ARQUIVO[tipo]}.${ext}`,
                idempotency_key: `central:${tarefaId}:doc:${tipo}`,
            })
            await rpc('central_evento', { p_tarefa: tarefaId, p_tipo: 'documento', p_detalhe: { tipo } })
            await rpc('central_historico', {
                p_tarefa: tarefaId,
                p_texto: `Agente enviou à distribuidora: ${NOME_ARQUIVO[tipo].replace('-', ' ')}.`,
                p_meta: {},
            })
            return { ok: true, enviado: tipo }
        },
    }
}
