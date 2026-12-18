import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { Button, Card, Icon, Screen } from '../components/ui';
import {
  assinaturaConcluida, assinaturaRecusada, ehDocumenso, lerDocumentos, type DocumentoAssinar,
} from '../lib/assinatura';
import { colors, space, type } from '../theme/tokens';

/**
 * Assinatura dentro do app (Documenso, 18/12/2026).
 *
 * Recebe a lista de documentos (contrato de adesão, procuração, termo
 * aditivo) e abre um por vez na página de assinatura do Documenso, dentro do
 * app: a pessoa lê o termo inteiro, assina com o dedo e segue para o próximo.
 * Ao terminar, volta para a tela que chamou, que confere a situação no
 * servidor (o documenso-webhook marca o contrato como assinado).
 *
 * Só abre endereços de docs.b2wenergia.com.br; qualquer link para fora
 * (ex.: rodapé) vai para o navegador do sistema.
 */
export default function Assinar() {
  const { docs } = useLocalSearchParams<{ docs?: string }>();
  const documentos = useMemo(() => lerDocumentos(docs), [docs]);
  const [indice, setIndice] = useState(0);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(false);
  const [recusado, setRecusado] = useState(false);
  const [concluidoAtual, setConcluidoAtual] = useState(false);
  const avancando = useRef(false);

  const atual: DocumentoAssinar | undefined = documentos[indice];
  const ultimo = indice >= documentos.length - 1;

  // Sem documento válido (ou na web, sem WebView): navegador do sistema.
  useEffect(() => {
    if (documentos.length === 0) {
      router.back();
      return;
    }
    if (Platform.OS === 'web') {
      (async () => {
        for (const d of documentos) await WebBrowser.openBrowserAsync(d.url);
        router.back();
      })();
    }
  }, [documentos]);

  const proximo = () => {
    if (ultimo) {
      router.back();
      return;
    }
    avancando.current = false;
    setConcluidoAtual(false);
    setCarregando(true);
    setErro(false);
    setIndice((i) => i + 1);
  };

  const aoNavegar = (nav: WebViewNavigation) => {
    if (assinaturaConcluida(nav.url) && !avancando.current) {
      avancando.current = true;
      setConcluidoAtual(true);
    }
    if (assinaturaRecusada(nav.url)) setRecusado(true);
  };

  if (!atual || Platform.OS === 'web') return null;

  const passo = documentos.length > 1 ? `${indice + 1} de ${documentos.length} · ` : '';

  if (recusado) {
    return (
      <Screen>
        <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
          <Icon name="block" size={44} color={colors.error} />
          <Text style={[type.headlineMd, { color: colors.onSurface, textAlign: 'center' }]}>Documento recusado</Text>
          <Text style={[type.body, { color: colors.inkSecondary, textAlign: 'center' }]}>
            A equipe B2W foi avisada e vai entrar em contato para entender o que aconteceu.
          </Text>
          <Button label="Voltar" icon="arrow-back" onPress={() => router.back()} style={{ marginTop: 8, alignSelf: 'stretch' }} />
        </Card>
      </Screen>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={{ paddingHorizontal: space.gutterMobile, paddingVertical: 10, gap: 2, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle }}>
        <Text style={[type.labelSm, { color: colors.secondary, textTransform: 'uppercase' }]}>{`${passo}Assinatura digital`}</Text>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>{atual.titulo}</Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>
          Leia o documento até o fim, toque no campo de assinatura, assine com o dedo e conclua.
        </Text>
      </View>

      {concluidoAtual ? (
        <View style={{ flex: 1, padding: space.gutterMobile, justifyContent: 'center' }}>
          <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
            <Icon name="verified" size={44} color={colors.secondary} />
            <Text style={[type.headlineMd, { color: colors.onSurface, textAlign: 'center' }]}>{`${atual.titulo} assinado`}</Text>
            <Text style={[type.body, { color: colors.inkSecondary, textAlign: 'center' }]}>
              {ultimo
                ? 'Pronto! Vamos conferir a sua adesão.'
                : `Falta ${documentos.length - indice - 1 === 1 ? 'mais um documento' : `mais ${documentos.length - indice - 1} documentos`}: ${documentos[indice + 1].titulo}.`}
            </Text>
            <Button
              label={ultimo ? 'Concluir' : `Assinar ${documentos[indice + 1].titulo}`}
              icon={ultimo ? 'check' : 'draw'}
              onPress={proximo}
              style={{ marginTop: 8, alignSelf: 'stretch' }}
            />
          </Card>
        </View>
      ) : erro ? (
        <View style={{ flex: 1, padding: space.gutterMobile, justifyContent: 'center' }}>
          <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
            <Icon name="wifi-off" size={44} color={colors.error} />
            <Text style={[type.headlineMd, { color: colors.onSurface, textAlign: 'center' }]}>Não carregou</Text>
            <Text style={[type.body, { color: colors.inkSecondary, textAlign: 'center' }]}>
              Confira a internet e tente de novo.
            </Text>
            <Button label="Tentar de novo" icon="refresh" onPress={() => { setErro(false); setCarregando(true); }} style={{ marginTop: 8, alignSelf: 'stretch' }} />
            <Button label="Abrir no navegador" icon="open-in-new" variant="ghost" onPress={() => WebBrowser.openBrowserAsync(atual.url)} style={{ alignSelf: 'stretch' }} />
          </Card>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <WebView
            key={`${indice}-${atual.url}`}
            source={{ uri: atual.url }}
            originWhitelist={['https://*']}
            javaScriptEnabled
            domStorageEnabled
            setSupportMultipleWindows={false}
            startInLoadingState={false}
            onLoadEnd={() => setCarregando(false)}
            onError={() => { setCarregando(false); setErro(true); }}
            onHttpError={(e) => { if (e.nativeEvent.statusCode >= 500) setErro(true); }}
            onNavigationStateChange={aoNavegar}
            onShouldStartLoadWithRequest={(req) => {
              if (req.isTopFrame === false) return true;
              // Encurtador (link.b2wenergia.com.br) redireciona para o Documenso.
              if (ehDocumenso(req.url) || req.url.startsWith('https://link.b2wenergia.com.br/') || req.url === 'about:blank') return true;
              if (req.url.startsWith('https://')) WebBrowser.openBrowserAsync(req.url);
              return false;
            }}
            style={{ flex: 1, backgroundColor: colors.surface }}
          />
          {carregando ? (
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: colors.surface }}>
              <ActivityIndicator color={colors.primary} />
              <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Abrindo o documento…</Text>
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}
