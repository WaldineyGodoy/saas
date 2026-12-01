/**
 * Procuração do assinante para representação na concessionária — texto e
 * paginação. Fonte única do CRM (ProcuracaoAssinante.jsx, via
 * src/lib/procuracaoAssinante.js), da página pública de adesão e do PDF
 * montado no servidor (_shared/pdf-adesao.ts, app e WhatsApp).
 *
 * Até 30/11/2026 era a última folha do Termo de Adesão: um PDF só, uma
 * assinatura só na Autentique. Virou documento próprio, com link próprio,
 * porque é ela que se apresenta à distribuidora — e o termo, que traz
 * desconto e condições comerciais, não tem por que ir junto.
 *
 * Sem imports: roda no navegador, no Vitest e no Deno.
 */

export const TITULO_PROCURACAO = 'Procuração para Liberação de Acesso';

/** Seletor das folhas no DOM: o mesmo valor vai em `data-contract`. */
export const CONTRATO_PROCURACAO = 'procuracao';

/**
 * Linhas da tabela de UCs por folha. A primeira folha divide espaço com
 * a qualificação das partes e os poderes; as seguintes só têm a tabela.
 * A última folha precisa de folga embaixo para o carimbo da Autentique
 * (y 85%), por isso a conta trata a última à parte.
 */
export const UCS_PRIMEIRA_FOLHA = 6;
export const UCS_PRIMEIRA_FOLHA_UNICA = 5;
export const UCS_FOLHA_SEGUINTE = 14;
export const UCS_ULTIMA_FOLHA_SEGUINTE = 10;

/** Altura do carimbo da assinatura, em % da folha (eixo y da Autentique). */
export const ASSINATURA_Y_PROCURACAO = 85;

/** UCs que não entram na procuração: não há o que representar nelas. */
export const STATUS_UC_FORA_DA_PROCURACAO = ['cancelado', 'cancelado_inadimplente', 'desconectado', 'desligado_por_tt'];

const ou = (v, alternativa = '_______________') => String(v ?? '').trim() || alternativa;
const ehCnpj = (doc) => String(doc ?? '').replace(/\D/g, '').length === 14;

const enderecoAssinante = (s = {}) => {
    const partes = [
        [s.rua, s.numero].filter(Boolean).join(', '),
        s.complemento,
        s.bairro,
        [s.cidade, s.uf].filter(Boolean).join('/'),
        s.cep ? `CEP ${s.cep}` : ''
    ].map(p => String(p ?? '').trim()).filter(Boolean);
    return partes.join(', ');
};

/**
 * Qualificação do outorgante, na mesma regra do termo: CNPJ com
 * representante legal sai como pessoa jurídica "neste ato representada
 * por"; o resto, como pessoa física.
 */
export const qualificacaoOutorgante = (s = {}) => {
    const a = s || {};
    const endereco = ou(enderecoAssinante(a));
    if (ehCnpj(a.cpf_cnpj) && String(a.representante_nome || '').trim()) {
        const cpfRep = String(a.representante_cpf || '').trim();
        return `${ou(a.name)}, pessoa jurídica inscrita no CNPJ sob o nº ${ou(a.cpf_cnpj)}, com sede à ${endereco}, neste ato representada por ${String(a.representante_nome).trim()}${cpfRep ? `, CPF ${cpfRep}` : ''}, doravante denominada "ASSOCIADO".`;
    }
    return `${ou(a.name)}, inscrito no CPF/CNPJ sob o nº ${ou(a.cpf_cnpj)}, residente e domiciliado à ${endereco}, doravante denominado "ASSOCIADO".`;
};

export const QUALIFICACAO_OUTORGADO =
    'ASSOCIAÇÃO DE USINAS B2W ENERGIA, inscrita no CNPJ sob nº 64.561.352/0001-07, com sede na Praça Apolinário Barbosa, 86 – Centro, Caraí/MG, CEP 39800-000, doravante denominada "ASSOCIAÇÃO".';

/** "Neoenergia Cosern" ou "Neoenergia Cosern e Energisa Paraíba". */
export const concessionariasDasUcs = (ucs = []) => {
    const nomes = [...new Set((ucs || []).map(u => String(u?.concessionaria || '').trim()).filter(Boolean))];
    if (!nomes.length) return 'local';
    if (nomes.length === 1) return nomes[0];
    return `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
};

export const poderesProcuracao = (ucs = []) => {
    const varias = new Set((ucs || []).map(u => String(u?.concessionaria || '').trim()).filter(Boolean)).size > 1;
    return `Pelo presente instrumento, o OUTORGANTE nomeia o OUTORGADO seu procurador para o fim especial de representá-lo junto ${varias ? 'às concessionárias' : 'à concessionária'} ${concessionariasDasUcs(ucs)}, podendo solicitar acesso a dados de consumo, histórico de faturamento e realizar o cadastro das Unidades Consumidoras relacionadas abaixo no Sistema de Compensação de Energia Elétrica (Geração Distribuída).`;
};

export const localidadeUc = (u = {}) => {
    const cidade = u?.cidade || u?.address?.cidade || '';
    const uf = u?.uf || u?.address?.uf || '';
    return [cidade, uf].filter(Boolean).join('/') || '—';
};

export const AVISO_AUTENTIQUE = 'Documento gerado eletronicamente para fins de assinatura digital na plataforma Autentique.';

/**
 * Distribui as UCs pelas folhas. Devolve uma lista de folhas, cada uma
 * com as UCs dela; sempre há pelo menos uma folha.
 */
export const folhasProcuracao = (ucs = []) => {
    const lista = Array.isArray(ucs) ? ucs : [];
    // Folha única: ela também recebe o carimbo, então leva menos linhas.
    if (lista.length <= UCS_PRIMEIRA_FOLHA_UNICA) return [lista];

    const naPrimeira = Math.min(UCS_PRIMEIRA_FOLHA, lista.length - 1);
    const folhas = [lista.slice(0, naPrimeira)];
    let resto = lista.slice(naPrimeira);
    while (resto.length) {
        // Cabe tudo numa folha com folga para a assinatura: é a última.
        if (resto.length <= UCS_ULTIMA_FOLHA_SEGUINTE) {
            folhas.push(resto);
            break;
        }
        // Não cabe com folga: enche esta folha (sem tocar a área da
        // assinatura) e deixa ao menos uma UC para a última.
        const nesta = Math.min(UCS_FOLHA_SEGUINTE, resto.length - 1);
        folhas.push(resto.slice(0, nesta));
        resto = resto.slice(nesta);
    }
    return folhas;
};

export const paginasProcuracao = (ucs = []) => folhasProcuracao(ucs).length;

/**
 * Texto corrido da procuração, só para o código de referência do rodapé
 * (identificadorDocumento): muda a UC ou o outorgante, muda o código.
 */
export const textoProcuracao = (assinante, ucs = []) => [
    TITULO_PROCURACAO,
    `OUTORGANTE: ${qualificacaoOutorgante(assinante)}`,
    `OUTORGADO: ${QUALIFICACAO_OUTORGADO}`,
    `PODERES: ${poderesProcuracao(ucs)}`,
    ...(ucs || []).map(u => `UC ${u?.numero_uc ?? ''} | ${u?.concessionaria ?? ''} | ${localidadeUc(u)}`)
].join('\n');
