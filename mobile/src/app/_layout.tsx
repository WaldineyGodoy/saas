import {
  Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold,
} from '@expo-google-fonts/inter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import * as Linking from 'expo-linking';
import { Stack, type Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BotaoVoltar } from '../components/BotaoVoltar';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import { extrairIndicador, guardarIndicacaoPendente } from '../lib/indicacao';
import { AbrirPushTocado } from '../lib/pushTocado';
import {
  carregarEsquemaSalvo, colors, configurarTipografia, definirEsquema, fonts, useEsquema,
} from '../theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => {});

/** Cabeçalho com o Voltar próprio: sem histórico, vai para `destino`. */
const comVoltar = (title: string, destino: Href) => ({
  title,
  headerLeft: () => <BotaoVoltar destino={destino} />,
});

function RootStack() {
  const { session, loading } = useAuth();
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
  });
  // Se a fonte personalizada Inter falhar, ativa fallback nativo:
  // SF Pro Display / SF Pro Text no iOS e Roboto no Android.
  const plataforma = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
  configurarTipografia(plataforma, Boolean(fontsLoaded && !fontError));
  const ready = (fontsLoaded || !!fontError) && !loading;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  // Link de indicação longo (`?indicador=<id>`) abrindo o app ou o webapp:
  // guarda a indicação até a pessoa entrar. A rota /i/<id> trata o curto.
  useEffect(() => {
    const ler = (url: string | null) => {
      const lido = extrairIndicador(url);
      if (lido && 'id' in lido) guardarIndicacaoPendente(lido.id, 'link');
    };
    Linking.getInitialURL().then(ler).catch(() => {});
    const sub = Linking.addEventListener('url', ({ url }) => ler(url));
    return () => sub.remove();
  }, []);

  if (!ready) return null;

  return (
    <>
    {session && <AbrirPushTocado />}
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.header },
        headerTintColor: colors.headerInk,
        headerTitleStyle: { fontFamily: fonts.headline },
        contentStyle: { backgroundColor: colors.surface },
        headerBackButtonDisplayMode: 'minimal',
      }}
    >
      <Stack.Protected guard={!session}>
        <Stack.Screen name="(auth)/login" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)/recuperar-senha" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)/criar-conta" options={{ headerShown: false }} />
      </Stack.Protected>
      {/* Link de indicação: vale logado ou não. */}
      <Stack.Screen name="i/[codigo]" options={{ headerShown: false }} />
      {/* Link de recrutamento do Líder (30/11/2026): vale logado ou não. */}
      <Stack.Screen name="p/[codigo]" options={{ headerShown: false }} />
      {/* Exclusão de conta: pública (exigência da Google Play), logado ou não. */}
      <Stack.Screen name="excluir-conta" options={comVoltar('Excluir conta', '/')} />
      <Stack.Protected guard={Boolean(session)}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="energia/[ucId]" options={comVoltar('Unidade consumidora', '/energia')} />
        <Stack.Screen name="energia/nova-uc" options={comVoltar('Nova UC', '/energia')} />
        <Stack.Screen name="energia/pix-automatico" options={comVoltar('Débito automático', '/energia')} />
        <Stack.Screen name="invest/[usinaId]" options={comVoltar('Detalhamento da usina', '/invest')} />
        <Stack.Screen name="scan" options={{ title: 'Escanear carregador', presentation: 'modal' }} />
        <Stack.Screen name="indicacao" options={comVoltar('Indicação', '/')} />
        <Stack.Screen name="adesao" options={comVoltar('Adesão', '/energia')} />
        <Stack.Screen name="assinar" options={comVoltar('Assinatura', '/energia')} />
        <Stack.Screen name="adesao-cliente" options={comVoltar('Novo assinante', '/connect/home')} />
        <Stack.Screen name="convidar-parceiro" options={comVoltar('Convidar parceiro', '/connect/home')} />
        <Stack.Screen name="minha-equipe" options={comVoltar('Minha equipe', '/connect/home')} />
        <Stack.Screen name="extrato" options={comVoltar('Extrato de ganhos', '/connect/home')} />
        <Stack.Screen name="equipe/[parceiroId]" options={comVoltar('Parceiro da equipe', '/minha-equipe')} />
        <Stack.Screen name="comecar" options={comVoltar('Começar', '/')} />
        <Stack.Screen name="parceiro" options={comVoltar('Parceiro Power', '/')} />
        <Stack.Screen name="investir" options={comVoltar('B2W Invest', '/invest')} />
        <Stack.Screen name="notificacoes" options={comVoltar('Notificações', '/')} />
      </Stack.Protected>
    </Stack>
    </>
  );
}

export default function RootLayout() {
  const [esquema] = useEsquema();
  useEffect(() => {
    carregarEsquemaSalvo().then((salvo) => {
      if (salvo) definirEsquema(salvo);
    });
  }, []);
  const [qc] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: 1 } } }),
  );
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <StatusBar style={esquema === 'light' ? 'dark' : 'light'} />
          {/* key: troca de tema redesenha o app inteiro com a paleta nova */}
          <RootStack key={esquema} />
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
