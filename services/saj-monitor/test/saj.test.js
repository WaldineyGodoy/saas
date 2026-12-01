import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assinar, textoAssinado, criarClienteSaj } from '../src/saj.js';
import { coletar, dataHoraLocal, paraIso } from '../src/coleta.js';

// exemplos 4.1 e 4.2 da "Signature Rule" do guia de acesso da SAJ
test('assinatura bate com os exemplos da documentação', () => {
  assert.equal(assinar('123456789', {}), '696c9d8c59f2ccb6c5c3c7c76ef5d36a6206c967f751f2fee8a2359e0065fb7d');
  assert.equal(
    assinar('123456789', { deviceSn: '123456789' }),
    '602edf03828821359b06f75bce12dd0829038e7fbeff55aedb2cde85f0e23f01',
  );
});

test('parâmetros entram em ordem ASCII e nulos ficam de fora', () => {
  assert.equal(textoAssinado('A1', { pageSize: 50, deviceSn: 'X', vazio: undefined }), 'appId=A1,deviceSn=X,pageSize=50');
});

function fetchFalso(respostas) {
  const chamadas = [];
  const fn = async (url, init = {}) => {
    chamadas.push({ url, init });
    const caminho = new URL(url).pathname.replace('/prod-api', '');
    const fila = respostas[caminho];
    const corpo = typeof fila === 'function' ? fila(url, init, chamadas) : fila.shift();
    return { json: async () => corpo };
  };
  fn.chamadas = chamadas;
  return fn;
}

const tokenOk = () => ({ code: 200, data: { access_token: 'TK', expires: 28800 } });

test('token fica em cache entre chamadas', async () => {
  const f = fetchFalso({
    '/open/api/access_token': tokenOk,
    '/open/api/plant/getPlantStatisticsData': () => ({ code: 200, data: { powerNow: 1 } }),
  });
  const saj = criarClienteSaj({ appId: 'A', appSecret: 'S', fetchImpl: f, intervaloMs: 0 });
  await saj.estatisticas('P1', '2026-10-31 10:00:00');
  await saj.estatisticas('P1', '2026-10-31 10:10:00');
  assert.equal(f.chamadas.filter((c) => c.url.includes('access_token')).length, 1);
  const h = f.chamadas[1].init.headers;
  assert.equal(h.accessToken, 'TK');
  assert.equal(h.clientSign, assinar('A', { plantId: 'P1', clientDate: '2026-10-31 10:00:00' }));
});

test('assinatura recusada troca a caixa do hash uma vez', async () => {
  let n = 0;
  const f = fetchFalso({
    '/open/api/access_token': tokenOk,
    '/open/api/plant/getPlantStatisticsData': () => (++n === 1 ? { code: 200012, msg: 'sign' } : { code: 200, data: { ok: 1 } }),
  });
  const saj = criarClienteSaj({ appId: 'A', appSecret: 'S', fetchImpl: f, intervaloMs: 0 });
  assert.deepEqual(await saj.estatisticas('P1', 'x'), { ok: 1 });
  const assinaturas = f.chamadas.filter((c) => c.url.includes('Statistics')).map((c) => c.init.headers.clientSign);
  assert.equal(assinaturas[1], assinaturas[0].toUpperCase());
});

test('token inexistente é renovado e a chamada repetida', async () => {
  let n = 0;
  const f = fetchFalso({
    '/open/api/access_token': tokenOk,
    '/open/api/plant/getPlantStatisticsData': () => (++n === 1 ? { code: 200010 } : { code: 200, data: { ok: 1 } }),
  });
  const saj = criarClienteSaj({ appId: 'A', appSecret: 'S', fetchImpl: f, intervaloMs: 0 });
  await saj.estatisticas('P1', 'x');
  assert.equal(f.chamadas.filter((c) => c.url.includes('access_token')).length, 2);
});

test('app não publicado vira erro com o código da SAJ', async () => {
  const f = fetchFalso({ '/open/api/access_token': () => ({ code: 200014, msg: 'app is not released' }) });
  const saj = criarClienteSaj({ appId: 'A', appSecret: 'S', fetchImpl: f, intervaloMs: 0 });
  await assert.rejects(saj.obterToken(), /200014/);
});

test('datas: horário local das usinas e conversão para ISO', () => {
  assert.equal(dataHoraLocal(new Date('2026-10-31T12:00:00Z')), '2026-10-31 09:00:00');
  assert.equal(paraIso('2026-10-31 09:00:00'), '2026-10-31T12:00:00.000Z');
  assert.equal(paraIso(Date.UTC(2026, 9, 31, 12)), '2026-10-31T12:00:00.000Z');
  assert.equal(paraIso(''), null);
});

test('coleta junta inversores, usinas e alarmes; falha de uma usina não derruba o ciclo', async () => {
  const pedidos = [];
  const saj = {
    dispositivos: async () => [
      { deviceSn: 'SN1', deviceType: 'C6', plantId: 161369, plantName: 'UFV Bom Jesus', isOnline: 1, isAlarm: 0 },
      { deviceSn: 'SN2', deviceType: 'R6', plantId: 'P2', plantName: 'Outra', isOnline: 0, isAlarm: 1 },
    ],
    estatisticas: async (id) => {
      if (id === 'P2') throw new Error('SAJ x: 10001');
      return { powerNow: 52000, todayPvEnergy: '310.5', totalPvEnergy: 120000, updateDate: '2026-10-31 09:55:00' };
    },
    alarmes: async (plantId) => {
      pedidos.push(plantId);
      if (plantId === 'P2') {
        return [
          { deviceSn: 'SN2', alarmCode: 17, alarmName: 'Grid lost', alarmLevel: 2, status: 1, alarmTime: '2026-10-31 08:00:00' },
          { deviceSn: 'SN2', alarmCode: null, alarmTime: null },
        ];
      }
      return [{ deviceSn: 'SN1', alarmID: 'A9', alarmName: 'Isolation', alarmLevel: 3, alarmState: 4, alarmStartTime: '2026-10-31 07:00:00' }];
    },
  };
  const p = await coletar(saj, new Date('2026-10-31T13:00:00Z'));
  assert.equal(p.dispositivos.length, 2);
  assert.equal(p.dispositivos[0].plant_id, '161369');
  assert.equal(p.plantas.length, 1);
  assert.equal(p.plantas[0].energia_hoje_kwh, 310.5);
  assert.equal(p.plantas[0].dados_em, '2026-10-31T12:55:00.000Z');
  assert.deepEqual(pedidos, ['161369', 'P2']);
  assert.equal(p.alarmes.length, 2);
  assert.deepEqual(p.alarmes[0], { device_sn: 'SN1', codigo: 'A9', nome: 'Isolation', nivel: 3, estado: 4, inicio: '2026-10-31T10:00:00.000Z' });
  assert.equal(p.alarmes[1].codigo, '17');
  assert.equal(p.alarmes[1].estado, 1);
  assert.deepEqual(p.erros, ['planta P2: SAJ x: 10001']);
});

test('alarme de uma usina que falha não derruba as outras', async () => {
  const saj = {
    dispositivos: async () => [
      { deviceSn: 'SN1', plantId: 'P1', isOnline: 1 },
      { deviceSn: 'SN2', plantId: 'P2', isOnline: 1 },
    ],
    estatisticas: async () => null,
    alarmes: async (plantId) => {
      if (plantId === 'P1') throw new Error('SAJ /open/api/device/alarmList: 200005 x');
      return [{ deviceSn: 'SN2', alarmCode: 5, alarmLevel: 2, status: 1, alarmTime: '2026-10-31 08:00:00' }];
    },
  };
  const p = await coletar(saj, new Date('2026-10-31T13:00:00Z'));
  assert.equal(p.alarmes.length, 1);
  assert.equal(p.alarmes[0].device_sn, 'SN2');
  assert.deepEqual(p.erros, ['alarmes P1: SAJ /open/api/device/alarmList: 200005 x']);
});

test('tempo real de cada inversor vai cru em dados.tempo_real da usina', async () => {
  const saj = {
    dispositivos: async () => [
      { deviceSn: 'SN1', plantId: 'P1', isOnline: 1 },
      { deviceSn: 'SN2', plantId: 'P1', isOnline: 1 },
    ],
    estatisticas: async () => ({ powerNow: '0', todayPvEnergy: '491.86', dataTime: '2026-11-06 15:25:00' }),
    alarmes: async () => [],
    tempoReal: async (sn) => {
      if (sn === 'SN2') throw new Error('SAJ realtime: 200006');
      return { deviceSn: sn, totalPVPower: '0', totalGridPowerWatt: '2915.00' };
    },
  };
  const p = await coletar(saj, new Date('2026-11-06T18:30:00Z'));
  assert.deepEqual(p.plantas[0].dados.tempo_real, { SN1: { deviceSn: 'SN1', totalPVPower: '0', totalGridPowerWatt: '2915.00' } });
  assert.equal(p.plantas[0].potencia_atual, 2915);
  assert.equal(p.plantas[0].dados.powerNow, '0');
  assert.deepEqual(p.erros, ['tempo real SN2: SAJ realtime: 200006']);
});

test('potência da usina = soma da saída CA (W) dos inversores; sem tempo real, fica o powerNow', async () => {
  const base = {
    dispositivos: async () => [
      { deviceSn: 'A', plantId: 'P1', isOnline: 1 },
      { deviceSn: 'B', plantId: 'P1', isOnline: 1 },
      { deviceSn: 'C', plantId: 'P2', isOnline: 1 },
    ],
    estatisticas: async (id) => ({ powerNow: id === 'P2' ? '7' : '0', todayPvEnergy: '10' }),
    alarmes: async () => [],
  };
  const com = await coletar({ ...base, tempoReal: async (sn) => (sn === 'C' ? null : { totalGridPowerWatt: sn === 'A' ? '25424.00' : '2700' }) },
    new Date('2026-11-06T18:35:00Z'));
  assert.equal(com.plantas.find((p) => p.plant_id === 'P1').potencia_atual, 28124);
  assert.equal(com.plantas.find((p) => p.plant_id === 'P2').potencia_atual, 7);
  const sem = await coletar(base, new Date('2026-11-06T18:35:00Z'));
  assert.equal(sem.plantas.find((p) => p.plant_id === 'P1').potencia_atual, 0);
});

test('histórico do dia: tenta as variantes em ordem e devolve a primeira aceita', async () => {
  const pedidos = [];
  const fetchImpl = async (url) => {
    if (url.includes('access_token')) return { json: async () => ({ code: 200, data: { access_token: 'T', expires: 28800 } }) };
    pedidos.push(url);
    if (url.includes('uploadData')) return { json: async () => ({ code: 200005, msg: 'param error' }) };
    return { json: async () => ({ code: 200, data: { list: [{ dataTime: '2026-12-01 12:00:00', totalGridPowerWatt: '0' }] } }) };
  };
  const saj = criarClienteSaj({ appId: 'A', appSecret: 'S', fetchImpl, intervaloMs: 0 });
  const h = await saj.historico('SN1', '2026-12-01 00:00:00', '2026-12-01 15:00:00');
  assert.equal(h.via, 'historyDataCommon');
  assert.equal(h.pontos.length, 1);
  assert.equal(pedidos.length, 3);
  assert.match(pedidos[0], /uploadData\?.*startTime=/);
  assert.match(pedidos[1], /uploadData\?.*start=/);
});

test('histórico do dia vai resumido em dados.historico_dia e só é buscado de novo após 30 min', async () => {
  let buscas = 0;
  const saj = {
    dispositivos: async () => [{ deviceSn: 'SN1', plantId: 'P1', isOnline: 1 }],
    estatisticas: async () => ({ todayPvEnergy: '300' }),
    alarmes: async () => [],
    historico: async (sn, inicio, fim) => {
      buscas++;
      assert.equal(inicio, '2026-12-01 00:00:00');
      return { via: 'uploadData', pontos: [{ dataTime: '2026-12-01 12:00:00', totalGridPowerWatt: '0', pv1Volt: '600', fases: { r: 1 } }] };
    },
  };
  const cache = {};
  const p1 = await coletar(saj, new Date('2026-12-01T15:00:00Z'), cache);
  const h = p1.plantas[0].dados.historico_dia.SN1;
  assert.equal(h.via, 'uploadData');
  assert.deepEqual(h.pontos, [{ dataTime: '2026-12-01 12:00:00', totalGridPowerWatt: '0' }]);
  assert.equal(h.amostra.pv1Volt, '600');

  const p2 = await coletar(saj, new Date('2026-12-01T15:10:00Z'), cache);
  assert.equal(buscas, 1);
  assert.deepEqual(p2.plantas[0].dados.historico_dia.SN1.pontos, h.pontos);

  await coletar(saj, new Date('2026-12-01T15:30:00Z'), cache);
  assert.equal(buscas, 2);
});

test('falha no histórico vira erro do ciclo sem derrubar o resto', async () => {
  const saj = {
    dispositivos: async () => [{ deviceSn: 'SN1', plantId: 'P1', isOnline: 1 }],
    estatisticas: async () => ({ todayPvEnergy: '300' }),
    alarmes: async () => [],
    historico: async () => { throw new Error('uploadData: 200005'); },
  };
  const p = await coletar(saj, new Date('2026-12-01T15:00:00Z'), {});
  assert.equal(p.plantas[0].energia_hoje_kwh, 300);
  assert.equal(p.plantas[0].dados.historico_dia, undefined);
  assert.deepEqual(p.erros, ['histórico SN1: uploadData: 200005']);
});
