/**
 * O que o assinante lê: a página do demonstrativo (vira PDF), o texto do
 * WhatsApp e o e-mail de quem está no débito automático.
 *
 * Identidade: Sistema de Design B2W Energia v1.0 (laranja #EE4A22, preto
 * #0D0D0D, verde de economia, Manrope + Inter). As cores ficam aqui, e não em
 * branding_settings, porque aquela tabela ainda guarda a paleta antiga.
 * Logo e fontes vão embutidos: o PDF não pode depender de rede para sair certo.
 */
const fs = require('fs');
const path = require('path');

const PORTAL = 'https://apps.b2wenergia.com.br';
const CANAIS = [
    ['WhatsApp', '31 99536-7744', 'https://wa.me/5531995367744'],
    ['Instagram', '@b2wenergia', 'https://www.instagram.com/b2wenergia'],
    ['Site', 'b2wenergia.com.br', 'https://b2wenergia.com.br'],
];

const embutir = (arquivo, tipo) =>
    `data:${tipo};base64,${fs.readFileSync(path.join(__dirname, 'marca', arquivo)).toString('base64')}`;

// ------------------------------------------------------------------ formato
const moeda = (v) =>
    Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const dataBR = (iso) => {
    if (!iso) return '—';
    const [a, m, d] = String(iso).slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
};

const kwh = (v) => `${Math.round(Number(v) || 0).toLocaleString('pt-BR')} kWh`;

// Texto vindo do banco entra no HTML do demonstrativo. Nome de titular com "&"
// ou "<" quebraria a página — e um nome que alguém digitou é entrada, não
// marcação.
const escapar = (s) =>
    String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

// A concessionaria devolve o titular mascarado ("U***", "THIJS ***") e o robo
// grava como veio. Mostrar isso ao lado da UC nao informa nada e parece defeito
// de renderizacao -- o nome do assinante ja esta no cabecalho.
const nomeTitular = (nome) => (nome && !String(nome).includes('*') ? nome : '');

const enderecoDaUC = (addr) => {
    if (!addr || typeof addr !== 'object') return '';
    const partes = [];
    if (addr.rua) partes.push(addr.numero ? `${addr.rua}, ${addr.numero}` : addr.rua);
    if (addr.bairro) partes.push(addr.bairro);
    if (addr.cidade) partes.push(addr.uf ? `${addr.cidade}/${addr.uf}` : addr.cidade);
    return partes.join(' — ');
};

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

// ------------------------------------------------------------ o demonstrativo
/**
 * A página que o assinante lê antes do boleto.
 *
 * Os números NÃO são recalculados aqui. Vêm decompostos da
 * `fn_demonstrativo_fatura`, que lê as mesmas colunas gravadas de onde saiu o
 * valor do boleto — é a única forma de o demonstrativo não ter como discordar
 * da cobrança. A versão da tela (`renderHiddenInvoiceDetail`) faz o contrário:
 * refaz a conta a partir de `consumo_kwh × tarifa`, e por isso mostra zero
 * quando a tarifa da UC está zerada, com o boleto cobrando o valor certo.
 */
function montarHtml({ demonstrativos, assinante, referencia, vencimento, total, branding = {}, modo, link, espaco = 0 }) {
    const consolidado = demonstrativos.length > 1;
    const economiaTotal = demonstrativos.reduce((s, d) => s + Number(d.desconto || 0), 0);
    const aviso = avisoPagamento({ modo, vencimento, valor: total, link });

    const bloco = (d) => {
        const linhas = [
            ['Energia compensada', kwh(d.compensado_kwh), moeda(d.compensada_bruta)],
            Number(d.desconto) > 0
                ? [`Desconto B2W (${d.percentual_desconto}%)`, '—', `− ${moeda(d.desconto)}`, 'desconto']
                : null,
            Number(d.compensado_proprio_kwh) > 0
                ? ['Geração própria no imóvel', kwh(d.compensado_proprio_kwh), 'não cobrada']
                : null,
            Number(d.tarifa_minima) > 0
                ? ['Tarifa mínima / excedentes',
                   Number(d.nao_compensado_kwh) > 0 ? kwh(d.nao_compensado_kwh) : '—',
                   moeda(d.tarifa_minima)]
                : null,
            Number(d.iluminacao_publica) > 0
                ? ['Iluminação pública', '—', moeda(d.iluminacao_publica)] : null,
            Number(d.outros_lancamentos) > 0
                ? ['Outros lançamentos', '—', moeda(d.outros_lancamentos)] : null,
            // Parcela nao repassada fica com a B2W e nao aparece ao assinante.
            Number(d.parcelamento) > 0 && d.parcelamento_repassado !== false
                ? ['Parcelamento', '—', moeda(d.parcelamento)] : null,
        ].filter(Boolean);

        const endereco = enderecoDaUC(d.uc_address);
        return `
        <section class="uc">
            <header>
                <div>
                    <h2>UC ${escapar(d.numero_uc)}</h2>
                    <p>${[nomeTitular(d.titular_conta), endereco].filter(Boolean).map(escapar).join(' · ')}</p>
                </div>
                <strong>${moeda(d.total)}</strong>
            </header>
            <table>
                <thead><tr><th>Descrição</th><th class="r">Quantidade</th><th class="r">Valor</th></tr></thead>
                <tbody>
                    ${linhas.map(([rot, qtd, val, classe]) => `
                    <tr${classe ? ` class="${classe}"` : ''}>
                        <td>${rot}</td>
                        <td class="r">${qtd}</td>
                        <td class="r">${val}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
            <p class="leitura">Leitura de ${dataBR(d.data_leitura_anterior)} a ${dataBR(d.data_leitura)}
               · consumo total ${kwh(d.consumo_kwh)}</p>
        </section>`;
    };

    return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Fatura ${escapar(referencia)}</title><style>
    @font-face { font-family:Manrope; font-weight:700; src:url(${embutir('Manrope_700Bold.woff', 'font/woff')}); }
    @font-face { font-family:Manrope; font-weight:800; src:url(${embutir('Manrope_800ExtraBold.woff', 'font/woff')}); }
    @font-face { font-family:Inter; font-weight:400; src:url(${embutir('Inter_400Regular.woff', 'font/woff')}); }
    @font-face { font-family:Inter; font-weight:600; src:url(${embutir('Inter_600SemiBold.woff', 'font/woff')}); }
    @page { size:A4; margin:14mm 13mm; }
    * { box-sizing:border-box; margin:0; }
    body { font:400 11px/1.45 Inter, Arial, sans-serif; color:#0D0D0D; background:#fff;
           font-variant-numeric:tabular-nums; }
    h1, h2, .numero { font-family:Manrope, Arial, sans-serif; }
    .top { display:flex; justify-content:space-between; align-items:center; margin-bottom:22px; }
    .top img { width:178px; display:block; }
    .top div { text-align:right; color:#47433C; }
    .top b { display:block; font:700 17px/1.2 Manrope, Arial, sans-serif; color:#0D0D0D; }
    h1 { font-size:19px; font-weight:700; line-height:1.25; letter-spacing:-.01em; }
    .sub { color:#47433C; margin:2px 0 16px; }
    .resumo { display:grid; grid-template-columns:1.5fr 1fr 1fr; border-radius:12px; overflow:hidden;
              background:#0D0D0D; color:#fff; margin-bottom:14px; }
    .resumo > div { padding:15px 18px 16px; }
    .resumo span { display:block; margin-bottom:3px; color:#D1CFCB; }
    .resumo .numero { font-weight:700; font-size:17px; line-height:1.55; white-space:nowrap; }
    .resumo .total .numero { font-weight:800; font-size:27px; line-height:1.05; letter-spacing:-.02em; }
    .resumo .economia { background:#065F46; }
    .resumo .economia span { color:#D1FAE5; }
    .aviso { background:#FEF2EE; border:1px solid #FBBCA3; border-radius:12px; padding:18px 22px; margin-bottom:16px; }
    .aviso h2 { font-size:18px; font-weight:700; color:#A62D10; margin-bottom:4px; }
    .aviso p { font-size:13px; color:#2E2B26; max-width:78ch; }
    .aviso a { color:#A62D10; font-weight:600; }
    .uc { border:1px solid #D1CFCB; border-radius:12px; padding:13px 18px 12px; margin-bottom:10px; break-inside:avoid; }
    .uc header { display:flex; justify-content:space-between; gap:16px; margin-bottom:9px; }
    .uc h2 { font-size:13px; font-weight:700; }
    .uc header p { font-size:10px; color:#47433C; }
    .uc header strong { font:700 15px/1.3 Manrope, Arial, sans-serif; white-space:nowrap; }
    table { width:100%; border-collapse:collapse; }
    th { text-align:left; font-size:10px; font-weight:600; color:#6E6A62; border-bottom:1px solid #D1CFCB; padding:0 0 4px; }
    td { padding:5px 0; border-bottom:1px solid #E8E7E5; }
    td:nth-child(2) { color:#47433C; }
    th:nth-child(n+2) { width:24%; }
    .r { text-align:right; }
    .desconto td { color:#047857; font-weight:600; }
    .leitura { color:#6E6A62; font-size:10px; margin-top:8px; }
    .folha { min-height:268mm; display:flex; flex-direction:column; }
    .rodape { margin-top:auto; padding-top:calc(14px + ${espaco}mm); break-inside:avoid; color:#47433C; }
    .rodape a { color:#A62D10; font-weight:600; text-decoration:none; }
    .linha { display:flex; justify-content:space-between; font-size:10px; }
    .canais { display:grid; grid-template-columns:1.5fr 1fr 1fr 1fr; align-items:center; margin-top:10px;
              padding-top:12px; border-top:1px solid #D1CFCB; font-size:11px; }
    .canais strong { font:700 12px/1.35 Manrope, Arial, sans-serif; color:#0D0D0D; }
    .canais span { display:block; font-size:10px; color:#6E6A62; }
</style></head><body><div class="folha"><main>

<div class="top">
    <img src="${embutir('logo-b2w-energia.png', 'image/png')}" alt="${escapar(branding.company_name || 'B2W Energia')}">
    <div>Fatura<b>${escapar(referencia)}</b></div>
</div>

<h1>${escapar(assinante)}</h1>
<p class="sub">${consolidado
        ? `Fatura consolidada de ${demonstrativos.length} unidades consumidoras (UCs)`
        : `Unidade consumidora (UC) ${escapar(demonstrativos[0].numero_uc)}`}</p>

<div class="resumo">
    <div class="total"><span>${modo === 'debito' ? 'Total a debitar' : 'Total a pagar'}</span><div class="numero">${moeda(total)}</div></div>
    <div><span>${modo === 'debito' ? 'Débito em' : 'Vencimento'}</span><div class="numero">${dataBR(vencimento)}</div></div>
    <div class="economia"><span>Você economizou</span><div class="numero">${moeda(economiaTotal)}</div></div>
</div>

${demonstrativos.map(bloco).join('')}
</main>

<footer class="rodape">
    ${aviso ? `<div class="aviso"><h2>${escapar(aviso.titulo)}</h2><p>${escapar(aviso.texto)}${
        aviso.link ? ` <a href="${escapar(aviso.link)}">${escapar(aviso.link)}</a>` : ''}</p></div>` : ''}
    <div class="linha">
        <span>Acompanhe sua economia em <a href="${PORTAL}">${PORTAL.replace('https://', '')}</a></span>
        <span>${aviso ? 'Conta da concessionária' : 'Boleto e conta da concessionária'} nas páginas seguintes</span>
    </div>
    <div class="canais">
        <strong>Fale com a gente e<br>siga nas redes sociais</strong>
        ${CANAIS.map(([nome, texto, url]) => `<div><span>${nome}</span><a href="${url}">${texto}</a></div>`).join('')}
    </div>
</footer>

</div></body></html>`;
}

/**
 * Página do navegador → PDF, com o rodapé no pé da última folha.
 *
 * Em folha única o CSS resolve. Com mais, só imprimindo se sabe quanto sobrou na
 * última: procura o maior espaço que ainda não cria uma folha nova.
 */
async function gerarPdf(pagina, dados) {
    const imprimir = async (espaco) => {
        await pagina.setContent(montarHtml({ ...dados, espaco }), { waitUntil: 'load' });
        const pdf = await pagina.pdf({ format: 'A4', printBackground: true });
        return { pdf, folhas: (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length };
    };
    const base = await imprimir(0);
    let melhor = base;
    if (base.folhas > 1) {
        for (let cabe = 0, naoCabe = 256; naoCabe - cabe > 2;) {
            const meio = (cabe + naoCabe) / 2;
            const teste = await imprimir(meio);
            if (teste.folhas === base.folhas) { melhor = teste; cabe = meio; } else naoCabe = meio;
        }
    }
    return melhor.pdf;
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

Em anexo vai o PDF completo: demonstrativo, boleto e a conta da concessionária. 📄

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

module.exports = { montarHtml, gerarPdf, textoWhatsapp, emailSemBoleto, moeda, dataBR, PORTAL };
