import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Badge, Card, Divider, Empty, ErrorState, Hero, Icon, Loading, Metric, Row, Screen, SectionLabel } from '../components/ui';
import { useExtratoParceiro, useMeuOriginador, usePerfil, useRedeParceiro, type ClienteParceiro } from '../lib/api';
import { ganhoDoAssinante, montarExtrato, type LinhaFatura } from '../lib/extrato';
import { fmtBRL, fmtCiclo, fmtData, iniciais } from '../lib/format';
import { grupoParceiro, ROTULO_PARCEIRO } from '../lib/status';
import { colors, space, type } from '../theme/tokens';

/**
 * Extrato de ganhos do Parceiro Power (dono, 11/12/2026): a aba Rede do CRM
 * no app. Ganhos, pagos e a receber saem do razão; cada assinante indicado
 * abre as faturas pagas com o motivo do cálculo e o lançamento. Sem botão de
 * pagar: o PIX ao parceiro é feito pela B2W no CRM.
 */
export default function ExtratoParceiro() {
  const perfil = usePerfil();
  const parceiro = useMeuOriginador(Boolean(perfil.data?.originator));
  const extrato = useExtratoParceiro();
  const rede = useRedeParceiro();
  const parceiroId = parceiro.data?.id ?? perfil.data?.id ?? '';
  const lider = parceiro.data?.cargo === 'lider';

  const e = useMemo(() => montarExtrato(extrato.data, parceiroId), [extrato.data, parceiroId]);

  if (extrato.isLoading || rede.isLoading) return <Loading label="Carregando seu extrato…" />;
  if (extrato.error) return <Screen><ErrorState error={extrato.error} onRetry={() => extrato.refetch()} /></Screen>;

  const indicacoes = rede.data ?? [];
  const { resumo } = e;

  return (
    <Screen refreshing={extrato.isRefetching || rede.isRefetching} onRefresh={() => { extrato.refetch(); rede.refetch(); }}>
      <Hero title="Extrato de ganhos" subtitle="O que você ganhou com as suas indicações, o que já recebeu e o que ainda tem a receber." />
      <Row>
        <Metric label="Ganhos" value={fmtBRL(resumo.creditado)} icon="trending-up" iconColor={colors.statusVerified} foot="Total creditado" />
        <Metric label="Pagos" value={fmtBRL(resumo.pago)} icon="payments" iconColor={colors.secondary}
          foot={resumo.ultimoPagamento ? `Último em ${fmtData(resumo.ultimoPagamento)}` : 'Nenhum pagamento ainda'} />
      </Row>
      <Metric label="A receber" value={fmtBRL(resumo.saldo)} icon="savings" iconColor={colors.accentEnergy}
        foot="A B2W paga por PIX na conta cadastrada" footColor={colors.inkSecondary} footIcon="info-outline" />

      <SectionLabel title="Minhas indicações" aside={`${indicacoes.length}`} />
      {indicacoes.length === 0 ? (
        <Empty icon="person-search" title="Nenhuma indicação ainda" text="Quando você indicar assinantes, eles aparecem aqui com as faturas que geraram ganhos." />
      ) : (
        <>
          <Text style={[type.bodySm, { color: colors.inkSecondary, paddingHorizontal: 2 }]}>Toque em um assinante para ver as faturas pagas e o ganho de cada uma.</Text>
          {indicacoes.map((i) => (
            <Indicacao key={`${i.tipo}:${i.id}`} item={i} linhas={i.tipo === 'assinante' ? e.porAssinante.get(i.id) : undefined} />
          ))}
        </>
      )}

      {e.outros.length > 0 ? (
        <>
          <SectionLabel title="Outros ganhos" aside={`${e.outros.length}`} />
          <Card style={{ gap: 0, padding: 0 }}>
            {e.outros.map((c, k) => (
              <View key={c.id} style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 2, borderTopWidth: k ? 1 : 0, borderTopColor: colors.borderSubtle }}>
                <Row style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{fmtData(c.data)}</Text>
                  <Text style={[type.headlineSm, { color: colors.statusVerified, fontSize: 15 }]}>{fmtBRL(c.valor)}</Text>
                </Row>
                <Text style={[type.bodySm, { color: colors.onSurface }]}>{c.descricao}</Text>
              </View>
            ))}
          </Card>
          <Text style={[type.bodySm, { color: colors.inkMuted, paddingHorizontal: 2 }]}>Ganhos sobre faturas fora das suas indicações diretas, como o nível 2 da rede.</Text>
        </>
      ) : null}

      {lider ? (
        <Card onPress={() => router.push('/minha-equipe')} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Icon name="groups" color={colors.secondary} />
          <View style={{ flex: 1 }}>
            <Text style={[type.headlineSm, { color: colors.onSurface }]}>Rede do Líder</Text>
            <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Parceiros da sua equipe e os clientes de cada um</Text>
          </View>
          <Icon name="chevron-right" color={colors.secondary} />
        </Card>
      ) : null}
    </Screen>
  );
}

function Indicacao({ item, linhas }: { item: ClienteParceiro; linhas?: LinhaFatura[] }) {
  const [aberto, setAberto] = useState(false);
  const [rotulo, tom] = ROTULO_PARCEIRO[grupoParceiro(item.etapa)];
  const ehAssinante = item.tipo === 'assinante';
  const ganho = ehAssinante ? ganhoDoAssinante(linhas) : null;
  const qtd = linhas?.length ?? 0;

  return (
    <Card style={{ gap: 0, padding: 0 }}>
      <Pressable
        onPress={ehAssinante ? () => setAberto((v) => !v) : undefined}
        disabled={!ehAssinante}
        accessibilityRole={ehAssinante ? 'button' : undefined}
        accessibilityState={ehAssinante ? { expanded: aberto } : undefined}
        accessibilityLabel={ehAssinante ? `${item.name}, ganhos ${fmtBRL(ganho)}` : item.name}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }, pressed && { opacity: 0.85 }]}
      >
        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.surfaceHigh, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={[type.headlineSm, { color: colors.inkPrimary, fontSize: 13 }]}>{iniciais(item.name)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={[type.headlineSm, { color: colors.onSurface, fontSize: 15 }]} numberOfLines={1}>{item.name}</Text>
          <Row style={{ alignItems: 'center', gap: 6 }}>
            <Badge label={rotulo} tone={tom} />
            <Text style={[type.bodySm, { color: colors.inkSecondary }]} numberOfLines={1}>{`Desde ${fmtData(item.criado_em)}`}</Text>
          </Row>
        </View>
        {ehAssinante ? (
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            <Text style={[type.headlineSm, { color: ganho ? colors.statusVerified : colors.inkSecondary, fontSize: 15 }]}>{fmtBRL(ganho)}</Text>
            <Icon name={aberto ? 'expand-less' : 'expand-more'} size={18} color={colors.inkMuted} />
          </View>
        ) : (
          <Text style={[type.bodySm, { color: colors.inkMuted }]}>Lead</Text>
        )}
      </Pressable>
      {aberto ? (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.borderSubtle }}>
          {qtd === 0 ? (
            <Text style={[type.bodySm, { color: colors.inkSecondary, padding: 12 }]}>Nenhuma fatura paga ainda.</Text>
          ) : <Faturas linhas={linhas!} />}
        </View>
      ) : null}
    </Card>
  );
}

function Faturas({ linhas }: { linhas: LinhaFatura[] }) {
  const [todas, setTodas] = useState(false);
  // Fatura sem energia compensada e sem lançamento não gera ganho: fica
  // escondida atrás do botão, como no CRM.
  const ocultas = linhas.filter((l) => l.semCompensacao && !l.lancado);
  const visiveis = todas ? linhas : linhas.filter((l) => !(l.semCompensacao && !l.lancado));
  return (
    <View>
      {visiveis.map((l, k) => (
        <View key={l.id} style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 3, borderTopWidth: k ? 1 : 0, borderTopColor: colors.borderSubtle }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'baseline', gap: space.sm }}>
            <Text style={[type.headlineSm, { color: colors.onSurface, fontSize: 14 }]}>
              {fmtCiclo(l.mes)}
              <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{l.uc ? `  ·  UC ${l.uc}` : ''}</Text>
            </Text>
            <Text style={[type.headlineSm, { fontSize: 14, color: l.valor ? colors.statusVerified : colors.inkSecondary }]}>
              {l.valor === null ? 'Incluída' : fmtBRL(l.valor)}
            </Text>
          </Row>
          <Text style={[type.bodySm, { color: colors.onSurfaceVariant }]}>{l.motivo}</Text>
          <Text style={[type.bodySm, { color: l.lancado ? colors.statusVerified : colors.inkMuted }]}>{l.lancamento}</Text>
        </View>
      ))}
      {ocultas.length > 0 ? (
        <>
          <Divider />
          <Pressable onPress={() => setTodas((v) => !v)} accessibilityRole="button" style={{ padding: 12, minHeight: 44, justifyContent: 'center' }}>
            <Text style={[type.bodySm, { color: colors.secondary }]}>
              {todas ? 'Esconder faturas sem energia compensada'
                : `Mostrar ${ocultas.length} ${ocultas.length === 1 ? 'fatura' : 'faturas'} sem energia compensada`}
            </Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}
