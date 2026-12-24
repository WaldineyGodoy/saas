import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState } from 'react';
import { Badge, Button, Card, Empty, ErrorState, Hero, ListItem, Loading, Metric, Row, Screen, SearchInput, SectionLabel } from '../../components/ui';
import { BotaoConvite, ConviteRodape, useDestinoAssinarEnergia } from '../../components/Convites';
import { useMeusPedidosUc, useMinhasUcs, usePerfil, usePixAutomatico } from '../../lib/api';
import { enderecoCurto, fmtBRL, fmtKwh, primeiroNome } from '../../lib/format';
import { estadoPix, rotuloPix } from '../../lib/pixAutomatico';
import { pedidoUcStatus, ucStatus } from '../../lib/status';
import { colors, type } from '../../theme/tokens';
import { Text, View } from 'react-native';

export default function Energia() {
  const perfil = usePerfil();
  const ucs = useMinhasUcs();
  const ehAssinante = Boolean(perfil.data?.subscriber);
  // Pedidos de nova UC ainda sem UC: a que ja virou UC aparece na lista normal.
  const pedidos = useMeusPedidosUc(ehAssinante);
  const pendentes = (pedidos.data ?? []).filter((p) => p.situacao !== 'uc_criada');
  // Só aparece para quem o servidor liberou; erro na leitura também esconde.
  const pix = usePixAutomatico(ehAssinante);
  const estadoDoPix = estadoPix(pix.data?.autorizacao);
  const [busca, setBusca] = useState('');
  const assinar = useDestinoAssinarEnergia();

  const tot = useMemo(() => {
    const l = ucs.data ?? [];
    const sum = (k: 'consumo_kwh' | 'valor_concessionaria' | 'economia_reais') => l.reduce((a, u) => a + (Number(u[k]) || 0), 0);
    return { consumo: sum('consumo_kwh'), valor: sum('valor_concessionaria'), economia: sum('economia_reais') };
  }, [ucs.data]);

  const lista = (ucs.data ?? []).filter((u) => {
    const q = busca.trim().toLowerCase();
    return !q || `${u.numero_uc} ${enderecoCurto(u.address)}`.toLowerCase().includes(q);
  });

  return (
    <Screen refreshing={ucs.isRefetching} onRefresh={() => { ucs.refetch(); if (ehAssinante) { pedidos.refetch(); pix.refetch(); } }}>
      <Hero
        kicker={`Olá, ${primeiroNome(perfil.data?.name)}`}
        title="Energia por assinatura"
        subtitle="Economize na sua conta de energia todos os meses usando energia limpa e renovável."
      />
      <SearchInput value={busca} onChangeText={setBusca} placeholder="Buscar UC ou endereço" />
      <Row>
        <Metric label="Consumo do mês" value={fmtKwh(tot.consumo)} unit="kWh" icon="bolt" iconColor={colors.accentEnergy} foot={`Vr. ${fmtBRL(tot.valor)}`} footColor={colors.inkSecondary} />
        <Metric label="Economia" value={fmtBRL(tot.economia)} icon="savings" iconColor={colors.statusVerified} foot="Economia no mês" footColor={colors.statusVerified} footIcon="verified" />
      </Row>
      <SectionLabel title="Unidades consumidoras (UCs)" aside={`${ucs.data?.length ?? 0} cadastradas`} />
      {ucs.isLoading ? <Loading /> : ucs.error ? <ErrorState error={ucs.error} onRetry={() => ucs.refetch()} /> : lista.length === 0 ? (
        <Empty
          icon="bolt"
          title={busca ? 'Nenhuma UC encontrada' : 'Nenhuma UC no seu nome'}
          text={busca ? 'Confira o número ou endereço digitado.' : perfil.data?.subscriber ? 'Suas unidades aparecem aqui assim que forem ativadas.' : 'Economize na conta de luz todo mês, sem obra e sem instalar nada.'}
          action={busca || perfil.data?.subscriber ? undefined : (
            <BotaoConvite label={perfil.data?.lead ? 'Continuar minha adesão' : 'Assinar energia'} icon="bolt" destino={assinar} />
          )}
        />
      ) : (
        lista.map((u) => {
          const [label, tone] = ucStatus(u.status);
          return (
            <ListItem
              key={u.id}
              icon="bolt"
              iconColor={colors.accentEnergy}
              title={`UC: ${u.numero_uc}`}
              subtitle={enderecoCurto(u.address) || u.concessionaria || ''}
              right={<Badge label={label} tone={tone} />}
              onPress={() => router.push({ pathname: '/energia/[ucId]', params: { ucId: u.id } })}
            />
          );
        })
      )}
      {pendentes.length > 0 && (
        <>
          <SectionLabel title="Novas UCs em andamento" aside={`${pendentes.length}`} />
          {pendentes.map((p) => {
            const [label, tone] = pedidoUcStatus(p.situacao);
            return (
              <Card key={p.lead_id} style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <Text style={[type.headlineSm, { color: colors.onSurface, flex: 1 }]}>{`UC ${p.numero_uc}`}</Text>
                  <Badge label={label} tone={tone} />
                </View>
                {p.plano ? <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{p.plano}</Text> : null}
                {p.situacao === 'aguardando_assinatura' && p.link_assinatura ? (
                  <Button label="Assinar termo" icon="draw" onPress={async () => {
                    await WebBrowser.openBrowserAsync(p.link_assinatura!);
                    pedidos.refetch();
                    ucs.refetch();
                  }} />
                ) : p.situacao === 'assinado' ? (
                  <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Termo assinado. A UC aparece aqui em instantes.</Text>
                ) : null}
              </Card>
            );
          })}
        </>
      )}
      {ehAssinante && pix.data?.disponivel ? (
        <>
          <SectionLabel title="Pagamento" />
          <ListItem
            icon="autorenew"
            iconColor={colors.accentEnergy}
            title="Pix Automático"
            subtitle={estadoDoPix === 'ativo' ? 'Suas faturas são pagas no débito automático' : 'Pague a fatura sem precisar lembrar'}
            right={estadoDoPix === 'desligado' ? undefined : <Badge label={rotuloPix(estadoDoPix)[0]} tone={rotuloPix(estadoDoPix)[1]} />}
            onPress={() => router.push('/energia/pix-automatico')}
          />
        </>
      ) : null}
      {ehAssinante ? (
        <Card style={{ gap: 10 }}>
          <Text style={[type.headlineSm, { color: colors.onSurface }]}>Cadastrar nova UC</Text>
          <Text style={[type.bodySm, { color: colors.inkSecondary }]}>
            Tem outro imóvel? Fotografe a conta de luz dele, escolha o plano e assine o termo aditivo aqui mesmo.
          </Text>
          <Button label="Adicionar UC pela conta de luz" icon="photo-camera" variant="secondary" onPress={() => router.push('/energia/nova-uc')} />
        </Card>
      ) : null}
      {ehAssinante ? (
        <ConviteRodape titulo="Usinas e eletropostos para assinantes" texto="Além de economizar, tenha renda com energia: cotas de usina, consórcio, financiamento ou um eletroposto." botao="Ter renda com usinas e eletropostos" />
      ) : null}
    </Screen>
  );
}
