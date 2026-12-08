import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Badge, Card, Empty, ErrorState, Hero, Icon, Loading, Metric, Row, Screen, SearchInput, SectionLabel } from '../../components/ui';
import { BotaoConvite, ConviteRodape } from '../../components/Convites';
import { useMinhasUsinas, usePerfil } from '../../lib/api';
import { enderecoCurto, fmtBRL, fmtCiclo, fmtKwh, fmtPct, primeiroNome } from '../../lib/format';
import { usinaStatus } from '../../lib/status';
import { colors, type } from '../../theme/tokens';

export default function Invest() {
  const perfil = usePerfil();
  const usinas = useMinhasUsinas();
  const [busca, setBusca] = useState('');
  const receita = (usinas.data ?? []).reduce((t, u) => t + (Number(u.receita_mes) || 0), 0);
  const geracao = (usinas.data ?? []).reduce((t, u) => t + (Number(u.geracao_mes_kwh) || 0), 0);
  const lista = (usinas.data ?? []).filter((u) => {
    const q = busca.trim().toLowerCase();
    return !q || `${u.name} ${enderecoCurto(u.address)}`.toLowerCase().includes(q);
  });

  return (
    <Screen refreshing={usinas.isRefetching} onRefresh={() => usinas.refetch()}>
      <Hero kicker={`Olá, ${primeiroNome(perfil.data?.name)}`} title="Usina de investimento" subtitle="Rentabilize o seu capital gerando energia limpa e renovável." />
      {/* Receita das usinas (saiu da Tela Inicial, dono 08/12/2026). */}
      {(usinas.data?.length ?? 0) > 0 ? (
        <Row>
          <Metric label="Receita usinas" value={fmtBRL(receita)} icon="payments" iconColor={colors.accentSolar} foot={`${usinas.data?.length ?? 0} usinas`} footIcon="solar-power" />
          <Metric label="Geração do mês" value={fmtKwh(geracao)} unit="kWh" icon="bolt" iconColor={colors.accentEnergy} foot="Todas as usinas" />
        </Row>
      ) : null}
      <SearchInput value={busca} onChangeText={setBusca} placeholder="Buscar usina" />
      <SectionLabel title="Portfólio de usinas" aside={`${usinas.data?.length ?? 0} cadastradas`} />
      {usinas.isLoading ? <Loading /> : usinas.error ? <ErrorState error={usinas.error} onRetry={() => usinas.refetch()} /> : lista.length === 0 ? (
        <Empty icon="solar-power" title={busca ? 'Nenhuma usina encontrada' : 'Nenhuma usina no seu portfólio'}
          text={busca ? undefined : perfil.data?.supplier ? 'Suas usinas aparecem aqui após a conexão.' : 'Tenha renda com a energia gerada pela sua usina ou eletroposto.'}
          action={busca ? undefined : <BotaoConvite label="Ter renda com usinas e eletropostos" icon="solar-power" />} />
      ) : lista.map((u) => {
        const [label, tone] = usinaStatus(u.status);
        const eficiencia = Number(u.geracao_estimada_kwh) > 0 && u.geracao_mes_kwh != null
          ? (Number(u.geracao_mes_kwh) / Number(u.geracao_estimada_kwh)) * 100 : null;
        const abrir = () => router.push({ pathname: '/invest/[usinaId]', params: { usinaId: u.id } });
        return (
          <Card key={u.id} onPress={abrir} style={{ gap: 12 }}>
            <Row style={{ alignItems: 'center', gap: 12 }}>
              <View style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: colors.iconBoxBg ?? `${colors.accentSolar}1A`, borderWidth: 1, borderColor: colors.iconBoxBorder ?? `${colors.accentSolar}2E`, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="solar-power" color={colors.accentSolar} size={22} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={[type.headlineSm, { color: colors.onSurface, flexShrink: 1 }]} numberOfLines={1}>{u.name}</Text>
                  <Badge label={label} tone={tone} />
                </Row>
                <Text style={[type.bodySm, { color: colors.inkSecondary }]} numberOfLines={1}>{enderecoCurto(u.address)}</Text>
              </View>
            </Row>
            <Row>
              <Metric embedded label="Geração do mês" value={fmtKwh(u.geracao_mes_kwh)} unit="kWh" icon="bolt" iconColor={colors.accentSolar} foot={fmtCiclo(u.mes_referencia)} />
              <Metric embedded label="Receita" value={fmtBRL(u.receita_mes)} icon="payments" iconColor={colors.statusVerified} foot="Receita do mês" footColor={colors.statusVerified} footIcon="verified" />
            </Row>
            <Pressable onPress={abrir} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 2 }}>
              <Text style={[type.bodySm, { color: colors.inkSecondary }]}>
                {eficiencia === null ? 'Eficiência: aguardando fechamento' : `Eficiência operacional: ${fmtPct(eficiencia)}`}
              </Text>
              <Row gap={2} style={{ alignItems: 'center' }}>
                <Text style={[type.bodySm, { color: colors.primaryLight, fontWeight: '600' }]}>Telemetria & detalhes</Text>
                <Icon name="chevron-right" size={18} color={colors.primaryLight} />
              </Row>
            </Pressable>
          </Card>
        );
      })}
      {(usinas.data ?? []).length > 0 ? (
        <ConviteRodape titulo="Amplie seu portfólio" texto="Adquira uma nova usina ou um eletroposto e aumente sua renda com energia." botao="Quero uma nova usina" icon="solar-power" />
      ) : null}
    </Screen>
  );
}
