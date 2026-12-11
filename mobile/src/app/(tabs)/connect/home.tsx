import { router } from 'expo-router';
import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { BotaoConvite, ConviteRodape, useDestinoAssinarEnergia } from '../../../components/Convites';
import { Icone3DAnimado } from '../../../components/Icone3D';
import { LinkIndicacao } from '../../../components/LinkIndicacao';
import { RedeIndicados } from '../../../components/RedeIndicados';
import { Card, Empty, ErrorState, Hero, Icon, Loading, Metric, Row, Screen, SectionLabel } from '../../../components/ui';
import { useExtratoParceiro, useMeuOriginador, useMinhaRede, usePerfil, useRedeParceiro } from '../../../lib/api';
import { resumoRazao } from '../../../lib/extrato';
import { fmtBRL, fmtKwh } from '../../../lib/format';
import { linkIndicacao, linkParceiro, STATUS_PODE_INDICAR, textoConviteParceiro, textoIndicacao } from '../../../lib/links';
import { linkRecrutamento } from '../../../lib/recrutamento';
import { grupoParceiro, grupoRede } from '../../../lib/status';
import { colors, type } from '../../../theme/tokens';

export default function HomeConnect() {
  const perfil = usePerfil();
  const rede = useMinhaRede();
  const sub = perfil.data?.subscriber ?? null;
  const pode = Boolean(sub && STATUS_PODE_INDICAR.includes(sub.status));
  const link = pode ? linkIndicacao(sub) : '';
  const assinar = useDestinoAssinarEnergia();
  // Parceiro Power (originador): tem o link dele, de comissão, mesmo sem ser
  // assinante. Antes a tela dizia "Disponível para assinantes" (14/10/2026).
  const parceiro = useMeuOriginador(Boolean(perfil.data?.originator));
  const linkPar = linkParceiro(parceiro.data);
  const ehParceiro = Boolean(parceiro.data?.id && parceiro.data.ativo);
  // Líder recruta Parceiros Power pelo link dele (30/11/2026).
  const linkRecruta = ehParceiro && parceiro.data?.cargo === 'lider' ? linkRecrutamento(parceiro.data) : '';
  // A rede do parceiro fica no app (antes a tela mandava para o CRM).
  const clientes = useRedeParceiro(ehParceiro);
  // Ganhos e a receber saem do razão, os mesmos números do Extrato (11/12/2026).
  const extrato = useExtratoParceiro(ehParceiro);
  const razao = useMemo(() => resumoRazao(extrato.data?.lancamentos ?? []), [extrato.data]);

  const tot = useMemo(() => {
    const ativos = (rede.data ?? []).filter((i) => grupoRede(i.status, i.fatura_status) === 'ativo');
    return {
      consumo: ativos.reduce((a, i) => a + (Number(i.consumo_kwh) || 0), 0),
      cashback: ativos.reduce((a, i) => a + (Number(i.cashback) || 0), 0),
    };
  }, [rede.data]);

  const totPar = useMemo(() => {
    const lista = clientes.data ?? [];
    return { ativos: lista.filter((c) => grupoParceiro(c.etapa) === 'ativo').length };
  }, [clientes.data]);

  if (perfil.isLoading) return <Loading />;

  return (
    <Screen refreshing={rede.isRefetching || clientes.isRefetching} onRefresh={() => { perfil.refetch(); rede.refetch(); if (ehParceiro) { clientes.refetch(); extrato.refetch(); } }}>
      <Hero title="Home Connect" subtitle={sub || !linkPar ? 'Ganhe cashback todo mês indicando assinantes para a sua rede.' : 'Indique clientes para a B2W e ganhe comissão por cada adesão.'} />
      {/* Ordem do dono (30/11/2026): números do parceiro no topo, depois os
          botões de cadastro, depois o link com QR e compartilhamento. A lista
          de assinantes mora na tela de Cadastrar Novo Assinante. */}
      {ehParceiro ? (
        <Row>
          <Metric label="Clientes ativos" value={String(totPar.ativos)} icon="groups" iconColor={colors.accentEnergy} />
          <Metric label="Ganhos" value={fmtBRL(razao.creditado)} icon="payments" iconColor={colors.statusVerified} foot={`A receber ${fmtBRL(razao.saldo)}`} footColor={colors.statusVerified} footIcon="verified" />
        </Row>
      ) : null}
      {ehParceiro ? <ExtratoGanhos /> : null}
      {ehParceiro ? <CadastrarAssinante /> : null}
      {linkRecruta ? <ConvidarParceiro /> : null}
      {linkRecruta ? <MinhaEquipe /> : null}
      {sub && pode ? <LinkIndicacao link={link} texto={textoIndicacao(sub.name, link)} bonus={linkPar ? 'Cashback na sua fatura' : undefined} /> : null}
      {linkPar ? (
        <LinkIndicacao titulo="Seu link para indicar assinantes" bonus="Comissão por cliente" link={linkPar} texto={textoConviteParceiro(parceiro.data?.name, linkPar)} />
      ) : null}
      {sub && !pode ? (
        <Empty icon="hourglass-top" title="Seu link sai após a assinatura" text="Assim que seu contrato for assinado, o link de indicação aparece aqui." />
      ) : null}
      {!sub && !linkPar ? (
        parceiro.isLoading && perfil.data?.originator ? <Loading /> : (
          <Empty icon="diversity-3" title="Disponível para assinantes e parceiros" text="O Home Connect é liberado para quem tem contrato de energia por assinatura ou é Parceiro Power."
            action={<BotaoConvite label={perfil.data?.lead ? 'Continuar minha adesão' : 'Assinar energia'} icon="bolt" destino={assinar} />} />
        )
      ) : null}
      {sub ? (
        <>
      <Row>
        <Metric label="Consumo da rede" value={fmtKwh(tot.consumo)} unit="kWh" icon="bolt" iconColor={colors.accentEnergy} />
        <Metric label="Rendimentos" value={fmtBRL(tot.cashback)} icon="savings" iconColor={colors.statusVerified} foot="Deduzidos na conta" footColor={colors.statusVerified} footIcon="verified" />
      </Row>
      <SectionLabel title="Rede de assinantes indicados" aside={`${rede.data?.length ?? 0} indicados`} />
      {rede.isLoading ? <Loading /> : rede.error ? <ErrorState error={rede.error} onRetry={() => rede.refetch()} /> : <RedeIndicados indicados={rede.data ?? []} />}
        </>
      ) : null}
      {sub ? (
        <ConviteRodape titulo="Ganhe também com usinas e eletropostos" texto="Além do cashback da sua rede, tenha renda com cotas de usina, consórcio, financiamento ou um eletroposto." botao="Ter renda com usinas e eletropostos" />
      ) : null}
    </Screen>
  );
}

/** Extrato de ganhos: a aba Rede do CRM no app (11/12/2026). */
function ExtratoGanhos() {
  return (
    <Card onPress={() => router.push('/extrato')} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderColor: colors.statusVerified, borderWidth: 1 }}>
      <Icone3DAnimado nome="dinheiro" tamanho={52} />
      <View style={{ flex: 1 }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>Extrato de ganhos</Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Ganhos, pagamentos e o ganho de cada indicação</Text>
      </View>
      <Icon name="chevron-right" color={colors.statusVerified} />
    </Card>
  );
}

/** Adesão assistida: o parceiro cadastra o cliente pelo próprio app. */
/** Líder: cadastrar (convidar) Parceiro Power por e-mail e WhatsApp (30/11/2026). */
function ConvidarParceiro() {
  return (
    <Card onPress={() => router.push('/convidar-parceiro')} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderColor: colors.secondary, borderWidth: 1 }}>
      <Icone3DAnimado nome="parceiro" tamanho={52} />
      <View style={{ flex: 1 }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>Cadastrar Parceiro Power</Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Novo parceiro para minha equipe</Text>
      </View>
      <Icon name="chevron-right" color={colors.secondary} />
    </Card>
  );
}

/** Líder: parceiros da equipe (convite ou link) e os clientes deles (08/12/2026). */
function MinhaEquipe() {
  return (
    <Card onPress={() => router.push('/minha-equipe')} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderColor: colors.secondary, borderWidth: 1 }}>
      <Icone3DAnimado nome="equipe" tamanho={52} />
      <View style={{ flex: 1 }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>Minha equipe</Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Parceiros da equipe e seus clientes</Text>
      </View>
      <Icon name="chevron-right" color={colors.secondary} />
    </Card>
  );
}

function CadastrarAssinante() {
  return (
    <Card onPress={() => router.push('/adesao-cliente')} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderColor: colors.primary, borderWidth: 1 }}>
      <Icone3DAnimado nome="assinante" tamanho={52} />
      <View style={{ flex: 1 }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>Cadastrar Novo Assinante</Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Novo assinante para minha rede</Text>
      </View>
      <Icon name="chevron-right" color={colors.primary} />
    </Card>
  );
}
