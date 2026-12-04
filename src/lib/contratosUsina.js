import { baixarPdfContrato, dataPorExtenso, extensoReais, gerarPdfBase64, moeda, numeroBr, paginarTexto, paraNumero, percentualExtenso, porExtenso, qualificaParte, rotuloDocumento, valorEmReais } from './contratoBase';

/**
 * Os três contratos que existem por USINA, e não por fornecedor: compra e
 * venda, arrendamento da área e O&M.
 *
 * A separação não é estética. Compra-se uma usina, arrenda-se uma área e
 * mantém-se uma usina — e o mesmo investidor tem várias. O Tobias já tem
 * três, com preços, áreas e cronogramas diferentes. Pendurar isto no
 * fornecedor daria "o" contrato de compra e venda de quem comprou três.
 *
 * O contrato de gestão continua no fornecedor porque é o oposto: um por
 * titular, listando todas as usinas no Anexo II.
 *
 * Estes textos são os modelos v2, revisados em 24/08/2026. Três pontos
 * conversam com os contratos da Associação e não se mexem sozinhos:
 *
 *  - a remuneração da Associação é declarada por inteiro (quatro parcelas,
 *    sobre faturas PAGAS), porque a versão antiga dizia "10% da receita
 *    gerada" e escondia as outras três;
 *  - o vocabulário é "gestão de créditos", nunca "comercialização" — o
 *    Termo de Adesão afirma que não há venda de energia, e comercializadora
 *    é agente regulado;
 *  - o risco de crédito é declarado aqui porque o Contrato de Gestão o
 *    atribui ao proprietário, e o investidor precisa saber antes de pagar.
 */

export const DEFAULTS_USINA = {
    // Compra e venda
    valorTotal: 0,
    parcela1: 0,
    parcela2: 0,
    parcela3: 0,
    prazoExecucao: 180,
    amperagem: 200,
    limiteReforco: 20000,
    valorOpcaoImovel: 0,
    multaAtrasoMes: 0.5,
    multaAtrasoTeto: 10,
    retencaoRescisao: 10,
    garantiaInstalacaoMeses: 12,
    // Remuneração da Associação, repetida aqui só para declaração
    percentualRecorrente: 6,
    taxaAdmin: 10,
    taxaRecuperacao: 8,
    // O&M
    qtdInversores: 1,
    // Locação da usina à Associação
    valorAluguelLocacao: 0,
    prazoLocacaoMeses: 48,
    prazoPagamentoLocacaoDias: 30,
    multaRescisaoLocacaoPct: 50,
    // Comum
    foro: ''
};

const num = (valor, padrao = 0) => {
    const n = paraNumero(valor);
    return Number.isFinite(n) ? n : padrao;
};

const enderecoDe = (obj) => {
    const a = obj?.address || obj || {};
    const rua = a.logradouro || a.rua || '';
    const cidade = a.municipio || a.cidade || '';
    const partes = [
        [rua, a.numero].filter(Boolean).join(', '),
        a.complemento,
        a.bairro,
        [cidade, a.uf].filter(Boolean).join('/'),
        a.cep ? `CEP ${a.cep}` : ''
    ].filter(Boolean);
    return partes.join(' - ') || '_______________';
};

const cidadeUfDe = (obj) => {
    const a = obj?.address || obj || {};
    return `${a.municipio || a.cidade || 'Natal'}/${a.uf || 'RN'}`;
};

const ou = (valor, alternativa = '_______________') => {
    const v = String(valor ?? '').trim();
    return v || alternativa;
};

/** Qualificação da B2W Projetos, idêntica nos três instrumentos. */
const B2W_PROJETOS = 'B2W PROJETOS & SOLUÇÕES SOLARES LTDA, CNPJ 34.999.115/0002-34, com sede na Av. Olavo Lacerda Montenegro, 467, Lj 6, Parque das Nações, Parnamirim/RN, CEP 59158-400';

/**
 * Quem assina o contrato como arrendante.
 *
 * Beneficiário do pagamento não é a mesma coisa que arrendante do contrato. A
 * imobiliária recebe no lugar do proprietário e não arrenda nada; a B2W é a
 * ARRENDATÁRIA, e se entrasse aqui o documento teria a mesma empresa nos dois
 * polos. O filtro, portanto, é `assina_contrato`, não o fato de receber.
 *
 * O campo antigo `arrendante_nome` continua valendo como último recurso: área
 * sem beneficiário cadastrado gera contrato com o dado legado, que é melhor
 * que contrato sem signatário.
 */
const arrendantesDe = (area) => {
    const lista = (area?.beneficiarios || [])
        .filter(b => b.ativo !== false && b.assina_contrato && b.tipo === 'terceiro');
    if (lista.length) return lista;
    if (area?.arrendante_nome) {
        return [{ nome: area.arrendante_nome, doc: area.arrendante_doc, endereco: area.arrendante_endereco }];
    }
    return [];
};

const nomesArrendantes = (area) => {
    const lista = arrendantesDe(area);
    if (!lista.length) return `${ou(null)}, CPF/CNPJ ${ou(null)}`;
    return lista.map(b => `${ou(b.nome)}, ${rotuloDocumento(b.doc)} ${ou(b.doc)}`).join('; ');
};

const qualificaArrendantes = (area) => {
    const lista = arrendantesDe(area);
    if (!lista.length) return qualificaParte();
    return lista
        .map(b => qualificaParte({ nome: b.nome, doc: b.doc, endereco: enderecoDe({ address: b.endereco }) }))
        .join('; ');
};

const LINHA_ASSINATURA = '________________________________________';

const blocoAssinaturas = (area, papel) => {
    const lista = arrendantesDe(area);
    const assinantes = lista.length ? lista : [{ nome: null, doc: null }];
    // Um bloco por arrendante: terra com dois donos tem duas assinaturas, e
    // uma linha só deixaria um deles de fora do documento.
    return assinantes
        .map(b => [LINHA_ASSINATURA, ou(b.nome), `${rotuloDocumento(b.doc)} ${ou(b.doc)} — ${papel}`].join('\n'))
        .join('\n\n');
};

const qualificaInvestidor = (supplier) =>
    qualificaParte({
        nome: supplier?.name,
        doc: supplier?.cnpj,
        endereco: enderecoDe(supplier),
        representante: supplier?.legal_partner_name,
        representanteCpf: supplier?.legal_partner_cpf
    });

// ============================================================
// 1. COMPRA E VENDA
// ============================================================

export const montarCompraVenda = ({ usina, supplier, area } = {}, opts = {}) => {
    const p = { ...DEFAULTS_USINA, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined && v !== null && v !== '')) };

    const potencia = num(usina?.potencia_kwp);
    const modulos = num(usina?.qtd_modulos);
    const potModulo = num(usina?.potencia_modulos_w);
    const potInversor = num(usina?.potencia_inversor_w);
    const valorTotal = num(p.valorTotal) || num(usina?.valor_investido);

    // Opção de compra do imóvel sem preço é opção por R$ 0,00: bastaria ao
    // INVESTIDOR notificar dentro do prazo para reivindicar a área de
    // graça. Campo vazio, então, é ausência de opção — não opção gratuita.
    const precoOpcao = num(p.valorOpcaoImovel);
    const opcaoImovel = precoOpcao > 0
        ? `15.1. O INTERVENIENTE ANUENTE, na qualidade de proprietário, outorga ao INVESTIDOR opção de compra da área descrita na Cláusula 14, pelo preço de R$ ${moeda(precoOpcao)}, exercível em até 60 (sessenta) meses da assinatura deste Contrato, mediante notificação escrita.
15.2. Findo o prazo sem exercício, nova alienação dependerá de acordo entre proprietário e INVESTIDOR.`
        : `15.1. Este Contrato não outorga ao INVESTIDOR opção de compra da área descrita na Cláusula 14.
15.2. Eventual aquisição da área dependerá de acordo entre o INVESTIDOR e o proprietário, formalizado em instrumento próprio.`;
    const prazo = num(p.prazoExecucao, 180);
    const foro = ou(p.foro || area?.comarca || cidadeUfDe(usina), cidadeUfDe(usina));
    const distribuidora = ou(usina?.concessionaria, 'a distribuidora local');
    const areaM2 = num(area?.area_m2);
    const aluguel = num(area?.valor_aluguel);

    const proprietario = nomesArrendantes(area);

    // Parcelas: a primeira sempre aparece, em branco enquanto não houver
    // valor. A segunda e a terceira só entram quando têm valor — pagamento
    // em uma ou duas vezes não deve listar marco inexistente, nem "R$ 0,00",
    // que se leria como parcela gratuita. As letras seguem a ordem que sobrou.
    const marcosPagamento = [
        { valor: num(p.parcela1), texto: 'na assinatura deste Contrato', sempre: true },
        { valor: num(p.parcela2), texto: 'na entrega dos equipamentos no local da obra, comprovada por nota fiscal e romaneio' },
        { valor: num(p.parcela3), texto: 'na conclusão da montagem e solicitação de vistoria à DISTRIBUIDORA' }
    ].filter(m => m.sempre || m.valor > 0);
    const parcelasTexto = marcosPagamento
        .map((m, i) => `(${String.fromCharCode(97 + i)}) ${valorEmReais(m.valor)} ${m.texto}${i === marcosPagamento.length - 1 ? '.' : ';'}`)
        .join('\n');
    const vencimentoParcelas = marcosPagamento.length > 1
        ? 'Cada parcela vence em até 5 (cinco) dias do atingimento do respectivo marco'
        : 'O pagamento vence em até 5 (cinco) dias do atingimento do marco';

    // O proprietário da área só assina o compra e venda quando outorga opção
    // de compra do imóvel (Cláusula 15). Sem opção, a relação com a terra vive
    // inteira no Contrato de Arrendamento, e trazê-lo para cá punha no
    // documento um signatário que nada assume nele — com o dado que estiver
    // no cadastro da área, inclusive o provisório.
    const temInterveniente = precoOpcao > 0;
    const blocoInterveniente = temInterveniente
        ? `
(III). INTERVENIENTE ANUENTE: ${proprietario}, proprietário da área descrita na Cláusula 14, que comparece exclusivamente para os fins da Cláusula 15.
`
        : '';

    return `CONTRATO DE COMPRA E VENDA DE USINA FOTOVOLTAICA E PRESTAÇÃO DE SERVIÇOS DE IMPLANTAÇÃO

(I). CONTRATADA: ${B2W_PROJETOS}, neste ato representada na forma de seu contrato social ("CONTRATADA" ou "B2W PROJETOS");

(II). CONTRATANTE: ${qualificaInvestidor(supplier)} ("CONTRATANTE" ou "INVESTIDOR");
${blocoInterveniente}
CAPÍTULO I — OBJETO E DEFINIÇÕES

CLÁUSULA 1 – DO OBJETO
1.1. Constitui objeto deste Contrato o desenvolvimento, a incorporação, a engenharia, o fornecimento de equipamentos, a construção e o comissionamento da central geradora fotovoltaica de geração distribuída denominada ${ou(usina?.name, 'a ser designada')}, com potência instalada de ${numeroBr(potencia)} kWp, destinada à exploração econômica pelo INVESTIDOR.
1.2. A usina será implantada em estrutura de solo, em área de ${areaM2 ? `${numeroBr(areaM2)} m²` : '_______ m²'}, objeto do contrato de arrendamento referido na Cláusula 14, que integra este instrumento como Anexo II.

CLÁUSULA 2 – DAS DEFINIÇÕES
Para os fins deste Contrato:
(a) INVESTIDOR ou CONTRATANTE — a sociedade qualificada no preâmbulo, titular da usina;
(b) B2W PROJETOS ou CONTRATADA — a executora da implantação;
(c) ASSOCIAÇÃO — Associação de Usinas B2W Energia, CNPJ 64.561.352/0001-07, entidade que presta, mediante contratação facultativa e autônoma, a gestão dos créditos de energia;
(d) GRUPO B2W — o conjunto formado pela CONTRATADA, pela ASSOCIAÇÃO e demais sociedades sob controle comum;
(e) CONTRATO DE GESTÃO — o Contrato de Administração e Gestão de Créditos Energéticos celebrado entre o INVESTIDOR e a ASSOCIAÇÃO, se contratado;
(f) DISTRIBUIDORA — ${distribuidora}.

CAPÍTULO II — A USINA

CLÁUSULA 3 – DAS CARACTERÍSTICAS TÉCNICAS
3.1. A usina será composta por: potência instalada total de ${numeroBr(potencia)} kWp; ${modulos ? `${modulos} (${porExtenso(modulos)})` : '_____'} módulos fotovoltaicos${potModulo ? ` de ${numeroBr(potModulo)} W` : ''}; inversor(es) ${usina?.fabricante_inversor ? `${usina.fabricante_inversor} ` : ''}totalizando ${potInversor ? `${numeroBr(potInversor / 1000)} kW` : '_____ kW'}; estrutura metálica de solo em aço; sistema de cabeamento CC e CA, proteção elétrica e aterramento; e sistema de monitoramento remoto.
3.2. Havendo indisponibilidade dos módulos especificados no mercado nacional, a CONTRATADA poderá utilizar módulos de potência unitária diversa, desde que mantidas a potência total instalada e a garantia de fábrica em condições não inferiores, comunicando previamente o INVESTIDOR.

CLÁUSULA 4 – DA INFRAESTRUTURA E DAS OBRAS
4.1. O empreendimento inclui: terraplanagem básica, estrutura metálica de solo, instalação dos módulos e do inversor, padrão de entrada elétrica de ${num(p.amperagem, 200)}A, abrigo técnico, cercamento da área, sistema de câmeras (CFTV), infraestrutura de cabeamento e eletrodutos e sistema completo de aterramento.
4.2. Não estão incluídos, salvo previsão expressa em aditivo: obras de reforço de rede exigidas pela DISTRIBUIDORA, remoção de rocha, contenção de talude, drenagem especial e licenças ambientais que a área venha a exigir.

CAPÍTULO III — PREÇO, PRAZO E ENTREGA

CLÁUSULA 5 – DO VALOR
5.1. O valor total do empreendimento é de ${valorEmReais(valorTotal)}, compreendendo equipamentos, engenharia, desenvolvimento do projeto, obras civis, implantação e comissionamento.

CLÁUSULA 6 – DA FORMA DE PAGAMENTO
6.1. O pagamento será realizado conforme marcos:
${parcelasTexto}
6.2. ${vencimentoParcelas}, comunicado por escrito com a documentação comprobatória.
6.3. O atraso no pagamento sujeita o INVESTIDOR a multa de 2% (dois por cento), juros de 1% (um por cento) ao mês e correção pelo IPCA, e suspende automaticamente os prazos da Cláusula 7 enquanto perdurar.

CLÁUSULA 7 – DO PRAZO DE EXECUÇÃO
7.1. O prazo de implantação é de até ${prazo} (${porExtenso(prazo)}) dias contados do pagamento da primeira parcela, considerados os prazos regulatórios e operacionais junto à DISTRIBUIDORA.
7.2. Não correm contra a CONTRATADA os períodos de: (i) análise da DISTRIBUIDORA, desde que a documentação tenha sido protocolada tempestivamente; (ii) atraso do INVESTIDOR em pagamento ou entrega de documento; (iii) caso fortuito, força maior, embargo administrativo ou judicial da obra.

CLÁUSULA 8 – DO ATRASO E DO INADIMPLEMENTO DA CONTRATADA
8.1. Ultrapassado o prazo da Cláusula 7 por causa imputável à CONTRATADA, incidirá multa de ${numeroBr(num(p.multaAtrasoMes, 0.5))}% do valor do Contrato por mês de atraso, limitada a ${numeroBr(num(p.multaAtrasoTeto, 10))}% (${percentualExtenso(num(p.multaAtrasoTeto, 10))} por cento), abatida do saldo devedor ou restituída.
8.2. Persistindo o atraso por mais de 90 (noventa) dias, o INVESTIDOR poderá rescindir o Contrato sem incidência da retenção da Cláusula 22, com restituição dos valores aportados, deduzidos os custos comprovadamente incorridos e os equipamentos já adquiridos, que lhe serão entregues.

CLÁUSULA 9 – DO PARECER DE ACESSO
9.1. Cabe à CONTRATADA elaborar, protocolar e conduzir a Solicitação de Acesso junto à DISTRIBUIDORA, respondendo pelas exigências documentais e técnicas do projeto.
9.2. Havendo indeferimento não sanável, ou exigência de obras de reforço de rede cujo custo exceda ${valorEmReais(num(p.limiteReforco))}, qualquer das Partes poderá rescindir este Contrato sem ônus, restituindo-se ao INVESTIDOR os valores aportados, deduzidos os custos comprovadamente incorridos.
9.3. Excedido o limite e havendo interesse do INVESTIDOR em prosseguir, o custo do reforço correrá por sua conta, mediante aditivo.

CAPÍTULO IV — TITULARIDADE E EXPLORAÇÃO

CLÁUSULA 10 – DA SOCIEDADE DE PROPÓSITO ESPECÍFICO
10.1. A usina será de titularidade de Sociedade de Propósito Específico com 100% (cem por cento) de participação do INVESTIDOR.
10.2. Estando a SPE já constituída na data de assinatura, ela figura como CONTRATANTE, conforme preâmbulo.
10.3. Não estando constituída, o INVESTIDOR obriga-se a constituí-la até a conclusão da obra, assumindo pessoalmente, até lá, as obrigações deste Contrato, que serão automaticamente sub-rogadas à SPE mediante termo de adesão.

CLÁUSULA 11 – DA DESTINAÇÃO DA ENERGIA
11.1. A energia gerada poderá ser destinada, a critério exclusivo do INVESTIDOR, a geração compartilhada, autoconsumo remoto ou outra modalidade admitida pela Lei nº 14.300/2022.
11.2. A ASSOCIAÇÃO oferece o serviço de gestão dos créditos de energia. A contratação é facultativa, não condiciona este Contrato e pode ser dispensada sem qualquer ônus ou alteração de preço.
11.3. Optando o INVESTIDOR pela contratação, a relação será regida pelo Contrato de Administração e Gestão de Créditos Energéticos, celebrado diretamente com a ASSOCIAÇÃO.

CLÁUSULA 12 – DA REMUNERAÇÃO DA ASSOCIAÇÃO E DO REPASSE
12.1. Contratada a gestão, a remuneração da ASSOCIAÇÃO é a prevista no Contrato de Gestão.
12.2. O INVESTIDOR declara ter recebido e lido o Contrato de Gestão, que integra este instrumento como Anexo I, antes da assinatura.
12.3. O repasse observará o regime do Contrato de Gestão: ocorre somente após a compensação financeira dos pagamentos dos consumidores, encerrado o ciclo de apuração. Energia gerada, energia compensada na DISTRIBUIDORA e boleto emitido não constituem, isolada ou conjuntamente, fato gerador de repasse.

CLÁUSULA 13 – DOS CUSTOS OPERACIONAIS
13.1. São de responsabilidade do INVESTIDOR: contabilidade e obrigações acessórias da SPE, tributos incidentes sobre sua receita e emissão dos documentos fiscais.
13.2. Os encargos da DISTRIBUIDORA relativos à unidade geradora — custo de disponibilidade, demanda contratada, TUSD-G e a parcela não compensável da TUSD Fio B — são de responsabilidade do INVESTIDOR e, contratada a gestão, serão pagos pela ASSOCIAÇÃO por conta e ordem do INVESTIDOR e deduzidos do repasse, na forma da cláusula de deduções do Contrato de Gestão, mediante demonstrativo acompanhado da fatura e do comprovante de pagamento.

CAPÍTULO V — ÁREA, O&M E SEGURO

CLÁUSULA 14 – DO ARRENDAMENTO DA ÁREA
14.1. A usina será instalada em área de ${areaM2 ? `${numeroBr(areaM2)} m²` : '_______ m²'} objeto de Contrato de Arrendamento celebrado entre o INVESTIDOR e o proprietário da área, que integra este instrumento como Anexo II.
14.2. Valor do arrendamento: ${valorEmReais(aluguel)} mensais, reajustados anualmente na forma do respectivo contrato. Prazo: 10 (dez) anos, renovável por igual período.
14.3. O INVESTIDOR declara ter recebido e lido o Contrato de Arrendamento, inclusive suas cláusulas de multa rescisória, de vigência em caso de alienação e de propriedade da usina, antes da assinatura deste.
14.4. Declaração de parte relacionada. O INVESTIDOR declara ciência de que a área é de propriedade de sócio ou pessoa ligada ao GRUPO B2W, e que as condições praticadas correspondem a valores de mercado para a região e finalidade.

CLÁUSULA 15 – DA OPÇÃO DE COMPRA DO IMÓVEL
${opcaoImovel}

CLÁUSULA 16 – DA OPERAÇÃO E MANUTENÇÃO
16.1. A CONTRATADA oferece serviços de operação e manutenção da usina, de contratação facultativa, regidos por Contrato de Administração e Manutenção (O&M) próprio, com prazo inicial de 12 (doze) meses.
16.2. O INVESTIDOR pode contratar terceiro ou executar por conta própria a manutenção, hipótese em que apresentará plano de manutenção compatível com as exigências de garantia dos fabricantes.

CLÁUSULA 17 – DO SEGURO
17.1. A CONTRATADA contratará, em nome e por conta do INVESTIDOR, apólice de seguro da usina pelo período inicial de 12 (doze) meses, com cobertura mínima para roubo, furto, incêndio e vendaval, entregando cópia da apólice.
17.2. A renovação após esse período é de responsabilidade do INVESTIDOR, que deverá manter a usina segurada durante toda a vigência do arrendamento e comprovar a renovação quando solicitado.

CAPÍTULO VI — GARANTIAS, RISCOS E TRANSFERÊNCIA

CLÁUSULA 18 – DA GARANTIA DOS EQUIPAMENTOS E DA INSTALAÇÃO
18.1. Os equipamentos têm a garantia dos respectivos fabricantes, cujos termos serão entregues ao INVESTIDOR no comissionamento.
18.2. A CONTRATADA garante os serviços de instalação e montagem pelo prazo de ${num(p.garantiaInstalacaoMeses, 12)} (${porExtenso(num(p.garantiaInstalacaoMeses, 12))}) meses contados do comissionamento, respondendo por vícios de execução nesse período.

CLÁUSULA 19 – DOS RISCOS DO INVESTIMENTO
19.1. O INVESTIDOR declara ciência de que o empreendimento envolve riscos inerentes à geração distribuída, incluindo:
(a) variação da geração por condições climáticas e de irradiância;
(b) alterações regulatórias, notadamente a incidência escalonada da TUSD Fio B (Lei nº 14.300/2022) e mudanças de enquadramento;
(c) condições de mercado e de ocupação da capacidade de rateio;
(d) o risco de crédito dos consumidores, que, nos termos do Contrato de Gestão, é integral e exclusivo do titular da usina, não respondendo a ASSOCIAÇÃO pelo adimplemento das faturas nem garantindo volume de compensação, rentabilidade ou ocupação.
19.2. Nenhuma projeção, simulação ou estimativa de retorno eventualmente apresentada constitui garantia de resultado.

CLÁUSULA 20 – DA TRANSFERÊNCIA DA USINA
20.1. O INVESTIDOR poderá vender, transferir, dar em garantia ou transmitir por herança a usina ou as quotas da SPE.
20.2. A alienação fica condicionada à assunção pelo adquirente dos contratos acessórios vigentes — Contrato de Gestão, Contrato de Arrendamento e O&M, conforme aplicável — mediante termo de sub-rogação firmado antes da transferência.
20.3. Recusando-se o adquirente a assumir qualquer dos contratos acessórios, a alienação poderá ocorrer, ficando o INVESTIDOR obrigado a denunciar o respectivo contrato na forma nele prevista, respeitados prazos de aviso prévio e de transição.

CLÁUSULA 21 – DO DIREITO DE PREFERÊNCIA
21.1. Em caso de alienação da usina ou das quotas da SPE a terceiro, a B2W PROJETOS terá direito de preferência, em igualdade de condições.
21.2. O INVESTIDOR notificará por escrito, com a proposta de terceiro, e a CONTRATADA terá 30 (trinta) dias para exercer. Decorrido o prazo em silêncio, a preferência é tida por não exercida e a alienação segue livre.

CLÁUSULA 22 – DA RESCISÃO
22.1. Por iniciativa do INVESTIDOR, sem justa causa: antes da aquisição de equipamentos, retenção de ${numeroBr(num(p.retencaoRescisao, 10))}% do valor aportado, a título de projeto e engenharia executados; após a aquisição de equipamentos, reembolso dos custos comprovadamente incorridos, mais ${numeroBr(num(p.retencaoRescisao, 10))}% sobre o saldo restituível, sendo os equipamentos adquiridos entregues ao INVESTIDOR.
22.2. Por iniciativa da CONTRATADA, sem justa causa: restituição integral dos valores aportados, corrigidos pelo IPCA, acrescida de multa de ${numeroBr(num(p.retencaoRescisao, 10))}% (${percentualExtenso(num(p.retencaoRescisao, 10))} por cento).
22.3. Por descumprimento: a parte prejudicada notificará a infratora para sanar em 15 (quinze) dias; persistindo, o contrato poderá ser rescindido de pleno direito, sem prejuízo de perdas e danos comprovados.
22.4. Aplica-se a Cláusula 8.2 quando a rescisão decorrer de atraso da CONTRATADA.

CAPÍTULO VII — DISPOSIÇÕES GERAIS

CLÁUSULA 23 – DA CONFIDENCIALIDADE E DA PROTEÇÃO DE DADOS
23.1. As Partes obrigam-se a manter sigilo sobre condições comerciais, dados técnicos e informações de clientes a que tiverem acesso.
23.2. O tratamento de dados pessoais observará a Lei nº 13.709/2018, restrito às finalidades deste Contrato e dos contratos acessórios.

CLÁUSULA 24 – DA INDEPENDÊNCIA DAS PARTES E DOS CONTRATOS
24.1. Este Contrato não cria sociedade, consórcio, mandato ou vínculo empregatício entre as Partes, nem responsabilidade solidária por obrigações uma da outra.
24.2. Este Contrato é autônomo em relação aos contratos de gestão, de arrendamento e de O&M. O inadimplemento ou a rescisão de qualquer deles não autoriza, por si, a suspensão, a compensação ou a retenção de obrigações deste Contrato, por nenhuma das Partes.

CLÁUSULA 25 – DA ASSINATURA ELETRÔNICA
25.1. As Partes reconhecem a validade da assinatura eletrônica, nos termos da MP nº 2.200-2/2001 e da Lei nº 14.063/2020, aceitando como prova os registros de auditoria da plataforma utilizada.

CLÁUSULA 26 – DOS ANEXOS
Integram este Contrato: Anexo I — Contrato de Administração e Gestão de Créditos Energéticos, se contratado; Anexo II — Contrato de Arrendamento de Área; Anexo III — Contrato de O&M, se contratado; Anexo IV — Memorial descritivo e cronograma físico; Anexo V — Procuração para representação junto à DISTRIBUIDORA, firmada pelo INVESTIDOR em instrumento próprio.

CLÁUSULA 27 – DO FORO
27.1. Fica eleito o foro da comarca de ${foro}, com renúncia a qualquer outro, por mais privilegiado que seja.

${cidadeUfDe(usina)}, ${dataPorExtenso()}.

________________________________________
${ou(supplier?.name)}
${rotuloDocumento(supplier?.cnpj)} ${ou(supplier?.cnpj)} — Contratante

________________________________________
B2W PROJETOS & SOLUÇÕES SOLARES LTDA
CNPJ 34.999.115/0002-34 — Contratada

${temInterveniente ? `${blocoAssinaturas(area, 'Interveniente Anuente')}

` : ''}TESTEMUNHAS:

1. ______________________________  Nome: __________________  CPF: ______________

2. ______________________________  Nome: __________________  CPF: ______________`;
};

// ============================================================
// 2. ARRENDAMENTO
// ============================================================

export const montarArrendamento = ({ usina, supplier, area } = {}, opts = {}) => {
    const p = { ...DEFAULTS_USINA, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined && v !== null && v !== '')) };

    const areaM2 = num(area?.area_m2);
    const aluguel = num(area?.valor_aluguel);
    const dia = num(area?.dia_pagamento, 5);
    const indice = ou(area?.indice_reajuste, 'IPCA');
    const comarca = ou(area?.comarca || p.foro || cidadeUfDe(area), cidadeUfDe(area));
    const precoOpcao = num(p.valorOpcaoImovel) || num(area?.valor_opcao_imovel);

    const precoTexto = precoOpcao > 0
        ? `R$ ${moeda(precoOpcao)}${extensoReais(precoOpcao) ? ` (${extensoReais(precoOpcao)})` : ''}`
        : '';

    const clausula83 = precoOpcao > 0
        ? `8.3. Fica conferida ao ARRENDATÁRIO, e expressamente outorgada pelo ARRENDANTE, a opção irrevogável e irretratável de compra da área objeto deste contrato (ou do imóvel em sua totalidade, conforme a titularidade e desmembramento formal), a ser exercida nos seguintes termos:

(a) Prazo Determinado (até 60 meses): Durante os primeiros 60 (sessenta) meses contados da data de assinatura deste contrato, o ARRENDANTE compromete-se a vender a área ao ARRENDATÁRIO pelo preço fixo de ${precoTexto};

(b) Critério de Correção: O valor indicado na alínea "a" será corrigido monetariamente a contar da data de assinatura deste contrato até a data da formalização da notificação de exercício da compra, pela variação acumulada do IGP-M/FGV (Índice Geral de Preços do Mercado) ou, na sua falta ou vedação legal, pelo IPCA/IBGE;

(c) Exercício após 60 meses: Transcorrido o prazo de 60 (sessenta) meses sem que o ARRENDATÁRIO tenha exercido a opção de compra pelo preço prefixado, a aquisição do imóvel ficará a critério exclusivo do ARRENDATÁRIO mediante proposta voluntária, ficando a aceitação e o preço sujeitos à livre negociação entre as Partes, permanecendo vigentes as condições locatícias e o direito de preferência legal.`
        : `8.3. O ARRENDATÁRIO tem direito de preferência na aquisição do imóvel, em igualdade de condições com terceiros, exercível em 30 (trinta) dias contados do recebimento da proposta por escrito.`;

    return `CONTRATO DE ARRENDAMENTO DE ÁREA PARA GERAÇÃO DISTRIBUÍDA

(I). ARRENDANTE: ${qualificaArrendantes(area)};

(II). ARRENDATÁRIO: ${qualificaInvestidor(supplier)}.

CLÁUSULA 1 – DO OBJETO
1.1. O ARRENDANTE arrenda ao ARRENDATÁRIO área de ${areaM2 ? `${numeroBr(areaM2)} m²` : '_______ m²'}, integrante do imóvel matriculado sob o nº ${ou(area?.matricula)} no ${ou(area?.cartorio)}, situado em ${enderecoDe({ address: area?.endereco })}${area?.coordenadas ? `, coordenadas ${area.coordenadas}` : ''}.
1.2. A área é entregue nua, sem benfeitorias, e destina-se exclusivamente à instalação, operação e manutenção da central geradora fotovoltaica ${ou(usina?.name, 'do ARRENDATÁRIO')} em geração distribuída.
1.3. Integra este contrato, como Anexo I, a certidão de matrícula atualizada do imóvel, com a delimitação da área arrendada.

CLÁUSULA 2 – DO PRAZO
2.1. O prazo é de 10 (dez) anos contados da assinatura.
2.2. Ao término, renova-se automaticamente por mais 10 (dez) anos, salvo oposição escrita de qualquer das Partes com antecedência mínima de 90 (noventa) dias.

CLÁUSULA 3 – DO VALOR E DO REAJUSTE
3.1. O valor mensal é de ${valorEmReais(aluguel)}, pago até o dia ${dia} (${porExtenso(dia)}) de cada mês, referente ao mês anterior de utilização${area?.mes_inicio ? `, com início em ${area.mes_inicio}` : ''}.
3.2. O valor será corrigido anualmente, na data de aniversário do início do pagamento, pela variação acumulada do ${indice}, ou, na sua extinção, por índice que o substitua.
3.3. O atraso no pagamento sujeita o ARRENDATÁRIO a multa de 2% (dois por cento), juros de 1% (um por cento) ao mês e correção monetária.

CLÁUSULA 4 – DA PROPRIEDADE DA USINA
4.1. A central geradora fotovoltaica, suas estruturas de fixação, módulos, inversores, cabeamento, abrigo técnico, cercamento, sistema de monitoramento e demais equipamentos são e permanecem bens móveis de propriedade exclusiva do ARRENDATÁRIO, não se incorporando ao imóvel a qualquer título.
4.2. As benfeitorias necessárias ou úteis eventualmente realizadas na área — excluída a usina e seus componentes, na forma do item 4.1 — não serão indenizáveis, incorporando-se ao imóvel.
4.3. Ao término do contrato, o ARRENDATÁRIO poderá remover a usina no prazo de 90 (noventa) dias, restituindo a área em condições de uso, ressalvado o desgaste natural.
4.4. O ARRENDANTE declara que a usina não integra a garantia de quaisquer obrigações suas, e obriga-se a apresentar este contrato em caso de constrição judicial que a atinja.

CLÁUSULA 5 – DAS OBRIGAÇÕES DO ARRENDANTE
5.1. São obrigações do ARRENDANTE:
(a) entregar a área livre e desembaraçada de ônus, gravames e ocupantes;
(b) garantir o uso pacífico da área durante toda a vigência;
(c) prestar as informações e documentos necessários à instalação e operação da usina, inclusive para licenciamento e para a solicitação de acesso à distribuidora;
(d) não praticar, nem permitir que terceiros pratiquem, atos que causem sombreamento, obstrução de acesso ou interferência na geração;
(e) comunicar de imediato qualquer ação, penhora, desapropriação ou oneração que recaia sobre o imóvel;
(f) manter em dia os tributos e encargos incidentes sobre a propriedade do imóvel, notadamente ITR/IPTU.

CLÁUSULA 6 – DAS OBRIGAÇÕES DO ARRENDATÁRIO
6.1. São obrigações do ARRENDATÁRIO:
(a) utilizar a área exclusivamente para a finalidade da Cláusula 1;
(b) pagar o arrendamento nos prazos ajustados;
(c) manter a área em bom estado de conservação e limpeza, respondendo por danos que causar;
(d) obter as licenças, alvarás e autorizações necessárias, arcando com os respectivos custos;
(e) manter a usina segurada durante toda a vigência, com cobertura mínima para incêndio, danos elétricos, vendaval e responsabilidade civil, comprovando a apólice quando solicitado;
(f) restituir a área ao término, observado o prazo de remoção da Cláusula 4.3.

CLÁUSULA 7 – DO ACESSO E DA PASSAGEM
7.1. Fica constituída, a título gratuito e pelo prazo deste contrato, servidão de acesso de pessoas e veículos à área arrendada, pelas vias internas do imóvel, para fins de construção, operação, manutenção, vigilância e remoção da usina.
7.2. Fica igualmente constituída servidão de passagem para cabos, eletrodutos, aterramento e demais infraestruturas de conexão, desde a área arrendada até o ponto de entrega da distribuidora.
7.3. As servidões acompanham o imóvel e obrigam eventuais adquirentes, na forma da Cláusula 8.

CLÁUSULA 8 – DA VIGÊNCIA EM CASO DE ALIENAÇÃO E DA AVERBAÇÃO
8.1. Em caso de alienação do imóvel a qualquer título, este contrato permanece em vigor e obriga o adquirente, que se sub-roga em todos os direitos e obrigações do ARRENDANTE.
8.2. O ARRENDANTE obriga-se a averbar este contrato na matrícula do imóvel em até 30 (trinta) dias da assinatura, arcando com os emolumentos, e a fazer constar a cláusula de vigência em qualquer instrumento de alienação, promessa ou oneração.
${clausula83}
8.4. Descumprido o dever de averbação e sobrevindo alienação que resulte em desocupação, aplica-se ao ARRENDANTE a indenização da Cláusula 9.2.

CLÁUSULA 9 – DA RESCISÃO E DAS PERDAS E DANOS
9.1. Rescisão antecipada sem justa causa pelo ARRENDATÁRIO: multa equivalente a 12 (doze) alugueres vigentes na data da rescisão, observado o aviso prévio de 90 (noventa) dias.
9.2. Rescisão antecipada sem justa causa pelo ARRENDANTE, ou desocupação por descumprimento das Cláusulas 5 ou 8: além da multa de 12 (doze) alugueres, o ARRENDANTE indenizará o ARRENDATÁRIO pelo valor residual da usina, apurado por depreciação linear em 25 (vinte e cinco) anos sobre o valor de aquisição, acrescido dos custos comprovados de desmontagem, remoção e reinstalação.
9.3. Rescisão por descumprimento: a parte prejudicada notificará a infratora para sanar em 15 (quinze) dias; persistindo, o contrato poderá ser rescindido de pleno direito, sem prejuízo das perdas e danos comprovados.
9.4. Extinção sem ônus: o contrato extingue-se sem multa para qualquer das Partes em caso de (i) indeferimento definitivo do acesso pela distribuidora, (ii) desapropriação da área, (iii) sinistro que inviabilize a operação e não seja coberto por seguro, ou (iv) impossibilidade regulatória superveniente.

CLÁUSULA 10 – DA DESAPROPRIAÇÃO
10.1. Sobrevindo desapropriação total ou parcial que inviabilize a operação, o contrato extingue-se sem multa, cabendo a cada Parte a indenização correspondente ao seu respectivo bem: ao ARRENDANTE pelo imóvel, ao ARRENDATÁRIO pela usina e pelos custos de remoção.

CLÁUSULA 11 – DA CESSÃO
11.1. O ARRENDATÁRIO poderá ceder este contrato ao adquirente da usina ou das quotas da SPE, mediante comunicação escrita ao ARRENDANTE, permanecendo íntegras as demais condições.

CLÁUSULA 12 – DA PROTEÇÃO DE DADOS E DA ASSINATURA ELETRÔNICA
12.1. O tratamento de dados pessoais observará a Lei nº 13.709/2018, restrito às finalidades deste contrato.
12.2. As Partes reconhecem a validade da assinatura eletrônica, nos termos da MP nº 2.200-2/2001 e da Lei nº 14.063/2020.

CLÁUSULA 13 – DO FORO
13.1. Fica eleito o foro da comarca da situação do imóvel, ${comarca}, com renúncia a qualquer outro.

${cidadeUfDe(area)}, ${dataPorExtenso()}.

${blocoAssinaturas(area, 'Arrendante')}

________________________________________
${ou(supplier?.name)}
${rotuloDocumento(supplier?.cnpj)} ${ou(supplier?.cnpj)} — Arrendatário

TESTEMUNHAS:

1. ______________________________  Nome: __________________  CPF: ______________

2. ______________________________  Nome: __________________  CPF: ______________

ANEXO I — Certidão de matrícula atualizada do imóvel, com delimitação da área arrendada.`;
};

// ============================================================
// 3. O&M
// ============================================================

export const montarOM = ({ usina, supplier, servicoOM } = {}, opts = {}) => {
    const p = { ...DEFAULTS_USINA, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined && v !== null && v !== '')) };
    const v = servicoOM || {};

    const modulos = num(usina?.qtd_modulos);
    const inversores = num(p.qtdInversores, 1);
    const porModulo = num(v.valorModulo);
    const porInversor = num(v.valorInversor);
    const mensal = modulos * porModulo + inversores * porInversor;
    const prazoMeses = num(v.prazoMeses, 12);
    const foro = ou(p.foro || cidadeUfDe(usina), cidadeUfDe(usina));

    return `CONTRATO DE ADMINISTRAÇÃO E MANUTENÇÃO DE USINA FOTOVOLTAICA (O&M)

(I). CONTRATANTE: ${qualificaInvestidor(supplier)};

(II). CONTRATADA: ${B2W_PROJETOS}.

CLÁUSULA 1 – DO OBJETO
1.1. Prestação de serviços de administração e manutenção da central geradora fotovoltaica ${ou(usina?.name)}, de titularidade da CONTRATANTE, com ${numeroBr(num(usina?.potencia_kwp))} kWp, composta por ${modulos || '_____'} módulos e ${inversores} inversor(es), situada em ${enderecoDe(usina)}, com o objetivo de preservar o funcionamento, a eficiência e a longevidade do sistema.

CLÁUSULA 2 – DO ESCOPO DOS SERVIÇOS
2.1. Os serviços compreendem:
(a) manutenção preventiva ${ou(v.periodicidadePreventiva, 'trimestral')}, com análise e medição de parâmetros elétricos e operacionais, inspeção de estrutura, conexões, aterramento e dispositivos de proteção;
(b) limpeza da área e roçagem, evitando vegetação que sombreie os módulos ou dificulte acesso e segurança;
(c) limpeza dos módulos com periodicidade ${ou(v.periodicidadeLimpeza, 'semestral')};
(d) acompanhamento remoto da geração por meio do sistema de monitoramento;
(e) acionamento e acompanhamento de garantias junto a fabricantes ou representantes, para reparo ou substituição de componentes defeituosos;
(f) acionamento e acompanhamento de sinistros junto às seguradoras;
(g) representação junto à distribuidora para solicitação de reparos na rede que afetem a operação, e acompanhamento das providências.
2.2. Não estão incluídos nos serviços, salvo aditivo: manutenção corretiva, peças de reposição, mão de obra de substituição de equipamentos, adequações exigidas por alteração normativa, reparo de danos por caso fortuito, força maior, vandalismo ou terceiros, e obras civis.
2.3. Os serviços não incluídos serão previamente orçados e executados somente mediante aprovação escrita da CONTRATANTE.

CLÁUSULA 3 – DO ATENDIMENTO
3.1. Identificada, pelo monitoramento ou por comunicação da CONTRATANTE, falha que reduza ou interrompa a geração, a CONTRATADA iniciará a apuração em até ${num(v.prazoApuracaoHoras, 24)} (${porExtenso(num(v.prazoApuracaoHoras, 24))}) horas úteis e informará o diagnóstico e o plano de ação em até ${num(v.prazoDiagnosticoDias, 5)} (${porExtenso(num(v.prazoDiagnosticoDias, 5))}) dias úteis.
3.2. Os prazos referem-se à atuação da CONTRATADA e não abrangem o tempo de resposta de fabricantes, seguradoras ou da distribuidora.

CLÁUSULA 4 – DO RELATÓRIO MENSAL
4.1. A CONTRATADA disponibilizará à CONTRATANTE, mensalmente, relatório contendo: energia gerada no período, disponibilidade do sistema, ocorrências registradas, manutenções executadas e pendências.
4.2. O relatório será fornecido em formato que permita conciliação com os registros da distribuidora e com o fechamento mensal da gestão de créditos, quando contratada.

CLÁUSULA 5 – DO VALOR E DA FORMA DE PAGAMENTO
5.1. O valor mensal é composto por: (a) ${valorEmReais(porModulo)} por módulo fotovoltaico instalado; e (b) ${valorEmReais(porInversor)} por inversor instalado.
5.2. Na data de assinatura, o valor mensal totaliza ${valorEmReais(mensal)}.
5.3. A cobrança será emitida até o dia 5 (cinco) de cada mês, referente aos serviços do mês anterior.
5.4. O valor será corrigido anualmente, na data de aniversário do contrato, pela variação acumulada do ${ou(v.indiceReajuste, 'IPCA')}, ou índice que o substitua.
5.5. O atraso sujeita a CONTRATANTE a multa de 2% (dois por cento), juros de 1% (um por cento) ao mês e correção monetária.

CLÁUSULA 6 – DO ACESSO À USINA
6.1. A CONTRATANTE assegurará à CONTRATADA e a seus prepostos o acesso à usina para execução dos serviços, respondendo pela obtenção das autorizações necessárias junto ao proprietário da área ou ao condomínio.
6.2. Impedido o acesso por causa não imputável à CONTRATADA, suspendem-se os prazos da Cláusula 3 e afasta-se sua responsabilidade pelos efeitos da não execução no período.

CLÁUSULA 7 – DA ISENÇÃO POR LUCROS CESSANTES
7.1. A CONTRATADA não responde por lucros cessantes nem por danos indiretos decorrentes de paralisação temporária da geração, seja por processo de garantia, sinistro, reparo na rede da distribuidora ou qualquer interrupção não causada por dolo ou culpa exclusiva sua.
7.2. A CONTRATADA empregará todos os esforços razoáveis para minimizar o tempo de inatividade e restabelecer a geração com diligência e presteza.

CLÁUSULA 8 – DA RESPONSABILIDADE DA CONTRATADA
8.1. A CONTRATADA responde pelos danos que causar à usina por dolo ou culpa na execução dos serviços, limitada sua responsabilidade, salvo dolo, ao valor equivalente a 12 (doze) mensalidades vigentes.
8.2. A CONTRATADA manterá seus profissionais habilitados e observará as normas técnicas e de segurança aplicáveis, respondendo pelos encargos trabalhistas e previdenciários de sua equipe, sem vínculo com a CONTRATANTE.

CLÁUSULA 9 – DO PRAZO
9.1. Vigência de ${prazoMeses} (${porExtenso(prazoMeses)}) meses contados da assinatura, renovável automaticamente por iguais períodos, salvo manifestação escrita de qualquer das Partes com antecedência mínima de 30 (trinta) dias do término.

CLÁUSULA 10 – DA RESCISÃO
10.1. Qualquer das Partes poderá rescindir no vencimento, com aviso prévio escrito de 30 (trinta) dias, sem multa, desde que não haja pendências financeiras ou de serviços em aberto.
10.2. A rescisão antes do término do período inicial, sem justa causa, sujeita a parte que lhe der causa ao pagamento de 3 (três) mensalidades vigentes.
10.3. Em caso de descumprimento, a parte prejudicada notificará a infratora para sanar em 15 (quinze) dias; persistindo, o contrato poderá ser rescindido de pleno direito, sem prejuízo das perdas e danos comprovados.
10.4. Rescindido o contrato, a CONTRATADA entregará à CONTRATANTE, em até 15 (quinze) dias, os acessos ao sistema de monitoramento, o histórico de geração e o relatório de pendências.

CLÁUSULA 11 – DA CESSÃO E DA INDEPENDÊNCIA
11.1. Alienada a usina ou as quotas da SPE, este contrato poderá ser cedido ao adquirente mediante comunicação escrita, permanecendo íntegras as demais condições.
11.2. Este contrato é autônomo em relação aos contratos de compra e venda, de arrendamento e de gestão de créditos. O inadimplemento ou a rescisão de qualquer deles não autoriza, por si, a suspensão, a compensação ou a retenção de obrigações deste contrato.

CLÁUSULA 12 – DA PROTEÇÃO DE DADOS E DA ASSINATURA ELETRÔNICA
12.1. O tratamento de dados pessoais observará a Lei nº 13.709/2018, restrito às finalidades deste contrato.
12.2. As Partes reconhecem a validade da assinatura eletrônica, nos termos da MP nº 2.200-2/2001 e da Lei nº 14.063/2020.

CLÁUSULA 13 – DO FORO
13.1. Fica eleito o foro da comarca de ${foro}, com renúncia a qualquer outro.

${cidadeUfDe(usina)}, ${dataPorExtenso()}.

________________________________________
${ou(supplier?.name)}
${rotuloDocumento(supplier?.cnpj)} ${ou(supplier?.cnpj)} — Contratante

________________________________________
B2W PROJETOS & SOLUÇÕES SOLARES LTDA
CNPJ 34.999.115/0002-34 — Contratada

TESTEMUNHAS:

1. ______________________________  Nome: __________________  CPF: ______________

2. ______________________________  Nome: __________________  CPF: ______________`;
};

// ============================================================
// 4. LOCAÇÃO DA USINA À ASSOCIAÇÃO
// ============================================================

/**
 * Contrato de locação da usina: o investidor (proprietário) loca a usina à
 * Associação, que fica com a posse direta, a titularidade da UG e a
 * destinação dos créditos, e paga aluguel.
 *
 * Referência: modelo de locação de mercado (Anexo III do contrato de
 * parceria + locação da Alexandria), reduzido ao que é inerente ao nosso
 * modelo. Ficaram de fora, de propósito: interveniente anuente, créditos de
 * carbono, propriedade intelectual, multa prefixada de confidencialidade
 * (a escolha do dono, no NDA, foi sem multa prefixada) e anticorrupção em
 * cláusula própria.
 *
 * Três pontos conversam com os demais contratos e não se mexem sozinhos:
 *  - o compra e venda (12.1, 12.3 e 13.2) remete a este contrato a
 *    remuneração do investidor e os encargos da distribuidora na UG;
 *  - o arrendamento da área (Cláusulas 4 e 11) faz da usina bem móvel do
 *    investidor e só autoriza ceder o contrato ao adquirente da usina — por
 *    isso a Cláusula 2 daqui exige a anuência do arrendante quando o
 *    arrendamento a pedir;
 *  - o Contrato de Gestão remunera por repasse; na mesma usina, durante a
 *    locação, vale só o aluguel (Cláusula 5.6), para não pagar duas vezes
 *    pela mesma energia.
 */
export const montarLocacao = ({ usina, supplier, area } = {}, opts = {}) => {
    const p = { ...DEFAULTS_USINA, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined && v !== null && v !== '')) };

    const aluguel = num(p.valorAluguelLocacao);
    const prazo = Math.max(1, Math.floor(num(p.prazoLocacaoMeses, 48)));
    const diasPagamento = Math.max(1, Math.floor(num(p.prazoPagamentoLocacaoDias, 30)));
    const multaPct = num(p.multaRescisaoLocacaoPct, 50);
    const foro = ou(p.foro, 'Caraí/MG');

    const potencia = num(usina?.potencia_kwp);
    const modulos = num(usina?.qtd_modulos);
    const potModulo = num(usina?.potencia_modulos_w);
    const potInversor = num(usina?.potencia_inversor_w);
    const qtdInv = Math.max(1, num(usina?.qtd_inversores, 1) || num(p.qtdInversores, 1));
    const distribuidora = ou(usina?.concessionaria, 'a distribuidora local');
    const ug = ou(usina?.unidade_geradora);
    const areaM2 = num(area?.area_m2);

    const aluguelTexto = aluguel > 0
        ? `${valorEmReais(aluguel)}${extensoReais(aluguel) ? ` (${extensoReais(aluguel)})` : ''}`
        : 'R$ ________';

    const descricaoUsina = [
        potencia ? `potência instalada de ${numeroBr(potencia)} kWp` : null,
        modulos ? `${modulos} (${porExtenso(modulos)}) módulos fotovoltaicos${potModulo ? ` de ${numeroBr(potModulo)} W` : ''}` : null,
        potInversor ? `${qtdInv > 1 ? `${qtdInv} inversores` : 'inversor'}${usina?.fabricante_inversor ? ` ${usina.fabricante_inversor}` : ''} totalizando ${numeroBr(potInversor / 1000)} kW` : null
    ].filter(Boolean).join(', ');

    return `CONTRATO DE LOCAÇÃO DE USINA FOTOVOLTAICA

(I). LOCATÁRIA: ASSOCIAÇÃO DE USINAS B2W ENERGIA, associação de direito privado, CNPJ 64.561.352/0001-07, com sede na Praça Apolinário Barbosa, 86, 1º andar – Centro, Caraí/MG, CEP 39810-000, neste ato representada na forma do seu Estatuto Social por seu presidente ("LOCATÁRIA" ou "ASSOCIAÇÃO");

(II). LOCADOR: ${qualificaInvestidor(supplier)}, proprietário(a) da usina descrita na Cláusula 1 ("LOCADOR").

CLÁUSULA 1 – DO OBJETO
1.1. O LOCADOR loca à LOCATÁRIA a central geradora fotovoltaica de geração distribuída denominada ${ou(usina?.name, '_______________')}, de sua propriedade, ${descricaoUsina ? `com ${descricaoUsina}, ` : ''}instalada em ${enderecoDe(usina)} e vinculada à unidade geradora nº ${ug} da ${distribuidora} (a "USINA"), descrita no Anexo I.
1.2. A locação compreende a posse direta da USINA e o direito de uso da área em que está instalada, na medida necessária à sua operação, na forma da Cláusula 2.
1.3. A LOCATÁRIA utilizará a USINA exclusivamente para a geração de energia elétrica no Sistema de Compensação de Energia Elétrica (SCEE), nos termos da Lei nº 14.300/2022 e das Resoluções Normativas ANEEL nº 1.000/2021 e nº 1.059/2023, sendo vedada outra destinação sem autorização escrita do LOCADOR.
1.4. Trata-se de locação de bem móvel, regida pelos arts. 565 e seguintes do Código Civil. A locação não transfere a propriedade da USINA nem de qualquer de seus componentes.

CLÁUSULA 2 – DA ÁREA E DO ACESSO
2.1. A USINA está instalada em área${areaM2 ? ` de ${numeroBr(areaM2)} m²` : ''} do imóvel ${area?.matricula ? `matriculado sob o nº ${area.matricula}${area?.cartorio ? ` no ${area.cartorio}` : ''}` : 'objeto do contrato de arrendamento do LOCADOR'}, que o LOCADOR detém por contrato de arrendamento, integrante deste instrumento como Anexo II.
2.2. O LOCADOR assegura à LOCATÁRIA e a seus prepostos livre acesso à área e à USINA durante toda a vigência, para operação, inspeção, manutenção e leitura, e mantém o contrato de arrendamento regular e adimplente, respondendo pelo pagamento do respectivo aluguel.
2.3. Quando o contrato de arrendamento exigir a anuência do arrendante para a presente locação ou para o acesso da LOCATÁRIA, o LOCADOR a obterá por escrito antes da Data de Conexão.

CLÁUSULA 3 – DO PRAZO
3.1. O prazo da locação é de ${prazo} (${porExtenso(prazo)}) meses, contados da Data de Conexão.
3.2. Considera-se Data de Conexão o dia em que a ${distribuidora} aprovar a vistoria e liberar a USINA para injetar energia na rede, conforme documento da distribuidora, que as Partes registrarão por escrito.
3.3. Antes da Data de Conexão, este Contrato já obriga as Partes quanto aos atos necessários à conexão e à titularidade da unidade geradora, sem aluguel.
3.4. Não ocorrendo a Data de Conexão em até 12 (doze) meses da assinatura, qualquer das Partes poderá rescindir este Contrato sem ônus, mediante notificação escrita.
3.5. Findo o prazo, o Contrato se extingue, sem prorrogação automática. A prorrogação depende de aditivo escrito.

CLÁUSULA 4 – DA TITULARIDADE DA UNIDADE GERADORA
4.1. O LOCADOR autoriza a LOCATÁRIA a requerer e manter perante a ${distribuidora} a titularidade da unidade geradora da USINA, exclusivamente para sua participação no SCEE.
4.2. O LOCADOR fornecerá, no prazo exigido pela distribuidora, os documentos, informações e autorizações necessários, e não se oporá ao registro da LOCATÁRIA como titular.
4.3. A titularidade da unidade geradora em nome da LOCATÁRIA não altera a propriedade da USINA e de seus equipamentos, que permanecem do LOCADOR.
4.4. O LOCADOR não praticará, sem anuência da LOCATÁRIA, ato que altere a titularidade da unidade geradora ou comprometa seu enquadramento ou sua participação no SCEE.
4.5. Extinto este Contrato por qualquer causa, a LOCATÁRIA terá até 90 (noventa) dias para realocar os consumidores vinculados à USINA e devolver ao LOCADOR a titularidade da unidade geradora. Nesse período permanecem exigíveis o aluguel e as obrigações das Partes.

CLÁUSULA 5 – DA REMUNERAÇÃO
5.1. A LOCATÁRIA pagará ao LOCADOR aluguel mensal fixo de ${aluguelTexto}, pela locação da USINA e pelo uso da área.
5.2. O aluguel é devido a partir da Data de Conexão, de forma proporcional no primeiro mês. O primeiro pagamento ocorrerá após a leitura, pela distribuidora, da energia injetada pela USINA, e abrangerá o período já decorrido.
5.3. Os pagamentos seguintes serão mensais. Cada um será feito em até ${diasPagamento} (${porExtenso(diasPagamento)}) dias úteis contados do recebimento, pela LOCATÁRIA, da fatura da distribuidora relativa ao ciclo de leitura da energia gerada e compensada pela USINA.
5.4. O aluguel será reajustado a cada 12 (doze) meses, contados da Data de Conexão, pela variação do IPCA/IBGE ou, na sua extinção, por índice oficial que o substitua.
5.5. O atraso no pagamento sujeita a parte inadimplente a multa de 2% (dois por cento) sobre o valor em atraso, juros de 1% (um por cento) ao mês e correção pelo IPCA/IBGE.
5.6. O aluguel é a única remuneração do LOCADOR pela energia gerada pela USINA durante a locação. Havendo Contrato de Gestão de Créditos Energéticos entre as Partes, ele não se aplica a esta USINA no período da locação, e não se acumulam repasses sobre a mesma energia. O Contrato de Gestão segue regendo as demais usinas do LOCADOR.
5.7. O aluguel não é devido nos períodos em que a USINA não puder injetar energia por causa imputável ao LOCADOR, incluindo defeito, falta de manutenção ou sinistro, e será pago proporcionalmente aos dias de disponibilidade.
5.8. O LOCADOR emitirá o documento fiscal ou recibo do aluguel. Cada Parte responde pelos próprios tributos, e a LOCATÁRIA efetuará as retenções na fonte exigidas pela legislação.

CLÁUSULA 6 – DOS ENCARGOS DA DISTRIBUIDORA
6.1. Os encargos da distribuidora relativos à unidade geradora, notadamente custo de disponibilidade, demanda contratada, TUSD-G e a parcela não compensável da TUSD Fio B, são de responsabilidade da LOCATÁRIA enquanto durar a locação, na qualidade de titular da unidade geradora, e foram considerados na fixação do aluguel.

CLÁUSULA 7 – DAS OBRIGAÇÕES DO LOCADOR
7.1. Cabe ao LOCADOR:
(a) manter a USINA livre de ônus, gravames e litígios que comprometam o uso pacífico pela LOCATÁRIA;
(b) arcar com a manutenção preventiva e corretiva da USINA e com a reposição de equipamentos, mantendo-a em condições regulares de geração, podendo contratar a operação e manutenção com terceiro ou com a B2W PROJETOS, em contrato próprio;
(c) manter a USINA segurada durante a locação, com cobertura mínima para roubo, furto, incêndio e vendaval, comprovando a apólice quando solicitado;
(d) obter e manter as licenças e autorizações exigidas para a USINA, e cumprir a legislação aplicável;
(e) responder pelos tributos incidentes sobre a propriedade da USINA;
(f) comunicar de imediato à LOCATÁRIA qualquer fato que possa afetar a geração, a posse ou a conexão da USINA;
(g) garantir a veracidade das informações prestadas à LOCATÁRIA.

CLÁUSULA 8 – DAS OBRIGAÇÕES DA LOCATÁRIA
8.1. Cabe à LOCATÁRIA:
(a) pagar o aluguel nos prazos da Cláusula 5;
(b) usar a USINA conforme a Cláusula 1.3, zelando por sua conservação e comunicando ao LOCADOR danos de que tome conhecimento;
(c) não ceder nem sublocar a USINA sem anuência escrita do LOCADOR;
(d) restituir a USINA ao término, no estado em que a recebeu, ressalvado o desgaste natural, observada a Cláusula 4.5;
(e) responder pelos danos que causar à USINA por culpa ou dolo.

CLÁUSULA 9 – DA RESCISÃO E DA ALIENAÇÃO
9.1. Qualquer das Partes poderá rescindir este Contrato por descumprimento da outra, de qualquer obrigação essencial, não sanado em 30 (trinta) dias da notificação; por fraude ou má-fé; ou por perda de enquadramento da USINA no SCEE por culpa da outra Parte.
9.2. Rescisão antecipada sem justa causa, por qualquer das Partes, exige aviso prévio de 90 (noventa) dias e multa, devida pela Parte que rescinde, de ${numeroBr(multaPct)}% (${percentualExtenso(multaPct)} por cento) do aluguel dos meses restantes do prazo da Cláusula 3.1.
9.3. A extinção do Contrato não prejudica as obrigações pecuniárias já constituídas, que permanecem exigíveis até a quitação.
9.4. O LOCADOR poderá alienar a USINA, ou transferi-la a sociedade de propósito específico sua, mantendo-se a locação, desde que notifique a LOCATÁRIA e o adquirente assuma este Contrato por termo de sub-rogação, firmado antes da transferência.
9.5. Na desapropriação ou perda da posse da USINA ou da área por ato do Poder Público, este Contrato se extingue sem multa, e o aluguel deixa de ser devido a partir da perda da posse.

CLÁUSULA 10 – DA CONFIDENCIALIDADE E DA PROTEÇÃO DE DADOS
10.1. As Partes manterão sigilo sobre as condições deste Contrato e sobre as informações comerciais, técnicas e de consumidores a que tiverem acesso, durante a vigência e por 5 (cinco) anos após o seu término, salvo exigência de lei ou decisão judicial.
10.2. O descumprimento sujeita o infrator à cessação da conduta e à reparação dos prejuízos comprovados.
10.3. O tratamento de dados pessoais observará a Lei nº 13.709/2018 (LGPD), restrito às finalidades deste Contrato.

CLÁUSULA 11 – DO CASO FORTUITO E DA FORÇA MAIOR
11.1. Nenhuma das Partes responde pelo descumprimento causado por caso fortuito ou força maior, nos termos do art. 393 do Código Civil, ficando suspensa a obrigação afetada enquanto durar o evento, mediante comunicação à outra Parte em até 5 (cinco) dias úteis.
11.2. Não são força maior a quebra ou falha de equipamento, a escassez de insumos ou mão de obra, nem a variação ordinária de irradiação.
11.3. Se o evento durar mais de 6 (seis) meses ininterruptos, qualquer das Partes poderá rescindir este Contrato sem ônus.

CLÁUSULA 12 – DO REEQUILÍBRIO REGULATÓRIO
12.1. Alteração legal ou regulatória que modifique de forma relevante a economicidade da locação, notadamente quanto à TUSD Fio B nos termos da Lei nº 14.300/2022, autoriza qualquer das Partes a solicitar repactuação em 30 (trinta) dias, mantidas as condições vigentes enquanto durar a negociação. Não havendo acordo, qualquer das Partes poderá rescindir este Contrato sem multa, com aviso prévio de 60 (sessenta) dias.

CLÁUSULA 13 – DAS DISPOSIÇÕES GERAIS
13.1. Este Contrato não cria sociedade, associação, mandato ou vínculo trabalhista entre as Partes, nem responsabilidade solidária por obrigações uma da outra.
13.2. Este Contrato é autônomo em relação aos contratos de compra e venda, de arrendamento, de O&M e de gestão eventualmente celebrados. O inadimplemento ou a rescisão de qualquer deles não autoriza, por si, a suspensão, a compensação ou a retenção de obrigações deste Contrato, por nenhuma das Partes.
13.3. O LOCADOR não poderá ceder este Contrato sem anuência escrita da LOCATÁRIA, ressalvada a Cláusula 9.4. A LOCATÁRIA poderá cedê-lo a associação ou sociedade do mesmo grupo, mediante comunicação ao LOCADOR.
13.4. As notificações serão escritas e enviadas aos endereços e e-mails de cadastro de cada Parte, e consideradas recebidas na data da confirmação ou, enviadas após as 18h, no primeiro dia útil seguinte.
13.5. Alterações deste Contrato dependem de aditivo escrito e assinado pelas Partes. A tolerância de uma Parte não importa renúncia a direito seu. A invalidade de uma cláusula não prejudica as demais.
13.6. As Partes reconhecem a validade da assinatura eletrônica, nos termos da MP nº 2.200-2/2001 e da Lei nº 14.063/2020, aceitando como prova os registros de auditoria da plataforma utilizada. Os prazos contados da assinatura têm início na data da assinatura do último signatário.

CLÁUSULA 14 – DO FORO
14.1. Fica eleito o foro da comarca de ${foro}, com renúncia a qualquer outro, por mais privilegiado que seja.

${cidadeUfDe(usina)}, ${dataPorExtenso()}.

________________________________________
ASSOCIAÇÃO DE USINAS B2W ENERGIA
CNPJ 64.561.352/0001-07 — Locatária

________________________________________
${ou(supplier?.name)}
${rotuloDocumento(supplier?.cnpj)} ${ou(supplier?.cnpj)} — Locador

TESTEMUNHAS:

1. ______________________________  Nome: __________________  CPF: ______________

2. ______________________________  Nome: __________________  CPF: ______________

ANEXO I — DESCRIÇÃO DA USINA
Denominação: ${ou(usina?.name)}
${potencia ? `Potência instalada: ${numeroBr(potencia)} kWp\n` : ''}${modulos ? `Módulos: ${modulos}${potModulo ? ` de ${numeroBr(potModulo)} W` : ''}\n` : ''}${potInversor ? `Inversor(es): ${qtdInv}${usina?.fabricante_inversor ? ` ${usina.fabricante_inversor}` : ''}, ${numeroBr(potInversor / 1000)} kW no total\n` : ''}Local de instalação: ${enderecoDe(usina)}
Distribuidora: ${distribuidora}
Unidade geradora nº: ${ug}

ANEXO II — Contrato de arrendamento da área e certidão de matrícula atualizada do imóvel.`;
};

// ============================================================
// Registro dos contratos, para a tela não repetir switch/case
// ============================================================

export const CONTRATOS_USINA = [
    { tipo: 'compra_venda', rotulo: 'Compra e Venda', titulo: 'Contrato de Compra e Venda de Usina Fotovoltaica e Prestação de Serviços de Implantação', montar: montarCompraVenda },
    { tipo: 'arrendamento', rotulo: 'Arrendamento', titulo: 'Contrato de Arrendamento de Área para Geração Distribuída', montar: montarArrendamento },
    { tipo: 'locacao', rotulo: 'Locação da Usina', titulo: 'Contrato de Locação de Usina Fotovoltaica', montar: montarLocacao },
    { tipo: 'om', rotulo: 'O&M', titulo: 'Contrato de Administração e Manutenção de Usina Fotovoltaica (O&M)', montar: montarOM }
];

export const dividirEmPaginasUsina = (texto) => paginarTexto(texto);

export const gerarPdfContratoUsinaBase64 = () => gerarPdfBase64('[data-contract="usina"]');

/** Baixa a minuta em PDF, para análise antes de mandar assinar. */
export const baixarPdfContratoUsina = (nomeArquivo) =>
    baixarPdfContrato('[data-contract="usina"]', nomeArquivo);
