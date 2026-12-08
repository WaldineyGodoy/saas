import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { WhatsAppIcon } from '../../components/WhatsAppIcon';
import { Badge, Card, Chip, Divider, Empty, ErrorState, Hero, Icon, Loading, Metric, Row, Screen } from '../../components/ui';
import { foneConvite } from '../../lib/convites';
import { whatsappPara } from '../../lib/links';
import { useClientesEquipe } from '../../lib/api';
import { fmtBRL, fmtKwh, iniciais } from '../../lib/format';
import { grupoParceiro, ROTULO_PARCEIRO, type GrupoParceiro } from '../../lib/status';
import { colors, type } from '../../theme/tokens';

const ABAS: { key: GrupoParceiro | 'todos'; label: string }[] = [
  { key: 'todos', label: 'Todos' },
  { key: 'ativo', label: 'Ativos' },
  { key: 'adesao', label: 'Em adesão' },
  { key: 'assinatura', label: 'Assinatura' },
  { key: 'ativacao', label: 'Ativação' },
  { key: 'interessado', label: 'Interessados' },
  { key: 'cancelado', label: 'Encerrados' },
];

/**
 * Clientes de um parceiro da equipe (Líder, 08/12/2026). Mostra etapa, UC,
 * cidade, a comissão do Líder, telefone e e-mail; não mostra CPF/CNPJ nem
 * documentos (decisão do dono: "pode mostrar somente telefone e email ao lider").
 */
export default function ClientesDoParceiro() {
  const { parceiroId, nome } = useLocalSearchParams<{ parceiroId: string; nome?: string }>();
  const clientes = useClientesEquipe(parceiroId);
  const [aba, setAba] = useState<GrupoParceiro | 'todos'>('todos');

  if (clientes.isLoading) return <Loading />;
  if (clientes.error) return <Screen><ErrorState error={clientes.error} onRetry={() => clientes.refetch()} /></Screen>;

  const comGrupo = (clientes.data ?? []).map((c) => ({ ...c, grupo: grupoParceiro(c.etapa) }));
  const conta = (k: GrupoParceiro | 'todos') => (k === 'todos' ? comGrupo.length : comGrupo.filter((c) => c.grupo === k).length);
  const lista = aba === 'todos' ? comGrupo : comGrupo.filter((c) => c.grupo === aba);
  const comissao = comGrupo.reduce((a, c) => a + (Number(c.comissao) || 0), 0);

  return (
    <Screen refreshing={clientes.isRefetching} onRefresh={() => clientes.refetch()}>
      <Hero title={nome || 'Parceiro da equipe'} subtitle="Clientes deste parceiro e a sua comissão sobre cada um." />
      <Row>
        <Metric label="Clientes ativos" value={String(conta('ativo'))} icon="bolt" iconColor={colors.accentEnergy} foot={`${comGrupo.length} no total`} />
        <Metric label="Sua comissão" value={fmtBRL(comissao)} icon="payments" iconColor={colors.statusVerified} foot="Acumulado" footColor={colors.statusVerified} footIcon="verified" />
      </Row>
      {comGrupo.length === 0 ? (
        <Empty icon="person-search" title="Nenhum cliente ainda" text="Quando este parceiro cadastrar assinantes, eles aparecem aqui com a etapa de cada um." />
      ) : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {ABAS.filter((a) => a.key === 'todos' || conta(a.key) > 0).map((a) => (
              <Chip key={a.key} label={`${a.label} (${conta(a.key)})`} active={aba === a.key} onPress={() => setAba(a.key)} />
            ))}
          </ScrollView>
          {lista.map((c) => {
            const [rotulo, tom] = ROTULO_PARCEIRO[c.grupo];
            return (
              <Card key={`${c.tipo}:${c.id}`} style={{ gap: 8, padding: 12 }}>
                <Row style={{ alignItems: 'center', gap: 12 }}>
                  <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.surfaceHigh, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={[type.headlineSm, { color: colors.inkPrimary, fontSize: 13 }]}>{iniciais(c.nome)}</Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[type.headlineSm, { color: colors.onSurface, fontSize: 15 }]} numberOfLines={1}>{c.nome}</Text>
                    <Text style={[type.bodySm, { color: colors.inkSecondary }]} numberOfLines={1}>
                      {[c.numero_uc ? `UC ${c.numero_uc}` : null, [c.cidade, c.uf].filter(Boolean).join('/')].filter(Boolean).join(' · ') || ' '}
                    </Text>
                  </View>
                  <Badge label={rotulo} tone={tom} />
                </Row>
                <Divider />
                <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[type.bodySm, { color: colors.inkSecondary, flexShrink: 1 }]} numberOfLines={1}>
                    {c.consumo_kwh ? `Consumo: ${fmtKwh(c.consumo_kwh)} kWh/mês` : c.grupo === 'interessado' ? 'Fez a simulação' : ' '}
                  </Text>
                  {c.grupo === 'interessado' ? (
                    <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Ainda sem adesão</Text>
                  ) : (
                    <Text style={[type.bodySm, { color: c.comissao > 0 ? colors.statusVerified : colors.inkSecondary }]}>{`Sua comissão: ${fmtBRL(c.comissao)}`}</Text>
                  )}
                </Row>
                {c.telefone || c.email ? <Contato telefone={c.telefone} email={c.email} /> : null}
              </Card>
            );
          })}
        </>
      )}
    </Screen>
  );
}

/** Telefone (abre o WhatsApp) e e-mail (abre o app de e-mail) do cliente. */
function Contato({ telefone, email }: { telefone?: string | null; email?: string | null }) {
  return (
    <View style={{ gap: 6 }}>
      {telefone ? (
        <Pressable accessibilityRole="link" accessibilityLabel={`WhatsApp ${foneConvite(telefone)}`}
          onPress={() => Linking.openURL(whatsappPara(telefone, ''))}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 }}>
          <WhatsAppIcon size={16} color={colors.statusVerified} />
          <Text style={[type.bodySm, { color: colors.onSurface }]}>{foneConvite(telefone)}</Text>
        </Pressable>
      ) : null}
      {email ? (
        <Pressable accessibilityRole="link" accessibilityLabel={`E-mail ${email}`}
          onPress={() => Linking.openURL(`mailto:${email}`)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 }}>
          <Icon name="mail-outline" size={16} color={colors.inkSecondary} />
          <Text style={[type.bodySm, { color: colors.onSurface, flexShrink: 1 }]} numberOfLines={1}>{email}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
