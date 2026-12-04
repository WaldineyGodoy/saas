import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumoReserva, ucsOcupandoUsina, textoReserva, usinaOcupada, tipoReserva } from './reservaUsina.js';
import { calcularCapacidade } from './capacidade.js';

const benef = (id, franquia, extra = {}) => ({ id, usina_id: 'a', status: 'ativo', tipo_unidade: 'beneficiaria', franquia, ...extra });
const tt = (id, franquia, extra = {}) => ({ id, usina_id: null, usina_destino_id: 'a', status: 'em_transf_titularidade', tipo_unidade: 'beneficiaria', franquia, ...extra });

test('UC em TT entra na capacidade da usina de destino', () => {
    const ucs = ucsOcupandoUsina([benef('x', 1000)], [tt('t1', 1600), tt('t2', 348)]);
    const cap = calcularCapacidade({ ucs, geracao: 5000 });
    assert.equal(cap.comprometido, 2948);
    assert.equal(cap.livre, 2052);
});

test('não repete UC que já voltou para a usina', () => {
    const voltou = benef('t1', 1600, { usina_destino_id: 'a' });
    assert.equal(ucsOcupandoUsina([voltou], [voltou]).length, 1);
});

test('resumo separa TT e aguardando conexão/rateio; UG e canceladas ficam fora', () => {
    const r = resumoReserva([
        tt('t1', 600),
        benef('b1', 200, { status: 'em_ativacao' }),
        benef('b2', 300, { status: 'aguardando_conexao' }),
        benef('b3', 400),
        benef('ug', 100, { status: 'em_ativacao', tipo_unidade: 'geradora' }),
        tt('t2', 900, { status: 'cancelado' }),
    ]);
    assert.deepEqual(r, { tt: { qtd: 1, kwh: 600 }, rateio: { qtd: 2, kwh: 500 }, total: 1100 });
});

test('texto da reserva', () => {
    assert.equal(textoReserva(resumoReserva([])), '');
    assert.match(textoReserva(resumoReserva([tt('t1', 1948)])), /^Reservado: 1\.948 kWh — 1 em TT \(1\.948 kWh\)$/);
});

test('usina ocupada: vinculada ou destino da TT', () => {
    assert.equal(usinaOcupada(benef('x', 1)), 'a');
    assert.equal(usinaOcupada(tt('t', 1)), 'a');
    assert.equal(usinaOcupada({}), null);
    assert.equal(tipoReserva(benef('x', 1)), null);
});
