// Linha digitável do boleto bancário (47 dígitos) → código de barras (44) → barras.
// Os dígitos verificadores são conferidos: código errado impresso é cliente
// sem conseguir pagar, ou pagando outra coisa.

const digitos = (s) => String(s || '').replace(/\D/g, '');

function mod10(campo) {
    let soma = 0;
    [...campo].reverse().forEach((d, i) => {
        const p = Number(d) * (i % 2 === 0 ? 2 : 1);
        soma += p > 9 ? p - 9 : p;
    });
    return (10 - (soma % 10)) % 10;
}

function mod11(codigo43) {
    let soma = 0;
    [...codigo43].reverse().forEach((d, i) => { soma += Number(d) * (2 + (i % 8)); });
    const dv = 11 - (soma % 11);
    return dv === 0 || dv > 9 ? 1 : dv;
}

/** 44 dígitos do código de barras, ou null se a linha não for de boleto válido. */
export function linhaParaCodigo(linha) {
    const l = digitos(linha);
    if (l.length !== 47) return null;
    const campos = [l.slice(0, 10), l.slice(10, 21), l.slice(21, 32)];
    if (campos.some((c) => mod10(c.slice(0, -1)) !== Number(c.slice(-1)))) return null;
    const livre = l.slice(4, 9) + l.slice(10, 20) + l.slice(21, 31);
    const codigo = l.slice(0, 4) + l[32] + l.slice(33) + livre;
    return mod11(codigo.slice(0, 4) + codigo.slice(5)) === Number(codigo[4]) ? codigo : null;
}

/** Valor impresso no código, em reais. */
export const valorDoCodigo = (codigo) => Number(codigo.slice(9, 19)) / 100;

export function formatarLinha(linha) {
    const l = digitos(linha);
    return `${l.slice(0, 5)}.${l.slice(5, 10)} ${l.slice(10, 15)}.${l.slice(15, 21)} `
        + `${l.slice(21, 26)}.${l.slice(26, 32)} ${l[32]} ${l.slice(33)}`;
}

const ITF = ['00110', '10001', '01001', '11000', '00101', '10100', '01100', '00011', '10010', '01010'];

/**
 * Intercalado 2 de 5, o padrão dos boletos. Devolve as larguras em módulos,
 * alternando barra e espaço a partir de uma barra.
 */
export function larguras(codigo, largo = 3) {
    const out = [1, 1, 1, 1];
    for (let i = 0; i < codigo.length; i += 2) {
        const [barra, espaco] = [ITF[codigo[i]], ITF[codigo[i + 1]]];
        for (let k = 0; k < 5; k++) {
            out.push(barra[k] === '1' ? largo : 1, espaco[k] === '1' ? largo : 1);
        }
    }
    return [...out, largo, 1, 1];
}
