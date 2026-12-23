import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { compensacaoDaConta } from "../_shared/compensacao-conta.js"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { pdfBase64, pdfUrl } = await req.json()
    let pdfBuffer: ArrayBuffer

    if (pdfBase64) {
      const cleanBase64 = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64
      const binaryString = atob(cleanBase64)
      const bytes = new Uint8Array(binaryString.length)
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i)
      }
      pdfBuffer = bytes.buffer
    } else if (pdfUrl) {
      const res = await fetch(pdfUrl)
      if (!res.ok) throw new Error(`Falha ao buscar PDF na URL: ${res.statusText}`)
      pdfBuffer = await res.arrayBuffer()
    } else {
      throw new Error('pdfBase64 ou pdfUrl é obrigatório')
    }

    // Usando unpdf via esm.sh na versão 1.6.2, injetando manualmente o pdfjs bundle
    // para evitar o erro de dynamic import "PDF.js is not available" nas Edge Functions do Supabase.
    const unpdfModule = await import("https://esm.sh/unpdf@1.6.2");
    const pdfjsModule = await import("https://esm.sh/unpdf@1.6.2/dist/pdfjs.mjs");

    const configureUnPDF = unpdfModule.configureUnPDF || unpdfModule.default?.configureUnPDF;
    if (configureUnPDF) {
      await configureUnPDF({
        pdfjs: async () => pdfjsModule
      });
    }

    const getDocumentProxy = unpdfModule.getDocumentProxy || unpdfModule.default?.getDocumentProxy;
    const extractText = unpdfModule.extractText || unpdfModule.default?.extractText;

    if (!getDocumentProxy || !extractText) {
      throw new Error("Não foi possível carregar as funções de extração de PDF do pacote 'unpdf'. Verifique a versão.");
    }
    
    const pdf = await getDocumentProxy(new Uint8Array(pdfBuffer));
    const { text } = await extractText(pdf);
    const fullText = Array.isArray(text) ? text.join("\n") : (text || "");

    const parseValue = (raw: string | null) => {
        if (!raw) return 0;
        let val = raw;
        const isNegative = val.includes('-');
        val = val.replace('-', '');
        if (val.includes(',') && val.includes('.')) val = val.replace(/\./g, '').replace(',', '.');
        else if (val.includes(',')) val = val.replace(',', '.');
        const parsed = parseFloat(val);
        if (isNaN(parsed)) return 0;
        return isNegative ? -Math.abs(parsed) : parsed;
    };

    const parseConsumption = (raw: string | null) => {
        if (!raw) return 0;
        let cleaned = raw.trim();
        if (cleaned.includes(',')) {
            cleaned = cleaned.split(',')[0];
        }
        cleaned = cleaned.replace(/\D/g, '');
        const parsed = parseInt(cleaned, 10);
        return isNaN(parsed) ? 0 : parsed;
    };

    // Padrões de Extração (Regex)
    const consumptionMatch = fullText.match(/(?:Energia Ativa|Consumo Total|Total Consumo)[^\d]*([\d.,]+)[^\d]*kWh/i) || 
                             fullText.match(/kWh[^\d]*([\d.,]+)/i) ||
                             fullText.match(/([\d.,]+)\s*kWh/i);
    
    // Iluminação Pública: Regex a prova de balas para lidar com quebras de linha ou espaçamentos malucos
    let iluminacao_publica = 0;
    const cipMatch = fullText.match(/(?:Ilum[\s\S]{0,30}Municipal|Ilumina[çc][ãa]o[\s\S]{0,10}P[úu]blica|COSIP|CIP-MUNICIP)[\s\S]{0,40}?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})/i);
    if (cipMatch) {
        iluminacao_publica = parseValue(cipMatch[1]);
    }

    // Mês Referência: REF.MÊS/ANO 04/2026
    const refMonthMatch = fullText.match(/(?:REF\.?M[EÊ]S\/ANO|M[EÊ]S\s*REFER[EÊ]NCIA|REF)[^\d]*(\d{2}\/\d{2,4})/i) || 
                          fullText.match(/(\d{2}\/\d{4})/); // Fallback: primeiro MM/YYYY

    const dueDateMatch = fullText.match(/Vencimento[^\d]*(\d{2}\/\d{2}\/\d{2,4})/i);
    
    // Total a Pagar: Pega a última ocorrência da palavra TOTAL seguida de um valor (geralmente é o valor final no rodapé)
    let valor_a_pagar = 0;
    const totalAmountMatches = [...fullText.matchAll(/TOTAL[\s\S]{0,100}?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})/gi)];
    if (totalAmountMatches.length > 0) {
        valor_a_pagar = parseValue(totalAmountMatches[totalAmountMatches.length - 1][1]);
    } else {
        const fallbackMatch = fullText.match(/Valor\s*a\s*Pagar[^\d]*([\d,.]+)/i);
        if (fallbackMatch) valor_a_pagar = parseValue(fallbackMatch[1]);
    }
    
    const prevReadingMatch = fullText.match(/Leitura\s*Anterior[^\d]*(\d{2}\/\d{2}\/\d{2,4})/i);
    const readingDateMatch = fullText.match(/(?:Leitura\s*Atual|Data\s*da\s*Leitura)[^\d]*(\d{2}\/\d{2}\/\d{2,4})/i);
    
    // Energia Ativa Injetada
    let energia_injetada = 0;
    const injetadaLineMatch = fullText.match(/Energia\s+Ativa\s+Injetada[^\n]*/i);
    if (injetadaLineMatch) {
        const lineText = injetadaLineMatch[0];
        const fourNumbersMatch = lineText.match(/([\d.,]+)[^\d]+([\d.,]+)[^\d]+([\d.,]+)[^\d]+([\d.,]+)/);
        if (fourNumbersMatch) {
            energia_injetada = parseConsumption(fourNumbersMatch[4]);
        } else {
            const allNumbers = lineText.match(/[\d.,]+/g);
            if (allNumbers && allNumbers.length > 0) {
                energia_injetada = parseConsumption(allNumbers[allNumbers.length - 1]);
            }
        }
    }

    // Consumo Compensado (GD1 / GD2)
    let consumo_compensado = 0;
    // Ex: G1Comp.mUC-nM-TUSD kWh 150.00
    const compMatch = fullText.match(/G[12]Comp\.[mo]UC-[no]M-(?:TUSD|TE)[^\d]*([\d.,]+)/i) || 
                      fullText.match(/Energia\s+Compensada[^\d]*([\d.,]+)/i);
    if (compMatch) {
        consumo_compensado = parseConsumption(compMatch[1]);
    }
    // Origem da compensação: usina (oUC) x geração própria no imóvel (mUC).
    // consumo_compensado segue sendo o total; quem grava separa pela UC.
    const origem = compensacaoDaConta(fullText);
    if (origem) consumo_compensado = origem.compensado_usina_kwh + origem.compensado_proprio_kwh;

    // Saldo atualizado de créditos (kWh)
    let saldo_kwh = 0;
    const saldoMatch = fullText.match(/Saldo\s+atualizado\s+de\s+cr[eé]ditos\s*=\s*([\d.,]+)/i) ||
                      fullText.match(/Saldo\s+atual\s+total\s*=\s*([\d.,]+)/i);
    if (saldoMatch) {
        saldo_kwh = parseConsumption(saldoMatch[1]);
    }

    // Outros Lançamentos (Multas, Juros, IPCA, Acréscimos de Bandeira)
    let outros_lancamentos = 0;
    const othersRegex = /(?:Juros|Multa|Atualiza[çc][ãa]o|Comp\.DIC|IPCA|Acr[ée]s\.?\s*(?:Band|Bd)\.?)[\s\S]{0,50}?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}-?)/gi;
    const othersMatches = [...fullText.matchAll(othersRegex)];
    for (const match of othersMatches) {
        outros_lancamentos += parseValue(match[1]);
    }

    // Parcelamentos
    let parcelamento = 0;
    let parcelamento_descricao = '';
    const parcelamentoRegex = /(Parc\s*\d+\/\d+\s*\*?\d*|Parcelamento)[\s\S]{0,30}?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}-?)/gi;
    const parcelamentoMatches = [...fullText.matchAll(parcelamentoRegex)];
    for (const match of parcelamentoMatches) {
        if (!parcelamento_descricao) parcelamento_descricao = match[1].trim();
        parcelamento += parseValue(match[2]);
    }

    // Crédito que a concessionária devolve na conta (cobrança indevida
    // anterior). Abate a conta que a B2W paga, mas não muda o que o assinante
    // deve -- por isso fica fora de outros_lancamentos e não vai ao boleto.
    //   Devolução de Crédito 147,19-
    // Guardado positivo: é quanto a conta veio menor por causa dele.
    let credito_concessionaria = 0;
    const creditoRegex = /Devolu[çc][ãa]o\s+de\s+Cr[ée]dito[\s\S]{0,20}?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})-/gi;
    for (const match of fullText.matchAll(creditoRegex)) {
        credito_concessionaria += Math.abs(parseValue(match[1]));
    }
    credito_concessionaria = Number(credito_concessionaria.toFixed(2));

    // Consumo Reais: Pega especificamente o VALOR (R$) que é a 3ª coluna de números após "kWh"
    // Ex: Consumo-TUSD kWh 753,00 0,57337503 431,75
    let consumo_reais = 0;
    
    const tusdMatch = fullText.match(/Consumo-TUSD\s*kWh\s*[\d,.]+\s+[\d,.]+\s+([\d,.]+)/i);
    const teMatch = fullText.match(/Consumo-TE\s*kWh\s*[\d,.]+\s+[\d,.]+\s+([\d,.]+)/i);
    
    if (tusdMatch && teMatch) {
        consumo_reais = parseValue(tusdMatch[1]) + parseValue(teMatch[1]);
    } else {
        // Fallback genérico para a linha "Energia Ativa" (tentar pegar o 3º número)
        const energiaAtivaReais = fullText.match(/Energia Ativa[^\n]*/i);
        if (energiaAtivaReais) {
            const matches = energiaAtivaReais[0].match(/([\d,.]+)/g);
            if (matches && matches.length >= 3) {
                // Tenta pegar o 3º número (depois da quantidade e preço unitário)
                consumo_reais = parseValue(matches[2]);
            } else if (matches) {
                consumo_reais = parseValue(matches[matches.length - 1]);
            }
        }
    }
    // Preço unitário (R$/kWh, com tributos) impresso na conta -- a 2ª coluna
    // numérica depois de "kWh". É a tarifa que a concessionária cobrou e a que
    // o boleto do assinante e o razão usam; o cadastro serve só de referência.
    //   Consumo-TUSD        kWh 2.288,00  0,64966059 1.486,42 ...
    //   G2Comp.oUC-nM-TUSD  kWh 2.288,00- 0,43390830 992,78- ...
    // A diferença TUSD consumo − TUSD compensado é o Fio B que a concessionária
    // cobrou (GD2). Reajuste no meio do ciclo imprime duas linhas do mesmo
    // item com preços diferentes: média ponderada pela quantidade.
    const unitarioPonderado = (re: RegExp, item: string): number | null => {
        let qtdTotal = 0;
        let valorTotal = 0;
        for (const m of fullText.matchAll(re)) {
            if (m[1].toUpperCase() !== item) continue;
            const qtd = Math.abs(parseValue(m[2]));
            const unit = Math.abs(parseValue(m[3]));
            if (qtd <= 0 || unit <= 0) continue;
            qtdTotal += qtd;
            valorTotal += qtd * unit;
        }
        return qtdTotal > 0 ? Number((valorTotal / qtdTotal).toFixed(8)) : null;
    };
    const consumoRe = /Consumo-(TUSD|TE)\s*kWh\s*([\d.,]+)-?\s+([\d.,]+)/gi;
    const compensadoRe = /G[12]Comp\.[mo]UC-[no]M-(TUSD|TE)\s*kWh\s*([\d.,]+)-?\s+([\d.,]+)/gi;

    const tusd_consumo_unit = unitarioPonderado(consumoRe, 'TUSD');
    const te_consumo_unit = unitarioPonderado(consumoRe, 'TE');
    const tusd_compensado_unit = unitarioPonderado(compensadoRe, 'TUSD');
    const tarifa_conta = tusd_consumo_unit != null && te_consumo_unit != null
        ? Number((tusd_consumo_unit + te_consumo_unit).toFixed(8))
        : null;

       // Linha Digitável: Estratégia imbatível -> Limpar todos os espaços do documento inteiro e procurar a sequência de 44 a 48 dígitos que começa com '8' (Padrão Arrecadação)
    let linha_digitavel = null;
    const allNumbersText = fullText.replace(/[\s\.\-\n\r\t_]/g, '');
    const utilityBarcodeMatch = allNumbersText.match(/8\d{43,47}/);
    if (utilityBarcodeMatch) {
        linha_digitavel = utilityBarcodeMatch[0];
    } else {
        // Fallback antigo
        const barcodeCandidates = fullText.match(/(?:\d[\s\.\-]*){40,55}/g);
        if (barcodeCandidates) {
            for (const candidate of barcodeCandidates) {
                const clean = candidate.replace(/\D/g, '');
                if (clean.length >= 44 && clean.length <= 48) {
                    if (clean.length === 44 && !clean.startsWith('8')) continue;
                    linha_digitavel = clean;
                    break;
                }
            }
        }
    }

    const formatDate = (raw: string | null) => {
        if (!raw) return null;
        const parts = raw.split('/');
        if (parts.length < 2) return null;
        const year = parts[2]?.length === 2 ? `20${parts[2]}` : parts[2];
        return `${year}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    };

    const months: Record<string, string> = {
        'JAN': '01', 'FEV': '02', 'MAR': '03', 'ABR': '04', 'MAI': '05', 'JUN': '06',
        'JUL': '07', 'AGO': '08', 'SET': '09', 'OUT': '10', 'NOV': '11', 'DEZ': '12'
    };

    const parseMesRef = (raw: string | null) => {
        if (!raw) return null;
        const parts = raw.split('/');
        if (parts.length !== 2) return null;
        const month = months[parts[0].toUpperCase()] || parts[0].padStart(2, '0');
        const year = parts[1].length === 2 ? `20${parts[1]}` : parts[1];
        return `${year}-${month}`;
    };

    const result = {
        consumo_kwh: consumptionMatch ? parseConsumption(consumptionMatch[1]) : 0,
        consumo_reais: consumo_reais,
        iluminacao_publica: iluminacao_publica,
        mes_referencia: parseMesRef(refMonthMatch ? refMonthMatch[1] : null),
        vencimento: formatDate(dueDateMatch ? dueDateMatch[1] : null),
        valor_a_pagar: valor_a_pagar,
        data_leitura_anterior: formatDate(prevReadingMatch ? prevReadingMatch[1] : null),
        data_leitura: formatDate(readingDateMatch ? readingDateMatch[1] : null),
        outros_lancamentos: outros_lancamentos,
        parcelamento: parcelamento,
        parcelamento_descricao: parcelamento_descricao,
        credito_concessionaria: credito_concessionaria,
        linha_digitavel: linha_digitavel,
        energia_injetada: energia_injetada,
        consumo_compensado: consumo_compensado,
        saldo_kwh: saldo_kwh,
        tarifa_conta: tarifa_conta,
        te_apurado: te_consumo_unit,
        tusd_apurado: tusd_consumo_unit,
        tusd_consumo_unit: tusd_consumo_unit,
        tusd_compensado_unit: tusd_compensado_unit,
        // Conta sem compensação nenhuma: zero próprio é fato lido, não ausência.
        ...(origem || (consumo_compensado === 0 ? { compensado_usina_kwh: 0, compensado_proprio_kwh: 0 } : {}))
    };

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })

  } catch (err) {
    console.error('Erro na Edge Function parse-invoice:', err)
    return new Response(JSON.stringify({ error: err.message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
