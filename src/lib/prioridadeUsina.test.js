import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarPrioridade, podeDefinirPrioridade } from './prioridadeUsina.js';

test('vazio vira null (usina fora da fila)', () => {
    assert.equal(normalizarPrioridade(''), null);
    assert.equal(normalizarPrioridade('   '), null);
    assert.equal(normalizarPrioridade(null), null);
    assert.equal(normalizarPrioridade(undefined), null);
});

test('inteiros de 1 a 100 passam', () => {
    assert.equal(normalizarPrioridade('1'), 1);
    assert.equal(normalizarPrioridade(' 42 '), 42);
    assert.equal(normalizarPrioridade(100), 100);
});

test('fora da faixa ou não inteiro é inválido', () => {
    assert.equal(normalizarPrioridade('0'), undefined);
    assert.equal(normalizarPrioridade('101'), undefined);
    assert.equal(normalizarPrioridade('-1'), undefined);
    assert.equal(normalizarPrioridade('2.5'), undefined);
    assert.equal(normalizarPrioridade('abc'), undefined);
});

test('só o administrador define a prioridade', () => {
    assert.equal(podeDefinirPrioridade('super_admin'), true);
    assert.equal(podeDefinirPrioridade('admin'), true);
    assert.equal(podeDefinirPrioridade('manager'), false);
    assert.equal(podeDefinirPrioridade('coordinator'), false);
    assert.equal(podeDefinirPrioridade(undefined), false);
});
