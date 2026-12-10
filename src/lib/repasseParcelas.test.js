import test from 'node:test';
import assert from 'node:assert/strict';
import { mesReferenciaRepasse, sugerirParcelas, validarParcelas } from './repasseParcelas.js';

test('mês de referência é dois meses antes do pagamento, inclusive na virada do ano', () => {
    assert.equal(mesReferenciaRepasse(new Date(2026, 11, 10)), '2026-10-01');
    assert.equal(mesReferenciaRepasse(new Date(2027, 0, 10)), '2026-11-01');
    assert.equal(mesReferenciaRepasse(new Date(2027, 1, 10)), '2026-12-01');
});

test('usina única fica com o valor inteiro', () => {
    assert.deepEqual(sugerirParcelas(1234.56, [{ usina_id: 'a', saldo: -10 }]), [{ usina_id: 'a', nome: undefined, valor: 1234.56 }]);
});

test('divide pelo saldo positivo e fecha ao centavo', () => {
    const p = sugerirParcelas(100, [
        { usina_id: 'a', saldo: 1 },
        { usina_id: 'b', saldo: 1 },
        { usina_id: 'c', saldo: 1 },
    ]);
    assert.deepEqual(p.map((x) => x.valor), [33.34, 33.33, 33.33]);
    assert.equal(validarParcelas(100, p).ok, true);
});

test('saldo negativo ou ausente não recebe parte', () => {
    const p = sugerirParcelas(1000, [
        { usina_id: 'a', saldo: 3000 },
        { usina_id: 'b', saldo: -500 },
        { usina_id: 'c', saldo: null },
        { usina_id: 'd', saldo: 1000 },
    ]);
    assert.deepEqual(p.map((x) => x.valor), [750, 0, 0, 250]);
});

test('sem saldo positivo, devolve zeros para preencher à mão', () => {
    const p = sugerirParcelas(500, [{ usina_id: 'a', saldo: 0 }, { usina_id: 'b', saldo: -1 }]);
    assert.deepEqual(p.map((x) => x.valor), [0, 0]);
    const v = validarParcelas(500, p);
    assert.equal(v.ok, false);
    assert.equal(v.diferenca, 500);
});

test('validação aponta excesso, falta e negativo', () => {
    assert.equal(validarParcelas(100, [{ valor: 60 }, { valor: 40 }]).ok, true);
    assert.equal(validarParcelas(100, [{ valor: 60 }, { valor: 50 }]).motivo, 'As partes passam do valor do PIX.');
    assert.equal(validarParcelas(100, [{ valor: 60 }, { valor: 30 }]).motivo, 'Falta distribuir parte do valor.');
    assert.equal(validarParcelas(100, [{ valor: 110 }, { valor: -10 }]).motivo, 'Parcela com valor negativo.');
    assert.equal(validarParcelas('100.00', [{ valor: '99.99' }, { valor: 0.01 }]).ok, true);
});
