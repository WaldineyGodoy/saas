import { gerarPdfBase64 } from './contratoBase';
import { CONTRATO_PROCURACAO } from '../../supabase/functions/_shared/procuracao-texto.js';

/**
 * Procuração do assinante para representação na concessionária.
 *
 * Texto e paginação vêm de supabase/functions/_shared/procuracao-texto.js,
 * fonte única com o PDF montado no servidor (app e WhatsApp). Desde
 * 30/11/2026 é documento próprio, com link próprio, no CRM e na adesão
 * pública (página, app e WhatsApp).
 */
export * from '../../supabase/functions/_shared/procuracao-texto.js';

export const gerarPdfProcuracaoBase64 = () => gerarPdfBase64(`[data-contract="${CONTRATO_PROCURACAO}"]`);
