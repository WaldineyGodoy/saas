import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'npm:pdf-lib@1.17.1'
import { encodeBase64 } from 'jsr:@std/encoding@1/base64'
// Texto e paginação: os MESMOS do CRM e da página pública (fonte única).
import { identificadorDocumento } from './contrato-texto.js'
import { TITULO_ADESAO, folhasTermoAdesao, textoTermoAdesao } from './termo-adesao.js'
import {
  AVISO_AUTENTIQUE, QUALIFICACAO_OUTORGADO, TITULO_PROCURACAO,
  folhasProcuracao, localidadeUc, poderesProcuracao, qualificacaoOutorgante, textoProcuracao,
} from './procuracao-texto.js'

/**
 * Termo de adesão e procuração montados no servidor (adesão pelo app,
 * 11/10/2026, e pelo WhatsApp).
 *
 * Mesmo texto e mesmas folhas que a página pública gera no navegador
 * (ContratoAdesao / ProcuracaoAssinante + FolhaContrato + html2canvas),
 * desenhados com pdf-lib: o app não tem DOM para capturar.
 *
 * Desde 30/11/2026 são DOIS PDFs: o termo (assinatura no fim dele, y 82%) e
 * a procuração (assinatura na última folha dela, y 85%), cada um com o seu
 * documento e o seu link na Autentique.
 */

const MM = 2.8346
const A4 = { w: 210 * MM, h: 297 * MM }
const BORDA = 4 * MM
const PADDING = 20 * MM
const X0 = BORDA + PADDING
const LARGURA = A4.w - 2 * X0
const TOPO = A4.h - BORDA - PADDING
const LOGO_ALTURA = 25 * MM
const RODAPE_Y = BORDA + PADDING - 4 * MM
const BASE_CORPO = RODAPE_Y + 10 * MM // texto termina acima do rodapé
const CORPO = 10
const ENTRELINHA = CORPO * 1.5

export type AssinanteContrato = {
  name?: string | null; cpf_cnpj?: string | null; email?: string | null; phone?: string | null
  rua?: string | null; numero?: string | null; complemento?: string | null; bairro?: string | null
  cidade?: string | null; uf?: string | null; cep?: string | null
  representante_nome?: string | null; representante_cpf?: string | null; consolidated_due_day?: number | null
}
export type UcContrato = {
  numero_uc: string; concessionaria?: string | null; desconto_assinante?: number | string | null
  dia_vencimento?: number | null; cidade?: string | null; uf?: string | null
}
export type Marca = { company_name?: string | null; primary_color?: string | null; logo_url?: string | null }

const corDe = (hex?: string | null): RGB => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return rgb(0, 0.2, 0.4)
  const n = parseInt(m[1], 16)
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}
const AZUL_TITULO = rgb(0, 0.2, 0.4) // #003366 do tituloContrato
const TINTA = rgb(0.118, 0.161, 0.231) // #1e293b
const CINZA = rgb(0.58, 0.64, 0.72) // #94a3b8

/** As fontes padrão do PDF só têm WinAnsi: troca o que não existe nela. */
const TROCAS: Record<string, string> = { '→': '->', '≤': '<=', '≥': '>=', '•': '-', ' ': ' ', ' ': ' ', ' ': ' ' }
const seguro = (fonte: PDFFont, texto: string) => {
  const aceitos = new Set(fonte.getCharacterSet())
  let s = ''
  for (const ch of texto.normalize('NFC')) {
    const t = TROCAS[ch] ?? ch
    for (const c of t) s += aceitos.has(c.codePointAt(0)!) ? c : '?'
  }
  return s
}

const quebrar = (texto: string, fonte: PDFFont, tamanho: number, largura: number) => {
  const linhas: string[] = []
  let atual = ''
  for (const palavra of texto.split(/ +/)) {
    const tentativa = atual ? `${atual} ${palavra}` : palavra
    if (atual && fonte.widthOfTextAtSize(tentativa, tamanho) > largura) {
      linhas.push(atual)
      atual = palavra
    } else {
      atual = tentativa
    }
  }
  linhas.push(atual)
  return linhas
}

/** Linha justificada (text-align: justify): espaço extra entre as palavras. */
const linhaJustificada = (pagina: PDFPage, linha: string, y: number, fonte: PDFFont, justificar: boolean) => {
  const palavras = linha.split(' ')
  if (!justificar || palavras.length < 2) {
    pagina.drawText(linha, { x: X0, y, size: CORPO, font: fonte, color: TINTA })
    return
  }
  const larguraPalavras = palavras.reduce((s, p) => s + fonte.widthOfTextAtSize(p, CORPO), 0)
  const espaco = (LARGURA - larguraPalavras) / (palavras.length - 1)
  let x = X0
  for (const p of palavras) {
    pagina.drawText(p, { x, y, size: CORPO, font: fonte, color: TINTA })
    x += fonte.widthOfTextAtSize(p, CORPO) + espaco
  }
}

type LinhaCorpo = { texto: string; justificar: boolean }

/** Linhas renderizadas de uma folha (pre-wrap): cada quebra do texto conta. */
const linhasDaFolha = (folha: string, fonte: PDFFont): LinhaCorpo[] => {
  const out: LinhaCorpo[] = []
  for (const paragrafo of folha.replace(/\s+$/, '').split('\n')) {
    const ls = quebrar(seguro(fonte, paragrafo), fonte, CORPO, LARGURA)
    ls.forEach((l, i) => out.push({ texto: l, justificar: i < ls.length - 1 }))
  }
  return out
}

type Recursos = {
  pdf: PDFDocument
  serif: PDFFont; serifB: PDFFont; sans: PDFFont; sansB: PDFFont; mono: PDFFont
  cor: RGB; logo: PDFImage | null; marca: Marca
}

async function recursos(marca: Marca): Promise<Recursos> {
  const pdf = await PDFDocument.create()
  const r: Recursos = {
    pdf,
    serif: await pdf.embedFont(StandardFonts.TimesRoman),
    serifB: await pdf.embedFont(StandardFonts.TimesRomanBold),
    sans: await pdf.embedFont(StandardFonts.Helvetica),
    sansB: await pdf.embedFont(StandardFonts.HelveticaBold),
    mono: await pdf.embedFont(StandardFonts.Courier),
    cor: corDe(marca.primary_color),
    logo: null,
    marca,
  }
  if (marca.logo_url) {
    try {
      const resp = await fetch(marca.logo_url)
      const bytes = new Uint8Array(await resp.arrayBuffer())
      const tipo = resp.headers.get('content-type') || ''
      r.logo = tipo.includes('png') || marca.logo_url.toLowerCase().endsWith('.png') ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
    } catch (e) {
      console.error('pdf-adesao: logo', e)
    }
  }
  return r
}

// Moldura, logo e título corrido: o "cabeçalho" do FolhaContrato.
const cabecalho = (r: Recursos, pagina: PDFPage, numero: number, tituloCorrido: string): number => {
  pagina.drawRectangle({ x: BORDA / 2, y: BORDA / 2, width: A4.w - BORDA, height: A4.h - BORDA, borderColor: r.cor, borderWidth: BORDA })
  let y = TOPO
  if (r.logo) {
    const escala = LOGO_ALTURA / r.logo.height
    const w = r.logo.width * escala
    pagina.drawImage(r.logo, { x: (A4.w - w) / 2, y: y - LOGO_ALTURA, width: w, height: LOGO_ALTURA })
  } else {
    const nome = seguro(r.sansB, r.marca.company_name || 'B2W ENERGIA')
    pagina.drawText(nome, { x: (A4.w - r.sansB.widthOfTextAtSize(nome, 21)) / 2, y: y - LOGO_ALTURA / 2 - 7, size: 21, font: r.sansB, color: r.cor })
  }
  y -= LOGO_ALTURA
  if (numero > 1) {
    const t = seguro(r.sansB, tituloCorrido.toUpperCase())
    y -= 4 * MM
    pagina.drawText(t, { x: (A4.w - r.sansB.widthOfTextAtSize(t, 6.8)) / 2, y: y - 6, size: 6.8, font: r.sansB, color: r.cor })
    y -= 7
  }
  y -= 4 * MM
  pagina.drawLine({ start: { x: X0, y }, end: { x: A4.w - X0, y }, thickness: 1.4, color: r.cor, opacity: 0.25 })
  return y - 8 * MM
}

const rodape = (r: Recursos, pagina: PDFPage, identificador: string, numero: number, total: number) => {
  pagina.drawLine({ start: { x: X0, y: RODAPE_Y + 9 }, end: { x: A4.w - X0, y: RODAPE_Y + 9 }, thickness: 0.6, color: rgb(0.886, 0.91, 0.941) })
  pagina.drawText('Documento gerado eletronicamente via CRM B2W Energia', { x: X0, y: RODAPE_Y, size: 6, font: r.sans, color: CINZA })
  const ref = `Ref. ${identificador}`
  pagina.drawText(ref, { x: (A4.w - r.mono.widthOfTextAtSize(ref, 6)) / 2, y: RODAPE_Y, size: 6, font: r.mono, color: CINZA })
  const pg = `Página ${numero} de ${total}`
  pagina.drawText(pg, { x: A4.w - X0 - r.sansB.widthOfTextAtSize(pg, 6), y: RODAPE_Y, size: 6, font: r.sansB, color: rgb(0.392, 0.455, 0.545) })
}

/** Termo de Adesão, sem a procuração (documento próprio desde 30/11/2026). */
export async function montarPdfAdesao(sub: AssinanteContrato, ucs: UcContrato[], marca: Marca) {
  const r = await recursos(marca)
  const { pdf, serif, serifB } = r

  const conteudo = textoTermoAdesao(sub, ucs)
  const identificador = identificadorDocumento(conteudo)
  const folhas: string[] = folhasTermoAdesao(conteudo)

  // Passo 1: quantas páginas físicas cada folha ocupa (uma folha que passa
  // do A4 continua na página seguinte, em vez de ser cortada).
  const TITULO_H1 = 'TERMO DE INGRESSO E ADESÃO À ASSOCIAÇÃO DE GERAÇÃO COMPARTILHADA'
  const tituloLinhas = quebrar(seguro(serifB, TITULO_H1), serifB, 15, LARGURA)
  const corpoPorFolha = folhas.map((f) => linhasDaFolha(f, serif))
  const yInicio1 = TOPO - LOGO_ALTURA - 4 * MM - 8 * MM
  const yInicioN = yInicio1 - 4 * MM - 7
  const cabem = (yInicio: number) => Math.floor((yInicio - BASE_CORPO) / ENTRELINHA)
  const paginas: { linhas: LinhaCorpo[]; titulo: boolean }[] = []
  corpoPorFolha.forEach((linhas, i) => {
    let resto = linhas
    let primeira = true
    while (primeira || resto.length) {
      const numero = paginas.length + 1
      const titulo = i === 0 && primeira
      const yIni = (numero === 1 ? yInicio1 : yInicioN) - (titulo ? tituloLinhas.length * 20 + 10 * MM : 0)
      const n = Math.max(1, cabem(yIni))
      paginas.push({ linhas: resto.slice(0, n), titulo })
      resto = resto.slice(n)
      primeira = false
    }
  })
  const paginasTermo = paginas.length

  // Passo 2: desenhar o termo.
  paginas.forEach((p, idx) => {
    const numero = idx + 1
    const pagina = pdf.addPage([A4.w, A4.h])
    let y = cabecalho(r, pagina, numero, TITULO_ADESAO)
    if (p.titulo) {
      for (const l of tituloLinhas) {
        pagina.drawText(l, { x: (A4.w - serifB.widthOfTextAtSize(l, 15)) / 2, y: y - 15, size: 15, font: serifB, color: AZUL_TITULO })
        y -= 20
      }
      y -= 10 * MM
    }
    for (const l of p.linhas) {
      y -= ENTRELINHA
      linhaJustificada(pagina, l.texto, y + (ENTRELINHA - CORPO) / 2, serif, l.justificar)
    }
    rodape(r, pagina, identificador, numero, paginasTermo)
  })

  return { base64: encodeBase64(await pdf.save()), paginasTermo }
}

/**
 * Parágrafo "RÓTULO: texto" justificado, com o rótulo em negrito. Devolve
 * o y depois da última linha.
 */
const paragrafoRotulado = (r: Recursos, pagina: PDFPage, y: number, rotulo: string, texto: string): number => {
  type Palavra = { t: string; f: PDFFont }
  const palavras: Palavra[] = [
    ...rotulo.split(' ').map((t) => ({ t: seguro(r.serifB, t), f: r.serifB })),
    ...texto.split(/ +/).filter(Boolean).map((t) => ({ t: seguro(r.serif, t), f: r.serif })),
  ]
  const larg = (p: Palavra) => p.f.widthOfTextAtSize(p.t, CORPO)
  const espaco = r.serif.widthOfTextAtSize(' ', CORPO)
  const linhas: Palavra[][] = []
  let atual: Palavra[] = []
  let w = 0
  for (const p of palavras) {
    const extra = (atual.length ? espaco : 0) + larg(p)
    if (atual.length && w + extra > LARGURA) {
      linhas.push(atual)
      atual = [p]
      w = larg(p)
    } else {
      atual.push(p)
      w += extra
    }
  }
  if (atual.length) linhas.push(atual)
  linhas.forEach((ls, i) => {
    y -= ENTRELINHA
    const base = y + (ENTRELINHA - CORPO) / 2
    const justificar = i < linhas.length - 1 && ls.length > 1
    const vao = justificar ? (LARGURA - ls.reduce((s, p) => s + larg(p), 0)) / (ls.length - 1) : espaco
    let x = X0
    for (const p of ls) {
      pagina.drawText(p.t, { x, y: base, size: CORPO, font: p.f, color: TINTA })
      x += larg(p) + vao
    }
  })
  return y
}

/**
 * Procuração para Liberação de Acesso, documento próprio: todas as UCs na
 * tabela, que continua nas folhas seguintes quando não cabe (mesma divisão
 * de `folhasProcuracao`, que a página pública e o CRM usam).
 */
export async function montarPdfProcuracao(sub: AssinanteContrato, ucs: UcContrato[], marca: Marca) {
  const r = await recursos(marca)
  const { pdf, serif, serifB, sansB } = r
  const identificador = identificadorDocumento(textoProcuracao(sub, ucs))
  const folhas = folhasProcuracao(ucs) as UcContrato[][]
  const total = folhas.length
  const LINHA_TAB = 9.2 * MM
  const PAD = 5 * MM
  const cols = [X0 + 6 * MM, X0 + 6 * MM + LARGURA * 0.32, X0 + 6 * MM + LARGURA * 0.64]

  folhas.forEach((lista, i) => {
    const numero = i + 1
    const pagina = pdf.addPage([A4.w, A4.h])
    let y = cabecalho(r, pagina, numero, TITULO_PROCURACAO)

    if (i === 0) {
      const titulo = seguro(serifB, TITULO_PROCURACAO.toUpperCase())
      pagina.drawText(titulo, { x: (A4.w - serifB.widthOfTextAtSize(titulo, 15)) / 2, y: y - 15, size: 15, font: serifB, color: AZUL_TITULO })
      y -= 15 + 8 * MM
      y = paragrafoRotulado(r, pagina, y, 'OUTORGANTE:', qualificacaoOutorgante(sub))
      y -= 5 * MM
      y = paragrafoRotulado(r, pagina, y, 'OUTORGADO:', QUALIFICACAO_OUTORGADO)
      y -= 5 * MM
      y = paragrafoRotulado(r, pagina, y, 'PODERES:', poderesProcuracao(ucs))
      y -= 8 * MM
    }

    // Quadro das UCs desta folha.
    const linhas = Math.max(lista.length, 1)
    const altura = PAD + 9 + 3 * MM + LINHA_TAB * (linhas + 1) + PAD
    pagina.drawRectangle({ x: X0, y: y - altura, width: LARGURA, height: altura, color: rgb(0.973, 0.98, 0.988), borderColor: rgb(0.886, 0.91, 0.941), borderWidth: 0.8 })
    let ty = y - PAD - 9
    const rotulo = `UNIDADES CONSUMIDORAS VINCULADAS${i > 0 ? ' (CONTINUAÇÃO)' : ''}:`
    pagina.drawText(seguro(sansB, rotulo), { x: cols[0], y: ty, size: 9, font: sansB, color: rgb(0.278, 0.333, 0.412) })
    ty -= 3 * MM + LINHA_TAB * 0.7
    ;['Nº Unidade (UC)', 'Concessionária', 'Localidade'].forEach((h, c) => pagina.drawText(seguro(serifB, h), { x: cols[c], y: ty, size: 10, font: serifB, color: TINTA }))
    const separador = (yy: number, grosso: boolean) => pagina.drawLine({ start: { x: cols[0], y: yy }, end: { x: X0 + LARGURA - 6 * MM, y: yy }, thickness: grosso ? 1.4 : 0.6, color: rgb(0.886, 0.91, 0.941) })
    separador(ty - LINHA_TAB * 0.3, true)
    if (!lista.length) {
      ty -= LINHA_TAB
      pagina.drawText(seguro(serif, 'Nenhuma unidade consumidora vigente vinculada.'), { x: cols[0], y: ty, size: 10, font: serif, color: CINZA })
    }
    for (const u of lista) {
      ty -= LINHA_TAB
      pagina.drawText(seguro(serifB, String(u.numero_uc ?? '')), { x: cols[0], y: ty, size: 10, font: serifB, color: TINTA })
      pagina.drawText(seguro(serif, u.concessionaria || ''), { x: cols[1], y: ty, size: 10, font: serif, color: TINTA })
      pagina.drawText(seguro(serif, localidadeUc(u)), { x: cols[2], y: ty, size: 10, font: serif, color: TINTA })
      separador(ty - LINHA_TAB * 0.3, false)
    }
    y -= altura

    if (numero === total) {
      const aviso = seguro(r.sans, AVISO_AUTENTIQUE)
      pagina.drawText(aviso, { x: (A4.w - r.sans.widthOfTextAtSize(aviso, 7.5)) / 2, y: y - 8 * MM - 7.5, size: 7.5, font: r.sans, color: CINZA })
    }
    rodape(r, pagina, identificador, numero, total)
  })

  return { base64: encodeBase64(await pdf.save()), paginas: total }
}
