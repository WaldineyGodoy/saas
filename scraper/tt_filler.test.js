// node --test scraper/tt_filler.test.js  (precisa de playwright, dotenv e supabase-js instalados)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { avaliarEnvioAutomatico, planejarReconferencia, abrirListaDeUCs } = require('./tt_filler');

const ok = () => ({
    endereco: { ok: true, achados: [] },
    resumoTemUC: true,
    resumoTemCessionario: true,
    vencimento: '16',
});

test('tudo conferido: o envio automático é liberado', () => {
    assert.deepEqual(avaliarEnvioAutomatico(ok()), []);
});

test('endereço do portal que não confere com a UC barra o envio', () => {
    const motivos = avaliarEnvioAutomatico({ ...ok(), endereco: { ok: false, achados: [] } });
    assert.equal(motivos.length, 1);
    assert.match(motivos[0], /endereço/);
});

test('Resumo sem a UC cedente ou sem o cessionário barra o envio', () => {
    assert.match(avaliarEnvioAutomatico({ ...ok(), resumoTemUC: false }).join(), /UC cedente/);
    assert.match(avaliarEnvioAutomatico({ ...ok(), resumoTemCessionario: false }).join(), /cessionário/);
});

test('sem vencimento escolhido barra o envio', () => {
    assert.match(avaliarEnvioAutomatico({ ...ok(), vencimento: null }).join(), /vencimento/);
});

test('dados ausentes nunca liberam: na dúvida, não envia', () => {
    assert.equal(avaliarEnvioAutomatico(undefined).length, 4);
    assert.equal(avaliarEnvioAutomatico({}).length, 4);
});

// ------------------------------------------------------------------ reconferência

const tt = (id, ug, numero, cessionario = 'c1') =>
    ({ id, numero_uc_origem: numero, cessionario_id: cessionario, ug: { id: ug, numero_uc: `ug-${ug}` } });

test('reconferência: um grupo por UG, para logar uma vez só', () => {
    const grupos = planejarReconferencia([
        tt('a', 'ug1', '53958003208'),
        tt('b', 'ug1', '137114503299'),
        tt('c', 'ug2', '228989503269'),
    ]);
    assert.equal(grupos.length, 2);
    assert.deepEqual(grupos[0].procurar.map((t) => t.id), ['a', 'b']);
    assert.deepEqual(grupos[1].procurar.map((t) => t.id), ['c']);
});

test('reconferência: número antigo (9-10 dígitos) não é procurado, vai para conferência humana', () => {
    const [g] = planejarReconferencia([tt('a', 'ug1', '7012345678'), tt('b', 'ug1', '0070123456'), tt('c', 'ug1', '53958003208')]);
    assert.deepEqual(g.numeroAntigo.map((t) => t.id), ['a', 'b']);
    assert.deepEqual(g.procurar.map((t) => t.id), ['c']);
});

test('reconferência: TT sem UG não se mistura com outra', () => {
    const grupos = planejarReconferencia([{ id: 'x', numero_uc_origem: '53958003208' }, { id: 'y', numero_uc_origem: '53958003208' }]);
    assert.equal(grupos.length, 2);
});

test('reconferência: fila vazia não abre portal', () => {
    assert.deepEqual(planejarReconferencia([]), []);
});

const { avisoDebitoBeneficiaria } = require('./tt_filler');

test('aviso de débito da UC cedente (passo 2) é reconhecido com o valor', () => {
    const tela = 'Passo 2 de 8 ... A Unidade Consumidora possui débito no valor total de R$ 1.402,59 Caso reconheça o débito ... Reconheço o débito ... Não reconheço';
    assert.deepEqual(avisoDebitoBeneficiaria(tela), {
        valor: 1402.59,
        texto: 'Unidade Consumidora possui débito no valor total de R$ 1.402,59',
    });
});

test('tela sem o aviso da cedente não é débito na beneficiária', () => {
    assert.equal(avisoDebitoBeneficiaria('Troca de titularidade não permitida. Identificamos débito em aberto'), null);
    assert.equal(avisoDebitoBeneficiaria(''), null);
});

const paginaFalsa = (telas) => {
    let i = 0;
    const idas = [];
    return {
        idas,
        waitForTimeout: async () => {},
        evaluate: async (fn, rota) => {
            if (rota !== undefined) { idas.push(rota); return undefined; }
            return telas[Math.min(i++, telas.length - 1)];
        },
    };
};
const listaVazia = 'Unidades Consumidoras Ainda não possui Unidade Consumidora? LIGAÇÃO NOVA';
const listaCheia = 'Unidades Consumidoras UNIDADE CONSUMIDORA 2.211.479.032-81 LIGAÇÃO NOVA';

test('lista vazia na primeira abertura: o robô sai e volta até ela carregar', async () => {
    const page = paginaFalsa([listaVazia, listaCheia]);
    assert.equal(await abrirListaDeUCs(page), true);
    assert.deepEqual(page.idas, ['#/home/meus-imoveis', '#/home', '#/home/meus-imoveis']);
});

test('lista que continua vazia: desiste depois de três aberturas', async () => {
    const page = paginaFalsa([listaVazia]);
    assert.equal(await abrirListaDeUCs(page), false);
    assert.equal(page.idas.filter((r) => r === '#/home/meus-imoveis').length, 3);
});
