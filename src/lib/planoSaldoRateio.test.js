import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planoSaldo, prazoDaTroca, ultimoCorteAte, trocasAFazer } from './planoSaldoRateio.js';

// Dados fictícios. Geração 1.000 kWh/mês, com sobra em março (+500) e falta em
// abril (−200) e maio (−100). A UC A (prior. 1) sempre cabe; a B (prior. 2) é
// quem fica descoberta.
const forma = { '01': 1000, '02': 1000, '03': 1500, '04': 800, '05': 900, '06': 1000, '07': 1000, '08': 1000, '09': 1000, '10': 1000, '11': 1000, '12': 1000 };
const usina = { rateio_type: 'prioridade' };
const ucs = [
    { id: 'ug', tipo_unidade: 'geradora', status: 'ativo', franquia: 0, prioridade: 1, dia_leitura: 13 },
    { id: 'a', numero_uc: '111', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 600, prioridade: 2, saldo_remanescente: true },
    { id: 'b', numero_uc: '222', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 400, prioridade: 3 },
];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('corte da quinzena: dia 16 ou último dia do mês, nunca depois da data', () => {
    assert.equal(ymd(ultimoCorteAte(new Date(2027, 1, 11))), '2027-01-31');
    assert.equal(ymd(ultimoCorteAte(new Date(2027, 1, 16))), '2027-02-16');
    assert.equal(ymd(ultimoCorteAte(new Date(2027, 1, 27))), '2027-02-16');
    assert.equal(ymd(ultimoCorteAte(new Date(2027, 1, 28))), '2027-02-28');
});

test('prazo: vale a data mais cedo entre a regra da ANEEL e os 30 dias da Cosern', () => {
    const p = prazoDaTroca(2027, 2, 13, 30); // sobra de março, UG lê dia 13
    assert.equal(ymd(p.leitura), '2027-03-13');
    assert.equal(ymd(p.prazoNorma), '2027-02-13'); // ciclo seguinte ao do pedido
    assert.equal(ymd(p.prazoCosern), '2027-02-11');
    assert.equal(ymd(p.envioAte), '2027-01-31');
    // Janeiro: o mês anterior é dezembro do ano de antes.
    assert.equal(ymd(prazoDaTroca(2027, 0, 13, 30).prazoNorma), '2026-12-13');
});

test('a sobra vai para a UC que fica descoberta depois, não para a do começo da lista', () => {
    const plano = planoSaldo({ usina, ucs, geracaoMensal: forma, hoje: new Date(2027, 0, 5) });
    assert.equal(plano.disponivel, true);
    const marco = plano.eventos.find((e) => e.mes === '03');
    assert.equal(marco.situacao, 'trocar');
    assert.equal(marco.uc.id, 'b');
    assert.equal(marco.ucAnterior.id, 'a');
    assert.equal(marco.cobre, 300);
    assert.equal(ymd(marco.envioAte), '2027-01-31');
    assert.equal(plano.descobertoSem, 300);
    assert.equal(plano.descobertoCom, 0);
    assert.equal(plano.saldoParado.uc.id, 'a');
    assert.equal(plano.proximaTroca.mes, '03');
    assert.deepEqual(plano.receptoresSaida.map((r) => r.id), ['b']);
});

test('prazo perdido: a sobra fica na UC em vigor', () => {
    const plano = planoSaldo({ usina, ucs, geracaoMensal: forma, hoje: new Date(2027, 1, 5) });
    const marco = plano.eventos.find((e) => e.mes === '03');
    assert.equal(marco.situacao, 'perdido');
    assert.equal(marco.uc.id, 'a');
    assert.equal(plano.descobertoCom, 300);
});

test('UC que já tem crédito suficiente não pede troca', () => {
    const plano = planoSaldo({ usina, ucs, geracaoMensal: forma, saldos: { b: 300 }, hoje: new Date(2027, 0, 5) });
    const marco = plano.eventos.find((e) => e.mes === '03');
    assert.equal(marco.situacao, 'manter');
    assert.equal(plano.descobertoSem, 0);
    assert.equal(plano.receptoresSaida.length, 0);
});

test('sobra pequena não pede troca', () => {
    const plano = planoSaldo({ usina, ucs, geracaoMensal: forma, hoje: new Date(2027, 0, 5), sobraMinima: 600 });
    assert.equal(plano.eventos.find((e) => e.mes === '03').situacao, 'pequena');
});

test('rateio por porcentagem e usina sem geração ficam fora', () => {
    assert.equal(planoSaldo({ usina: { rateio_type: 'porcentagem' }, ucs, geracaoMensal: forma }).motivo, 'porcentagem');
    assert.equal(planoSaldo({ usina, ucs, geracaoMensal: null }).motivo, 'sem_geracao');
});

test('só usina ativa entra no plano', () => {
    const com = (status) => planoSaldo({ usina: { ...usina, status }, ucs, geracaoMensal: forma, hoje: new Date(2027, 0, 5) });
    assert.equal(com('gerando').disponivel, true);
    assert.equal(com('manutencao').disponivel, true);
    ['cancelada', 'inativa', 'pre_operacao', 'em_conexao', 'prospectado'].forEach((s) => assert.equal(com(s).motivo, 'usina_inativa'));
});

test('trocasAFazer pega só as trocas com envio na janela', () => {
    const plano = planoSaldo({ usina, ucs, geracaoMensal: forma, hoje: new Date(2027, 0, 5) });
    assert.equal(trocasAFazer(plano, new Date(2027, 0, 5), 45).length, 1);
    assert.equal(trocasAFazer(plano, new Date(2027, 0, 5), 10).length, 0);
});
