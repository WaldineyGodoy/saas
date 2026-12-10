import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pontosDispersao, ucsImpactadas, ordenarPorPrioridade } from './capacidadeDispersao.js';

const usina = { geracao_estimada_kwh: 1000 };
const ucs = [
    { id: 'ug', tipo_unidade: 'geradora', status: 'ativo', franquia: 100 },
    { id: 'b', numero_uc: '2', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 500, prioridade: 2 },
    { id: 'a', numero_uc: '1', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 300, prioridade: 1 },
    { id: 'c', numero_uc: '3', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 200, prioridade: 3 },
    { id: 'x', numero_uc: '9', tipo_unidade: 'beneficiaria', status: 'cancelado', franquia: 999, prioridade: 4 },
];

test('empilha pela prioridade depois do consumo da UG e marca quem passa da geração', () => {
    const jan = pontosDispersao(usina, ucs).filter((p) => p.mes === '01');
    assert.deepEqual(jan.map((p) => p.ucId), ['a', 'b', 'c']); // cancelada não ocupa
    assert.deepEqual(jan.map((p) => p.topo), [400, 900, 1100]);
    assert.deepEqual(jan.map((p) => p.impacto), [false, false, true]);
    assert.equal(jan[2].descoberto, 100); // só a parte acima da geração
});

test('ucsImpactadas soma o descoberto do ano por UC', () => {
    const imp = ucsImpactadas(pontosDispersao(usina, ucs));
    assert.equal(imp.length, 1);
    assert.equal(imp[0].ucId, 'c');
    assert.equal(imp[0].meses.length, 12);
    assert.equal(imp[0].descobertoTotal, 1200);
});

test('sem geração não há impacto e sem prioridade mantém a ordem recebida no fim', () => {
    assert.ok(pontosDispersao({}, ucs).every((p) => !p.impacto && p.geracao === null));
    const ord = ordenarPorPrioridade([{ id: 1 }, { id: 2, prioridade: 1 }, { id: 3 }]);
    assert.deepEqual(ord.map((u) => u.id), [2, 1, 3]);
});
