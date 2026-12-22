import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Link de recrutamento do Líder (30/11/2026): `apps.b2wenergia.com.br/p/<id>`.
 * Quem se cadastra como Parceiro Power por ele nasce na equipe desse Líder
 * (o banco confere: só Líder ativo; qualquer outro id é descartado).
 *
 * O Líder do link fica guardado até a pessoa criar a conta e preencher o
 * cadastro de parceiro. Espelho de `buildRecrutamentoUrl` em
 * src/lib/originador.js (CRM).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAVE = 'b2w.liderPendente';
const VALIDADE_MS = 30 * 24 * 60 * 60 * 1000;

export const RECRUTAMENTO_APP = 'https://apps.b2wenergia.com.br/p/';
export const RECRUTAMENTO_SITE = 'https://crm.b2wenergia.com.br/cadastro-parceiro?lider=';

export const linkRecrutamento = (lider?: { id: string } | null) => (lider?.id ? `${RECRUTAMENTO_APP}${lider.id}` : '');
export const linkRecrutamentoSite = (id: string) => `${RECRUTAMENTO_SITE}${id}`;

export const liderValidoNoLink = (raw: string | null | undefined) => {
  const v = String(raw ?? '').trim();
  return UUID.test(v) ? v.toLowerCase() : null;
};

const primeiro = (nome?: string | null) => (nome || '').trim().replace(/\s+/g, ' ').split(' ')[0] || '';

/**
 * Mensagem do convite registrado em Cadastrar Parceiro Power. Pede o mesmo
 * e-mail ou WhatsApp do convite: o Líder do link fica guardado no navegador
 * e não passa para o app instalado depois pela loja.
 */
export const textoRecrutamento = (nome: string | undefined | null, link: string) => {
  if (!link) return '';
  const n = primeiro(nome);
  return `${n ? `Oi! Aqui é ${n}, Líder na B2W Energia.` : 'Oi!'} Venha ser Parceiro Power na minha equipe: `
    + `indique energia com desconto e ganhe comissão. Faça seu cadastro pelo meu link: ${link}\n\n`
    + 'Use no cadastro o mesmo WhatsApp ou e-mail que você me passou, para entrar na minha equipe.';
};

export async function guardarLiderPendente(id: string) {
  try { await AsyncStorage.setItem(CHAVE, JSON.stringify({ id, em: Date.now() })); } catch { /* sem armazenamento: abre o link de novo */ }
}

export async function lerLiderPendente(): Promise<string | null> {
  try {
    const bruto = await AsyncStorage.getItem(CHAVE);
    if (!bruto) return null;
    const v = JSON.parse(bruto);
    if (!v?.id || !UUID.test(v.id) || Date.now() - Number(v.em) > VALIDADE_MS) return null;
    return v.id;
  } catch {
    return null;
  }
}

export async function limparLiderPendente() {
  try { await AsyncStorage.removeItem(CHAVE); } catch { /* nada a fazer */ }
}
