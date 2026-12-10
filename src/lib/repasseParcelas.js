// Parte de cada usina num PIX ao fornecedor (tabela repasse_usina_parcelas).
//
// O PIX sai do saldo do fornecedor em 2.1.1, que é um só para todas as usinas.
// Na hora de pagar, a tela sugere a divisão pelo saldo de cada usina no mês de
// referência do repasse (M; o pagamento sai em M+2) e o operador pode ajustar.
// A soma tem de fechar com o valor do PIX: a RPC fn_registrar_parcelas_repasse
// recusa o que não fechar.

const centavos = (v) => Math.round((Number(v) || 0) * 100);

/** Primeiro dia do mês de referência do repasse pago em `hoje` (M = hoje − 2 meses). */
export function mesReferenciaRepasse(hoje = new Date()) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - 2, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * Sugere a parte de cada usina, proporcional ao saldo positivo do mês.
 * Usina única fica com tudo. Sem nenhum saldo positivo, devolve zeros
 * (o operador preenche à mão). O resto dos centavos vai para a maior parte.
 *
 * @param {number} valor  valor do PIX
 * @param {Array<{usina_id: string, nome?: string, saldo?: number|null}>} usinas
 * @returns {Array<{usina_id: string, nome?: string, valor: number}>}
 */
export function sugerirParcelas(valor, usinas) {
    const total = centavos(valor);
    if (!usinas?.length) return [];
    if (usinas.length === 1) return [{ usina_id: usinas[0].usina_id, nome: usinas[0].nome, valor: total / 100 }];

    const pesos = usinas.map((u) => Math.max(0, Number(u.saldo) || 0));
    const somaPesos = pesos.reduce((a, b) => a + b, 0);
    if (somaPesos <= 0 || total <= 0) {
        return usinas.map((u) => ({ usina_id: u.usina_id, nome: u.nome, valor: 0 }));
    }

    const partes = pesos.map((p) => Math.floor((total * p) / somaPesos));
    const resto = total - partes.reduce((a, b) => a + b, 0);
    const maior = pesos.indexOf(Math.max(...pesos));
    partes[maior] += resto;

    return usinas.map((u, i) => ({ usina_id: u.usina_id, nome: u.nome, valor: partes[i] / 100 }));
}

/**
 * Confere se as parcelas fecham com o valor do PIX (ao centavo) e não têm valor negativo.
 * @returns {{ ok: boolean, soma: number, diferenca: number, motivo: string|null }}
 */
export function validarParcelas(valor, parcelas) {
    const soma = (parcelas || []).reduce((a, p) => a + centavos(p.valor), 0);
    const diferenca = centavos(valor) - soma;
    let motivo = null;
    if ((parcelas || []).some((p) => centavos(p.valor) < 0)) motivo = 'Parcela com valor negativo.';
    else if (diferenca !== 0) motivo = diferenca > 0 ? 'Falta distribuir parte do valor.' : 'As partes passam do valor do PIX.';
    return { ok: motivo === null, soma: soma / 100, diferenca: diferenca / 100, motivo };
}
