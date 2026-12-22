/**
 * Prioridade da usina no vínculo automático de UCs beneficiárias.
 *
 * 1 = maior prioridade, 1000 = menor; vazio = usina fora da fila automática.
 * Quem define é o administrador. O robô de vínculo tenta a usina de menor
 * número com energia disponível; a usina cheia (overbook em mais de 3 meses)
 * é pulada, e a seguinte passa a ser a primeira da fila. O número gravado
 * não muda sozinho.
 */

export const PRIORIDADE_MIN = 1;
export const PRIORIDADE_MAX = 1000;

const PAPEIS_QUE_DEFINEM = ['super_admin', 'superadmin', 'admin'];

/** Só o administrador define a prioridade. */
export function podeDefinirPrioridade(role) {
    return PAPEIS_QUE_DEFINEM.includes(role);
}

/**
 * Converte o que foi digitado no valor gravado: inteiro de 1 a 1000, ou null
 * quando vazio. Fora da faixa ou não inteiro devolve `undefined` (inválido),
 * para a tela recusar em vez de gravar algo que o banco rejeitaria.
 */
export function normalizarPrioridade(valor) {
    if (valor === null || valor === undefined) return null;
    const texto = String(valor).trim();
    if (texto === '') return null;
    if (!/^\d+$/.test(texto)) return undefined;
    const n = Number(texto);
    if (n < PRIORIDADE_MIN || n > PRIORIDADE_MAX) return undefined;
    return n;
}
