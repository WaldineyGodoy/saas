import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Linking, Share, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { Campo } from '../components/Campo';
import { WhatsAppIcon } from '../components/WhatsAppIcon';
import { Badge, Button, Card, Chip, Empty, Hero, Icon, Loading, Screen, SearchInput, SectionLabel } from '../components/ui';
import { cancelarConviteParceiro, convidarParceiro, useMeuOriginador, useMeusConvitesParceiro, type ConviteParceiro } from '../lib/api';
import { celularBR } from '../lib/indicacao';
import { casaConvite, FILTROS_CONVITE as FILTROS, foneConvite as fone, SITUACAO_CONVITE as SITUACAO, type FiltroConvite as Filtro } from '../lib/convites';
import { whatsappPara } from '../lib/links';
import { linkRecrutamento, textoRecrutamento } from '../lib/recrutamento';
import { colors, space, type } from '../theme/tokens';

/**
 * Convidar Parceiro Power (Líder, 30/11/2026). O convite guarda nome, e-mail
 * e WhatsApp: quem se cadastrar como parceiro com o mesmo e-mail ou o mesmo
 * WhatsApp entra na equipe do Líder, tenha instalado o app pela App Store,
 * pela Google Play, pelo site ou cadastrado pela equipe no CRM.
 */
export default function ConvidarParceiro() {
  const qc = useQueryClient();
  const eu = useMeuOriginador();
  const convites = useMeusConvitesParceiro();
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [whats, setWhats] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState<{ nome: string; telefone: string } | null>(null);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');

  const link = linkRecrutamento(eu.data);
  const mensagem = textoRecrutamento(eu.data?.name, link);

  const enviar = async () => {
    setErro(null);
    if (!nome.trim()) return setErro('Informe o nome do convidado.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErro('E-mail inválido.');
    const cel = celularBR(whats);
    if (!cel) return setErro('WhatsApp inválido. Informe DDD + número.');
    setEnviando(true);
    try {
      const r = await convidarParceiro({ nome: nome.trim(), email: email.trim(), telefone: cel });
      await qc.invalidateQueries({ queryKey: ['convites-parceiro'] });
      setFeito({ nome: r.nome, telefone: r.telefone });
      setNome(''); setEmail(''); setWhats('');
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const cancelar = async (c: ConviteParceiro) => {
    try {
      await cancelarConviteParceiro(c.id);
      await qc.invalidateQueries({ queryKey: ['convites-parceiro'] });
    } catch (e) {
      setErro((e as Error).message);
    }
  };

  if (eu.isLoading) return <Loading />;

  const lista = convites.data ?? [];
  const conta = (f: Filtro) => (f === 'todos' ? lista.length : lista.filter((c) => c.status === f).length);
  const visiveis = lista.filter((c) => (filtro === 'todos' || c.status === filtro) && casaConvite(c, busca));

  return (
    <Screen refreshing={convites.isRefetching} onRefresh={() => convites.refetch()}>
      <Hero title="Cadastrar Parceiro Power" subtitle="Cadastre o e-mail e o WhatsApp do convidado. Quando ele se cadastrar como parceiro, pelo app ou pelo site, entra na sua equipe." />

      {feito ? (
        <Card style={{ gap: space.md, borderColor: colors.statusVerified, borderWidth: 1 }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <Icon name="check-circle" color={colors.statusVerified} />
            <Text style={[type.body, { color: colors.onSurface, flex: 1 }]}>
              Convite de <Text style={{ fontWeight: '700' }}>{feito.nome}</Text> registrado. Agora mande o link para ele.
            </Text>
          </View>
          <AcoesConvite link={link} mensagem={mensagem} telefone={feito.telefone} />
          <Button label="Convidar outra pessoa" variant="ghost" onPress={() => setFeito(null)} />
        </Card>
      ) : (
        <Card style={{ gap: space.md }}>
          <Campo label="Nome" value={nome} onChangeText={setNome} autoCapitalize="words" autoComplete="name" textContentType="name" />
          <Campo label="E-mail" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" />
          <Campo label="WhatsApp" value={whats} onChangeText={setWhats} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" placeholder="(84) 99999-9999" onSubmitEditing={enviar} />
          {erro ? <Text style={[type.bodySm, { color: colors.error }]}>{erro}</Text> : null}
          <Button label="Registrar convite" icon="group-add" onPress={enviar} loading={enviando} />
          <Text style={[type.bodySm, { color: colors.inkMuted }]}>
            O vínculo vale para o e-mail e para o WhatsApp informados: o convidado pode usar qualquer um dos dois no cadastro.
          </Text>
        </Card>
      )}

      <SectionLabel title="Meus indicados" aside={lista.length ? `${lista.length} convites` : undefined} />
      <SearchInput value={busca} onChangeText={setBusca} placeholder="Buscar por nome, telefone ou e-mail" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {FILTROS.map((f) => (
          <Chip key={f.valor} label={`${f.rotulo} (${conta(f.valor)})`} active={filtro === f.valor} onPress={() => setFiltro(f.valor)} />
        ))}
      </View>
      {convites.isLoading ? <Loading /> : visiveis.length === 0 ? (
        <Empty icon="person-search" title={lista.length ? 'Nenhum indicado encontrado' : 'Nenhum convite ainda'}
          text={lista.length ? 'Mude a busca ou a situação escolhida.' : 'Os convites que você registrar aparecem aqui.'} />
      ) : visiveis.map((c) => (
        <Card key={c.id} style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[type.headlineSm, { color: colors.onSurface, flex: 1 }]} numberOfLines={1}>{c.nome}</Text>
            <Badge label={SITUACAO[c.status].rotulo} tone={SITUACAO[c.status].tom} />
          </View>
          <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{c.email} · {fone(c.telefone)}</Text>
          {c.status === 'pendente' ? (
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label="WhatsApp" iconeCustom={(cor) => <WhatsAppIcon color={cor} />} variant="secondary" style={{ flex: 1 }} onPress={() => Linking.openURL(whatsappPara(c.telefone, mensagem))} disabled={!link} />
              <Button label="Cancelar" variant="ghost" style={{ flex: 1 }} onPress={() => cancelar(c)} />
            </View>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}

/**
 * Depois de registrar o convite (dono, 02/12/2026): Copiar, WhatsApp (direto
 * para o número do convidado), Compartilhar e QR Code do link do Líder.
 */
function AcoesConvite({ link, mensagem, telefone }: { link: string; mensagem: string; telefone: string }) {
  const [copiado, setCopiado] = useState(false);
  const [qr, setQr] = useState(false);
  const copiar = async () => {
    await Clipboard.setStringAsync(link);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2500);
  };
  const sem = !link;
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label={copiado ? 'Copiado!' : 'Copiar'} icon="content-copy" variant="secondary" style={{ flex: 1 }} onPress={copiar} disabled={sem} />
        <Button label="WhatsApp" iconeCustom={(cor) => <WhatsAppIcon color={cor} />} style={{ flex: 1 }}
          onPress={() => Linking.openURL(whatsappPara(telefone, mensagem))} disabled={sem} />
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label="Compartilhar" icon="share" variant="secondary" style={{ flex: 1 }} onPress={() => Share.share({ message: mensagem })} disabled={sem} />
        <Button label={qr ? 'Ocultar QR' : 'QR Code'} icon="qr-code-2" variant="secondary" style={{ flex: 1 }} onPress={() => setQr((v) => !v)} disabled={sem} />
      </View>
      {qr && link ? (
        <View style={{ alignItems: 'center', padding: 16, backgroundColor: '#fff', borderRadius: 12 }}>
          <QRCode value={link} size={200} />
        </View>
      ) : null}
    </View>
  );
}
