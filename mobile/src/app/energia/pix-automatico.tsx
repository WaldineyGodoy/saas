import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { Badge, Button, Card, Empty, ErrorState, Icon, Loading, Row, Screen } from '../../components/ui';
import { pixAutomatico, usePixAutomatico } from '../../lib/api';
import { avisar, confirmar } from '../../lib/dialogo';
import { fmtBRL, fmtData } from '../../lib/format';
import { estadoPix, fmtQuando, rotuloPix, type AcaoPix } from '../../lib/pixAutomatico';
import { colors, space, type } from '../../theme/tokens';

/**
 * Débito automático (Pix Automático) pelo próprio assinante (dono, 24/12/2026).
 * Abre pelo bloco "Pagar fatura" da UC. Um pagamento só:
 * o código Pix paga a cobrança e, no mesmo ato, autoriza no banco o débito das
 * próximas faturas. Vale para o assinante (fatura única com todas as UCs), não
 * por UC. No celular o caminho é copiar o código; o QR Code fica para quem abre
 * o app em outra tela.
 */
export default function PixAutomaticoTela() {
  const qc = useQueryClient();
  const consulta = usePixAutomatico();
  const [ocupado, setOcupado] = useState<AcaoPix | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [qr, setQr] = useState(false);
  const conferindo = useRef(false);

  const dados = consulta.data;
  const aut = dados?.autorizacao;
  const estado = estadoPix(aut);
  const [rotulo, tom] = rotuloPix(estado);

  const executar = useCallback(async (acao: AcaoPix) => {
    // Sem isto, uma leitura já em andamento sobrescreve o resultado da ação.
    await qc.cancelQueries({ queryKey: ['pix-automatico'] });
    const r = await pixAutomatico(acao);
    qc.setQueryData(['pix-automatico'], r);
    return r;
  }, [qc]);

  // Pagou no app do banco e voltou: confere sozinho, sem aviso se ainda não caiu.
  useEffect(() => {
    if (estado !== 'aguardando') return;
    const sub = AppState.addEventListener('change', async (s) => {
      if (s !== 'active' || conferindo.current) return;
      conferindo.current = true;
      try { await executar('sincronizar'); } catch { /* o botão "Já paguei" mostra o erro */ } finally { conferindo.current = false; }
    });
    return () => sub.remove();
  }, [estado, executar]);

  const agir = async (acao: AcaoPix) => {
    setOcupado(acao);
    try {
      const r = await executar(acao);
      if (acao === 'sincronizar' && estadoPix(r.autorizacao) === 'aguardando') {
        avisar('Pagamento ainda não confirmado', 'O banco pode levar alguns minutos para confirmar. Espere um pouco e confira de novo.');
      }
    } catch (e) {
      avisar('Débito automático', e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(null);
    }
  };

  const cancelar = () => confirmar(
    estado === 'ativo' ? 'Cancelar o débito automático' : 'Cancelar este código',
    estado === 'ativo'
      ? 'As próximas faturas deixam de ser debitadas e você volta a pagar cada uma por Pix ou boleto. Para ligar de novo, será preciso autorizar outra vez.'
      : 'O código Pix deixa de valer. Se você já pagou, não cancele: toque em "Já paguei" para confirmar.',
    estado === 'ativo' ? 'Cancelar débito automático' : 'Cancelar código',
    () => { agir('cancelar'); },
    'Manter',
  );

  const copiar = async () => {
    await Clipboard.setStringAsync(aut!.qr_payload!);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2500);
  };

  if (consulta.isLoading) return <Loading label="Carregando…" />;
  if (consulta.error) return <Screen><ErrorState error={consulta.error} onRetry={() => consulta.refetch()} /></Screen>;
  if (!dados?.disponivel) {
    return <Screen><Empty icon="autorenew" title="Ainda não disponível" text="O débito automático ainda não foi liberado para a sua conta. Continue pagando pela fatura." /></Screen>;
  }

  const texto = [type.body, { color: colors.inkSecondary }];

  return (
    <Screen refreshing={consulta.isRefetching && !ocupado} onRefresh={() => consulta.refetch()}>
      {dados.ambiente === 'sandbox' ? (
        <Card style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
          <Icon name="science" color={colors.statusWarning} />
          <Text style={[type.bodySm, { color: colors.onSurface, flex: 1 }]}>
            Ambiente de teste: o código usa um valor fictício e nenhuma fatura é cobrada.
          </Text>
        </Card>
      ) : null}

      {estado === 'aguardando' ? (
        <Card style={{ gap: space.md }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[type.headlineSm, { color: colors.onSurface, flexShrink: 1 }]}>Pague para ativar</Text>
            <Badge label={rotulo} tone={tom} />
          </Row>
          <View style={{ gap: 2 }}>
            <Text style={[type.metricLg, { color: colors.inkPrimary }]}>{fmtBRL(aut!.valor_primeira)}</Text>
            {aut!.qr_expira_em ? <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{`Pague até ${fmtQuando(aut!.qr_expira_em)}`}</Text> : null}
          </View>
          <Text style={texto}>
            Copie o código e cole no Pix do seu banco. É um pagamento único: ao confirmar, você também autoriza o débito das próximas faturas. Se o banco perguntar, deixe marcada a autorização do Pix Automático.
          </Text>
          <Button label={copiado ? 'Código copiado!' : 'Copiar código Pix'} icon={copiado ? 'check' : 'content-copy'} onPress={copiar} disabled={Boolean(ocupado)} />
          <Button label="Já paguei" icon="refresh" variant="secondary" onPress={() => agir('sincronizar')} loading={ocupado === 'sincronizar'} disabled={Boolean(ocupado)} />
          <Button label={qr ? 'Ocultar QR Code' : 'Mostrar QR Code'} icon="qr-code-2" variant="ghost" onPress={() => setQr((v) => !v)} />
          {qr ? (
            <View accessible accessibilityLabel="QR Code do Pix Automático" style={{ alignSelf: 'center', padding: 16, backgroundColor: '#fff', borderRadius: 12 }}>
              <QRCode value={aut!.qr_payload!} size={200} />
            </View>
          ) : null}
        </Card>
      ) : estado === 'ativo' ? (
        <Card style={{ gap: space.md }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[type.headlineSm, { color: colors.onSurface, flexShrink: 1 }]}>Tudo certo</Text>
            <Badge label={rotulo} tone={tom} />
          </Row>
          <Text style={texto}>
            {`Suas faturas são debitadas da conta do banco que você autorizou, a partir de ${fmtData(aut!.inicio_vigencia)}. Você não precisa pagar cada uma.`}
          </Text>
          {aut!.ativada_em ? <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{`Autorizado em ${fmtQuando(aut!.ativada_em)}`}</Text> : null}
        </Card>
      ) : (
        <Card style={{ gap: space.md }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[type.headlineSm, { color: colors.onSurface, flex: 1 }]}>Sua fatura paga sem você precisar lembrar</Text>
            {estado !== 'desligado' ? <Badge label={rotulo} tone={tom} /> : null}
          </Row>
          {estado === 'recusado' ? (
            <Text style={texto}>
              {aut?.primeira_paga
                ? 'O seu pagamento foi confirmado, mas o banco não ativou o débito automático. Para tentar de novo, gere outro código.'
                : 'O débito automático não foi ativado. Se você já pagou, o pagamento continua válido. Para tentar de novo, gere outro código.'}
            </Text>
          ) : estado === 'vencido' ? (
            <Text style={texto}>O código anterior venceu antes do pagamento. Gere outro para continuar.</Text>
          ) : null}
          <Text style={texto}>
            Você paga um código Pix uma única vez. No mesmo ato, autoriza o seu banco a debitar as próximas faturas da B2W, pelo Pix Automático.
          </Text>
          <Text style={texto}>
            É um débito por mês, com todas as suas unidades juntas. Você pode cancelar quando quiser.
          </Text>
          <Button label={estado === 'desligado' ? 'Ativar débito automático' : 'Gerar novo código'} icon="autorenew" onPress={() => agir('criar')} loading={ocupado === 'criar'} disabled={Boolean(ocupado)} />
        </Card>
      )}

      {estado === 'ativo' || estado === 'aguardando' ? (
        <Button label={estado === 'ativo' ? 'Cancelar débito automático' : 'Cancelar código'} variant={estado === 'ativo' ? 'danger' : 'ghost'}
          onPress={cancelar} loading={ocupado === 'cancelar'} disabled={Boolean(ocupado)} />
      ) : null}
    </Screen>
  );
}
