import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ordenarUsinas, ordenacaoValida } from './ordenacaoUsinas.js';

const U = [
    { id: 'a', name: 'Usina B', geracao_estimada_kwh: 5000, prioridade_vinculo: 2, status: 'gerando' },
    { id: 'b', name: 'usina a', geracao_estimada_kwh: 12000, prioridade_vinculo: null, status: 'pre_operacao' },
    { id: 'c', name: 'Usina C', geracao_estimada_kwh: 0, prioridade_vinculo: 1, status: 'prospectado' },
    { id: 'd', name: 'Usina D', geracao_estimada_kwh: null, prioridade_vinculo: 2, status: 'cancelada' },
];
const ids = (l) => l.map(u => u.id).join('');

test('nome A–Z e Z–A ignoram maiúsculas', () => {
    assert.equal(ids(ordenarUsinas(U, 'nome_az')), 'bacd');
    assert.equal(ids(ordenarUsinas(U, 'nome_za')), 'dcab');
});

test('geração: maior primeiro, sem geração no fim', () => {
    assert.equal(ids(ordenarUsinas(U, 'geracao')), 'bacd');
});

test('prioridade: 1 primeiro, empate pelo nome, sem prioridade no fim', () => {
    assert.equal(ids(ordenarUsinas(U, 'prioridade')), 'cadb');
});

test('status segue a ordem das colunas do Kanban', () => {
    assert.equal(ids(ordenarUsinas(U, 'status')), 'cbad');
});

test('disponibilidade: maior folga primeiro, overbook depois, sem dado no fim', () => {
    const livre = { a: -300, b: 4000, c: null, d: 0 };
    assert.equal(ids(ordenarUsinas(U, 'disponibilidade', { disponivel: u => livre[u.id] })), 'bdac');
});

test('mais recentes mantém a ordem recebida e não altera a original', () => {
    const r = ordenarUsinas(U, 'recentes');
    assert.equal(ids(r), 'abcd');
    assert.notEqual(r, U);
    ordenarUsinas(U, 'nome_az');
    assert.equal(ids(U), 'abcd');
});

test('escolha desconhecida volta ao padrão', () => {
    assert.equal(ordenacaoValida('prioridade'), 'prioridade');
    assert.equal(ordenacaoValida('xyz'), 'recentes');
    assert.equal(ordenacaoValida(null), 'recentes');
});
