import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agruparSaldos, rotuloMes, saldosAtuais } from './saldoUc.js';

test('o saldo atual é o da conta mais recente que trouxe o dado', () => {
    const porUc = agruparSaldos([
        { uc_id: 'a', mes_referencia: '2026-10-01', saldo_kwh: '500' },
        { uc_id: 'a', mes_referencia: '2026-12-01', saldo_kwh: null },
        { uc_id: 'a', mes_referencia: '2026-11-01', saldo_kwh: 0 },
        { uc_id: 'b', mes_referencia: '2026-11-01', saldo_kwh: 120 },
    ]);
    assert.deepEqual(porUc.a, [{ mes: '2026-11', kwh: 0 }, { mes: '2026-10', kwh: 500 }]);
    assert.deepEqual(saldosAtuais(porUc), { a: 0, b: 120 });
    assert.deepEqual(agruparSaldos(null), {});
});

test('rótulo do mês', () => {
    assert.equal(rotuloMes('2026-12'), 'dez/2026');
    assert.equal(rotuloMes(''), '');
});
