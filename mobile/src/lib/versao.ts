/**
 * Versão mostrada no rodapé de "Mais" e o que mudou nela.
 *
 * Numeração X.YY.Z (decisão do dono, 02/12/2026), começando em 1.91.0:
 *   X   mudança de alto impacto;
 *   YY  melhorias e funcionalidades novas;
 *   Z   correção de bug.
 * Subir um nível zera os da direita: 1.91.0 -> 1.92.0 (YY), 1.91.1 (Z), 2.0.0 (X).
 *
 * Esta é a versão do nosso histórico (rodapé e PRs). Nas lojas o número
 * continua outro (app.json > expo.version, hoje 9.x), porque a App Store não
 * aceita versão menor que a já aprovada. A cada versão: subir VERSAO_APP,
 * NOVIDADES_DA_VERSAO e também expo.version (o Y da loja para melhorias, o Z para correções).
 */
export const VERSAO_APP = '1.91.0';

export const NOVIDADES_DA_VERSAO = 'Novo: ao registrar o convite de um Parceiro Power, botões para copiar o link, enviar pelo WhatsApp, compartilhar e mostrar o QR Code. O convite do Líder agora fica só em Cadastrar Parceiro Power, e os botões de WhatsApp usam o ícone oficial.';
