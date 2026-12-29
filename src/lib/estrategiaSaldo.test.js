import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estrategiaSaldo, listaSegueEstrategia, ordemDaEstrategia, pedeAcao, prazoDaLista } from './estrategiaSaldo.js';

// Dados fictícios. A UC A (600 kWh) é a primeira da fila; a B (400), a última.
// Sobra de 500 em março; falta de 200 em abril e de 100 em maio.
const forma = { '01': 1000, '02': 1000, '03': 1500, '04': 800, '05': 900, '06': 1000, '07': 1000, '08': 1000, '09': 1000, '10': 1000, '11': 1000, '12': 1000 };
const usina = { rateio_type: 'prioridade' };
const ug = { id: 'ug', tipo_unidade: 'geradora', status: 'ativo', franquia: 0, prioridade: 1, dia_leitura: 13 };
const a = { id: 'a', numero_uc: '111', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 600, prioridade: 2, saldo_remanescente: true };
const b = { id: 'b', numero_uc: '222', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 400, prioridade: 3 };
const deposito = { id: 'dep', numero_uc: '999', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 1, prioridade: 4 };
const ucs = [ug, a, b];
const hoje = new Date(2027, 0, 5);
const calc = (p = {}) => estrategiaSaldo({ usina, ucs, geracaoMensal: forma, hoje, ganhoMinimo: 50, ...p });
const lista = (status, extra = {}) => ({
    status, protocolo: '1', created_at: '2027-01-02T12:00:00Z',
    ucs_snapshot: [{ ...ug, prioridade: 1 }, { ...b, prioridade: 2 }, { ...a, prioridade: 3 }], ...extra,
});
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('prazo: vale a data mais cedo entre a regra da ANEEL e os 30 dias da Cosern', () => {
    const p = prazoDaLista(2027, 2, 13, 30);
    assert.equal(ymd(p.leitura), '2027-03-13');
    assert.equal(ymd(p.prazoNorma), '2027-02-13');
    assert.equal(ymd(p.envioAte), '2027-02-11');
    assert.equal(ymd(prazoDaLista(2027, 0, 13, 30).prazoNorma), '2026-12-13');
});

test('a UC saldo vai para o fim da fila, guarda a sobra e cobre a falta', () => {
    const e = calc();
    assert.equal(e.situacao, 'ajustar');
    assert.equal(e.ucSaldo.id, 'a'); // a já marcada fica: só muda de lugar
    assert.equal(e.hojeAno, 300);
    assert.equal(e.ano1, 0);
    assert.equal(e.ano2, 0);
    assert.equal(e.faltaEnergia, false);
    assert.deepEqual([e.porUc.b.posicao, e.porUc.a.posicao], [2, 3]);
    assert.deepEqual([e.porUc.b.hoje, e.porUc.b.novo], [300, 0]);
    const [mar, abr] = ['Mar', 'Abr'].map((r) => e.meses.find((m) => m.rotulo === r));
    assert.deepEqual([mar.sobra, mar.guardadoNaUc, mar.saldoFim], [500, true, 500]);
    assert.deepEqual([abr.usado, abr.descoberto, abr.saldoFim], [200, 0, 300]);
});

test('o prazo é o último envio que ainda não perde energia', () => {
    // A sobra de março já vai para a A (marcada): a ordem nova só precisa valer em abril.
    const e = calc();
    assert.equal(e.valeEm.rotulo, 'Abr');
    assert.equal(ymd(e.envioAte), '2027-03-13');
    // Com a marca na UC errada, a troca precisa valer já na sobra de março.
    const semMarca = calc({ ucs: [ug, { ...a, saldo_remanescente: false }, b, { ...deposito, saldo_remanescente: true }] });
    assert.equal(semMarca.valeEm.rotulo, 'Mar');
    assert.equal(ymd(semMarca.envioAte), '2027-02-11');
});

test('o prazo não anda para a frente com a data: a perda é medida mês a mês', () => {
    // Falta de 80 kWh todo mês até setembro, sobra em outubro: esperar sempre custa 80.
    const g = Object.fromEntries(Object.keys(forma).map((m) => [m, m === '10' ? 3000 : 920]));
    const s = { b: 5000 };
    const emJan = calc({ geracaoMensal: g, saldos: s, ucs: [ug, a, { ...b, prioridade: 2 }, { ...deposito, saldo_remanescente: false }].map((u) => (u.id === 'a' ? { ...u, prioridade: 3, saldo_remanescente: false } : u)) });
    assert.equal(emJan.ucSaldo.id, 'b');
    assert.equal(ymd(emJan.envioAte), '2027-01-13');
});

test('empate: fica a UC com mais folga entre o consumo e o overbook', () => {
    const e = calc({ ucs: [ug, { ...a, saldo_remanescente: false }, b] });
    assert.equal(e.ucSaldo.id, 'a');
    assert.equal(e.ucReserva.id, 'b');
});

test('conta sem franquia, UC em atraso ou não conectada não podem ser a UC saldo', () => {
    assert.equal(calc({ ucs: [ug, { ...a, status: 'em_atraso' }, b] }).ucSaldo.id, 'b');
    assert.equal(calc({ ucs: [ug, { ...a, status: 'aguardando_conexao' }, { ...b, status: 'em_atraso' }] }).situacao, 'sem_candidata');
    assert.deepEqual(ordemDaEstrategia([a, b, deposito], 'a').map((u) => u.id), ['b', 'a', 'dep']);
});

test('andamento pela lista mais recente', () => {
    assert.deepEqual(calc().passos, { marcar: true, gerar: false, enviar: false, concluir: false });
    const criada = calc({ listas: [lista('criada')] });
    assert.equal(criada.situacao, 'ajustar');
    assert.equal(criada.passos.gerar, true);
    const processando = calc({ listas: [lista('processando')] });
    assert.equal(processando.situacao, 'andamento');
    assert.equal(processando.envioAte, null);
    assert.equal(processando.valeEm.rotulo, 'Fev');
    assert.equal(calc({ listas: [lista('concluida')] }).situacao, 'em_vigor');
    // Reprovada ou cancelada não conta; uma lista mais nova na ordem antiga desfaz.
    assert.equal(calc({ listas: [lista('reprovada')] }).passos.gerar, false);
    const antiga = lista('processando', { created_at: '2027-01-03T12:00:00Z', protocolo: '9', ucs_snapshot: [ug, a, b] });
    const e = calc({ listas: [lista('concluida'), antiga] });
    assert.equal(e.situacao, 'ajustar');
    assert.equal(e.listaAnterior.protocolo, '9');
});

test('hoje é a lista em vigor na distribuidora, não o cadastro já trocado', () => {
    // Em vigor: a sobra vai para o depósito. No cadastro, a marca já passou para a A.
    const emVigor = lista('concluida', { created_at: '2026-06-01T12:00:00Z', ucs_snapshot: [ug, { ...a, saldo_remanescente: false }, b, { ...deposito, saldo_remanescente: true }] });
    const antes = calc({ ucs: [ug, { ...a, saldo_remanescente: false }, b, { ...deposito, saldo_remanescente: true }], listas: [emVigor] });
    const criada = lista('criada', { ucs_snapshot: [ug, { ...b, prioridade: 2 }, { ...a, prioridade: 3 }, deposito] });
    const depois = calc({ ucs: [ug, a, b, deposito], listas: [emVigor, criada] });
    assert.equal(ymd(antes.envioAte), '2027-02-11');
    assert.equal(ymd(depois.envioAte), '2027-02-11'); // trocar a marca no cadastro não estica o prazo
    assert.equal(depois.hojeAno, antes.hojeAno);
    assert.deepEqual([depois.passos.marcar, depois.passos.gerar, depois.passos.enviar], [true, true, false]);
    // Cadastro reordenado sem lista enviada: a falta de hoje continua a da lista em vigor.
    const reordenado = calc({ ucs: [ug, { ...b, prioridade: 2 }, { ...a, prioridade: 3 }, deposito], listas: [emVigor] });
    assert.equal(reordenado.situacao, 'ajustar');
    assert.equal(reordenado.porUc.a.posicaoHoje, 2);
});

test('lista da estratégia em processamento: até concluir, vale a anterior', () => {
    const anterior = lista('concluida', { created_at: '2026-06-01T12:00:00Z', ucs_snapshot: [ug, a, b] });
    const e = calc({ listas: [anterior, lista('processando')] });
    assert.equal(e.situacao, 'andamento');
    assert.equal(e.hojeAno, 300);
});

test('listaSegueEstrategia exige a marca e o fim da fila', () => {
    assert.equal(listaSegueEstrategia([ug, b, { ...a, prioridade: 5 }], 'a'), true);
    assert.equal(listaSegueEstrategia([ug, b, { ...a, prioridade: 5 }, { ...deposito, prioridade: 6 }], 'a'), true);
    assert.equal(listaSegueEstrategia([ug, a, b], 'a'), false);
    assert.equal(listaSegueEstrategia([ug, b, { ...a, prioridade: 5, saldo_remanescente: false }], 'a'), false);
    assert.equal(listaSegueEstrategia(null, 'a'), false);
});

test('sem overbook, sem ganho e falta de energia', () => {
    const plana = Object.fromEntries(Object.keys(forma).map((m) => [m, 1100]));
    assert.equal(calc({ geracaoMensal: plana }).situacao, 'sem_overbook');
    const curta = Object.fromEntries(Object.keys(forma).map((m) => [m, 900]));
    const e = calc({ geracaoMensal: curta });
    assert.equal(e.situacao, 'sem_ganho'); // não há sobra para guardar
    assert.equal(e.faltaEnergia, true);
});

test('porcentagem, usina parada e usina sem geração ficam fora', () => {
    assert.equal(calc({ usina: { rateio_type: 'porcentagem' } }).motivo, 'porcentagem');
    assert.equal(calc({ geracaoMensal: null }).motivo, 'sem_geracao');
    assert.equal(calc({ usina: { ...usina, status: 'gerando' } }).disponivel, true);
    ['cancelada', 'inativa', 'pre_operacao', 'em_conexao', 'prospectado'].forEach((status) => assert.equal(calc({ usina: { ...usina, status } }).motivo, 'usina_inativa'));
});

test('pedeAcao só dentro da janela', () => {
    const e = calc();
    assert.equal(pedeAcao(e, new Date(2027, 1, 1), 45), true);
    assert.equal(pedeAcao(e, hoje, 45), false);
    assert.equal(pedeAcao(calc({ listas: [lista('processando')] }), hoje, 400), false);
});
