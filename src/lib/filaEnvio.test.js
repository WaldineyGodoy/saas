import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consultaVencida, ordenarFila, prazoPorUsina } from './filaEnvio.js';

test('fila: solicitação aberta, depois o prazo mais curto, depois a mais antiga', () => {
    const itens = [
        { id: 'antiga', usina_id: 'a', criada_em: '2026-01-01' },
        { id: 'nova', usina_id: 'b', criada_em: '2026-02-01' },
        { id: 'prazo-longe', usina_id: 'c', criada_em: '2026-01-01' },
        { id: 'prazo-perto', usina_id: 'd', criada_em: '2026-03-01' },
        { id: 'aberta', usina_id: 'e', criada_em: '2026-03-01', envio_protocolo: '1' },
    ];
    const prazos = { c: new Date(2026, 5, 1), d: new Date(2026, 4, 1) };
    assert.deepEqual(ordenarFila(itens, prazos).map((i) => i.id), ['aberta', 'prazo-perto', 'prazo-longe', 'antiga', 'nova']);
});

test('prazo só quando a lista gerada é a da estratégia', () => {
    const envioAte = new Date(2026, 4, 1);
    const linha = (id, e) => ({ usina: { id }, e });
    assert.deepEqual(prazoPorUsina([
        linha('a', { situacao: 'ajustar', envioAte, passos: { gerar: true } }),
        linha('b', { situacao: 'ajustar', envioAte, passos: { gerar: false } }),
        linha('c', { situacao: 'em_vigor' }),
    ]), { a: envioAte });
});

test('consulta ao portal: 7 dias dentro do prazo, 3 depois dele', () => {
    const l = { prazo_limite: '2026-06-20', status_dates: { processando_at: '2026-06-05T12:00:00Z' } };
    assert.equal(consultaVencida(l, new Date('2026-06-11T12:00:00Z')), false);
    assert.equal(consultaVencida(l, new Date('2026-06-12T12:00:00Z')), true);
    const lida = { ...l, portal_ultima_consulta_em: '2026-06-20T12:00:00Z' };
    assert.equal(consultaVencida(lida, new Date('2026-06-22T12:00:00Z')), false);
    assert.equal(consultaVencida(lida, new Date('2026-06-23T12:00:00Z')), true);
});
