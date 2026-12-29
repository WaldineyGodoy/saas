import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estrategiaSaldo, listaSegueEstrategia, ordemDaEstrategia } from './estrategiaSaldo.js';
import { decidirAcao, textoDaAcao } from './roboUcSaldo.js';

// Dados fictícios. Leitura da UG no dia 13; prazo calculado de 13/01/2027.
const prazo = new Date(2027, 0, 13);
const e = (p = {}) => ({
    disponivel: true, situacao: 'ajustar', envioAte: prazo, ucSaldo: { id: 'a', numero: '201' },
    passos: { marcar: false, gerar: false, enviar: false, concluir: false }, listaAnterior: null, semDiaLeitura: false, ...p,
});
const em = (dia, p, mes = 0) => decidirAcao(e(p), { hoje: new Date(2027, mes, dia, 18) });

test('espera até 10 dias antes do prazo e então age', () => {
    const cedo = em(2);
    assert.deepEqual([cedo.acao, cedo.dias, cedo.em.getDate()], ['esperar', 11, 3]);
    assert.equal(em(3).acao, 'agir');
    assert.equal(em(13).acao, 'agir');
    assert.match(textoDaAcao(cedo, e()), /^Em 03\/01\/2027, põe a UC 201/);
});

test('lista pronta: só falta a equipe enviar, urgente dentro da antecedência', () => {
    const passos = { marcar: true, gerar: true, enviar: false, concluir: false };
    assert.deepEqual([em(1, { passos }).acao, em(1, { passos }).urgente], ['avisar', false]);
    assert.deepEqual([em(5, { passos }).motivo, em(5, { passos }).urgente], ['enviar', true]);
    // Presa ao corte da quinzena, perto do prazo: o robô libera.
    assert.equal(em(5, { passos, listaPresa: true }).acao, 'agir');
});

test('não age com lista aberta na distribuidora nem sem o dia de leitura', () => {
    assert.equal(em(5, { listaAnterior: { protocolo: '1' } }).motivo, 'lista_anterior');
    assert.equal(em(1, { listaAnterior: { protocolo: '1' } }).acao, 'esperar');
    assert.equal(em(5, { semDiaLeitura: true }).motivo, 'sem_dia_leitura');
});

test('em vigor só acerta o cadastro; o resto não faz nada', () => {
    assert.equal(em(5, { situacao: 'em_vigor', cadastroForaDaLista: true }).acao, 'sincronizar');
    assert.equal(em(5, { situacao: 'em_vigor', cadastroForaDaLista: false }).acao, 'nada');
    ['andamento', 'sem_overbook', 'sem_ganho', 'sem_candidata'].forEach((situacao) => assert.equal(em(5, { situacao }).acao, 'nada'));
    assert.equal(decidirAcao({ disponivel: false, motivo: 'porcentagem' }).motivo, 'porcentagem');
    assert.match(textoDaAcao({ acao: 'nada', motivo: 'sem_candidata' }, e({ faltaEnergia: true })), /Falta energia em qualquer ordem/);
});

// Sobra em março, falta de abril a setembro.
const forma = Object.fromEntries(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']
    .map((m) => [m, Number(m) >= 4 && Number(m) <= 9 ? 1500 : m === '03' ? 3000 : 2000]));
const ug = { id: 'ug', numero_uc: '100', tipo_unidade: 'geradora', status: 'ativo', franquia: 0, prioridade: 1, dia_leitura: 13 };
const uc = (id, franquia, prioridade, p = {}) => ({ id, numero_uc: id, tipo_unidade: 'beneficiaria', status: 'ativo', franquia, prioridade, ...p });
const ucs = [ug, uc('nova', 1000, 2), uc('antiga', 1000, 3, { status: 'em_atraso', saldo_remanescente: true })];
const emVigor = { status: 'concluida', created_at: '2026-06-01', ucs_snapshot: ucs };
const calc = (p = {}) => estrategiaSaldo({
    usina: { rateio_type: 'prioridade', status: 'gerando' }, ucs, geracaoMensal: forma, saldos: { antiga: 4000 },
    listas: [emVigor], hoje: new Date(2027, 0, 5), usarAnteriores: true, ...p,
});

test('UC saldo em atraso: outra assume, e a antiga fica no fim gastando o que guardou', () => {
    // A antiga está no meio da fila: sem ficar no fim, o crédito dela pararia.
    const fila = [ug, uc('antiga', 1000, 2, { status: 'em_atraso', saldo_remanescente: true }), uc('nova', 1000, 3)];
    const r = calc({ ucs: fila, listas: [{ ...emVigor, ucs_snapshot: fila }] });
    assert.equal(r.ucSaldo.id, 'nova');
    assert.deepEqual(r.anteriores.map((x) => x.id), ['antiga']);
    assert.deepEqual([r.porUc.nova.posicao, r.porUc.antiga.posicao], [2, 3]);
    // Sem crédito guardado, não há por que segurá-la no fim.
    assert.deepEqual(calc({ ucs: fila, listas: [{ ...emVigor, ucs_snapshot: fila }], saldos: {} }).anteriores, []);
});

test('ordem e retrato: normais, UC saldo, antigas, conta sem franquia', () => {
    const benef = [uc('dep', 1, 2), uc('x', 500, 3), uc('velha', 900, 4), uc('s', 800, 5), uc('y', 100, 6)];
    const fila = ordemDaEstrategia(benef, 's', ['velha']);
    assert.deepEqual(fila.map((u) => u.id), ['x', 'y', 's', 'velha', 'dep']);
    const retrato = fila.map((u, k) => ({ ...u, prioridade: k + 2, saldo_remanescente: u.id === 's' }));
    assert.equal(listaSegueEstrategia(retrato, 's', ['velha']), true);
    assert.equal(listaSegueEstrategia(retrato, 's'), false);
});

test('UC com desligamento marcado não é escolhida', () => {
    const r = calc({ ucs: [ug, uc('nova', 1000, 2, { data_desligamento: '2027-02-01' }), uc('outra', 1000, 3)], saldos: {}, listas: [] });
    assert.equal(r.ucSaldo.id, 'outra');
});

test('lista concluída com o cadastro na ordem antiga pede para acertar o cadastro', () => {
    const cad = [ug, uc('nova', 1000, 2, { saldo_remanescente: true }), uc('outra', 1000, 3), uc('esperando', 50, 4, { status: 'em_ativacao' })];
    const concluida = { status: 'concluida', created_at: '2026-12-01', ucs_snapshot: [ug, { ...cad[2], prioridade: 2 }, { ...cad[1], prioridade: 3 }] };
    const r = calc({ ucs: cad, saldos: {}, listas: [concluida] });
    assert.deepEqual([r.situacao, r.cadastroForaDaLista], ['em_vigor', true]);
    const certo = cad.map((u) => (u.id === 'nova' ? { ...u, prioridade: 3 } : u.id === 'outra' ? { ...u, prioridade: 2 } : u));
    assert.equal(calc({ ucs: certo, saldos: {}, listas: [concluida] }).cadastroForaDaLista, false);
});
