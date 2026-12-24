import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1'
import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { localizarAreas, desenharCarimbo } from './carimbo.js'

// pdf.js só para achar as âncoras do carimbo (linha digitável e "PAGUE COM
// PIX"). Mesmo carregamento da parse-invoice: unpdf via esm.sh com o bundle
// do pdf.js injetado. Carregado uma vez por execução, e só se houver conta.
let pdfjsPromise: Promise<any> | null = null
function carregarPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const unpdf: any = await import("https://esm.sh/unpdf@1.6.2")
      const pdfjsModule = await import("https://esm.sh/unpdf@1.6.2/dist/pdfjs.mjs")
      const configureUnPDF = unpdf.configureUnPDF || unpdf.default?.configureUnPDF
      if (configureUnPDF) await configureUnPDF({ pdfjs: async () => pdfjsModule })
      return unpdf.getDocumentProxy || unpdf.default?.getDocumentProxy
    })()
  }
  return pdfjsPromise
}

// Áreas do carimbo na 1ª página da conta. Falha aqui nunca derruba o merge:
// sem âncora, o carimbo vai numa faixa no rodapé.
async function areasDoCarimbo(bytes: Uint8Array) {
  try {
    const getDocumentProxy = await carregarPdfjs()
    const doc = await getDocumentProxy(bytes.slice())
    const page = await doc.getPage(1)
    const { items } = await page.getTextContent()
    const largura = page.getViewport({ scale: 1 }).width
    await doc.destroy?.()
    return localizarAreas(items, largura)
  } catch (e: any) {
    console.warn(`Carimbo: âncoras não lidas (${e.message}); usando faixa no rodapé.`)
    return { barras: null, qr: null }
  }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { summaryBase64, asaasUrl, energyBillUrl, energyBillUrls, asaasPdfStorageUrl, fileName, semBoleto } = await req.json()

    // Fatura no débito automático não tem boleto: a cobrança Pix só tem a
    // página /i/ da Asaas, que não é PDF.
    const pularBoleto = semBoleto === true || (!asaasPdfStorageUrl && /asaas\.com\/i\//.test(asaasUrl || ''))

    if (!summaryBase64 || (!pularBoleto && !asaasUrl && !asaasPdfStorageUrl)) {
      throw new Error('Demonstrativo e URL do Boleto são obrigatórios.')
    }

    const supabase = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const { data: config } = await supabase
        .from('integrations_config')
        .select('*')
        .eq('service_name', 'financial_api')
        .single()

    const asaasKey = config?.environment === 'sandbox' ? config?.sandbox_api_key : config?.api_key

    const mergedPdf = await PDFDocument.create()
    const cleanBase64 = summaryBase64.includes(',') ? summaryBase64.split(',')[1] : summaryBase64
    const summaryBytes = Uint8Array.from(atob(cleanBase64), c => c.charCodeAt(0))

    // 1. Processar Demonstrativo
    try {
        const isPdf = cleanBase64.startsWith('JVBERi0')
        if (isPdf) {
          const summaryDoc = await PDFDocument.load(summaryBytes)
          const summaryPages = await mergedPdf.copyPages(summaryDoc, summaryDoc.getPageIndices())
          summaryPages.forEach(p => mergedPdf.addPage(p))
        } else {
          const summaryImg = await mergedPdf.embedPng(summaryBytes).catch(() => mergedPdf.embedJpg(summaryBytes))
          const page = mergedPdf.addPage([summaryImg.width, summaryImg.height])
          page.drawImage(summaryImg, { x: 0, y: 0, width: summaryImg.width, height: summaryImg.height })
        }
    } catch (e) {
        throw new Error(`Erro no demonstrativo: ${e.message}`)
    }

    if (!pularBoleto) {
    // 2. Buscar Boleto (Priorizar Storage Privado se disponível)
    const finalAsaasUrl = asaasPdfStorageUrl || asaasUrl;
    console.log(`Merge: Buscando boleto em ${finalAsaasUrl}`)
    
    let asaasRes;
    const isInternalStorage = finalAsaasUrl.includes('storage/v1/object/authenticated/invoices_pdfs');
    
    if (isInternalStorage) {
        // Buscar do Storage Privado usando Service Role (bypass RLS)
        console.log("Usando PDF do Storage Privado (Cache)");
        asaasRes = await fetch(finalAsaasUrl, {
            headers: { 
                'Authorization': `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
                'apikey': Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
            }
        });

        // Se o arquivo não existir no storage, tentar fallback para Asaas direto
        if (!asaasRes || !asaasRes.ok) {
            console.warn(`PDF não encontrado no Storage (${asaasRes?.status}). Tentando fallback para URL original do Asaas.`);
            asaasRes = null; // Reset para entrar no else abaixo
        }
    }

    if (!asaasRes) {
        // Fallback para download direto do Asaas (conforme lógica original)
        const fallbackUrl = asaasUrl;
        if (!fallbackUrl) throw new Error("PDF não encontrado no cache e URL original do Asaas está vazia.");
        
        console.log(`Fallback: Buscando boleto original em ${fallbackUrl}`);
        let retries = 6;
        const fetchHeaders: any = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        }
        if ((fallbackUrl.includes('/api/v3/') || fallbackUrl.includes('asaas.com/api')) && asaasKey) {
            fetchHeaders['access_token'] = asaasKey
        }

        while (retries > 0) {
            try {
                asaasRes = await fetch(fallbackUrl, { headers: fetchHeaders })
                if (asaasRes.ok) {
                    const contentType = asaasRes.headers.get('content-type');
                    if (contentType && contentType.includes('text/html')) {
                        console.warn("Asaas retornou HTML em vez de PDF. Retentando...")
                    } else {
                        break;
                    }
                }
                console.warn(`Tentativa fallback falhou (${asaasRes?.status}). Retentando em 3s...`)
                if (asaasRes?.status === 404 || asaasRes?.status === 401) break;
            } catch (fetchErr: any) {
                console.warn(`Erro de rede no fallback: ${fetchErr.message}`)
            }
            await new Promise(r => setTimeout(r, 3000))
            retries--;
        }
    }

    if (!asaasRes || !asaasRes.ok || (asaasRes.headers.get('content-type')?.includes('text/html'))) {
        if (asaasRes?.status === 500 || asaasRes?.ok) {
            throw new Error(`O Asaas Sandbox está demorando para gerar o PDF (Erro 500/HTML). Aguarde 10 segundos e tente novamente.`)
        }
        if (asaasRes?.status === 404) {
            throw new Error(`Boleto não encontrado no Asaas. Por favor, emita uma nova cobrança.`)
        }
        throw new Error(`Falha ao obter boleto (Status ${asaasRes?.status || '?'}).`)
    }
    
    const asaasBytes = await asaasRes.arrayBuffer()
    const asaasDoc = await PDFDocument.load(asaasBytes)
    const asaasPages = await mergedPdf.copyPages(asaasDoc, asaasDoc.getPageIndices())
    asaasPages.forEach(p => mergedPdf.addPage(p))
    }

    // 3. Fatura(s) Concessionária
    const urlsToProcess = Array.isArray(energyBillUrls) ? [...new Set(energyBillUrls)] : (energyBillUrl ? [energyBillUrl] : []);
    const totalUrls = urlsToProcess.length;
    let carimboFont: any = null;

    for (let i = 0; i < totalUrls; i++) {
      const url = urlsToProcess[i];
      if (!url) continue;
      try {
        console.log(`Merge [${i+1}/${totalUrls}]: Buscando conta de energia em ${url}`);
        
        let energyRes;
        const isSupabaseUrl = url.includes('storage/v1/object') || url.includes('.supabase.co');
        
        if (isSupabaseUrl) {
          console.log(`Merge: Detectada URL interna do Supabase. Utilizando cabeçalhos de autenticação.`);
          energyRes = await fetch(url, {
            headers: { 
              'Authorization': `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
              'apikey': Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
            }
          });
        } else {
          energyRes = await fetch(url);
        }

        if (energyRes.ok) {
          const energyBytes = new Uint8Array(await energyRes.arrayBuffer());
          const energyBillDoc = await PDFDocument.load(energyBytes);

          // OTIMIZAÇÃO CRÍTICA DE MEMÓRIA: Copiar apenas a PRIMEIRA página de cada conta de luz.
          // Isso reduz o consumo de RAM em mais de 75%, evitando o estouro de memória no Deno da Supabase.
          const pageCount = energyBillDoc.getPageCount();
          if (pageCount > 0) {
            const areas = await areasDoCarimbo(energyBytes);
            const energyPages = await mergedPdf.copyPages(energyBillDoc, [0]);
            if (!carimboFont) carimboFont = await mergedPdf.embedFont(StandardFonts.HelveticaBold);
            energyPages.forEach(p => {
              mergedPdf.addPage(p);
              // A conta vai ao cliente só para conferência: a B2W paga a concessionária.
              desenharCarimbo(p, areas, carimboFont, rgb);
            });
          }
        } else {
          console.warn(`Falha ao buscar conta de energia em ${url}: Status ${energyRes.status}`);
        }
      } catch (e) {
        console.warn(`Erro ao processar conta de energia em ${url}: ${e.message}`);
      }
    }

    console.log("Merge: Finalizando documento...");
    const mergedBytes = await mergedPdf.save()
    return new Response(mergedBytes, { 
      headers: { 
        ...corsHeaders, 
        'Content-Type': 'application/pdf',
        'Content-Length': mergedBytes.length.toString(),
        'Content-Disposition': `attachment; filename="${fileName || 'fatura_unificada.pdf'}"`
      } 
    })

  } catch (err: any) {
    console.error('Merge Error:', err.message)
    return new Response(JSON.stringify({ error: err.message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
