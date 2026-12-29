const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Adesao assistida: aviso ao cliente de que o parceiro comecou a adesao. */
export function htmlEmailAdesaoIniciada(p: { nome: string; texto: string; link: string }) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"></head>
<body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#1e293b">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td>
<h1 style="margin:0 0 16px;color:#003366;font-size:22px">Ol\u00e1, ${esc(p.nome)}</h1>
<p style="margin:0 0 16px">${esc(p.texto)}</p>
<p style="margin:24px 0;text-align:center"><a href="${esc(p.link)}" style="background:#FF6600;color:#fff;text-decoration:none;padding:14px 28px;border-radius:8px;font-weight:bold;display:inline-block">Abrir o app B2W</a></p>
<p style="margin:0;font-size:13px;color:#64748b">Se o bot\u00e3o n\u00e3o abrir, copie: ${esc(p.link)}</p>
</td></tr></table>
<p style="font-size:11px;color:#94a3b8">B2W Energia \u00b7 atendimento@b2wenergia.com.br</p>
</td></tr></table></body></html>`;
}
// Com `procuracaoLink` (desde 30/11/2026), o e-mail traz o botao da procuracao
// logo abaixo do botao do contrato: sao dois documentos, cada um com o seu link.
// Texto, logo, cores e rodape iguais aos dos e-mails do Documenso (29/12/2026).
const LOGO = 'https://docs.b2wenergia.com.br/static/logo.png';
export function htmlEmailContrato(p: { nome: string; link: string; desconto: number | null; concessionaria: string; procuracaoLink?: string | null }) {
  const botao = (link: string, rotulo: string, cheio: boolean) =>
    `<a href="${esc(link)}" style="background:${cheio ? '#A62D10;color:#ffffff' : '#ffffff;color:#A62D10'};border:2px solid #A62D10;text-decoration:none;padding:12px 26px;border-radius:8px;font-weight:bold;display:inline-block">${rotulo}</a>`;
  const copie = (link: string) =>
    `<p style="margin:0;font-size:13px;color:#7A210C;word-break:break-all">Se o bot\u00e3o n\u00e3o abrir, copie: ${esc(link)}</p>`;
  const procuracao = p.procuracaoLink ? `
<p style="margin:28px 0 16px;padding-top:24px;border-top:1px solid #FBBCA3">Assine tamb\u00e9m a <strong>procura\u00e7\u00e3o</strong>, que autoriza a B2W a representar voc\u00ea na distribuidora:</p>
<p style="margin:0 0 16px;text-align:center">${botao(p.procuracaoLink, 'Assinar procura\u00e7\u00e3o', false)}</p>
${copie(p.procuracaoLink)}` : '';
  const desconto = p.desconto ? `<p style="margin:0 0 16px">Seu desconto: <strong>${esc(String(p.desconto))}%</strong> na energia compensada${p.concessionaria ? ` (${esc(p.concessionaria)})` : ''}.</p>` : '';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#FEF2EE;font-family:Arial,sans-serif;color:#4D1407">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #FBBCA3;border-radius:12px;padding:32px">
<tr><td style="font-size:16px;line-height:24px">
<img src="${LOGO}" alt="B2W Energia" width="139" height="40" style="display:block;border:0;margin:0 0 28px">
<p style="margin:0 0 12px">Ol\u00e1, ${esc(p.nome)}!</p>
<h1 style="margin:0 0 16px;color:#A62D10;font-size:20px;line-height:28px">Sua conta de energia agora tem um benef\u00edcio de desconto todo m\u00eas. Para concluir, voc\u00ea precisa assinar o Termo de Ades\u00e3o.</h1>
${desconto}
<p style="margin:0">Conclua assinando o termo.</p>
<p style="margin:24px 0 16px;text-align:center">${botao(p.link, 'Visualizar e assinar o termo', true)}</p>
${copie(p.link)}
${procuracao}
</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:20px 8px 0;font-size:13px;line-height:20px;color:#7A210C">
<strong>B2W Energia</strong><br>
Av. Olavo Lacerda Montenegro, 467 - Parque das Na\u00e7\u00f5es - Parnamirim - RN - <span style="white-space:nowrap">CEP 59158-400</span><br><br>
WhatsApp: <a href="https://wa.me/5531995367744" style="color:#A62D10">(31) 99536-7744</a> - Suporte ao assinante<br>
Instagram: <a href="https://www.instagram.com/b2wenergia" style="color:#A62D10">@b2wenergia</a>
</td></tr></table>
</td></tr></table></body></html>`;
}
