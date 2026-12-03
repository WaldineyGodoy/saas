import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, ScrollView, Text, View } from 'react-native';
import { Button, Card, Icon, Loading } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { confirmarLider } from '../../lib/api';
import { ehComputador } from '../../lib/indicacao';
import { guardarLiderPendente, liderValidoNoLink, linkRecrutamentoSite } from '../../lib/recrutamento';
import { colors, space, type } from '../../theme/tokens';

/**
 * Link de recrutamento do Líder: apps.b2wenergia.com.br/p/<id> (30/11/2026).
 * Guarda o Líder e leva ao cadastro de Parceiro Power. Logado, vai direto
 * para "Ser parceiro"; sem conta, cria a conta e o início leva para lá.
 * No computador oferece antes o site (/cadastro-parceiro?lider=), como a
 * rota de indicação de clientes (/i/) faz.
 */
const computador = () =>
  Platform.OS === 'web' && typeof navigator !== 'undefined'
  && ehComputador(navigator.userAgent) && !(navigator.maxTouchPoints > 1);

export default function LinkRecrutamento() {
  const { codigo } = useLocalSearchParams<{ codigo: string }>();
  const { session } = useAuth();
  const valido = liderValidoNoLink(String(codigo ?? ''));
  const [conferido, setConferido] = useState(false);
  const [id, setId] = useState<string | null>(null);
  const [nome, setNome] = useState<string | null>(null);
  const [ficarNoApp, setFicarNoApp] = useState(false);
  const pronto = !valido || conferido;

  useEffect(() => {
    if (!valido) return;
    confirmarLider(valido)
      .then(async (r) => {
        if (!r?.valido) return;
        setId(valido);
        if (r.primeiro_nome) setNome(r.primeiro_nome);
        await guardarLiderPendente(valido);
      })
      .catch(() => {})
      .finally(() => setConferido(true));
  }, [valido]);

  if (!pronto) return <Loading />;
  if (session) return <Redirect href={id ? '/parceiro' : '/'} />;
  if (!id || ficarNoApp || !computador()) return <Redirect href="/criar-conta" />;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: space.lg }}>
      <View style={{ width: '100%', maxWidth: 440, gap: space.lg }}>
        <View style={{ gap: 8 }}>
          <Text style={[type.headlineLg, { color: colors.inkPrimary }]}>Seja Parceiro Power</Text>
          <Text style={[type.body, { color: colors.inkSecondary }]}>
            {nome ? <>Você foi convidado por <Text style={{ fontWeight: '700' }}>{nome}</Text> para a equipe de Parceiros Power. </> : null}
            Como prefere fazer seu cadastro?
          </Text>
        </View>
        <Card style={{ gap: space.md }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <Icon name="computer" color={colors.secondary} />
            <Text style={[type.body, { color: colors.onSurface, flex: 1 }]}>Pelo site, aqui no computador. O convite vai junto.</Text>
          </View>
          <Button label="Continuar pelo site" icon="open-in-new" onPress={() => Linking.openURL(linkRecrutamentoSite(id))} />
        </Card>
        <Card style={{ gap: space.md }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <Icon name="smartphone" color={colors.secondary} />
            <Text style={[type.body, { color: colors.onSurface, flex: 1 }]}>Pelo app: crie sua conta e acompanhe clientes e comissões pelo celular.</Text>
          </View>
          <Button label="Criar conta no app" icon="person-add" variant="ghost" onPress={() => setFicarNoApp(true)} />
          <Button label="Já tenho conta" variant="ghost" onPress={() => router.replace('/login')} />
        </Card>
      </View>
    </ScrollView>
  );
}
