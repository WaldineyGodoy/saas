/**
 * Busca de originador no cadastro do assinante: por nome, e-mail, telefone ou
 * CPF/CNPJ, em vez de uma lista com todos os originadores.
 *
 * Regras que evitam o defeito da lista longa voltar por outro caminho:
 *   - termo vazio ou curto demais NAO lista ninguem;
 *   - numero com 1-2 digitos nao busca em telefone/CPF (casaria com todo mundo);
 *   - o resultado e limitado, e informa quantos ficaram de fora.
 */
import { maskCpfCnpj } from './validators';

export const MINIMO_CARACTERES = 2;
export const LIMITE_PADRAO = 8;
const MINIMO_DIGITOS = 3;

const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const normalizar = (v) => String(v ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
const SO_NUMERO = /^[\d.\-()/\s]+$/;

/** Pedaco do termo que e numero (telefone/CPF) e tem digitos suficientes para buscar. */
const tokenNumerico = (token) => (SO_NUMERO.test(token) && digitos(token).length >= MINIMO_DIGITOS ? digitos(token) : '');

export function filtrarOriginadores(lista, termo, limite = LIMITE_PADRAO) {
    const vazio = { itens: [], total: 0, restantes: 0 };
    if (!Array.isArray(lista)) return vazio;
    const busca = normalizar(termo).replace(/\s+/g, ' ');
    if (busca.length < MINIMO_CARACTERES) return vazio;
    const tokens = busca.split(' ');
    // Termo todo numerico ("(84) 98888-7766", "529.982.247-25"): o numero inteiro e
    // um so pedaco, mesmo com espacos e parenteses no meio.
    const numerico = SO_NUMERO.test(busca);
    const agulha = digitos(busca);
    if (numerico && agulha.length < MINIMO_DIGITOS) return vazio;

    const achados = [];
    for (const o of lista) {
        if (!o) continue;
        if (numerico) {
            if (!digitos(o.phone).includes(agulha) && !digitos(o.cpf_cnpj).includes(agulha)) continue;
            achados.push({ o, comeca: 1 });
            continue;
        }
        const texto = normalizar(`${o.name ?? ''} ${o.email ?? ''}`);
        const fones = digitos(o.phone);
        const docs = digitos(o.cpf_cnpj);
        const todos = tokens.every((t) => {
            if (texto.includes(t)) return true;
            const n = tokenNumerico(t);
            return !!n && (fones.includes(n) || docs.includes(n));
        });
        if (!todos) continue;
        achados.push({ o, comeca: normalizar(o.name).startsWith(busca) ? 0 : 1 });
    }
    // Quem COMECA com o termo primeiro; o resto na ordem recebida (a tela ja
    // traz a lista ordenada por nome).
    achados.sort((a, b) => a.comeca - b.comeca);
    const itens = achados.slice(0, limite).map((a) => a.o);
    return { itens, total: achados.length, restantes: Math.max(0, achados.length - itens.length) };
}

/**
 * Segunda linha da sugestao: e-mail e telefone. O CPF/CNPJ so aparece quando a
 * pessoa buscou por numero: e a prova de que e quem ela procura, sem expor o
 * documento de todo mundo a cada tecla.
 */
export function detalheDoOriginador(o, termo) {
    if (!o) return '';
    const partes = [o.email, o.phone].filter(Boolean);
    const buscouPorNumero = String(termo ?? '').trim().split(/\s+/).some((t) => tokenNumerico(t));
    if (buscouPorNumero && digitos(o.cpf_cnpj)) partes.push(maskCpfCnpj(digitos(o.cpf_cnpj)));
    return partes.join(' · ');
}
