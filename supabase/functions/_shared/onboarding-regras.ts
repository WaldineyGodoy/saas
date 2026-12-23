// Regras puras do onboarding p\u00fablico. Sem imports Deno: testadas pelo Vitest.
export const TIPOS_DOCUMENTO = ['identidade', 'conta_energia', 'contrato_social'] as const;
const MIMES: Record<string, 'pdf' | 'jpg' | 'png'> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
export const LIMITE_BYTES = 10 * 1024 * 1024;

export function validarArquivo(a: { mime: string; tamanho: number }): string | null {
  if (!MIMES[a.mime]) return 'Envie o arquivo em PDF, JPG ou PNG.';
  if (!(a.tamanho > 0) || a.tamanho > LIMITE_BYTES) return 'O arquivo deve ter at\u00e9 10 MB.';
  return null;
}
export const extensaoDoMime = (mime: string) => MIMES[mime];
export const caminhoDocumento = (sub: string, tipo: string, id: string, mime: string) => `${sub}/${tipo}/${id}.${extensaoDoMime(mime)}`;

// Metadados REAIS do objeto no Storage (nunca os declarados pelo cliente no
// corpo da requisicao). Sem isso, um chamador anonimo podia registrar
// mime/tamanho arbitrarios em subscriber_documents so declarando valores
// diferentes do arquivo que de fato subiu.
export function metadadosDoObjeto(meta: { mimetype?: string; size?: number } | null | undefined): { mime: string; tamanho: number } | { erro: string } {
  if (!meta || typeof meta.mimetype !== 'string' || typeof meta.size !== 'number') {
    return { erro: 'N\u00e3o foi poss\u00edvel confirmar o arquivo enviado.' };
  }
  const erro = validarArquivo({ mime: meta.mimetype, tamanho: meta.size });
  if (erro) return { erro };
  return { mime: meta.mimetype, tamanho: meta.size };
}

const ROTULO: Record<string, string> = {
  identidade: 'documento de identidade (CNH ou RG)',
  contrato_social: 'contrato social da empresa',
  conta_energia: 'conta de energia',
};
export function descreverFaltantes(f: { tipo: string; numero_uc: string | null }[]): string {
  return f.map(x => x.tipo === 'conta_energia' ? `${ROTULO.conta_energia} da UC ${x.numero_uc}` : ROTULO[x.tipo]).join(', ');
}

export function escolherLink(r: { signingLinkFound?: boolean; url?: string }) {
  if (!r?.signingLinkFound || !r.url) return { ok: false as const, motivo: 'A Autentique n\u00e3o devolveu o link de assinatura do signat\u00e1rio.' };
  return { ok: true as const, url: r.url };
}

const keywordCom = (prefixo: string, sub: string) => {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes).map(b => chars[b % 36]).join('');
  return `${prefixo}-${sub.replace(/-/g, '').slice(0, 8)}-${suffix}`;
};

// Link curto do link de assinatura da Autentique.
export const keywordAdesao = (sub: string, _agora: Date) => keywordCom('adesao', sub);
// Link curto da pagina de termos (o que vai no WhatsApp e no e-mail).
export const keywordTermos = (sub: string, _agora: Date) => keywordCom('contrato', sub);

export function urlTermos(base: string, p: { link: string; nome: string; concessionaria: string; desconto: number | null }) {
  const q = new URLSearchParams({ Linkdocontrato: p.link, nome: p.nome || '', concessionaria: p.concessionaria || '' });
  if (p.desconto) q.set('desconto', String(p.desconto));
  return `${base}?${q.toString()}`;
}

// Com `procuracaoUrl` (desde 30/11/2026), a mensagem leva os DOIS links: o
// contrato (pagina de termos) e a procuracao, documento proprio na Autentique.
export const textoWhatsappContrato = (nome: string, url: string, procuracaoUrl?: string | null) =>
  procuracaoUrl
    ? `Ol\u00e1, ${nome}! \u26a1\n\nSua ades\u00e3o \u00e0 B2W Energia foi registrada. Falta s\u00f3 assinar dois documentos \u2014 ` +
      `leva poucos minutos e \u00e9 100% digital. \u270d\ufe0f\n\n` +
      `1\ufe0f\u20e3 Contrato de Ades\u00e3o \u2014 entenda os termos e assine aqui:\n${url}\n\n` +
      `2\ufe0f\u20e3 Procura\u00e7\u00e3o \u2014 autoriza a B2W a representar voc\u00ea na distribuidora:\n${procuracaoUrl}\n\n` +
      `Enviamos os mesmos links para o seu e-mail. Qualquer d\u00favida, \u00e9 s\u00f3 responder esta mensagem.`
    : `Ol\u00e1, ${nome}! \u26a1\n\nSua ades\u00e3o \u00e0 B2W Energia foi registrada. Falta s\u00f3 assinar o contrato \u2014 ` +
      `leva menos de 2 minutos e \u00e9 100% digital. \u270d\ufe0f\n\nEntenda os termos e assine aqui:\n${url}\n\n` +
      `Enviamos o mesmo link para o seu e-mail. Qualquer d\u00favida, \u00e9 s\u00f3 responder esta mensagem.`;

// Link curto da procuracao (documento proprio desde 30/11/2026).
export const keywordProcuracao = (sub: string, _agora: Date) => keywordCom('procuracao', sub);

// Adesao assistida: aviso ao cliente quando o Parceiro Power comeca a adesao
// por ele. Texto do dono (18/12/2026); no WhatsApp o e-mail vai escrito,
// porque "este e-mail" so faz sentido dentro do proprio e-mail.
export const APP_URL = 'https://apps.b2wenergia.com.br/';
export const ASSUNTO_ADESAO_INICIADA = 'Sua ades\u00e3o \u00e0 B2W Energia foi iniciada';
export const textoAdesaoIniciada = (parceiro: string | null | undefined, email?: string | null) =>
  `Sua ades\u00e3o para receber desconto na sua conta de energia foi iniciada por ${(parceiro || '').trim() || 'um parceiro B2W'}. ` +
  `Continue no app B2W com ${email ? `o e-mail ${email}` : 'este e-mail'}, para aceitar o benef\u00edcio.`;
export const textoWhatsappAdesaoIniciada = (parceiro: string | null | undefined, email: string) =>
  `${textoAdesaoIniciada(parceiro, email)}\n\nAbra ou baixe o app: ${APP_URL}`;

export const textoOriginador = (cliente: string) =>
  `\ud83d\ude80 Novo cliente pelo seu link!\n\n${cliente} concluiu a ades\u00e3o e recebeu o contrato para assinar.\nAcompanhe pelo CRM.`;

// Perfil ja existente NUNCA e reescrito pela adesao publica. O e-mail do
// assinante pode ser de um embaixador/originador/admin que aderiu pelo proprio
// link: o upsert cego rebaixava o papel para 'subscriber' e apagava nome, CPF,
// telefone e endereco, derrubando o acesso ao CRM. So gravamos o perfil quando
// ele nao existe (conta de auth recem-criada por este fluxo).
export function decidirPerfil(p: { perfilExistente?: { role?: string | null } | null } | null | undefined): { acao: 'criar' | 'preservar' } {
  return { acao: p?.perfilExistente ? 'preservar' : 'criar' };
}
