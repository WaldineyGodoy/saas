/**
 * Assinatura eletrônica dentro do app (18/12/2026).
 *
 * O CRM escolhe o provedor em Configurações > Assinatura Eletrônica. Com o
 * Documenso (auto-hospedado em docs.b2wenergia.com.br), o app abre a página de
 * assinatura numa tela própria (/assinar, WebView): a pessoa lê o termo e
 * assina com o dedo sem sair do app. Com a Autentique, segue como antes, no
 * navegador do sistema.
 *
 * Quem marca o contrato como assinado é o servidor (documenso-webhook); o app
 * só percebe que a página chegou ao fim (/sign/<token>/complete) e confere a
 * situação da adesão.
 */

export const HOST_DOCUMENSO = 'docs.b2wenergia.com.br';

export type DocumentoAssinar = { tipo: string; titulo: string; url: string };

const hostDe = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** Página de assinatura do Documenso da B2W: abre dentro do app. */
export const ehDocumenso = (url: string | null | undefined) => !!url && hostDe(url) === HOST_DOCUMENSO;

/** Fim da página de assinatura: assinado (ou já estava). */
export const assinaturaConcluida = (url: string) => {
  if (!ehDocumenso(url)) return false;
  try {
    return /^\/sign\/[^/]+\/complete\/?$/.test(new URL(url).pathname);
  } catch {
    return false;
  }
};

/** Recusada pelo signatário na página do Documenso. */
export const assinaturaRecusada = (url: string) => {
  if (!ehDocumenso(url)) return false;
  try {
    return /^\/sign\/[^/]+\/rejected\/?$/.test(new URL(url).pathname);
  } catch {
    return false;
  }
};

/** Parâmetro da rota /assinar (lista em JSON). Inválido -> lista vazia. */
export function lerDocumentos(param: string | string[] | undefined): DocumentoAssinar[] {
  const bruto = Array.isArray(param) ? param[0] : param;
  if (!bruto) return [];
  try {
    const lista = JSON.parse(bruto);
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((d) => d && typeof d.url === 'string' && ehDocumenso(d.url))
      .map((d) => ({ tipo: String(d.tipo ?? ''), titulo: String(d.titulo ?? 'Documento'), url: d.url as string }));
  } catch {
    return [];
  }
}

export const paramDocumentos = (docs: DocumentoAssinar[]) => JSON.stringify(docs);
