import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, Share, Text, View } from 'react-native';
import { Campo } from '../components/Campo';
import { RedeParceiro } from '../components/RedeParceiro';
import { Button, Card, Chip, ErrorState, Hero, Icon, Loading, Row, Screen, SectionLabel, type IconName } from '../components/ui';
import { WhatsAppIcon } from '../components/WhatsAppIcon';
import { useAuth } from '../contexts/AuthContext';
import {
  criarAdesao, criarAdesaoCliente, enviarDocumentoAdesao, gerarContratoAdesao, idDaUcAdesao, lerConta, lerDocumentoAdesao, linksContratoAdesao, useMinhaAdesao, usePerfil, usePlanosAdesao, useRedeParceiro,
  type AdesaoCliente, type ContratoGerado, type FaltaDocumento, type IdentidadeLida, type MinhaAdesao, type PlanoUc,
} from '../lib/api';
import { DIAS_VENCIMENTO, lerVisitaAdesao, URL_TERMOS_USO, VERSAO_TERMOS } from '../lib/adesao';
import { ehDocumenso, paramDocumentos } from '../lib/assinatura';
import { escolherFoto, escolherPdf, fotografar, type Arquivo } from '../lib/captura';
import { contaParaPedido, LIGACAO, mensagemDeErro, type ContaLida } from '../lib/conta';
import { buscarCep, buscarCnpj, documentoValido, soDigitos, tipoDocumento, type EmpresaCnpj } from '../lib/documento';
import { fmtPct } from '../lib/format';
import { celularBR } from '../lib/indicacao';
import { PRIVACIDADE_URL, textoContratoCliente, whatsappPara } from '../lib/links';
import { colors, radius, space, type } from '../theme/tokens';

/**
 * Adesão de energia pelo app (decisão do dono, 11/10/2026): conta de luz ->
 * plano -> dados -> documentos -> contrato, tudo no app. O termo é gerado
 * no servidor (onboarding-finalizar, mesmo texto do site). A assinatura usa o
 * provedor escolhido no CRM: com o Documenso, abre DENTRO do app (/assinar),
 * contrato e procuração em sequência; com a Autentique, no navegador do app.
 * Quem para no meio volta de onde parou: o cadastro fica no banco e
 * app_minha_adesao diz a etapa.
 *
 * As mesmas telas servem a adesão assistida (prop `cliente`, rota
 * /adesao-cliente, 14/10/2026): o Parceiro Power preenche pelo cliente, e o
 * contrato vai para o WhatsApp e o e-mail do cliente, que é quem assina.
 */
export default function Adesao() {
  const adesao = useMinhaAdesao();
  const qc = useQueryClient();
  const atualizar = async () => {
    await adesao.refetch();
    qc.invalidateQueries({ queryKey: ['perfil'] });
  };

  if (adesao.isLoading) return <Loading />;
  const a = adesao.data;
  if (a?.etapa === 'assinado') return <Concluida />;
  if (a?.token) return <Andamento adesao={a} onAtualizar={atualizar} />;
  return <Nova onCriada={atualizar} />;
}

// ---------------------------------------------------------------------------

type Passos = { icon: IconName; titulo: string; texto: string }[];

// Ordem (dono, 26/11/2026): primeiro os documentos, e os dados saem deles,
// como no CRM. A pessoa só confere e completa.
const PASSOS: Passos = [
  { icon: 'receipt-long', titulo: 'Sua conta de energia', texto: 'Foto ou PDF: lemos a UC, a distribuidora e o consumo.' },
  { icon: 'sell', titulo: 'Seu plano', texto: 'O desconto que vale para a sua distribuidora.' },
  { icon: 'badge', titulo: 'Documentos', texto: 'CNH ou RG; se for empresa, também o Cartão CNPJ ou o Contrato Social.' },
  { icon: 'person', titulo: 'Seus dados', texto: 'Já vêm preenchidos pelos documentos: você confere e completa.' },
  { icon: 'draw', titulo: 'Contrato', texto: 'Você assina pelo celular, sem papel.' },
];

const PASSOS_CLIENTE: Passos = [
  { icon: 'receipt-long', titulo: 'Conta de energia do cliente', texto: 'Foto ou PDF: lemos a UC, a distribuidora e o consumo.' },
  { icon: 'sell', titulo: 'Plano', texto: 'O desconto que vale para a distribuidora do cliente.' },
  { icon: 'badge', titulo: 'Documentos do cliente', texto: 'CNH ou RG; se for empresa, também o Cartão CNPJ ou o Contrato Social.' },
  { icon: 'person', titulo: 'Dados do cliente', texto: 'Já vêm preenchidos pelos documentos: confira e complete e-mail e celular.' },
  { icon: 'draw', titulo: 'Contrato', texto: 'Vai para o WhatsApp e o e-mail do cliente: só ele assina.' },
];

function Passo({ n, titulo }: { n: number; titulo: string }) {
  return <Text style={[type.labelSm, { color: colors.secondary, textTransform: 'uppercase' }]}>{`Passo ${n} de 5 · ${titulo}`}</Text>;
}

function Erro({ texto }: { texto: string }) {
  if (!texto) return null;
  return (
    <Card style={{ flexDirection: 'row', gap: 10, borderColor: colors.error, borderWidth: 1 }}>
      <Icon name="error-outline" color={colors.error} />
      <Text style={[type.bodySm, { color: colors.error, flex: 1 }]}>{texto}</Text>
    </Card>
  );
}

/** Foto, galeria ou PDF: os três caminhos de enviar um arquivo. */
function EscolherArquivo({ onArquivo, onErro, ocupado, pdf = true }: {
  onArquivo: (a: Arquivo) => void; onErro: (mensagem: string) => void; ocupado?: boolean; pdf?: boolean;
}) {
  // Falha ao ler o arquivo aparece na tela: antes ficava muda ("nada aconteceu").
  const usar = (obter: () => Promise<Arquivo | null>) => async () => {
    onErro('');
    try {
      const a = await obter();
      if (a) onArquivo(a);
    } catch (e) {
      onErro(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <View style={{ gap: 8 }}>
      <Button label="Tirar foto" icon="photo-camera" onPress={usar(fotografar)} loading={ocupado} />
      <Row>
        <Button label="Da galeria" icon="photo-library" variant="secondary" style={{ flex: 1 }} onPress={usar(escolherFoto)} disabled={ocupado} />
        {pdf ? <Button label="PDF" icon="picture-as-pdf" variant="secondary" style={{ flex: 1 }} onPress={usar(escolherPdf)} disabled={ocupado} /> : null}
      </Row>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Adesão nova: conta -> plano -> documentos -> dados

type Etapa = 'inicio' | 'lendo' | 'plano' | 'documentos' | 'dados';

/** Documentos juntados antes dos dados. Os arquivos sobem depois que a
 *  adesão é gravada; a leitura só preenche os campos. */
type DocsAdesao = {
  pessoa: 'pf' | 'pj';
  identidade: Arquivo;
  idLida: IdentidadeLida | null;
  empresa?: Arquivo;
  /** CNPJ conferido (lido ou digitado) e o que a consulta pública trouxe. */
  cnpj?: string;
  empresaCnpj?: EmpresaCnpj | null;
  razaoLida?: string;
};

export function Nova({ onCriada, cliente = false }: { onCriada: (subscriberId: string) => Promise<void>; cliente?: boolean }) {
  const perfil = usePerfil();
  const { session } = useAuth();
  const meta = (session?.user?.user_metadata ?? {}) as { name?: string; phone?: string };
  const [etapa, setEtapa] = useState<Etapa>('inicio');
  const [conta, setConta] = useState<ContaLida | null>(null);
  const [arquivo, setArquivo] = useState<Arquivo | null>(null);
  const [plano, setPlano] = useState<PlanoUc | null>(null);
  const [docs, setDocs] = useState<DocsAdesao | null>(null);
  const [erro, setErro] = useState('');
  const planos = usePlanosAdesao(etapa === 'plano' ? conta?.concessionaria : undefined);

  const ler = async (a: Arquivo) => {
    setErro('');
    setEtapa('lendo');
    try {
      const lida = contaParaPedido(await lerConta(a.base64, a.tipo));
      if (!lida.numeroUc) throw new Error('Não encontramos o número da UC nesta conta. Tente outra foto, com a conta inteira e boa luz.');
      setConta(lida);
      setArquivo(a);
      setPlano(null);
      setEtapa('plano');
    } catch (e) {
      setErro(mensagemDeErro(e instanceof Error ? e.message : String(e)));
      setEtapa('inicio');
    }
  };

  if (etapa === 'lendo') return <Loading label="Lendo a conta… pode levar uns 20 segundos" />;

  if (etapa === 'dados' && conta && arquivo && docs) {
    return <Dados conta={conta} arquivo={arquivo} plano={plano} docs={docs} meta={cliente ? {} : meta} cliente={cliente} onVoltar={() => setEtapa('documentos')} onCriada={onCriada} />;
  }

  if (etapa === 'documentos' && conta) {
    return (
      <DocumentosIniciais
        cliente={cliente}
        inicial={docs}
        sugestaoPj={soDigitos(conta.documento).length === 14}
        onVoltar={() => setEtapa('plano')}
        onPronto={(d) => { setDocs(d); setEtapa('dados'); }}
      />
    );
  }

  if (etapa === 'plano' && conta) {
    const lista = planos.data ?? [];
    return (
      <Screen>
        <Passo n={2} titulo="Plano" />
        <Hero
          title={cliente ? 'Escolha o plano do cliente' : 'Escolha seu plano'}
          subtitle={`Planos para ${conta.concessionaria ?? (cliente ? 'a distribuidora do cliente' : 'a sua distribuidora')}.`}
        />
        <Card style={{ gap: 4 }}>
          <Text style={[type.headlineSm, { color: colors.onSurface }]}>{`UC ${conta.numeroUc}`}</Text>
          <Text style={[type.bodySm, { color: colors.inkSecondary }]}>
            {[conta.titular, conta.mediaKwh ? `média de ${conta.mediaKwh} kWh/mês` : null].filter(Boolean).join(' · ')}
          </Text>
        </Card>
        {planos.isLoading ? <Loading /> : lista.length === 0 ? (
          <Card style={{ gap: 6 }}>
            <Text style={[type.body, { color: colors.onSurface }]}>{cliente ? 'A equipe B2W define o plano da UC.' : 'A equipe B2W define o plano da sua UC.'}</Text>
            <Text style={[type.bodySm, { color: colors.inkSecondary }]}>
              {cliente ? 'Siga com a adesão: o desconto da região vale no contrato.' : 'Siga com a adesão: o desconto da sua região vale no contrato.'}
            </Text>
          </Card>
        ) : lista.map((p) => {
          const ativo = plano?.id === p.id;
          return (
            <Pressable
              key={p.id}
              onPress={() => setPlano(p)}
              accessibilityRole="radio"
              accessibilityLabel={p.nome}
              accessibilityState={{ selected: ativo }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.xl, backgroundColor: colors.surfaceLowest, borderWidth: 1, borderColor: ativo ? colors.primary : colors.borderSubtle }}
            >
              <Icon name={ativo ? 'radio-button-checked' : 'radio-button-unchecked'} color={ativo ? colors.primary : colors.inkMuted} />
              <View style={{ flex: 1 }}>
                <Text style={[type.headlineSm, { color: colors.onSurface }]}>{p.nome}</Text>
                {p.desconto_assinante != null ? <Text style={[type.bodySm, { color: colors.secondary }]}>{`${fmtPct(p.desconto_assinante)} de desconto na conta`}</Text> : null}
              </View>
            </Pressable>
          );
        })}
        <Erro texto={erro} />
        <Button
          label="Continuar"
          icon="arrow-forward"
          disabled={lista.length > 0 && !plano}
          onPress={() => setEtapa('documentos')}
        />
        <Button label="Ler outra conta" icon="refresh" variant="ghost" onPress={() => { setConta(null); setEtapa('inicio'); }} />
      </Screen>
    );
  }

  const indicador = cliente ? null : perfil.data?.lead?.indicador_nome;
  return (
    <Screen>
      {cliente ? (
        <Hero kicker="Home Connect" title="Cadastrar Novo Assinante" subtitle="Novo assinante para a sua rede. Tenha à mão uma conta de energia recente do cliente." />
      ) : (
        <Hero kicker="Energia por assinatura" title="Vamos fazer sua adesão" subtitle="Leva poucos minutos. Tenha à mão uma conta de energia recente." />
      )}
      {indicador ? (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderColor: colors.secondary }}>
          <Icon name="volunteer-activism" color={colors.secondary} />
          <Text style={[type.body, { color: colors.onSurface, flex: 1 }]}>Indicação de <Text style={{ fontWeight: '700' }}>{indicador}</Text> registrada.</Text>
        </Card>
      ) : null}
      <Card style={{ gap: space.md }}>
        {(cliente ? PASSOS_CLIENTE : PASSOS).map((p, i) => (
          <View key={p.titulo} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
            <Icon name={p.icon} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[type.headlineSm, { color: colors.onSurface }]}>{i + 1}. {p.titulo}</Text>
              <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{p.texto}</Text>
            </View>
          </View>
        ))}
      </Card>
      <Erro texto={erro} />
      <Card style={{ gap: space.md }}>
        <Passo n={1} titulo="Conta de energia" />
        <Text style={[type.body, { color: colors.onSurface }]}>
          {cliente ? 'Fotografe a conta do cliente inteira, com boa luz, ou envie o PDF da distribuidora.' : 'Fotografe a conta inteira, com boa luz, ou envie o PDF da distribuidora.'}
        </Text>
        <EscolherArquivo onArquivo={ler} onErro={setErro} />
      </Card>
      {cliente ? <MinhaRedeClientes /> : null}
    </Screen>
  );
}

/** Lista de assinantes do parceiro, abaixo do envio da conta (dono, 30/11/2026). */
function MinhaRedeClientes() {
  const clientes = useRedeParceiro();
  return (
    <>
      <SectionLabel title="Minha rede de clientes" aside={`${clientes.data?.length ?? 0} clientes`} />
      {clientes.isLoading ? <Loading /> : clientes.error ? <ErrorState error={clientes.error} onRetry={() => clientes.refetch()} /> : <RedeParceiro clientes={clientes.data ?? []} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Documentos antes dos dados (dono, 26/11/2026)

/** Situação de um documento já anexado: lido, ou anexado sem leitura. */
function Lido({ ok, texto }: { ok: boolean; texto: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
      <Icon name={ok ? 'check-circle' : 'info-outline'} size={18} color={ok ? colors.secondary : colors.inkSecondary} />
      <Text style={[type.bodySm, { color: ok ? colors.onSurface : colors.inkSecondary, flex: 1 }]}>{texto}</Text>
    </View>
  );
}

function DocumentosIniciais({ cliente, inicial, sugestaoPj, onVoltar, onPronto }: {
  cliente: boolean; inicial: DocsAdesao | null; sugestaoPj: boolean;
  onVoltar: () => void; onPronto: (d: DocsAdesao) => void;
}) {
  const [pessoa, setPessoa] = useState<'pf' | 'pj'>(inicial?.pessoa ?? (sugestaoPj ? 'pj' : 'pf'));
  const [identidade, setIdentidade] = useState<Arquivo | null>(inicial?.identidade ?? null);
  const [idLida, setIdLida] = useState<IdentidadeLida | null>(inicial?.idLida ?? null);
  const [empresa, setEmpresa] = useState<Arquivo | null>(inicial?.empresa ?? null);
  const [razaoLida, setRazaoLida] = useState(inicial?.razaoLida ?? '');
  const [cnpj, setCnpj] = useState(inicial?.cnpj ?? '');
  const [empresaCnpj, setEmpresaCnpj] = useState<EmpresaCnpj | null | undefined>(inicial?.empresaCnpj);
  const [lendo, setLendo] = useState<'identidade' | 'empresa' | 'cnpj' | null>(null);
  const [avisoId, setAvisoId] = useState('');
  const [avisoEmpresa, setAvisoEmpresa] = useState('');
  const [erro, setErro] = useState('');
  const pj = pessoa === 'pj';
  const doCliente = cliente ? ' do cliente' : '';

  const lerIdentidade = async (a: Arquivo) => {
    setIdentidade(a);
    setIdLida(null);
    setAvisoId('');
    setLendo('identidade');
    try {
      const r = await lerDocumentoAdesao(a, 'identidade');
      setIdLida(r);
      if (!r.nome && !r.cpf) setAvisoId('Documento anexado, mas não deu para ler o nome e o CPF. Você confere no próximo passo.');
      else if (!r.cpf && r.cpfLido) setAvisoId('O CPF lido não confere. Digite o CPF no próximo passo.');
    } catch (e) {
      setAvisoId(`Documento anexado. ${e instanceof Error ? e.message : ''} Você preenche os dados no próximo passo.`.replace(/\s+/g, ' '));
    } finally {
      setLendo(null);
    }
  };

  const consultarCnpj = async (valor: string) => {
    setAvisoEmpresa('');
    if (!documentoValido(valor) || soDigitos(valor).length !== 14) {
      setEmpresaCnpj(undefined);
      return setAvisoEmpresa('CNPJ inválido. Confira os 14 dígitos.');
    }
    setLendo('cnpj');
    try {
      const r = await buscarCnpj(valor);
      setEmpresaCnpj(r);
      if (!r) setAvisoEmpresa('CNPJ não encontrado na Receita. Confira o número.');
    } catch (e) {
      setEmpresaCnpj(undefined);
      setAvisoEmpresa(e instanceof Error ? e.message : String(e));
    } finally {
      setLendo(null);
    }
  };

  const lerEmpresa = async (a: Arquivo) => {
    setEmpresa(a);
    setAvisoEmpresa('');
    setLendo('empresa');
    let lido = '';
    try {
      const r = await lerDocumentoAdesao(a, 'empresa');
      setRazaoLida(r.razaoSocial);
      lido = r.cnpj;
      if (!r.cnpj) {
        setAvisoEmpresa(r.cnpjLido
          ? 'O CNPJ lido não confere. Digite o CNPJ abaixo e toque em Buscar CNPJ.'
          : 'Este documento não traz o CNPJ (comum no contrato social). Digite o CNPJ abaixo e toque em Buscar CNPJ.');
      }
    } catch (e) {
      setAvisoEmpresa(`Documento anexado. ${e instanceof Error ? e.message : ''} Digite o CNPJ abaixo e toque em Buscar CNPJ.`.replace(/\s+/g, ' '));
    } finally {
      setLendo(null);
    }
    if (lido) {
      setCnpj(lido);
      await consultarCnpj(lido);
    }
  };

  const continuar = () => {
    setErro('');
    if (pj) {
      if (!empresa) return setErro('Envie o Cartão CNPJ ou o Contrato Social da empresa.');
      if (!documentoValido(cnpj) || soDigitos(cnpj).length !== 14) return setErro('Informe o CNPJ da empresa e toque em Buscar CNPJ.');
    }
    if (!identidade) return setErro(pj ? 'Envie a CNH ou o RG do representante legal.' : `Envie a CNH ou o RG${doCliente}.`);
    onPronto({
      pessoa, identidade, idLida,
      ...(pj && empresa ? { empresa, cnpj: soDigitos(cnpj), empresaCnpj: empresaCnpj ?? null, razaoLida } : {}),
    });
  };

  return (
    <Screen>
      <Passo n={3} titulo="Documentos" />
      <Hero
        title={cliente ? 'Documentos do cliente' : 'Seus documentos'}
        subtitle="Lemos os documentos e já preenchemos os dados para você conferir no próximo passo."
      />
      <Card style={{ gap: space.sm }}>
        <Text style={[type.labelSm, { color: colors.onSurfaceVariant, textTransform: 'uppercase' }]}>
          {cliente ? 'A adesão é de' : 'A adesão é em nome de'}
        </Text>
        <Row>
          <Chip label="Pessoa física (CPF)" active={!pj} onPress={() => setPessoa('pf')} />
          <Chip label="Empresa (CNPJ)" active={pj} onPress={() => setPessoa('pj')} />
        </Row>
      </Card>

      {pj ? (
        <Card style={{ gap: space.md }}>
          <Text style={[type.headlineSm, { color: colors.onSurface }]}>Documentos da empresa</Text>
          <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Cartão CNPJ ou Contrato Social, em foto ou PDF.</Text>
          {lendo === 'empresa' ? <Loading label="Lendo o documento da empresa…" /> : (
            <>
              {empresa ? <Lido ok={!!razaoLida} texto={razaoLida ? `Documento lido: ${razaoLida}` : 'Documento anexado.'} /> : null}
              <EscolherArquivo onArquivo={lerEmpresa} onErro={setErro} ocupado={lendo !== null} />
            </>
          )}
          {empresa && lendo !== 'empresa' ? (
            <>
              <Campo label="CNPJ da empresa" value={cnpj} onChangeText={(t) => { setCnpj(t); setEmpresaCnpj(undefined); }} keyboardType="number-pad" />
              <Button label="Buscar CNPJ" icon="search" variant="secondary" onPress={() => consultarCnpj(cnpj)} loading={lendo === 'cnpj'} disabled={lendo !== null && lendo !== 'cnpj'} />
              {empresaCnpj ? (
                <Lido ok texto={`${empresaCnpj.razaoSocial}${empresaCnpj.representante ? ` · representante: ${empresaCnpj.representante}` : ''}`} />
              ) : null}
            </>
          ) : null}
          {avisoEmpresa ? <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{avisoEmpresa}</Text> : null}
        </Card>
      ) : null}

      <Card style={{ gap: space.md }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>
          {pj ? 'CNH ou RG do representante legal' : `CNH ou RG${doCliente}`}
        </Text>
        <Text style={[type.bodySm, { color: colors.inkSecondary }]}>Frente e verso legíveis, em foto ou PDF. A CNH já tem tudo em um lado só.</Text>
        {lendo === 'identidade' ? <Loading label="Lendo o documento…" /> : (
          <>
            {identidade ? (
              <Lido ok={!!(idLida?.nome || idLida?.cpf)}
                texto={idLida?.nome || idLida?.cpf
                  ? `Documento lido: ${[idLida.nome, idLida.cpf ? `CPF ${idLida.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')}` : null].filter(Boolean).join(' · ')}`
                  : 'Documento anexado.'} />
            ) : null}
            <EscolherArquivo onArquivo={lerIdentidade} onErro={setErro} ocupado={lendo !== null} />
          </>
        )}
        {avisoId ? <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{avisoId}</Text> : null}
      </Card>

      <Erro texto={erro} />
      <Button label="Continuar para os dados" icon="arrow-forward" onPress={continuar} disabled={lendo !== null} />
      <Button label="Voltar ao plano" icon="arrow-back" variant="ghost" onPress={onVoltar} disabled={lendo !== null} />
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// Dados: titular, endereço, vencimento e aceite

const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function Dados({ conta, arquivo, plano, docs, meta, cliente, onVoltar, onCriada }: {
  conta: ContaLida; arquivo: Arquivo; plano: PlanoUc | null; docs: DocsAdesao; meta: { name?: string; phone?: string }; cliente: boolean;
  onVoltar: () => void; onCriada: (subscriberId: string) => Promise<void>;
}) {
  const end = conta.endereco ?? {};
  // Preenchido pelos documentos do passo anterior; o que não foi lido fica
  // com o cadastro do login (adesão própria) ou em branco.
  const pj = docs.pessoa === 'pj';
  const lidoNome = docs.idLida?.nome ?? '';
  const lidoCpf = docs.idLida?.cpf ?? '';
  const [nome, setNome] = useState(pj ? (docs.empresaCnpj?.razaoSocial || docs.razaoLida || '') : (lidoNome || meta.name || ''));
  const [celular, setCelular] = useState(meta.phone ?? '');
  const [email, setEmail] = useState('');
  const [doc, setDoc] = useState(pj ? (docs.cnpj ?? '') : lidoCpf);
  const [repNome, setRepNome] = useState(pj ? (lidoNome || docs.empresaCnpj?.representante || '') : '');
  const [repCpf, setRepCpf] = useState(pj ? lidoCpf : '');
  const [titularEu, setTitularEu] = useState(true);
  const [titularNome, setTitularNome] = useState(conta.titular ?? '');
  const [titularDoc, setTitularDoc] = useState('');
  const [ligacao, setLigacao] = useState<string>(conta.ligacao || '');
  const [cep, setCep] = useState(end.cep ?? '');
  const [rua, setRua] = useState(end.logradouro ?? '');
  const [numero, setNumero] = useState('');
  const [complemento, setComplemento] = useState(end.complemento ?? '');
  const [bairro, setBairro] = useState(end.bairro ?? '');
  const [cidade, setCidade] = useState(end.cidade ?? '');
  const [uf, setUf] = useState(end.uf ?? '');
  const [ibge, setIbge] = useState('');
  const [dia, setDia] = useState<number | null>(null);
  const [aceite, setAceite] = useState(false);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const ehCnpj = soDigitos(doc).length > 11;

  // O CEP da conta traz o código IBGE do município (desconto da região).
  const aplicarCep = async (valor: string, sobrescrever: boolean) => {
    const e = await buscarCep(valor);
    if (!e) return;
    setIbge(e.ibge);
    if (sobrescrever || !rua) setRua(e.rua || rua);
    if (sobrescrever || !bairro) setBairro(e.bairro || bairro);
    setCidade(e.cidade || cidade);
    setUf(e.uf || uf);
  };
  useEffect(() => { if (soDigitos(end.cep).length === 8) aplicarCep(end.cep!, false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const mudarCep = (t: string) => {
    setCep(t);
    if (soDigitos(t).length === 8) aplicarCep(t, true);
  };

  const enviar = async () => {
    setErro('');
    if (nome.trim().split(/\s+/).length < 2) return setErro('Informe nome e sobrenome.');
    const cel = celularBR(celular);
    if (!cel) return setErro('Celular inválido. Informe DDD + número.');
    if (cliente && !EMAIL_OK.test(email.trim())) return setErro('Informe o e-mail do cliente: o contrato vai para ele.');
    if (!documentoValido(doc)) return setErro('CPF ou CNPJ inválido.');
    if (ehCnpj && (!repNome.trim() || tipoDocumento(repCpf) !== 'cpf' || !documentoValido(repCpf))) {
      return setErro('Para CNPJ, informe nome e CPF do representante legal.');
    }
    const docTitular = titularEu ? doc : titularDoc;
    if (!documentoValido(docTitular)) return setErro('Informe o CPF/CNPJ do titular da conta de luz.');
    if (!ligacao) return setErro('Escolha o tipo de ligação da conta (está na conta de luz).');
    if (soDigitos(cep).length !== 8 || !rua.trim() || !numero.trim() || !cidade.trim() || !uf.trim()) {
      return setErro('Confira o endereço da instalação: CEP, rua, número, cidade e UF.');
    }
    if (!dia) return setErro('Escolha o dia de vencimento.');
    if (!aceite) return setErro(cliente ? 'Confirme que o cliente autorizou a adesão.' : 'Aceite os termos de uso e a política de privacidade para continuar.');

    const endereco = { cep: soDigitos(cep), rua: rua.trim(), numero: numero.trim(), complemento: complemento.trim(), bairro: bairro.trim(), cidade: cidade.trim(), uf: uf.trim().toUpperCase(), ibge };
    setEnviando(true);
    try {
      const dados = {
        name: nome.trim(), cpf_cnpj: soDigitos(doc), phone: cel, ...endereco,
        dia_vencimento: dia, aceite_versao: VERSAO_TERMOS,
        representante_nome: ehCnpj ? repNome.trim() : undefined,
        representante_cpf: ehCnpj ? soDigitos(repCpf) : undefined,
        ucs: [{
          numero_uc: conta.numeroUc, titular_conta: (titularEu ? nome : titularNome).trim(), cpf_cnpj_fatura: soDigitos(docTitular),
          tipo_ligacao: ligacao, concessionaria: conta.concessionaria, franquia: conta.medianaKwh || conta.mediaKwh,
          ...(conta.historico?.length ? { historico: conta.historico } : {}),
          plano_assinatura_id: plano?.id ?? null, ...endereco,
        }],
      };
      const r = cliente
        ? await criarAdesaoCliente({ ...dados, email: email.trim().toLowerCase() })
        : await criarAdesao(dados, await lerVisitaAdesao());
      // Os arquivos já juntados viram os documentos da adesão. O que falhar,
      // o passo de documentos pendentes pede de novo.
      try {
        await enviarDocumentoAdesao(r.onboarding_token, 'conta_energia', arquivo, await idDaUcAdesao(r.onboarding_token, conta.numeroUc));
      } catch { /* segue: o passo de documentos mostra o que falta */ }
      try {
        await enviarDocumentoAdesao(r.onboarding_token, 'identidade', docs.identidade);
      } catch { /* idem */ }
      if (ehCnpj && docs.empresa) {
        try {
          await enviarDocumentoAdesao(r.onboarding_token, 'contrato_social', docs.empresa);
        } catch { /* idem */ }
      }
      await onCriada(r.subscriber_id);
    } catch (e) {
      setErro(mensagemDeErro(e instanceof Error ? e.message : String(e)));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Screen>
      <Passo n={4} titulo={cliente ? 'Dados do cliente' : 'Seus dados'} />
      <Hero title={cliente ? 'Dados do cliente' : 'Seus dados'} subtitle={`UC ${conta.numeroUc}${plano ? ` · ${plano.nome}` : ''}. Confira o que lemos nos documentos e complete o resto.`} />
      <Card style={{ gap: space.md }}>
        <Campo label={pj ? 'Razão social' : cliente ? 'Nome completo do cliente' : 'Nome completo'} value={nome} onChangeText={setNome} autoCapitalize="words" />
        <Campo label={pj ? 'CNPJ' : 'CPF'} value={doc} onChangeText={setDoc} keyboardType="number-pad" />
        {ehCnpj ? (
          <>
            <Campo label="Representante legal" value={repNome} onChangeText={setRepNome} autoCapitalize="words" />
            <Campo label="CPF do representante" value={repCpf} onChangeText={setRepCpf} keyboardType="number-pad" />
          </>
        ) : null}
        <Campo label="Celular (WhatsApp)" value={celular} onChangeText={setCelular} keyboardType="phone-pad" placeholder="(84) 99999-9999" />
        {cliente ? (
          <Campo label="E-mail do cliente" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" placeholder="O contrato vai para este e-mail" />
        ) : null}
      </Card>

      <Card style={{ gap: space.md }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>Conta de luz</Text>
        <Caixa marcado={titularEu} onPress={() => setTitularEu(!titularEu)} texto={cliente ? 'A conta está no nome do cliente' : 'A conta está no meu nome'} />
        {!titularEu ? (
          <>
            <Campo label="Titular da conta" value={titularNome} onChangeText={setTitularNome} autoCapitalize="words" />
            <Campo label="CPF/CNPJ do titular" value={titularDoc} onChangeText={setTitularDoc} keyboardType="number-pad" />
          </>
        ) : null}
        <Text style={[type.labelSm, { color: colors.onSurfaceVariant, textTransform: 'uppercase' }]}>Tipo de ligação</Text>
        <Row style={{ flexWrap: 'wrap' }}>
          {Object.entries(LIGACAO).map(([v, rotulo]) => <Chip key={v} label={rotulo} active={ligacao === v} onPress={() => setLigacao(v)} />)}
        </Row>
      </Card>

      <Card style={{ gap: space.md }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>Endereço da instalação</Text>
        <Campo label="CEP" value={cep} onChangeText={mudarCep} keyboardType="number-pad" maxLength={9} />
        <Campo label="Rua" value={rua} onChangeText={setRua} autoCapitalize="words" />
        <Row>
          <View style={{ flex: 1 }}><Campo label="Número" value={numero} onChangeText={setNumero} /></View>
          <View style={{ flex: 2 }}><Campo label="Complemento" value={complemento} onChangeText={setComplemento} autoCapitalize="sentences" /></View>
        </Row>
        <Campo label="Bairro" value={bairro} onChangeText={setBairro} autoCapitalize="words" />
        <Row>
          <View style={{ flex: 3 }}><Campo label="Cidade" value={cidade} onChangeText={setCidade} autoCapitalize="words" /></View>
          <View style={{ flex: 1 }}><Campo label="UF" value={uf} onChangeText={(t) => setUf(t.toUpperCase())} maxLength={2} autoCapitalize="characters" /></View>
        </Row>
      </Card>

      <Card style={{ gap: space.md }}>
        <Text style={[type.headlineSm, { color: colors.onSurface }]}>Dia de vencimento da fatura B2W</Text>
        <Row style={{ flexWrap: 'wrap' }}>
          {DIAS_VENCIMENTO.map((d) => <Chip key={d} label={`Dia ${d}`} active={dia === d} onPress={() => setDia(d)} />)}
        </Row>
      </Card>

      <Card style={{ gap: 8 }}>
        <Caixa
          marcado={aceite}
          onPress={() => setAceite(!aceite)}
          texto={cliente
            ? 'O cliente autorizou esta adesão e o uso dos dados dele, e conhece os termos de uso e a política de privacidade. Ele assina o contrato pelo link que vai receber.'
            : 'Li e aceito os termos de uso e a política de privacidade da B2W Energia.'}
        />
        <Row>
          <Button label="Termos de uso" variant="ghost" style={{ flex: 1, minHeight: 36 }} onPress={() => WebBrowser.openBrowserAsync(URL_TERMOS_USO)} />
          <Button label="Privacidade" variant="ghost" style={{ flex: 1, minHeight: 36 }} onPress={() => WebBrowser.openBrowserAsync(PRIVACIDADE_URL)} />
        </Row>
      </Card>

      <Erro texto={erro} />
      <Button label="Continuar para o contrato" icon="arrow-forward" onPress={enviar} loading={enviando} />
      <Button label="Voltar aos documentos" icon="arrow-back" variant="ghost" onPress={onVoltar} disabled={enviando} />
    </Screen>
  );
}

function Caixa({ marcado, onPress, texto }: { marcado: boolean; onPress: () => void; texto: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: marcado }} accessibilityLabel={texto}
      style={{ flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 4 }}>
      <Icon name={marcado ? 'check-box' : 'check-box-outline-blank'} color={marcado ? colors.primary : colors.inkMuted} />
      <Text style={[type.body, { color: colors.onSurface, flex: 1 }]}>{texto}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Adesão gravada: documentos -> contrato -> assinatura

const NOME_DOCUMENTO: Record<FaltaDocumento['tipo'], string> = {
  identidade: 'Documento com foto (RG ou CNH)',
  contrato_social: 'Documentos da empresa (Cartão CNPJ ou Contrato Social)',
  conta_energia: 'Conta de luz',
};

function Documentos({ faltantes, titulo, subtitulo, dicaIdentidade, enviar, enviando, erro, setErro }: {
  faltantes: FaltaDocumento[]; titulo: string; subtitulo: string; dicaIdentidade: string;
  enviar: (f: FaltaDocumento) => (a: Arquivo) => Promise<void>; enviando: string | null; erro: string; setErro: (t: string) => void;
}) {
  return (
    <Screen>
      <Passo n={4} titulo="Documentos pendentes" />
      <Hero title={titulo} subtitle={subtitulo} />
      {faltantes.map((f) => {
        const chave = `${f.tipo}:${f.consumer_unit_id ?? ''}`;
        return (
          <Card key={chave} style={{ gap: space.md }}>
            <Text style={[type.headlineSm, { color: colors.onSurface }]}>
              {f.tipo === 'conta_energia' && f.numero_uc ? `${NOME_DOCUMENTO[f.tipo]} da UC ${f.numero_uc}` : NOME_DOCUMENTO[f.tipo]}
            </Text>
            {f.tipo === 'identidade' ? <Text style={[type.bodySm, { color: colors.inkSecondary }]}>{dicaIdentidade}</Text> : null}
            <EscolherArquivo onArquivo={enviar(f)} onErro={setErro} ocupado={enviando === chave} />
          </Card>
        );
      })}
      <Erro texto={erro} />
    </Screen>
  );
}

export function Andamento({ adesao, onAtualizar, cliente = false }: {
  adesao: NonNullable<MinhaAdesao> | NonNullable<AdesaoCliente>; onAtualizar: () => Promise<void>; cliente?: boolean;
}) {
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [gerando, setGerando] = useState(false);
  const [link, setLink] = useState<string | null>(adesao.signature_link ?? null);
  const [abrindo, setAbrindo] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const voltouDaAssinatura = useRef(false);
  const atualizarRef = useRef(onAtualizar);
  useEffect(() => { atualizarRef.current = onAtualizar; });
  const token = adesao.token!;

  // Voltou da assinatura dentro do app: quem marca "assinado" é o servidor
  // (documenso-webhook), que leva alguns segundos. Confere algumas vezes; se
  // a adesão virar 'assinado', a tela de conclusão substitui esta.
  useFocusEffect(useCallback(() => {
    if (!voltouDaAssinatura.current) return;
    voltouDaAssinatura.current = false;
    let viva = true;
    (async () => {
      setConfirmando(true);
      for (let i = 0; i < 8 && viva; i++) {
        await atualizarRef.current();
        await new Promise((r) => setTimeout(r, 2500));
      }
      if (viva) setConfirmando(false);
    })();
    return () => { viva = false; };
  }, []));
  const nome = (cliente && (adesao as NonNullable<AdesaoCliente>).nome) || 'o cliente';

  const enviar = (f: FaltaDocumento) => async (a: Arquivo) => {
    setErro('');
    setEnviando(`${f.tipo}:${f.consumer_unit_id ?? ''}`);
    try {
      await enviarDocumentoAdesao(token, f.tipo, a, f.consumer_unit_id);
      await onAtualizar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setEnviando(null);
    }
  };

  // Documenso: assinatura dentro do app, um documento por vez. Autentique (ou
  // sem link direto): navegador do app, como antes.
  const abrirAssinatura = async (c: ContratoGerado) => {
    const docs = c.assinaturas.filter((d) => ehDocumenso(d.url));
    if (c.provedor === 'documenso' && docs.length > 0) {
      voltouDaAssinatura.current = true;
      router.push({ pathname: '/assinar', params: { docs: paramDocumentos(docs) } });
      return;
    }
    await WebBrowser.openBrowserAsync(c.link);
    await onAtualizar();
  };
  // Contrato já enviado: pede os links de novo SEM reenviar WhatsApp/e-mail.
  const reabrir = async () => {
    setErro('');
    setAbrindo(true);
    try {
      await abrirAssinatura(await linksContratoAdesao(token));
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setAbrindo(false);
    }
  };
  // Gerar de novo devolve o mesmo documento (não cria outro).
  // Na adesão assistida o parceiro não abre a assinatura: o link vai para o
  // cliente, e o parceiro pode reenviar pelo WhatsApp.
  const gerar = async () => {
    setErro('');
    setGerando(true);
    try {
      const c = await gerarContratoAdesao(token);
      setLink(c.link);
      if (!cliente) await abrirAssinatura(c);
      else await onAtualizar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
      await onAtualizar();
    } finally {
      setGerando(false);
    }
  };

  if (adesao.etapa === 'documentos') {
    return cliente ? (
      <Documentos faltantes={adesao.faltantes ?? []} titulo="Documentos do cliente" subtitulo={`Os dados de ${nome} foram gravados. Envie o que está abaixo.`}
        dicaIdentidade="Do cliente, frente e verso legíveis. Pode ser foto ou PDF." enviar={enviar} enviando={enviando} erro={erro} setErro={setErro} />
    ) : (
      <Documentos faltantes={adesao.faltantes ?? []} titulo="Envie seus documentos" subtitulo="Seus dados foram gravados. Falta pouco: envie o que está abaixo."
        dicaIdentidade="Frente e verso legíveis. Pode ser foto ou PDF." enviar={enviar} enviando={enviando} erro={erro} setErro={setErro} />
    );
  }

  if (gerando) return <Loading label={cliente ? 'Gerando o contrato do cliente… pode levar uns 30 segundos' : 'Gerando seu contrato… pode levar uns 30 segundos'} />;
  if (abrindo) return <Loading label="Abrindo o contrato…" />;
  if (confirmando && !cliente) return <Loading label="Confirmando a sua assinatura…" />;

  if (cliente && (adesao.etapa === 'enviado' || link)) {
    const c = adesao as NonNullable<AdesaoCliente>;
    const texto = link ? textoContratoCliente(c.nome, link) : '';
    return (
      <Screen>
        <Passo n={5} titulo="Contrato" />
        <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
          <Icon name="mark-email-read" size={44} color={colors.primary} />
          <Text style={[type.headlineMd, { color: colors.onSurface, textAlign: 'center' }]}>Contrato enviado ao cliente</Text>
          <Text style={[type.body, { color: colors.inkSecondary, textAlign: 'center' }]}>
            {`O link de assinatura foi para o WhatsApp e o e-mail de ${nome}. Só o cliente assina; depois disso, a adesão segue para ativação.`}
          </Text>
          {link ? (
            <>
              <Button label="Enviar pelo WhatsApp" iconeCustom={(cor) => <WhatsAppIcon color={cor} />} onPress={() => Linking.openURL(whatsappPara(c.phone, texto))} style={{ marginTop: 8, alignSelf: 'stretch' }} />
              <Button label="Compartilhar link" icon="share" variant="secondary" onPress={() => Share.share({ message: texto })} style={{ alignSelf: 'stretch' }} />
            </>
          ) : (
            <Button label="Ver link de assinatura" icon="link" variant="secondary" onPress={gerar} style={{ marginTop: 8, alignSelf: 'stretch' }} />
          )}
          <Button label="Atualizar situação" icon="refresh" variant="ghost" onPress={onAtualizar} style={{ alignSelf: 'stretch' }} />
        </Card>
        <Erro texto={erro} />
      </Screen>
    );
  }

  if (adesao.etapa === 'enviado') {
    return (
      <Screen>
        <Passo n={5} titulo="Contrato" />
        <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
          <Icon name="draw" size={44} color={colors.primary} />
          <Text style={[type.headlineMd, { color: colors.onSurface, textAlign: 'center' }]}>Contrato pronto para assinar</Text>
          <Text style={[type.body, { color: colors.inkSecondary, textAlign: 'center' }]}>
            Leia e assine aqui mesmo, no app. O link também foi para o seu WhatsApp e e-mail. Depois de assinado, sua adesão segue para ativação.
          </Text>
          {/* Pedir de novo devolve o mesmo documento (não cria outro) e não reenvia mensagens. */}
          <Button label="Assinar contrato" icon="draw" onPress={reabrir} style={{ marginTop: 8, alignSelf: 'stretch' }} />
          <Button label="Já assinei" icon="refresh" variant="ghost" onPress={onAtualizar} style={{ alignSelf: 'stretch' }} />
        </Card>
        <Erro texto={erro} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Passo n={5} titulo="Contrato" />
      <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
        <Icon name="task-alt" size={44} color={colors.secondary} />
        <Text style={[type.headlineMd, { color: colors.onSurface, textAlign: 'center' }]}>Tudo certo! Agora é o contrato</Text>
        <Text style={[type.body, { color: colors.inkSecondary, textAlign: 'center' }]}>
          {cliente
            ? `Geramos o termo de adesão com os dados de ${nome} e enviamos o link de assinatura para o WhatsApp e o e-mail do cliente.`
            : 'Geramos o termo de adesão com os seus dados e abrimos a assinatura digital aqui mesmo. Você assina com o dedo, na tela.'}
        </Text>
        <Button label={cliente ? 'Gerar e enviar contrato' : 'Gerar e assinar contrato'} icon={cliente ? 'send' : 'draw'} onPress={gerar} style={{ marginTop: 8, alignSelf: 'stretch' }} />
      </Card>
      <Erro texto={erro} />
    </Screen>
  );
}

export function Concluida({ cliente = false, nome }: { cliente?: boolean; nome?: string }) {
  if (cliente) {
    return (
      <Screen>
        <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
          <Icon name="verified" size={44} color={colors.secondary} />
          <Text style={[type.headlineMd, { color: colors.onSurface, textAlign: 'center' }]}>Contrato assinado</Text>
          <Text style={[type.body, { color: colors.inkSecondary, textAlign: 'center' }]}>
            {`${nome ?? 'O cliente'} assinou. A adesão segue para ativação com a distribuidora; acompanhe na sua rede, na Home Connect.`}
          </Text>
          <Button label="Voltar à Home Connect" icon="hub" onPress={() => router.replace('/connect/home')} style={{ marginTop: 8, alignSelf: 'stretch' }} />
        </Card>
      </Screen>
    );
  }
  return (
    <Screen>
      <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
        <Icon name="verified" size={44} color={colors.secondary} />
        <Text style={[type.headlineMd, { color: colors.onSurface, textAlign: 'center' }]}>Contrato assinado</Text>
        <Text style={[type.body, { color: colors.inkSecondary, textAlign: 'center' }]}>
          Sua adesão segue para ativação com a distribuidora. Acompanhe pela aba Energia.
        </Text>
        <Button label="Ir para Energia" icon="bolt" onPress={() => router.replace('/energia')} style={{ marginTop: 8, alignSelf: 'stretch' }} />
      </Card>
    </Screen>
  );
}
