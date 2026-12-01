import { Redirect, router, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Empty, ErrorState, Hero, ListItem, Loading, Metric, Row, Screen, SearchInput, SectionLabel, type IconName } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { useMinhasUcs, useMinhasUsinas, usePerfil } from '../../lib/api';
import { lerIndicacaoPendente } from '../../lib/indicacao';
import { lerLiderPendente } from '../../lib/recrutamento';
import { lerObjetivo } from '../../lib/objetivo';
import { fmtBRL, primeiroNome } from '../../lib/format';
import { colors, radius, type } from '../../theme/tokens';

type ToneKey = 'accentSolar' | 'accentEnergy' | 'accentEv' | 'accentConnect' | 'primary';
type Modalidade = { key: string; icon: IconName; tone: ToneKey; title: string; subtitle: string; href: Href; tags: string; badge?: string };

const MODALIDADES: Modalidade[] = [
  { key: 'usinas', icon: 'solar-power', tone: 'accentSolar', title: 'Usinas de Investimento', subtitle: 'Gere energia para sua rede', href: '/invest', tags: 'solar usina invest gd' },
  { key: 'energia', icon: 'bolt', tone: 'accentEnergy', title: 'Energia por assinatura', subtitle: 'Energia com descontos na conta de luz', href: '/energia', tags: 'energia assinatura uc conta fatura' },
  { key: 'eletroposto', icon: 'ev-station', tone: 'accentEv', title: 'Eletropostos', subtitle: 'Recargas em eletropostos B2W', href: '/eletroposto', tags: 'eletroposto recarga carro ve' },
  { key: 'drive', icon: 'electric-car', tone: 'accentConnect', title: 'Drive Connect', subtitle: 'Sua rede de recargas', href: '/connect/drive', tags: 'drive connect motorista rede', badge: 'HOT' },
  { key: 'home', icon: 'diversity-3', tone: 'primary', title: 'Home Connect', subtitle: 'Indique assinantes e ganhe cashback', href: '/connect/home', tags: 'home connect indicar indicacao cashback' },
];

export default function Inicio() {
  const perfil = usePerfil();
  const ucs = useMinhasUcs();
  const usinas = useMinhasUsinas();
  const [busca, setBusca] = useState('');
  const { session } = useAuth();
  const uid = session?.user?.id;

  // Conta nova, sem nada começado: primeiro a pergunta do que a pessoa quer
  // fazer (11/10/2026). Veio por link de indicação: direto para a indicação.
  const novo = Boolean(perfil.data?.sem_produto && !perfil.data?.lead && !perfil.data?.interesse_investimento);
  const [destino, setDestino] = useState<Href | null | undefined>(undefined);
  // Link de recrutamento de um Líder (30/11/2026): quem ainda não é parceiro
  // vai direto para o cadastro de parceiro, conta nova ou não.
  const jaParceiro = Boolean(perfil.data?.originator);
  const perfilPronto = !perfil.isLoading;
  useEffect(() => {
    if (!perfilPronto) return;
    lerLiderPendente().then((lider) => {
      if (lider && !jaParceiro) { setDestino('/parceiro'); return; }
      if (!novo) { setDestino(null); return; }
      Promise.all([lerIndicacaoPendente(), lerObjetivo(uid)])
        .then(([pendente, objetivo]) => setDestino(pendente ? '/indicacao' : objetivo ? null : '/comecar'))
        .catch(() => setDestino('/comecar'));
    });
  }, [novo, uid, jaParceiro, perfilPronto]);

  const economia = useMemo(() => (ucs.data ?? []).reduce((a, u) => a + (Number(u.economia_reais) || 0), 0), [ucs.data]);
  const receita = useMemo(() => (usinas.data ?? []).reduce((a, u) => a + (Number(u.receita_mes) || 0), 0), [usinas.data]);

  const lista = MODALIDADES.filter((m) => {
    const q = busca.trim().toLowerCase();
    return !q || `${m.title} ${m.subtitle} ${m.tags}`.toLowerCase().includes(q);
  });

  const refreshing = perfil.isRefetching || ucs.isRefetching || usinas.isRefetching;
  const refresh = () => { perfil.refetch(); ucs.refetch(); usinas.refetch(); };

  if (perfil.isLoading) return <Loading />;
  if (perfil.error) return <Screen><ErrorState error={perfil.error} onRetry={refresh} /></Screen>;
  if (novo && destino === undefined) return <Loading />;
  if (destino) return <Redirect href={destino} />;
  const aderindo = Boolean(perfil.data?.sem_produto && perfil.data?.lead);
  const investindo = Boolean(perfil.data?.sem_produto && perfil.data?.interesse_investimento);

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Hero
        kicker={`Olá, ${primeiroNome(perfil.data?.name) || 'bem-vindo'}`}
        title="Ecossistema B2W"
        subtitle="Acompanhe sua economia, seus investimentos e sua rede de indicações em poucos toques."
      />
      {perfil.data?.sem_produto ? (
        // Cadastro nao concluido (11/10/2026): o botao leva as opcoes, onde
        // "Assinar energia" retoma a adesao ja comecada.
        <Card style={{ gap: 8, borderColor: colors.secondary }}>
          <Text style={[type.headlineSm, { color: colors.onSurface }]}>Continue seu cadastro</Text>
          <Text style={[type.bodySm, { color: colors.inkSecondary }]}>
            {aderindo
              ? `${perfil.data?.lead?.indicador_nome ? `Indicação de ${perfil.data.lead.indicador_nome} registrada. ` : ''}Sua adesão de energia está em andamento.`
              : 'Assinar energia, recarregar, ser parceiro ou investir.'}
          </Text>
          <Button label="Continuar" icon="arrow-forward" onPress={() => router.push('/comecar')} />
        </Card>
      ) : null}
      {perfil.data?.subscriber?.status === 'ativacao' ? (
        // Adesão gravada, contrato ainda não assinado: retoma de onde parou.
        <Card style={{ gap: 8, borderColor: colors.secondary }}>
          <Text style={[type.headlineSm, { color: colors.onSurface }]}>Conclua sua adesão</Text>
          <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Faltam os documentos ou a assinatura do contrato.</Text>
          <Button label="Continuar" icon="arrow-forward" onPress={() => router.push('/adesao')} />
        </Card>
      ) : null}
      {investindo ? (
        <Card style={{ gap: 8, borderColor: colors.secondary }}>
          <Text style={[type.headlineSm, { color: colors.onSurface }]}>Interesse em investir recebido</Text>
          <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Um especialista da B2W vai falar com você pelo WhatsApp.</Text>
        </Card>
      ) : null}
      <SearchInput value={busca} onChangeText={setBusca} placeholder="Buscar solução (ex: Solar, Recarga, Indicar…)" />
      <Row>
        <Metric label="Economia no mês" value={fmtBRL(economia)} icon="savings" iconColor={colors.statusVerified} foot={`${ucs.data?.length ?? 0} UCs`} footIcon="bolt" />
        <Metric label="Receita usinas" value={fmtBRL(receita)} icon="payments" iconColor={colors.accentSolar} foot={`${usinas.data?.length ?? 0} usinas`} footIcon="solar-power" />
      </Row>
      <SectionLabel title="Selecione a modalidade" aside={`${MODALIDADES.length} disponíveis`} />
      {lista.length === 0 ? (
        <Empty title="Nenhuma modalidade encontrada" text="Tente buscar por termos como 'Solar', 'Recarga' ou 'Indicar'." />
      ) : (
        lista.map((m) => (
          <ListItem
            key={m.key}
            icon={m.icon}
            iconColor={colors[m.tone]}
            title={m.title}
            subtitle={m.subtitle}
            onPress={() => router.push(m.href)}
            right={m.badge ? (
              <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.full, backgroundColor: `${colors.primary}22`, borderWidth: 1, borderColor: `${colors.primary}55` }}>
                <Text style={[type.labelSm, { color: colors.primary }]}>{m.badge}</Text>
              </View>
            ) : undefined}
          />
        ))
      )}
    </Screen>
  );
}
