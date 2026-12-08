import { Redirect, router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { LayoutAnimation, Platform, Pressable, Text, UIManager, View } from 'react-native';
import { Icone3D, useQuadro3D, type Icone3DNome } from '../../components/Icone3D';
import { Button, Card, Empty, ErrorState, Hero, Icon, Loading, Screen, SearchInput, SectionLabel } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { usePerfil } from '../../lib/api';
import { lerIndicacaoPendente } from '../../lib/indicacao';
import { lerLiderPendente } from '../../lib/recrutamento';
import { lerObjetivo } from '../../lib/objetivo';
import { primeiroNome } from '../../lib/format';
import { colors, radius, space, type } from '../../theme/tokens';

if (Platform.OS === 'android') UIManager.setLayoutAnimationEnabledExperimental?.(true);

type Modalidade = { key: string; icone: Icone3DNome; title: string; subtitle: string; href: Href; tags: string; badge?: string };

/**
 * Tela Inicial (dono, 08/12/2026): Energia por assinatura e Home Connect à
 * vista, em blocos quadrados lado a lado; Usinas, Eletropostos e Drive
 * Connect ficam em "Mais produtos". A busca procura em todos.
 */
const PRINCIPAIS: Modalidade[] = [
  { key: 'energia', icone: 'energia', title: 'Energia por assinatura', subtitle: 'Desconto na conta de luz', href: '/energia', tags: 'energia assinatura uc conta fatura' },
  { key: 'home', icone: 'home', title: 'Home Connect', subtitle: 'Indique e ganhe cashback', href: '/connect/home', tags: 'home connect indicar indicacao cashback parceiro' },
];
const MAIS_PRODUTOS: Modalidade[] = [
  { key: 'usinas', icone: 'usinas', title: 'Usinas de Investimento', subtitle: 'Renda com energia solar', href: '/invest', tags: 'solar usina invest gd receita' },
  { key: 'eletroposto', icone: 'eletroposto', title: 'Eletropostos', subtitle: 'Recargas em eletropostos B2W', href: '/eletroposto', tags: 'eletroposto recarga carro ve' },
  { key: 'drive', icone: 'drive', title: 'Drive Connect', subtitle: 'Sua rede de recargas', href: '/connect/drive', tags: 'drive connect motorista rede', badge: 'HOT' },
];
const TODAS = [...PRINCIPAIS, ...MAIS_PRODUTOS];

export default function Inicio() {
  const perfil = usePerfil();
  const [busca, setBusca] = useState('');
  const [maisAberto, setMaisAberto] = useState(false);
  const quadro = useQuadro3D();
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

  const q = busca.trim().toLowerCase();
  const encontrados = q ? TODAS.filter((m) => `${m.title} ${m.subtitle} ${m.tags}`.toLowerCase().includes(q)) : [];

  const refreshing = perfil.isRefetching;
  const refresh = () => { perfil.refetch(); };
  const alternarMais = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setMaisAberto((v) => !v);
  };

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
      {q ? (
        encontrados.length === 0 ? (
          <Empty title="Nenhuma modalidade encontrada" text="Tente buscar por termos como 'Solar', 'Recarga' ou 'Indicar'." />
        ) : <Grade itens={encontrados} quadro={quadro} />
      ) : (
        <>
          <SectionLabel title="Selecione a modalidade" />
          <Grade itens={PRINCIPAIS} quadro={quadro} />
          <Pressable
            onPress={alternarMais}
            accessibilityRole="button"
            accessibilityState={{ expanded: maisAberto }}
            style={({ pressed }) => [estilo.mais, pressed && { opacity: 0.85 }]}
          >
            <Text style={[type.headlineSm, { color: colors.onSurface, fontSize: 15, flex: 1 }]}>Mais produtos</Text>
            <Text style={[type.bodySm, { color: colors.inkMuted }]}>{MAIS_PRODUTOS.length}</Text>
            <View style={{ transform: [{ rotate: maisAberto ? '180deg' : '0deg' }] }}>
              <Icon name="expand-more" size={24} color={colors.onSurface} />
            </View>
          </Pressable>
          {maisAberto ? <Grade itens={MAIS_PRODUTOS} quadro={quadro} /> : null}
        </>
      )}
    </Screen>
  );
}

/** Blocos quadrados, dois por linha. */
function Grade({ itens, quadro }: { itens: Modalidade[]; quadro: number }) {
  // Largura exata de meia linha: um bloco sozinho na última linha não estica.
  const [largura, setLargura] = useState(0);
  const lado = largura ? (largura - space.sm) / 2 : 0;
  return (
    <View onLayout={(e) => setLargura(e.nativeEvent.layout.width)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {lado ? itens.map((m) => <Bloco key={m.key} m={m} quadro={quadro} lado={lado} />) : null}
    </View>
  );
}

function Bloco({ m, quadro, lado }: { m: Modalidade; quadro: number; lado: number }) {
  return (
    <Pressable
      onPress={() => router.push(m.href)}
      accessibilityRole="button"
      accessibilityLabel={`${m.title}. ${m.subtitle}`}
      style={({ pressed }) => [estilo.bloco, { width: lado, height: lado }, pressed && { opacity: 0.88, transform: [{ scale: 0.98 }] }]}
    >
      {m.badge ? (
        <View style={estilo.selo}>
          <Text style={[type.labelSm, { color: colors.primary }]}>{m.badge}</Text>
        </View>
      ) : null}
      <Icone3D nome={m.icone} quadro={quadro} tamanho={72} />
      <View style={{ gap: 2, alignSelf: 'stretch' }}>
        <Text style={[type.headlineSm, { color: colors.onSurface, fontSize: 15, lineHeight: 19 }]} numberOfLines={2}>{m.title}</Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]} numberOfLines={2}>{m.subtitle}</Text>
      </View>
    </Pressable>
  );
}

const estilo = {
  get bloco() {
    return {
      borderRadius: radius.xl, padding: 14,
      backgroundColor: colors.surfaceLowest, borderWidth: 1, borderColor: colors.borderSubtle,
      justifyContent: 'space-between' as const, alignItems: 'flex-start' as const,
    };
  },
  get selo() {
    return {
      position: 'absolute' as const, top: 10, right: 10, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.full,
      backgroundColor: `${colors.primary}22`, borderWidth: 1, borderColor: `${colors.primary}55`,
    };
  },
  get mais() {
    return {
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, minHeight: 52, paddingHorizontal: 16,
      borderRadius: radius.xl, backgroundColor: colors.surfaceLowest, borderWidth: 1, borderColor: colors.borderSubtle,
    };
  },
};
