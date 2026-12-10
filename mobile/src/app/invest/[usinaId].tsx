import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { BarChart } from '../../components/BarChart';
import { Badge, Card, Chip, Divider, Empty, ErrorState, KeyValue, Loading, Metric, Row, Screen, SectionLabel } from '../../components/ui';
import { useUsinaDetalhe } from '../../lib/api';
import type { Producao } from '../../lib/types';
import { enderecoCurto, fmtBRL, fmtCiclo, fmtKwh, fmtPct, mesCurto, variacao } from '../../lib/format';
import { usinaStatus } from '../../lib/status';
import { colors, type } from '../../theme/tokens';

export default function UsinaDetalhe() {
  const { usinaId } = useLocalSearchParams<{ usinaId: string }>();
  const q = useUsinaDetalhe(usinaId);
  const [sel, setSel] = useState(0);

  if (q.isLoading) return <Loading />;
  if (q.error) return <Screen><ErrorState error={q.error} onRetry={() => q.refetch()} /></Screen>;
  if (!q.data) return <Screen><Empty title="Usina não encontrada" text="Ela não pertence a este login." /></Screen>;

  const { usina, producao } = q.data;
  // Mes escolhido no seletor; o mais recente por padrao.
  const idx = Math.min(sel, Math.max(0, producao.length - 1));
  const atual = producao[idx];
  const [label, tone] = usinaStatus(usina.status);
  const investido = Number(usina.valor_investido) || 0;
  const receita = Number(atual?.saldo_receber) || 0;
  const rentab = investido > 0 && atual ? (receita / investido) * 100 : null;
  const vsPrev = variacao(atual?.geracao_mensal_kwh, atual?.geracao_prevista);
  // Payback e amortizado vem do banco (fn_usina_resumo_investidor): o payback e
  // estimado pela media dos meses ja fechados (pagamento em M+2), e o amortizado
  // e o que ja foi pago ao investidor sobre o valor investido.
  const resumo = q.data.resumo;
  const paybackAnos = resumo?.payback_anos ?? null;
  const amortizado = resumo?.amortizado_pct ?? null;
  const hist = ultimos12Meses(producao);
  const selNoHist = hist.findIndex((h) => h.mes === atual?.mes_referencia?.slice(0, 7));
  const compensada = Number(atual?.energia_compensada) || 0;
  const tarifaLiq = compensada > 0 ? Number(atual?.faturamento_investidor) / compensada : null;

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      <Stack.Screen options={{ title: usina.name }} />
      <Card style={{ gap: 6 }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={[type.labelSm, { color: colors.secondary, textTransform: 'uppercase' }]}>Ativo solar · usina fotovoltaica</Text>
          <Badge label={label} tone={tone} />
        </Row>
        <Text style={[type.headlineMd, { color: colors.onSurface }]}>
          {usina.name}{usina.potencia_kwp ? ` · ${fmtKwh(usina.potencia_kwp)} kWp` : ''}
        </Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>
          {[enderecoCurto(usina.address), usina.fabricante_inversor ? `Inversor ${usina.fabricante_inversor}` : null].filter(Boolean).join(' · ')}
        </Text>
      </Card>

      {producao.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {producao.map((p, i) => (
            <Chip key={p.id} label={`${mesCurto(p.mes_referencia)}/${(p.mes_referencia ?? '').slice(2, 4)}`} active={i === idx} onPress={() => setSel(i)} />
          ))}
        </ScrollView>
      )}

      <Row>
        <Metric label="Geração do mês" value={fmtKwh(atual?.geracao_mensal_kwh)} unit="kWh" icon="solar-power" iconColor={colors.accentSolar}
          foot={vsPrev === null ? fmtCiclo(atual?.mes_referencia) : `${vsPrev > 0 ? '+' : ''}${fmtPct(vsPrev)} vs projetado`}
          footIcon={vsPrev === null ? undefined : vsPrev >= 0 ? 'trending-up' : 'trending-down'}
          footColor={vsPrev !== null && vsPrev >= 0 ? colors.statusVerified : colors.inkSecondary} />
        <Metric label="Saldo a receber" value={fmtBRL(atual?.saldo_receber)} icon="payments" iconColor={colors.statusVerified}
          foot={rentab === null ? undefined : `Rentabilidade ${fmtPct(rentab)} a.m.`} footColor={colors.statusVerified} footIcon="verified" />
      </Row>
      <Row>
        <Metric label="Valor investido" value={fmtBRL(investido)} icon="account-balance" iconColor={colors.accentEnergy} />
        <Metric label="Payback estimado" value={paybackAnos === null ? '—' : `${paybackAnos.toFixed(1).replace('.', ',')} anos`} icon="schedule" iconColor={colors.secondary}
          foot={amortizado === null ? undefined : `Amortizado: ${fmtPct(Math.min(100, amortizado))}`} />
      </Row>

      {producao.length > 0 && (
        <Card style={{ gap: 12 }}>
          <Text style={[type.headlineSm, { color: colors.onSurface }]}>Histórico de geração mensal (kWh)</Text>
          <Text style={[type.bodySm, { color: colors.inkSecondary, marginTop: -8 }]}>Últimos 12 meses · mês sem registro fica em branco</Text>
          <BarChart highlightIndex={selNoHist >= 0 ? selNoHist : undefined} categories={hist.map((h) => h.rotulo)}
            series={[
              { label: 'Geração', values: hist.map((h) => h.p ? Number(h.p.geracao_mensal_kwh) || 0 : null), color: colors.primary },
              { label: 'Energia compensada', values: hist.map((h) => h.p ? Number(h.p.energia_compensada) || 0 : null), color: colors.statusVerified },
            ]} />
        </Card>
      )}

      {atual ? (
        <Card>
          <Row style={{ justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={[type.headlineSm, { color: colors.onSurface }]}>Demonstrativo financeiro</Text>
            <Text style={[type.labelSm, { color: colors.secondary }]}>CICLO {fmtCiclo(atual.mes_referencia)}</Text>
          </Row>
          <KeyValue k="Geração total" v={`${fmtKwh(atual.geracao_mensal_kwh)} kWh`} />
          <KeyValue k="Energia compensada" v={`${fmtKwh(atual.energia_compensada)} kWh`} />
          <KeyValue k={tarifaLiq === null ? 'Faturamento' : `Faturamento (${fmtBRL(tarifaLiq)} / kWh)`} v={fmtBRL(atual.faturamento_investidor)} />
          <KeyValue k={`Receita (${fmtKwh(atual.kwh_pago)} kWh pagos)`} v={fmtBRL(atual.receita_fornecedor)} />
          <KeyValue k="Despesas (O&M, arrendamento, energia)" v={`- ${fmtBRL(atual.total_despesas)}`} vColor={colors.statusProvisional} />
          <Divider />
          <KeyValue k="Receita líquida do mês" v={fmtBRL(atual.saldo_receber)} bold vColor={colors.primaryLight} />
          <Text style={[type.bodySm, { color: colors.inkSecondary, marginTop: 4 }]}>
            Faturamento: energia compensada pela tarifa líquida do investidor, já sem a gestão B2W. Receita: só o que os assinantes já pagaram.
          </Text>
          {atual.repasse_status ? <Text style={[type.bodySm, { color: colors.inkSecondary, marginTop: 4 }]}>Repasse: {atual.repasse_status.replace(/_/g, ' ')}</Text> : null}
        </Card>
      ) : (
        <Empty icon="insights" title="Sem fechamento ainda" text="Os números aparecem após o primeiro fechamento mensal da usina." />
      )}

      {producao.length > 1 && (
        <>
          <SectionLabel title="Outros meses" />
          <Card style={{ paddingVertical: 6 }}>
            {producao.filter((_, j) => j !== idx).map((p, i) => (
              <Row key={p.id} style={{ flexDirection: 'column', gap: 0 }}>
                {i > 0 && <Divider />}
                <KeyValue k={`${fmtCiclo(p.mes_referencia)} · ${fmtKwh(p.geracao_mensal_kwh)} kWh`} v={fmtBRL(p.saldo_receber)} />
              </Row>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}

/** 12 meses de calendario terminando no mes mais recente com registro. Mes sem
 *  registro volta com `p` vazio (barra em branco, nao zero). */
function ultimos12Meses(producao: Producao[]) {
  const porMes = new Map(producao.map((p) => [(p.mes_referencia ?? '').slice(0, 7), p]));
  const ultimo = [...porMes.keys()].filter(Boolean).sort().pop();
  if (!ultimo) return [];
  const [a, m] = ultimo.split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 12 + i, 1));
    const mes = d.toISOString().slice(0, 7);
    return { mes, rotulo: mesCurto(`${mes}-01`), p: porMes.get(mes) };
  });
}
