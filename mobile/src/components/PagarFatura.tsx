import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useMinhasUcs, usePixAutomatico } from '../lib/api';
import { fmtBRL, fmtData } from '../lib/format';
import { debitoDaFatura } from '../lib/pixAutomatico';
import { faturaStatus } from '../lib/status';
import type { Fatura } from '../lib/types';
import { colors, type } from '../theme/tokens';
import { Badge, Button, Card, Icon, Row } from './ui';

export const faturaEmAberto = (f?: Fatura | null) => Boolean(f && ['a_vencer', 'atrasado'].includes(f.status));

/** Acoes de pagamento de uma fatura B2W: PIX copia-e-cola, linha digitavel,
 *  boleto (Asaas) e PDF. So mostra o que a fatura de fato tem.
 *  O débito automático (Pix Automático) fica logo abaixo do valor (dono,
 *  24/12/2026) e só aparece para quem o servidor liberou. */
export function PagarFatura({ fatura, titulo = 'Pagar fatura' }: { fatura: Fatura; titulo?: string }) {
  const [copiado, setCopiado] = useState<string | null>(null);
  const [label, tone] = faturaStatus(fatura.status);
  const pix = usePixAutomatico();
  const ucs = useMinhasUcs();
  const aberta = faturaEmAberto(fatura);
  const debito = debitoDaFatura(pix.data, { id: fatura.id, vencimento: fatura.vencimento, emAberto: aberta });
  // Boleto já trocado por débito: os códigos e o PDF antigos não valem mais.
  const trocada = debito.tipo === 'agendado' || debito.tipo === 'recusado';
  const abrirDebito = () => router.push('/energia/pix-automatico');
  const copiar = async (txt: string, qual: string) => {
    await Clipboard.setStringAsync(txt);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setCopiado(qual);
    setTimeout(() => setCopiado(null), 2500);
  };
  const pdf = trocada ? null : fatura.asaas_pdf_storage_url || fatura.asaas_boleto_url;

  return (
    <Card style={{ gap: 12 }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>{titulo}</Text>
        <Badge label={label} tone={tone} />
      </Row>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <View>
          <Text style={[type.labelSm, { color: colors.inkSecondary, textTransform: 'uppercase' }]}>Valor</Text>
          <Text style={[type.metricLg, { color: colors.inkPrimary }]}>{fmtBRL(fatura.valor_a_pagar)}</Text>
        </View>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Vencimento {fmtData(fatura.vencimento)}</Text>
      </Row>
      {debito.tipo === 'oferecer' ? (
        <View style={{ gap: 6 }}>
          <Button label="Pagar com Débito automático" icon="autorenew" onPress={abrirDebito} />
          {(ucs.data?.length ?? 0) > 1 ? (
            <Text style={[type.bodySm, { color: colors.inkSecondary }]}>O débito é um só por mês e soma as faturas de todas as suas UCs.</Text>
          ) : null}
        </View>
      ) : null}
      {debito.tipo === 'agendado' ? (
        <LinhaDebito titulo={`Débito automático em ${fmtData(debito.vencimento)}`} texto="Você não precisa fazer nada. Deixe saldo na conta do banco." onPress={abrirDebito} />
      ) : null}
      {debito.tipo === 'ativo' ? (
        <LinhaDebito titulo="Débito automático ativo" onPress={abrirDebito}
          texto={debito.seraAgendada ? 'Esta fatura será agendada mais perto do vencimento.' : `Para vencimentos a partir de ${fmtData(debito.inicio)}`} />
      ) : null}
      {debito.tipo === 'recusado' ? (
        <>
          <Text style={[type.bodySm, { color: colors.onSurface }]}>O banco não fez o débito automático desta fatura. Pague por Pix para não atrasar.</Text>
          {fatura.asaas_boleto_url ? (
            <Button label="Pagar por Pix" icon="qr-code-2" onPress={() => WebBrowser.openBrowserAsync(fatura.asaas_boleto_url!)} />
          ) : (
            <Text style={[type.bodySm, { color: colors.inkSecondary }]}>A cobrança ainda não apareceu aqui. Fale com a B2W na aba Mais.</Text>
          )}
        </>
      ) : null}
      {aberta && !trocada && fatura.pix_string ? (
        <Button label={copiado === 'pix' ? 'PIX copiado!' : 'Copiar PIX copia e cola'} icon="qr-code-2" variant={debito.tipo === 'oferecer' ? 'secondary' : 'primary'} onPress={() => copiar(fatura.pix_string!, 'pix')} />
      ) : null}
      {aberta && !trocada && fatura.linha_digitavel ? (
        <Button label={copiado === 'linha' ? 'Código copiado!' : 'Copiar código do boleto'} icon="content-copy" variant="secondary" onPress={() => copiar(fatura.linha_digitavel!, 'linha')} />
      ) : null}
      {pdf ? (
        <Button label="Baixar fatura PDF / 2ª via" icon="download" variant="ghost" onPress={() => WebBrowser.openBrowserAsync(pdf)} />
      ) : null}
      {aberta && !trocada && !fatura.pix_string && !fatura.linha_digitavel && !pdf ? (
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>O boleto desta fatura ainda está sendo emitido. Ele aparece aqui assim que ficar pronto.</Text>
      ) : null}
    </Card>
  );
}

/** Situação do débito automático dentro do bloco; toca para ver ou cancelar. */
function LinhaDebito({ titulo, texto, onPress }: { titulo: string; texto: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Abre o débito automático" onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, opacity: pressed ? 0.82 : 1 })}>
      <Icon name="check-circle" color={colors.statusVerified} />
      <View style={{ flex: 1 }}>
        <Text style={[type.headlineSm, { color: colors.onSurface, fontSize: 15 }]}>{titulo}</Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{texto}</Text>
      </View>
      <Icon name="chevron-right" color={colors.inkMuted} />
    </Pressable>
  );
}
