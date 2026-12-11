/** Valida o valor do PIX ao originador; devolve a mensagem de erro ou null. */
export const valorPagamentoValido = (valor, disponivel) => {
    const v = Number(valor);
    if (!Number.isFinite(v) || v <= 0) return 'Informe um valor maior que zero.';
    if (Math.round(v * 100) !== v * 100 && Math.abs(Math.round(v * 100) - v * 100) > 1e-6) return 'Use no máximo duas casas decimais.';
    if (v > Number(disponivel || 0) + 0.001) return `Valor maior que o disponível para pagar (R$ ${Number(disponivel || 0).toFixed(2).replace('.', ',')}).`;
    return null;
};
