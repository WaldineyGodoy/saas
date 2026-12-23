import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import {
  TIPOS_DOCUMENTO, caminhoDocumento, validarArquivo, metadadosDoObjeto,
  APP_URL, ASSUNTO_ADESAO_INICIADA, textoAdesaoIniciada, textoWhatsappAdesaoIniciada,
} from '../_shared/onboarding-regras.ts'
import { htmlEmailAdesaoIniciada } from '../_shared/email-contrato.ts'

// Upload de documentos da ades\u00e3o p\u00fablica. An\u00f4nima: o port\u00e3o \u00e9 o
// onboarding_token, que s\u00f3 o dono do link tem. O navegador nunca escreve
// no bucket por conta pr\u00f3pria \u2014 recebe uma URL de upload assinada.
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const BUCKET = 'documentos-assinante'
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

/**
 * Adesao assistida: no primeiro documento que chega (o app do parceiro envia
 * logo depois de criar o cadastro), avisa o cliente por WhatsApp e e-mail,
 * uma vez so. O registro no historico vem ANTES do envio, para um segundo
 * documento nao mandar de novo. Nunca derruba o upload.
 */
// deno-lint-ignore no-explicit-any
async function avisarAdesaoIniciada(db: any, subscriberId: string) {
  try {
    const { data: s } = await db.from('subscribers')
      .select('name, email, phone, status, adesao_assistida_por').eq('id', subscriberId).maybeSingle()
    if (!s?.adesao_assistida_por || s.status !== 'ativacao' || !s.email) return
    const { count, error: jaErr } = await db.from('crm_history').select('id', { count: 'exact', head: true })
      .eq('entity_type', 'subscriber').eq('entity_id', subscriberId).eq('metadata->>acao', 'aviso_adesao_iniciada')
    if (jaErr || count) return
    const { data: par } = await db.from('originators_v2').select('name').eq('id', s.adesao_assistida_por).maybeSingle()
    const { data: hist, error: histErr } = await db.from('crm_history').insert({
      entity_type: 'subscriber', entity_id: subscriberId,
      content: 'Ades\u00e3o iniciada pelo parceiro: cliente avisado para continuar no app.',
      metadata: { acao: 'aviso_adesao_iniciada', parceiro_id: s.adesao_assistida_por },
    }).select('id').single()
    if (histErr) throw histErr

    const envio = { whatsapp: false, email: false }
    if (s.phone) {
      const { data, error } = await db.functions.invoke('send-whatsapp', {
        body: { phone: String(s.phone).replace(/\D/g, ''), text: textoWhatsappAdesaoIniciada(par?.name, s.email) } })
      envio.whatsapp = !error && !data?.error
      if (!envio.whatsapp) console.error('onboarding-documentos: aviso WhatsApp', error ?? data?.error)
    }
    const { data, error } = await db.functions.invoke('send-email', {
      body: { to: s.email, subject: ASSUNTO_ADESAO_INICIADA,
        html: htmlEmailAdesaoIniciada({ nome: s.name, texto: textoAdesaoIniciada(par?.name), link: APP_URL }) } })
    envio.email = !error && !data?.error
    if (!envio.email) console.error('onboarding-documentos: aviso e-mail', error ?? data?.error)

    await db.from('crm_history').update({
      metadata: { acao: 'aviso_adesao_iniciada', parceiro_id: s.adesao_assistida_por, envio },
      ...(envio.whatsapp || envio.email ? {} : { content: 'Ades\u00e3o iniciada pelo parceiro: o aviso ao cliente N\u00c3O foi entregue.' }),
    }).eq('id', hist.id)
  } catch (e) {
    console.error('onboarding-documentos: aviso de adesao iniciada', e)
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
  try {
    const b = await req.json().catch(() => ({}))
    const { data: sub } = await db.rpc('fn_onboarding_assinante_por_token', { p_token: b.token })
    if (!sub) return json({ error: 'Link de ades\u00e3o inv\u00e1lido ou expirado.' }, 401)
    if (!TIPOS_DOCUMENTO.includes(b.tipo)) return json({ error: 'Tipo de documento inv\u00e1lido.' }, 400)
    const erro = validarArquivo({ mime: b.mime, tamanho: Number(b.tamanho) })
    if (erro) return json({ error: erro }, 400)
    if (b.tipo === 'conta_energia') {
      const { data: uc } = await db.from('consumer_units').select('id').eq('id', b.consumer_unit_id).eq('subscriber_id', sub).maybeSingle()
      if (!uc) return json({ error: 'UC n\u00e3o pertence a esta ades\u00e3o.' }, 400)
    }

    if (b.acao === 'url') {
      const path = caminhoDocumento(sub as string, b.tipo, crypto.randomUUID(), b.mime)
      const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path)
      if (error) throw error
      return json({ path, token_upload: data.token })
    }

    if (b.acao === 'registrar') {
      if (typeof b.path !== 'string' || !b.path.startsWith(`${sub}/${b.tipo}/`)) return json({ error: 'Caminho inv\u00e1lido.' }, 400)
      const pasta = b.path.slice(0, b.path.lastIndexOf('/'))
      const nome = b.path.slice(b.path.lastIndexOf('/') + 1)
      const { data: lista } = await db.storage.from(BUCKET).list(pasta, { search: nome })
      const objeto = lista?.find(o => o.name === nome)
      if (!objeto) return json({ error: 'Arquivo n\u00e3o encontrado. Envie de novo.' }, 404)
      // Metadados REAIS do arquivo no Storage -- nunca os declarados pelo
      // cliente no corpo da requisicao (b.mime / b.tamanho), que um chamador
      // anonimo pode falsificar livremente.
      const meta = metadadosDoObjeto(objeto.metadata as { mimetype?: string; size?: number } | null | undefined)
      if ('erro' in meta) return json({ error: meta.erro }, 400)
      const { error } = await db.from('subscriber_documents').upsert({
        subscriber_id: sub, consumer_unit_id: b.tipo === 'conta_energia' ? b.consumer_unit_id : null,
        tipo: b.tipo, storage_path: b.path, mime: meta.mime, tamanho: meta.tamanho }, { onConflict: 'storage_path' })
      if (error) throw error
      // Em segundo plano: a confirmacao do e-mail leva alguns segundos.
      const aviso = avisarAdesaoIniciada(db, sub as string)
      // deno-lint-ignore no-explicit-any
      const rt = (globalThis as any).EdgeRuntime
      if (rt?.waitUntil) rt.waitUntil(aviso); else await aviso
      const { data: faltantes } = await db.rpc('fn_onboarding_documentos_faltantes', { p_subscriber: sub })
      return json({ ok: true, faltantes })
    }
    return json({ error: 'A\u00e7\u00e3o inv\u00e1lida.' }, 400)
  } catch (e) {
    console.error('onboarding-documentos:', e)
    return json({ error: (e as Error).message }, 500)
  }
})
