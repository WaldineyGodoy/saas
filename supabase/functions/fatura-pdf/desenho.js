/**
 * A fatura que o assinante recebe. Fonte única: o robô de envio e todos os
 * botões do CRM passam por aqui (até 29/12/2026 cada tela desenhava a sua).
 *
 * Identidade: Sistema de Design B2W Energia v1.0 (laranja #EE4A22, preto
 * #0D0D0D, verde de economia, Manrope + Inter). As cores ficam aqui, e não em
 * branding_settings, porque aquela tabela ainda guarda a paleta antiga.
 *
 * Os números NÃO são recalculados: vêm decompostos da fn_demonstrativo_fatura,
 * que lê as mesmas colunas de onde saiu o valor do boleto.
 *
 * Sem import de pdf-lib: quem chama passa a biblioteca, para o mesmo módulo
 * rodar na Edge Function (Deno) e localmente (Node).
 */
import * as marca from './marca.js';
import { formatarLinha, larguras, linhaParaCodigo } from './boleto.js';

const PORTAL = 'https://apps.b2wenergia.com.br';
const CANAIS = [
    ['WhatsApp', '31 99536-7744', 'https://wa.me/5531995367744'],
    ['Instagram', '@b2wenergia', 'https://www.instagram.com/b2wenergia'],
    ['Site', 'b2wenergia.com.br', 'https://b2wenergia.com.br'],
];

const A4 = [595.28, 841.89];
const X0 = 37;
const X1 = A4[0] - X0;
const LARGURA = X1 - X0;
const TOPO = A4[1] - 34;
const BASE = 34;
const RODAPE = 58;
const RECUO = 14;

// ------------------------------------------------------------------ formato
// O espaço de toLocaleString é o U+00A0; trocado para copiar limpo do PDF.
export const moeda = (v) => Number(v || 0)
    .toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

export const dataBR = (iso) => {
    if (!iso) return '—';
    const [a, m, d] = String(iso).slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
};

const kwh = (v) => `${Math.round(Number(v) || 0).toLocaleString('pt-BR')} kWh`;

// A concessionaria devolve o titular mascarado ("U***", "THIJS ***") e o robo
// grava como veio. Mostrar isso ao lado da UC nao informa nada e parece defeito.
const nomeTitular = (nome) => (nome && !String(nome).includes('*') ? nome : '');

const enderecoDaUC = (addr) => {
    if (!addr || typeof addr !== 'object') return '';
    const partes = [];
    if (addr.rua) partes.push(addr.numero ? `${addr.rua}, ${addr.numero}` : addr.rua);
    if (addr.bairro) partes.push(addr.bairro);
    if (addr.cidade) partes.push(addr.uf ? `${addr.cidade}/${addr.uf}` : addr.cidade);
    return partes.join(' — ');
};

/** Linhas da tabela de uma UC: [rótulo, quantidade, valor, é desconto]. */
export function linhasDaUC(d) {
    return [
        ['Energia compensada', kwh(d.compensado_kwh), moeda(d.compensada_bruta)],
        Number(d.desconto) > 0
            && [`Desconto B2W (${d.percentual_desconto}%)`, '—', `− ${moeda(d.desconto)}`, true],
        Number(d.compensado_proprio_kwh) > 0
            && ['Geração própria no imóvel', kwh(d.compensado_proprio_kwh), 'não cobrada'],
        Number(d.tarifa_minima) > 0
            && ['Tarifa mínima / excedentes',
                Number(d.nao_compensado_kwh) > 0 ? kwh(d.nao_compensado_kwh) : '—', moeda(d.tarifa_minima)],
        Number(d.iluminacao_publica) > 0 && ['Iluminação pública', '—', moeda(d.iluminacao_publica)],
        Number(d.outros_lancamentos) > 0 && ['Outros lançamentos', '—', moeda(d.outros_lancamentos)],
        // Parcela nao repassada fica com a B2W e nao aparece ao assinante.
        Number(d.parcelamento) > 0 && d.parcelamento_repassado !== false
            && ['Parcelamento', '—', moeda(d.parcelamento)],
    ].filter(Boolean);
}

/**
 * O que dizer no lugar dos códigos de pagamento, ou null quando há o que pagar.
 *   'debito' — a cobrança já virou débito agendado; não existe mais boleto
 *   'link'   — era débito, mas não vai acontecer; paga pelo link
 *   'pago'   — já foi paga
 *   'anexo'  — a Asaas não devolveu os códigos; o boleto dela vai junto
 */
export function avisoDaFatura({ modo, vencimento, total, link }) {
    return {
        debito: {
            titulo: `Débito automático em ${dataBR(vencimento)}`,
            texto: `A gente debita ${moeda(total)} na conta em que você autorizou o Pix Automático. `
                + 'Não há boleto para pagar: é só deixar saldo na conta nesse dia.',
        },
        link: {
            titulo: 'O débito automático não vai acontecer neste mês',
            texto: `Pague ${moeda(total)} até ${dataBR(vencimento)} por este link:`,
            link,
        },
        pago: { titulo: 'Fatura paga', texto: 'O pagamento já foi recebido. Não há nada a pagar.' },
        anexo: { titulo: 'Boleto na próxima página', texto: `Pague ${moeda(total)} até ${dataBR(vencimento)}.` },
    }[modo] || null;
}

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/**
 * dados: { demonstrativos, assinante, referencia, vencimento, total, modo, link,
 *          pagamento: { linha, pix, qrPng, nossoNumero, beneficiario, boletoUrl } }
 * Devolve os bytes do PDF.
 */
export async function desenharFatura({ PDFDocument, PDFString, rgb, fontkit }, dados) {
    const { demonstrativos, assinante, referencia, vencimento, total, modo, link, pagamento } = dados;
    const cor = (h) => rgb(...[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
    const PRETO = cor('#0D0D0D');
    const TEXTO = cor('#47433C');
    const SUAVE = cor('#6E6A62');
    const BORDA = cor('#D1CFCB');
    const MARCA = cor('#A62D10');
    const VERDE = cor('#047857');
    const BRANCO = rgb(1, 1, 1);

    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    pdf.setTitle(`Fatura ${referencia} - ${assinante}`);
    pdf.setAuthor('B2W Energia');
    pdf.setLanguage('pt-BR');
    const [R, S, M, X] = await Promise.all(
        [marca.interRegular, marca.interSemi, marca.manropeBold, marca.manropeExtra]
            .map((f) => pdf.embedFont(bytes(f), { subset: true })),
    );
    const logo = await pdf.embedPng(bytes(marca.logo));

    let pg;
    let y; // sempre a borda de cima do que vem a seguir

    // ------------------------------------------------------------ ferramentas
    const largura = (s, fonte, t) => fonte.widthOfTextAtSize(s, t);
    const cortar = (s, fonte, t, max) => {
        if (largura(s, fonte, t) <= max) return s;
        let c = s;
        while (c && largura(`${c}…`, fonte, t) > max) c = c.slice(0, -1);
        return `${c.trimEnd()}…`;
    };
    /** `base` é a linha de base. Devolve a largura desenhada. */
    const txt = (s, x, base, { fonte = R, t = 8.25, c = PRETO, dir = false, max } = {}) => {
        const str = max ? cortar(String(s ?? ''), fonte, t, max) : String(s ?? '');
        const w = largura(str, fonte, t);
        pg.drawText(str, { x: dir ? x - w : x, y: base, size: t, font: fonte, color: c });
        return w;
    };
    const quebrar = (s, fonte, t, max) => {
        const linhas = [''];
        for (const p of s.split(' ')) {
            const tenta = linhas.at(-1) ? `${linhas.at(-1)} ${p}` : p;
            if (largura(tenta, fonte, t) <= max || !linhas.at(-1)) linhas[linhas.length - 1] = tenta;
            else linhas.push(p);
        }
        return linhas;
    };
    const fio = (x, base, w, c = BORDA) =>
        pg.drawLine({ start: { x, y: base }, end: { x: x + w, y: base }, thickness: 0.75, color: c });
    const linkar = (url, x, base, w, h) => {
        pg.node.addAnnot(pdf.context.register(pdf.context.obj({
            Type: 'Annot', Subtype: 'Link', Rect: [x, base - 2, x + w, base + h], Border: [0, 0, 0],
            A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
        })));
    };
    const txtLink = (s, url, x, base, opc = {}) => {
        const w = txt(s, x, base, { fonte: S, c: MARCA, ...opc });
        linkar(url, opc.dir ? x - w : x, base, w, opc.t || 8.25);
        return w;
    };
    /** Retângulo de cantos redondos com o topo em `topo`. */
    const caixa = (x, topo, w, h, { fundo, borda, r = 9, cantos = [1, 1, 1, 1] } = {}) => {
        const [a, b, c, d] = cantos.map((v) => v * r);
        pg.drawSvgPath(
            `M${a} 0H${w - b}Q${w} 0 ${w} ${b}V${h - c}Q${w} ${h} ${w - c} ${h}H${d}Q0 ${h} 0 ${h - d}V${a}Q0 0 ${a} 0Z`,
            { x, y: topo, color: fundo, borderColor: borda, borderWidth: borda ? 0.75 : undefined },
        );
    };

    const novaPagina = () => {
        pg = pdf.addPage(A4);
        y = TOPO;
        if (pdf.getPageCount() > 1) {
            txt(assinante, X0, y - 9, { fonte: M, t: 9, max: LARGURA - 120 });
            txt(`Fatura ${referencia}`, X1, y - 9, { c: TEXTO, dir: true });
            y -= 22;
        }
    };
    const garantir = (h) => { if (y - h < BASE) novaPagina(); };

    // --------------------------------------------------------------- cabeçalho
    novaPagina();
    const altLogo = (126 * logo.height) / logo.width;
    pg.drawImage(logo, { x: X0, y: y - altLogo, width: 126, height: altLogo });
    txt('Fatura', X1, y - 14, { c: TEXTO, dir: true });
    txt(referencia, X1, y - 29, { fonte: M, t: 13, dir: true });
    y -= altLogo + 14;

    txt(assinante, X0, y - 13, { fonte: M, t: 14, max: LARGURA });
    txt(demonstrativos.length > 1
        ? `Fatura consolidada de ${demonstrativos.length} unidades consumidoras (UCs)`
        : `Unidade consumidora (UC) ${demonstrativos[0].numero_uc}`, X0, y - 26, { c: TEXTO });
    y -= 36;

    // ------------------------------------------------------------------ resumo
    const economia = demonstrativos.reduce((s, d) => s + Number(d.desconto || 0), 0);
    const c2 = X0 + LARGURA * 0.43;
    const c3 = X0 + LARGURA * 0.714;
    const AR = 54;
    caixa(X0, y, LARGURA, AR, { fundo: PRETO });
    caixa(c3, y, X1 - c3, AR, { fundo: cor('#065F46'), cantos: [0, 1, 1, 0] });
    const claro = { c: cor('#D1CFCB') };
    const [rotTotal, rotData] = {
        debito: ['Total a debitar', 'Débito em'], pago: ['Total', 'Vencimento'],
    }[modo] || ['Total a pagar', 'Vencimento'];
    txt(rotTotal, X0 + RECUO, y - 17, claro);
    txt(moeda(total), X0 + RECUO, y - 40, { fonte: X, t: 20, c: BRANCO });
    txt(rotData, c2, y - 17, claro);
    txt(dataBR(vencimento), c2, y - 38, { fonte: M, t: 13, c: BRANCO });
    txt('Você economizou', X1 - RECUO, y - 17, { c: cor('#D1FAE5'), dir: true });
    txt(moeda(economia), X1 - RECUO, y - 38, { fonte: M, t: 13, c: BRANCO, dir: true });
    y -= AR + 9;

    // --------------------------------------------------------------------- UCs
    const xQtd = X0 + LARGURA * 0.745;
    for (const d of demonstrativos) {
        const linhas = linhasDaUC(d);
        const h = 53 + linhas.length * 16.5 + 17;
        garantir(h);
        caixa(X0, y, LARGURA, h, { borda: BORDA });
        const xi = X0 + RECUO;
        const xf = X1 - RECUO;
        txt(`UC ${d.numero_uc}`, xi, y - 18, { fonte: M, t: 10 });
        txt(moeda(d.total), xf, y - 19, { fonte: M, t: 11.5, dir: true });
        txt([nomeTitular(d.titular_conta), enderecoDaUC(d.uc_address)].filter(Boolean).join(' · '),
            xi, y - 29, { t: 7.5, c: TEXTO, max: LARGURA - 2 * RECUO - 80 });
        const cab = { fonte: S, t: 7.5, c: SUAVE };
        txt('Descrição', xi, y - 45, cab);
        txt('Quantidade', xQtd, y - 45, { ...cab, dir: true });
        txt('Valor', xf, y - 45, { ...cab, dir: true });
        fio(xi, y - 50, xf - xi);
        let yl = y - 50;
        for (const [rotulo, qtd, valor, desconto] of linhas) {
            const e = desconto ? { fonte: S, c: VERDE } : {};
            txt(rotulo, xi, yl - 11.5, e);
            txt(qtd, xQtd, yl - 11.5, { c: TEXTO, ...e, dir: true });
            txt(valor, xf, yl - 11.5, { ...e, dir: true });
            yl -= 16.5;
            fio(xi, yl, xf - xi, cor('#E8E7E5'));
        }
        txt(`Leitura de ${dataBR(d.data_leitura_anterior)} a ${dataBR(d.data_leitura)}`
            + ` · consumo total ${kwh(d.consumo_kwh)}`, xi, yl - 12, { t: 7.5, c: SUAVE });
        y -= h + 7;
    }

    // --------------------------------------------------------------- pagamento
    // Depois das UCs e colado ao rodapé, sempre na mesma folha que ele.
    const encaixar = (h) => {
        garantir(h + RODAPE + 9);
        y = BASE + RODAPE + 9 + h;
    };
    const aviso = avisoDaFatura({ modo, vencimento, total, link });
    if (aviso) {
        const linhas = quebrar(aviso.texto, R, 9.5, LARGURA - 2 * RECUO);
        const h = 34 + linhas.length * 13 + (aviso.link ? 13 : 0);
        encaixar(h);
        caixa(X0, y, LARGURA, h, { fundo: cor('#FEF2EE'), borda: cor('#FBBCA3') });
        txt(aviso.titulo, X0 + RECUO, y - 20, { fonte: M, t: 12.5, c: MARCA });
        linhas.forEach((l, i) => txt(l, X0 + RECUO, y - 35 - i * 13, { t: 9.5 }));
        if (aviso.link) txtLink(aviso.link, aviso.link, X0 + RECUO, y - 35 - linhas.length * 13, { t: 9.5 });
    } else {
        const codigo = linhaParaCodigo(pagamento.linha);
        if (!codigo) throw new Error('Linha digitável do boleto inválida.');
        const temPix = Boolean(pagamento.pix && pagamento.qrPng);
        const QR = 112;
        const xb = temPix ? X0 + RECUO + QR + 18 : X0 + RECUO;
        const wb = X1 - RECUO - xb;
        const h = temPix ? 186 : 122;
        encaixar(h);
        caixa(X0, y, LARGURA, h, { borda: cor('#EE4A22') });
        txt(temPix ? 'Pague com Pix ou boleto' : 'Pague o boleto', X0 + RECUO, y - 20, { fonte: M, t: 11.5 });
        if (pagamento.boletoUrl) {
            txtLink('Abrir o boleto completo', pagamento.boletoUrl, X1 - RECUO, y - 20, { dir: true, t: 7.5 });
        }
        let yb = y - 32;
        if (temPix) {
            const img = await pdf.embedPng(pagamento.qrPng);
            // O PNG já traz a margem branca do QR.
            pg.drawImage(img, { x: X0 + RECUO - 4, y: yb - QR, width: QR, height: QR });
            txt('Aponte a câmera do', X0 + RECUO, yb - QR - 9, { t: 7.5, c: SUAVE });
            txt('aplicativo do seu banco', X0 + RECUO, yb - QR - 18, { t: 7.5, c: SUAVE });

            txt('Pix copia e cola', xb, yb - 8, { fonte: S, t: 8.25 });
            // Sem espaço nem hífen na quebra: copiado do PDF, o código continua válido.
            const linhas = [''];
            for (const ch of pagamento.pix) {
                if (largura(linhas.at(-1) + ch, R, 7.5) > wb) linhas.push('');
                linhas[linhas.length - 1] += ch;
            }
            linhas.forEach((l, i) => txt(l, xb, yb - 19 - i * 9.5, { t: 7.5, c: TEXTO }));
            yb -= 22 + linhas.length * 9.5;
            fio(xb, yb, wb, cor('#E8E7E5'));
            yb -= 5;
        }
        txt('Boleto: linha digitável', xb, yb - 8, { fonte: S, t: 8.25 });
        txt(formatarLinha(pagamento.linha), xb, yb - 22, { fonte: S, t: 10.5 });
        // 103 x 13 mm, a medida do padrão bancário.
        const mods = larguras(codigo);
        const m = 292 / mods.reduce((a, b) => a + b, 0);
        let bx = xb;
        mods.forEach((w, i) => {
            if (i % 2 === 0) pg.drawRectangle({ x: bx, y: yb - 67, width: w * m, height: 37, color: rgb(0, 0, 0) });
            bx += w * m;
        });
        txt([`Beneficiário: ${pagamento.beneficiario}`, pagamento.nossoNumero && `Nosso número ${pagamento.nossoNumero}`]
            .filter(Boolean).join(' · '), temPix ? xb : X0 + RECUO, yb - 79, { t: 6.75, c: SUAVE, max: wb });
    }

    // ------------------------------------------------------------------ rodapé
    let yr = BASE + RODAPE - 12;
    const w = txt('Acompanhe sua economia em ', X0, yr, { t: 7.5, c: TEXTO });
    txtLink(PORTAL.replace('https://', ''), PORTAL, X0 + w, yr, { t: 7.5 });
    if (demonstrativos.some((d) => d.concessionaria_pdf_url)) {
        txt('Conta da concessionária nas próximas páginas, só para conferência', X1, yr, { t: 7.5, c: TEXTO, dir: true });
    }
    fio(X0, yr - 8, LARGURA);
    yr -= 22;
    txt('Fale com a gente e', X0, yr, { fonte: M, t: 9 });
    txt('siga nas redes sociais', X0, yr - 12, { fonte: M, t: 9 });
    CANAIS.forEach(([nome, texto, url], i) => {
        const x = X0 + LARGURA * (0.334 + i * 0.222);
        txt(nome, x, yr, { t: 7.5, c: SUAVE });
        txtLink(texto, url, x, yr - 11);
    });

    return pdf.save();
}
