import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Badge, Card, Chip, Divider, Empty, ErrorState, Hero, Icon, Loading, Metric, Row, Screen, SearchInput, SectionLabel } from '../components/ui';
import { useMinhaEquipe } from '../lib/api';
import { emAndamento, FILTROS_EQUIPE, filtraEquipe, resumoEquipe, type FiltroEquipe, type ParceiroEquipe } from '../lib/equipe';
import { fmtBRL, fmtData, iniciais } from '../lib/format';
import { colors, space, type } from '../theme/tokens';

/**
 * Minha equipe (Líder, 08/12/2026): todos os Parceiros Power da equipe, os
 * que vieram pelo convite (Cadastrar Parceiro Power) e os que vieram pelo
 * link de recrutamento. Tocar no parceiro abre os clientes dele.
 */
export default function MinhaEquipe() {
  const equipe = useMinhaEquipe();
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<FiltroEquipe>('todos');

  if (equipe.isLoading) return <Loading />;
  if (equipe.error) return <Screen><ErrorState error={equipe.error} onRetry={() => equipe.refetch()} /></Screen>;

  const lista = equipe.data ?? [];
  const r = resumoEquipe(lista);
  const visiveis = filtraEquipe(lista, filtro, busca);
  const conta = (f: FiltroEquipe) => filtraEquipe(lista, f, '').length;

  return (
    <Screen refreshing={equipe.isRefetching} onRefresh={() => equipe.refetch()}>
      <Hero title="Minha equipe" subtitle="Parceiros Power da sua equipe, por convite ou pelo seu link, e os clientes de cada um." />
      <Row>
        <Metric label="Parceiros" value={String(r.parceiros)} icon="groups" iconColor={colors.secondary} foot={`${r.ativos} ativos`} />
        <Metric label="Clientes ativos" value={String(r.clientesAtivos)} icon="bolt" iconColor={colors.accentEnergy} />
      </Row>
      <Metric label="Sua comissão da equipe" value={fmtBRL(r.comissao)} icon="payments" iconColor={colors.statusVerified} foot="Acumulado" footColor={colors.statusVerified} footIcon="verified" />

      <SectionLabel title="Parceiros da equipe" aside={`${lista.length}`} />
      {lista.length === 0 ? (
        <Empty icon="group-add" title="Sua equipe ainda está vazia" text="Convide parceiros em Cadastrar Parceiro Power. Quem se cadastrar com o e-mail ou o WhatsApp do convite, ou pelo seu link, aparece aqui." />
      ) : (
        <>
          <SearchInput value={busca} onChangeText={setBusca} placeholder="Buscar parceiro pelo nome" />
          <Row style={{ flexWrap: 'wrap' }}>
            {FILTROS_EQUIPE.map((f) => (
              <Chip key={f.valor} label={`${f.rotulo} (${conta(f.valor)})`} active={filtro === f.valor} onPress={() => setFiltro(f.valor)} />
            ))}
          </Row>
          {visiveis.length === 0 ? (
            <Empty icon="search-off" title="Nenhum parceiro encontrado" text="Confira o nome ou troque o filtro." />
          ) : visiveis.map((p) => <CartaoParceiro key={p.id} p={p} />)}
        </>
      )}
    </Screen>
  );
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function CartaoParceiro({ p }: { p: ParceiroEquipe }) {
  const andamento = emAndamento(p.clientes);
  return (
    <Card style={{ gap: 8, padding: 12 }} onPress={() => router.push({ pathname: '/equipe/[parceiroId]', params: { parceiroId: p.id, nome: p.nome } })}>
      <Row style={{ alignItems: 'center', gap: 12 }}>
        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.surfaceHigh, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={[type.headlineSm, { color: colors.inkPrimary, fontSize: 13 }]}>{iniciais(p.nome)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[type.headlineSm, { color: colors.onSurface, fontSize: 15 }]} numberOfLines={1}>{p.nome}</Text>
          <Text style={[type.bodySm, { color: colors.inkSecondary }]} numberOfLines={1}>
            {`Desde ${fmtData(p.entrou_em)} · ${p.origem === 'convite' ? 'por convite' : 'pelo seu link'}`}
          </Text>
        </View>
        <Badge label={p.ativo ? 'Ativo' : 'Inativo'} tone={p.ativo ? 'ok' : 'neutral'} />
      </Row>
      <Divider />
      <Row style={{ justifyContent: 'space-between', alignItems: 'center', gap: space.sm }}>
        <Text style={[type.bodySm, { color: colors.inkSecondary, flexShrink: 1 }]} numberOfLines={1}>
          {`${plural(p.clientes.ativo, 'ativo', 'ativos')} · ${andamento} em andamento · ${plural(p.clientes.interessado, 'interessado', 'interessados')}`}
        </Text>
        <Row style={{ alignItems: 'center', gap: 4 }}>
          <Text style={[type.bodySm, { color: p.comissao > 0 ? colors.statusVerified : colors.inkSecondary }]}>{fmtBRL(p.comissao)}</Text>
          <Icon name="chevron-right" size={18} color={colors.inkMuted} />
        </Row>
      </Row>
    </Card>
  );
}
