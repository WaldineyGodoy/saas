/**
 * Um ciclo de coleta: lê da SAJ o estado de cada inversor, a geração de cada
 * usina e os alarmes das últimas 24 h de cada usina, e monta o pacote que o banco grava.
 *
 * Quem decide o que entra em cada tabela é `fn_monitor_registrar` no Supabase.
 * Aqui só se traduz o formato da SAJ para o nosso, sem descartar nada: o JSON
 * cru de cada usina vai junto em `dados`, porque a unidade de alguns campos
 * (potência em W ou kW) só se confirma vendo a primeira resposta real.
 */

const FUSO = 'America/Fortaleza';

/** "yyyy-MM-dd HH:mm:ss" no horário das usinas (Nordeste, -03:00). */
export function dataHoraLocal(instante) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(instante).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/**
 * Converte a data que a SAJ devolve em ISO com fuso. Aceita epoch em ms ou
 * texto sem fuso, que é lido como horário local da usina.
 */
export function paraIso(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'number') return new Date(valor).toISOString();
  const t = String(valor).trim();
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(t)) return new Date(t).toISOString();
  const m = t.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/);
  if (!m) return null;
  return new Date(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}-03:00`).toISOString();
}

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** Intervalo mínimo, em minutos, entre duas buscas do histórico do dia na SAJ. */
export const HISTORICO_MIN = 30;

// Um ponto do histórico traz dezenas de campos (tensões e correntes de cada
// string e fase). Para caber em `dados` ficam só hora, potência, energia e
// estado; o ponto inteiro vai uma vez em `amostra`.
const CAMPO_UTIL = /time|date|power|watt|energy|status|state/i;
export function resumirPonto(ponto) {
  if (!ponto || typeof ponto !== 'object') return ponto;
  return Object.fromEntries(Object.entries(ponto).filter(([k, v]) => CAMPO_UTIL.test(k) && (v === null || typeof v !== 'object')));
}

export async function coletar(saj, agora = new Date(), cache = {}) {
  const clientDate = dataHoraLocal(agora);
  const inicioAlarmes = dataHoraLocal(new Date(agora.getTime() - 24 * 3600 * 1000));
  const erros = [];

  const devs = await saj.dispositivos();
  const dispositivos = devs.map((d) => ({
    device_sn: d.deviceSn,
    modelo: d.deviceType ?? null,
    plant_id: d.plantId != null ? String(d.plantId) : null,
    plant_nome: d.plantName ?? null,
    online: d.isOnline === 1,
    alarme: d.isAlarm === 1,
  }));

  const nomes = new Map(dispositivos.map((d) => [d.plant_id, d.plant_nome]));
  const plantas = [];
  for (const plantId of nomes.keys()) {
    if (!plantId) continue;
    try {
      const e = await saj.estatisticas(plantId, clientDate);
      if (!e) continue;
      plantas.push({
        plant_id: plantId,
        nome: e.plantName ?? nomes.get(plantId),
        potencia_atual: num(e.powerNow),
        status_inversor: num(e.deviceStatus),
        energia_hoje_kwh: num(e.todayPvEnergy),
        energia_mes_kwh: num(e.monthPvEnergy),
        energia_ano_kwh: num(e.yearPvEnergy),
        energia_total_kwh: num(e.totalPvEnergy),
        dados_em: paraIso(e.updateDate ?? e.dataTime),
        dados: e,
      });
    } catch (err) {
      erros.push(`planta ${plantId}: ${err.message}`);
    }
  }

  // Tempo real de cada inversor. O powerNow de getPlantStatisticsData veio "0"
  // com a usina gerando cerca de 28 kW (06/11/2026). A resposta crua fica em
  // dados.tempo_real[SN] para achar o campo da potência de saída CA. Uma falha
  // aqui não derruba o resto do ciclo.
  //
  // Potência da usina, em WATTS: soma do totalGridPowerWatt (saída CA para a
  // rede, soma das 3 fases) de cada inversor. É o mesmo número da curva
  // "Potência Total De Saída AC" do Elekeeper. powerNow e totalPVPower vêm "0"
  // para o C6 da Bom Jesus, então só são usados se nenhum inversor responder.
  if (saj.tempoReal) {
    const porPlanta = new Map(plantas.map((p) => [p.plant_id, p]));
    const somaCa = new Map();
    for (const d of dispositivos) {
      const p = porPlanta.get(d.plant_id);
      if (!p || !d.device_sn) continue;
      try {
        const t = await saj.tempoReal(d.device_sn);
        if (!t) continue;
        p.dados = { ...p.dados, tempo_real: { ...(p.dados?.tempo_real ?? {}), [d.device_sn]: t } };
        const w = num(t.totalGridPowerWatt);
        if (w !== null) somaCa.set(d.plant_id, (somaCa.get(d.plant_id) ?? 0) + Math.max(0, w));
      } catch (err) {
        erros.push(`tempo real ${d.device_sn}: ${err.message}`);
      }
    }
    for (const [plantId, w] of somaCa) porPlanta.get(plantId).potencia_atual = w;
  }

  // Histórico do dia de cada inversor (curva desde 00:00), para saber o que
  // aconteceu entre dois ciclos ou enquanto o robô não gravava. A SAJ é
  // consultada no máximo a cada HISTORICO_MIN minutos; nos ciclos do meio vai a
  // última curva guardada em `cache`, porque `dados` é regravado a cada ciclo.
  if (saj.historico) {
    const dia = clientDate.slice(0, 10);
    const porPlanta = new Map(plantas.map((p) => [p.plant_id, p]));
    for (const d of dispositivos) {
      const p = porPlanta.get(d.plant_id);
      if (!p || !d.device_sn) continue;
      const guardado = cache.historico?.[d.device_sn];
      const vencido = !guardado || guardado.dia !== dia
        || agora.getTime() - guardado.buscado_em >= HISTORICO_MIN * 60 * 1000;
      if (vencido) {
        try {
          const h = await saj.historico(d.device_sn, `${dia} 00:00:00`, clientDate);
          cache.historico = {
            ...cache.historico,
            [d.device_sn]: { dia, buscado_em: agora.getTime(), via: h.via, amostra: h.pontos[0] ?? null, pontos: h.pontos.map(resumirPonto) },
          };
        } catch (err) {
          erros.push(`histórico ${d.device_sn}: ${err.message}`);
        }
      }
      const h = cache.historico?.[d.device_sn];
      if (h?.dia === dia) {
        p.dados = {
          ...p.dados,
          historico_dia: {
            ...(p.dados?.historico_dia ?? {}),
            [d.device_sn]: { dia, buscado_em: new Date(h.buscado_em).toISOString(), via: h.via, amostra: h.amostra, pontos: h.pontos },
          },
        };
      }
    }
  }

  // Um pedido por usina. A doc da SAJ mostra dois formatos de resposta
  // (alarmCode/status/alarmTime e alarmID/alarmState/alarmStartTime), por isso
  // os dois são aceitos. Falha numa usina não esconde os alarmes das outras.
  const alarmes = [];
  for (const plantId of nomes.keys()) {
    if (!plantId) continue;
    try {
      for (const a of await saj.alarmes(plantId, inicioAlarmes, clientDate)) {
        const codigo = a.alarmCode ?? a.alarmID ?? a.alarmId;
        const alarme = {
          device_sn: a.deviceSn || a.optSn || null,
          codigo: codigo != null && codigo !== '' ? String(codigo) : null,
          nome: a.alarmName ?? null,
          nivel: num(a.alarmLevel),
          estado: num(a.status ?? a.alarmState),
          inicio: paraIso(a.alarmTime ?? a.alarmStartTime),
        };
        if (alarme.device_sn && alarme.codigo && alarme.inicio) alarmes.push(alarme);
      }
    } catch (err) {
      erros.push(`alarmes ${plantId}: ${err.message}`);
    }
  }

  return { coletado_em: agora.toISOString(), dispositivos, plantas, alarmes, erros };
}
