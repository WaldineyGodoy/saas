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
export function htmlEmailContrato(p: { nome: string; link: string; desconto: number | null; concessionaria: string; procuracaoLink?: string | null }) {
  const procuracao = p.procuracaoLink ? `
<p style="margin:24px 0 8px">Assine também a <strong>procuração</strong>, que autoriza a B2W a representar você na distribuidora:</p>
<p style="margin:8px 0 24px;text-align:center"><a href="${esc(p.procuracaoLink)}" style="background:#003366;color:#fff;text-decoration:none;padding:14px 28px;border-radius:8px;font-weight:bold;display:inline-block">Assinar procuração</a></p>
<p style="margin:0 0 16px;font-size:13px;color:#64748b">Se o botão não abrir, copie: ${esc(p.procuracaoLink)}</p>` : '';
  const desconto = p.desconto ? `<p style="margin:0 0 16px">Seu desconto: <strong>${esc(String(p.desconto))}%</strong> na energia compensada${p.concessionaria ? ` (${esc(p.concessionaria)})` : ''}.</p>` : '';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"></head>
<body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif;color:#1e293b">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
<tr><td>
<h1 style="margin:0 0 16px;color:#003366;font-size:22px">Falta s\u00f3 assinar, ${esc(p.nome)}</h1>
<p style="margin:0 0 16px">Sua ades\u00e3o \u00e0 B2W Energia foi registrada. O contrato \u00e9 100% digital e leva menos de 2 minutos.</p>
${desconto}
<p style="margin:24px 0;text-align:center"><a href="${esc(p.link)}" style="background:#FF6600;color:#fff;text-decoration:none;padding:14px 28px;border-radius:8px;font-weight:bold;display:inline-block">Assinar contrato</a></p>
<p style="margin:0;font-size:13px;color:#64748b">Se o bot\u00e3o n\u00e3o abrir, copie: ${esc(p.link)}</p>
${procuracao}
</td></tr></table>
<p style="font-size:11px;color:#94a3b8">B2W Energia \u00b7 atendimento@b2wenergia.com.br</p>
</td></tr></table></body></html>`;
}