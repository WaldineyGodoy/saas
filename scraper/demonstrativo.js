/**
 * O texto do WhatsApp e o e-mail de quem está no débito automático.
 * O PDF da fatura é desenhado na Edge Function fatura-pdf (desenho.js).
 */
const PORTAL = 'https://apps.b2wenergia.com.br';
const CANAIS = [
    ['WhatsApp', '31 99536-7744', 'https://wa.me/5531995367744'],
    ['Instagram', '@b2wenergia', 'https://www.instagram.com/b2wenergia'],
    ['Site', 'b2wenergia.com.br', 'https://b2wenergia.com.br'],
];

// ------------------------------------------------------------------ formato
const moeda = (v) =>
    Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const dataBR = (iso) => {
    if (!iso) return '—';
    const [a, m, d] = String(iso).slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
};

// Texto vindo do banco entra no HTML do e-mail. Nome de titular com "&"
// ou "<" quebraria a página — e um nome que alguém digitou é entrada, não
// marcação.
const escapar = (s) =>
    String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

// --------------------------------------------------------- débito automático
/**
 * O que dizer sobre o pagamento.
 *   'debito' — a cobrança já virou débito agendado; não existe mais boleto
 *   'link'   — era débito, mas não vai acontecer; paga pelo link
 *   outro    — boleto, como sempre
 */
function avisoPagamento({ modo, vencimento, valor, link }) {
    if (modo === 'debito') {
        return {
            titulo: `Débito automático em ${dataBR(vencimento)}`,
            texto: `A gente debita ${moeda(valor)} na conta em que você autorizou o Pix Automático. `
                + 'Não há boleto para pagar: é só deixar saldo na conta nesse dia.',
        };
    }
    if (modo === 'link') {
        return {
            titulo: 'O débito automático não vai acontecer neste mês',
            texto: `Pague ${moeda(valor)} até ${dataBR(vencimento)} por este link:`,
            link,
        };
    }
    return null;
}

// ---------------------------------------------------------------- mensagens
function textoWhatsapp({ empresa, assinante, vencimento, valor, consolidado, qtdUCs, modo, link }) {
    const ucs = consolidado ? ` referente a ${qtdUCs} unidades consumidoras` : '';
    const abertura = `Sua fatura da *${empresa}* chegou! ⚡

Olá, *${assinante}*.
`;
    const fecho = `Veja quanto você economizou este mês em ${PORTAL}

*${empresa}* ☀️`;

    if (modo === 'debito') {
        return `${abertura}
Sua fatura${ucs} é de *${moeda(valor)}* e está no *débito automático*: a gente debita no dia *${dataBR(vencimento)}*, na conta em que você autorizou o Pix Automático.

Não há boleto para pagar. É só deixar saldo na conta nesse dia.

Em anexo vai o PDF com o demonstrativo e a conta da concessionária. 📄

${fecho}`;
    }
    if (modo === 'link') {
        return `${abertura}
O débito automático desta fatura${ucs} não vai acontecer. Pague *${moeda(valor)}* até *${dataBR(vencimento)}* por este link:
${link}

Em anexo vai o PDF com o demonstrativo e a conta da concessionária. 📄

${fecho}`;
    }
    return `${abertura}
Sua fatura${ucs} vence em *${dataBR(vencimento)}*, no valor de *${moeda(valor)}*.

Em anexo vai o PDF com o demonstrativo, os códigos para pagar por Pix ou boleto e a conta da concessionária. 📄

${fecho}`;
}

/**
 * E-mail de quem não recebe boleto. O modelo padrão da send-email fala em
 * boleto e segunda via, então este caso leva o próprio HTML.
 */
function emailSemBoleto({ assinante, vencimento, valor, modo, link, logoUrl }) {
    const aviso = avisoPagamento({ modo, vencimento, valor, link });
    const f = 'font-family:Inter,Segoe UI,Arial,sans-serif;';
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#F5F5F4;${f}color:#0D0D0D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px">
<tr><td style="padding:32px 32px 0">${logoUrl
        ? `<img src="${escapar(logoUrl)}" alt="B2W Energia" width="72" style="display:block">` : '<b>B2W Energia</b>'}</td></tr>
<tr><td style="padding:24px 32px 0;font-size:16px;line-height:1.55">
<h1 style="margin:0 0 8px;font-size:24px;line-height:1.25">Sua fatura chegou</h1>
<p style="margin:0">Olá, ${escapar(assinante)}. O valor deste mês é <b>${moeda(valor)}</b>.</p></td></tr>
<tr><td style="padding:20px 32px 0"><div style="background:#FEF2EE;border:1px solid #FBBCA3;border-radius:12px;padding:16px 20px;font-size:15px;line-height:1.5">
<b style="color:#A62D10">${escapar(aviso.titulo)}</b><br>${escapar(aviso.texto)}${
    aviso.link ? ` <a href="${escapar(aviso.link)}" style="color:#A62D10">${escapar(aviso.link)}</a>` : ''}</div></td></tr>
<tr><td style="padding:20px 32px 32px;font-size:15px;line-height:1.55;color:#47433C">
O demonstrativo e a conta da concessionária estão no PDF em anexo. Acompanhe sua economia em
<a href="${PORTAL}" style="color:#A62D10">${PORTAL.replace('https://', '')}</a>.</td></tr>
<tr><td style="padding:20px 32px 28px;border-top:1px solid #E8E7E5;font-size:14px;line-height:1.7;color:#47433C">
<b style="color:#0D0D0D">Fale com a gente e siga nas redes sociais</b><br>
${CANAIS.map(([nome, texto, url]) => `${nome}: <a href="${url}" style="color:#A62D10">${texto}</a>`).join('<br>')}</td></tr>
</table></td></tr></table></body></html>`;
}

module.exports = { textoWhatsapp, emailSemBoleto, moeda, dataBR, PORTAL };
