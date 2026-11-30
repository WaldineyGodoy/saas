// Carimbo "NÃO PAGUE ESSA CONTA - SIMPLES CONFERÊNCIA" na conta de energia
// que vai junto da fatura do assinante.
//
// A conta entra no PDF só para conferência: quem paga a concessionária é a
// B2W. O carimbo existia apenas no upload manual (InvoiceFormModal), e as
// contas baixadas pelo robô chegavam ao cliente limpas, com código de barras
// e Pix utilizáveis.
//
// A posição sai de duas âncoras de texto da própria conta, e não de
// coordenadas fixas:
//   - a linha digitável (47 ou 48 dígitos): o código de barras fica logo abaixo,
//     e a caixa cobre os dois;
//   - "PAGUE COM PIX": o QR Code fica logo abaixo.
// Medido no layout Neoenergia/Cosern (A4): barras de 13 a 56 pt abaixo da base
// da linha digitável, centradas nela; QR de 82 pt a 5 pt abaixo do rótulo.
//
// Sem pdf-lib importado aqui: quem chama passa `rgb`, para o mesmo módulo
// rodar na Edge Function (Deno) e no teste local (Node).

const GAP_SEGMENTO = 20; // pt entre itens da mesma linha que separa blocos
const TEXTO_1 = 'NÃO PAGUE ESSA CONTA';
const TEXTO_2 = 'SIMPLES CONFERÊNCIA';

/** Agrupa itens de texto do pdf.js em segmentos (mesma linha, x contíguo). */
function segmentos(items) {
    const linhas = new Map();
    for (const it of items) {
        if (!it || typeof it.str !== 'string' || !it.str.trim()) continue;
        const x = it.transform[4];
        const y = it.transform[5];
        const chave = Math.round(y);
        if (!linhas.has(chave)) linhas.set(chave, []);
        linhas.get(chave).push({ str: it.str, x, y, w: it.width || 0, h: it.height || Math.abs(it.transform[3]) || 8 });
    }
    const out = [];
    for (const itens of linhas.values()) {
        itens.sort((a, b) => a.x - b.x);
        let atual = null;
        for (const it of itens) {
            if (atual && it.x - atual.x1 <= GAP_SEGMENTO) {
                atual.str += ' ' + it.str;
                atual.x1 = Math.max(atual.x1, it.x + it.w);
                atual.h = Math.max(atual.h, it.h);
            } else {
                atual = { str: it.str, x0: it.x, x1: it.x + it.w, y: it.y, h: it.h };
                out.push(atual);
            }
        }
    }
    return out;
}

/**
 * Áreas a cobrir, em coordenadas do PDF (origem embaixo à esquerda).
 * Devolve { barras, qr } — cada um { x, y, w, h } ou null.
 */
export function localizarAreas(items, pageWidth) {
    const segs = segmentos(items);

    let barras = null;
    // 48 dígitos = arrecadação (concessionária), 47 = boleto bancário. A chave
    // de acesso da nota fiscal tem 44 e fica no alto da conta — não serve.
    // Se houver mais de uma, a ficha de pagamento é a mais baixa da página.
    const linha = segs
        .filter(s => /^[\d\s.\-]+$/.test(s.str) && [47, 48].includes(s.str.replace(/\D/g, '').length))
        .sort((a, b) => a.y - b.y)[0];
    if (linha) {
        const cx = (linha.x0 + linha.x1) / 2;
        const w = Math.max(320, (linha.x1 - linha.x0) * 1.45);
        const x = Math.max(4, cx - w / 2);
        // Cobre também a linha digitável: digitada no banco, ela paga a conta
        // tanto quanto o código de barras. Topo = altura do texto + 3 pt.
        const topo = linha.y + linha.h + 3;
        const base = linha.y - 62;
        barras = { x, y: base, w: Math.min(w, pageWidth - 4 - x), h: topo - base };
    }

    let qr = null;
    const pix = segs.find(s => /PAGUE\s+COM\s+PIX/i.test(s.str));
    if (pix) {
        const cx = (pix.x0 + pix.x1) / 2;
        const lado = 86;
        qr = { x: cx - lado / 2, y: pix.y - 5 - lado, w: lado, h: lado };
    }

    return { barras, qr };
}

function tamanhoQueCabe(font, texto, larguraMax, max) {
    const w1 = font.widthOfTextAtSize(texto, 1);
    return Math.min(max, larguraMax / w1);
}

/** Desenha o carimbo e o 🚫. Sem âncora, carimba uma faixa no rodapé. */
export function desenharCarimbo(page, areas, font, rgb) {
    const vermelho = rgb(0.8, 0, 0);
    const { width: pw } = page.getSize();

    const caixa = areas.barras || { x: 30, y: 24, w: pw - 60, h: 46 };

    // Fundo opaco: nem as barras nem os números da linha digitável podem
    // continuar legíveis — a 94% os números ainda apareciam como marca-d'água.
    page.drawRectangle({
        x: caixa.x, y: caixa.y, width: caixa.w, height: caixa.h,
        color: rgb(1, 0.93, 0.93), opacity: 1,
        borderColor: vermelho, borderWidth: 1.5,
    });

    const s1 = tamanhoQueCabe(font, TEXTO_1, caixa.w - 20, 18);
    const s2 = tamanhoQueCabe(font, TEXTO_2, caixa.w - 20, 12);
    const bloco = s1 + 4 + s2;
    const base1 = caixa.y + (caixa.h + bloco) / 2 - s1 * 0.8;
    const base2 = base1 - 4 - s2;
    page.drawText(TEXTO_1, {
        x: caixa.x + (caixa.w - font.widthOfTextAtSize(TEXTO_1, s1)) / 2,
        y: base1, size: s1, font, color: vermelho,
    });
    page.drawText(TEXTO_2, {
        x: caixa.x + (caixa.w - font.widthOfTextAtSize(TEXTO_2, s2)) / 2,
        y: base2, size: s2, font, color: vermelho,
    });

    if (areas.qr) {
        const q = areas.qr;
        page.drawRectangle({ x: q.x, y: q.y, width: q.w, height: q.h, color: rgb(1, 1, 1), opacity: 0.85 });
        const cx = q.x + q.w / 2;
        const cy = q.y + q.h / 2;
        const traco = q.w * 0.09;
        const r = q.w / 2 - traco / 2 - 2;
        page.drawCircle({ x: cx, y: cy, size: r, borderColor: vermelho, borderWidth: traco });
        const k = r * Math.SQRT1_2;
        // 🚫: a barra desce do alto à esquerda para baixo à direita.
        page.drawLine({ start: { x: cx - k, y: cy + k }, end: { x: cx + k, y: cy - k }, thickness: traco, color: vermelho });
    }
}
