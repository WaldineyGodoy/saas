import { PDFDocument, PDFString, rgb } from 'npm:pdf-lib@1.17.1'
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1'
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { requireInternoOuServidor } from '../_shared/auth.ts'
import { desenharFatura, moeda } from './desenho.js'
import { linhaParaCodigo, valorDoCodigo } from './boleto.js'

/**
 * Fatura do assinante em PDF: demonstrativo com Pix, linha digitável e código
 * de barras, mais a 1ª página de cada conta da concessionária (carimbada).
 *
 * Entrada: { tipo: 'consolidada' | 'individual', id }. Tudo o mais é lido aqui,
 * para a tela e o robô não terem como entregar faturas diferentes.
 *
 * A página do boleto da Asaas só vai junto quando ela não devolve a linha
 * digitável: fatura nenhuma sai sem forma de pagar.
 */
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Expose-Headers': 'x-fatura',
}
const BENEFICIARIO = 'ASSOCIACAO DE USINAS B2W ENERGIA, CNPJ 64.561.352/0001-07'
const PAGO = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

class Recusa extends Error {}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  const erro = (mensagem: string, status: number) => new Response(JSON.stringify({ error: mensagem }), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const chave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const supabase = createClient(url, chave)

    const auth = await requireInternoOuServidor(req, supabase)
    if (!auth.ok) return erro(auth.error, auth.status)

    const { tipo, id } = await req.json()
    if (!id || !['consolidada', 'individual'].includes(tipo)) return erro('Informe tipo e id da fatura.', 400)

    const fatura = await lerFatura(supabase, tipo, id)
    const { data: config } = await supabase.from('integrations_config').select('*')
      .eq('service_name', 'financial_api').single()
    const { modo, vencimento, pagamento } = await lerCobranca(config, fatura)

    const soma = fatura.demonstrativos.reduce((s: number, d: any) => s + Number(d.total || 0), 0)
    if (Math.abs(soma - fatura.total) > 0.05) {
      throw new Recusa(`O demonstrativo (${moeda(soma)}) não fecha com o boleto (${moeda(fatura.total)}).`)
    }

    const { demonstrativos } = fatura
    const pdf = await desenharFatura({ PDFDocument, PDFString, rgb, fontkit }, {
      demonstrativos, modo, vencimento, pagamento,
      assinante: demonstrativos[0].subscriber_name,
      referencia: demonstrativos.map((d: any) => d.referencia)
        .sort((a: string, b: string) => a.slice(3).localeCompare(b.slice(3)) || a.localeCompare(b))[0],
      total: fatura.total,
      link: fatura.boletoUrl,
    })

    const contas: string[] = []
    for (const d of demonstrativos) {
      const assinada = await urlDaConta(supabase, d.concessionaria_pdf_url)
      if (assinada) contas.push(assinada)
    }

    const junto = await fetch(`${url}/functions/v1/merge-pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chave}`, apikey: chave, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summaryBase64: base64(pdf),
        asaasUrl: fatura.boletoUrl,
        semBoleto: modo !== 'anexo',
        energyBillUrls: contas,
      }),
    })
    if (!junto.ok) throw new Error((await junto.json().catch(() => null))?.error || `merge-pdf: HTTP ${junto.status}`)

    return new Response(await junto.arrayBuffer(), {
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/pdf',
        // O que o PDF cobra de verdade: a UC de uma fatura consolidada devolve a consolidada.
        'X-Fatura': JSON.stringify({ tipo: fatura.tipo, id: fatura.id, valor: fatura.total, vencimento, modo, pix: !!pagamento?.pix }),
      },
    })
  } catch (e) {
    console.error('[fatura-pdf]', (e as Error).message)
    return erro((e as Error).message, e instanceof Recusa ? 422 : 500)
  }
})

async function lerFatura(supabase: any, tipo: string, id: string) {
  let individual: any = null
  if (tipo === 'individual') {
    const { data, error } = await supabase.from('invoices')
      .select('id, status, valor_a_pagar, vencimento, asaas_payment_id, asaas_boleto_url, consolidated_invoice_id')
      .eq('id', id).maybeSingle()
    if (error) throw error
    if (!data) throw new Recusa('Fatura não encontrada.')
    individual = data
  }

  // A cobrança da consolidada é uma só: não existe boleto de uma UC dela.
  const idConsolidada = tipo === 'consolidada' ? id : individual.consolidated_invoice_id
  let cobranca = individual
  let ids = [id]
  if (idConsolidada) {
    const { data, error } = await supabase.from('consolidated_invoices')
      .select('id, status, total_value, due_date, asaas_payment_id, asaas_boleto_url')
      .eq('id', idConsolidada).maybeSingle()
    if (error) throw error
    if (!data) throw new Recusa('Fatura consolidada não encontrada.')
    const { data: itens, error: erroItens } = await supabase.from('invoices')
      .select('id, consumer_units!invoices_uc_id_fkey(numero_uc)')
      .eq('consolidated_invoice_id', idConsolidada).neq('status', 'cancelado')
    if (erroItens) throw erroItens
    ids = itens.sort((a: any, b: any) =>
      String(a.consumer_units?.numero_uc).localeCompare(String(b.consumer_units?.numero_uc))).map((i: any) => i.id)
    cobranca = { ...data, valor_a_pagar: data.total_value, vencimento: data.due_date }
  }
  if (!ids.length || /^cancel/.test(cobranca.status || '')) throw new Recusa('Esta fatura foi cancelada.')
  if (!cobranca.asaas_payment_id || !cobranca.asaas_boleto_url) throw new Recusa('Esta fatura ainda não tem boleto emitido.')

  let modo: string | null = null
  if (idConsolidada) {
    const { data, error } = await supabase.rpc('fn_pix_automatico_envio', { p_consolidadas: [idConsolidada] })
    if (error) throw error
    // 'aguardar' ainda tem boleto valendo; segurar o envio é decisão do robô.
    modo = ['debito', 'link'].includes(data?.[0]?.modo) ? data[0].modo : null
  }

  const demonstrativos = []
  for (const invoiceId of ids) {
    const { data, error } = await supabase.rpc('fn_demonstrativo_fatura', { p_invoice_id: invoiceId })
    if (error) throw error
    if (!data) throw new Recusa('Demonstrativo da fatura não encontrado.')
    demonstrativos.push(data)
  }

  return {
    tipo: idConsolidada ? 'consolidada' : 'individual',
    id: idConsolidada || id,
    total: Number(cobranca.valor_a_pagar),
    vencimento: cobranca.vencimento,
    pago: ['paid', 'pago'].includes(cobranca.status),
    paymentId: cobranca.asaas_payment_id,
    boletoUrl: cobranca.asaas_boleto_url,
    modo,
    demonstrativos,
  }
}

/** Pix e linha digitável da cobrança, direto da Asaas. */
async function lerCobranca(config: any, fatura: any) {
  if (fatura.pago) return { modo: 'pago', vencimento: fatura.vencimento, pagamento: null }
  if (fatura.modo) return { modo: fatura.modo, vencimento: fatura.vencimento, pagamento: null }

  const sandbox = config?.environment === 'sandbox'
  const access_token = sandbox ? config?.sandbox_api_key : config?.api_key
  const raiz = sandbox ? (config?.sandbox_endpoint_url || 'https://sandbox.asaas.com/api/v3') : (config?.endpoint_url || 'https://api.asaas.com/v3')
  const asaas = async (caminho: string) => {
    const r = await fetch(`${raiz}/payments/${fatura.paymentId}${caminho}`, { headers: { access_token } })
    if (!r.ok) throw Object.assign(new Error(`Asaas: HTTP ${r.status}`), { status: r.status })
    return r.json()
  }
  // Cobrança recém-criada leva alguns segundos para ter os códigos registrados.
  const insistir = async (caminho: string, campo: string) => {
    for (let i = 0; i < 4; i++) {
      if (i) await espera(2500)
      const r = await asaas(caminho).catch((e) => { console.warn(`${caminho}: ${e.message}`); return null })
      if (r?.[campo]) return r
    }
    return null
  }

  const cobranca = await asaas('').catch((e) => {
    if (e.status === 404) throw new Recusa('Boleto não encontrado na Asaas. Emita uma nova cobrança.')
    throw e
  })
  if (cobranca.deleted) throw new Recusa('O boleto desta fatura foi cancelado na Asaas.')
  if (Math.abs(Number(cobranca.value) - fatura.total) > 0.05) {
    throw new Recusa(`A fatura é de ${moeda(fatura.total)}, mas o boleto na Asaas está em ${moeda(cobranca.value)}.`)
  }
  const vencimento = cobranca.dueDate || fatura.vencimento
  if (PAGO.includes(cobranca.status)) return { modo: 'pago', vencimento, pagamento: null }

  const [boleto, pix] = await Promise.all([
    insistir('/identificationField', 'identificationField'),
    insistir('/pixQrCode', 'payload'),
  ])
  const codigo = linhaParaCodigo(boleto?.identificationField)
  if (!codigo || Math.abs(valorDoCodigo(codigo) - fatura.total) > 0.05) {
    console.warn(`[fatura-pdf] ${fatura.id}: sem linha digitável válida; vai o boleto da Asaas.`)
    return { modo: 'anexo', vencimento, pagamento: null }
  }
  return {
    modo: null,
    vencimento,
    pagamento: {
      linha: boleto.identificationField,
      nossoNumero: boleto.nossoNumero || cobranca.nossoNumero,
      pix: pix?.payload || null,
      qrPng: pix?.encodedImage ? Uint8Array.from(atob(pix.encodedImage), (c) => c.charCodeAt(0)) : null,
      beneficiario: BENEFICIARIO,
      boletoUrl: cobranca.bankSlipUrl || fatura.boletoUrl,
    },
  }
}

/** Caminho no Storage vira URL assinada; link externo passa direto. */
async function urlDaConta(supabase: any, caminho: string | null) {
  if (!caminho) return null
  let bucket = 'energy-bills'
  let alvo = caminho
  if (caminho.startsWith('http')) {
    const m = caminho.match(/\/object\/(?:public|authenticated)\/([^/]+)\/(.+)$/)
    if (!m) return caminho
    bucket = m[1]
    alvo = decodeURIComponent(m[2])
  }
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(alvo, 3600)
  if (error) console.warn(`conta de energia sem URL assinada: ${error.message}`)
  return data?.signedUrl || null
}

function base64(bytes: Uint8Array) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}
