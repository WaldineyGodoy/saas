# Clara · Assinantes: agente de suporte ao assinante

Data: 11/12/2026. Aprovado em conversa (partes 1 a 3).

A Clara atende o **assinante** de energia por assinatura, ativo ou em ativação. Ela explica o plano
e o desconto, detalha a fatura, informa o vencimento, envia a segunda via, responde ao "já paguei"
e registra e encaminha pedidos. Ela não vende: interesse comercial vai para o roteador (Bia e as
demais). Parceiro/originador é assunto da Paula, não da Clara.

Proativa: os avisos da régua de assinante (cobrança e ciclo da UC) deixam de sair pela Evolution
e passam a sair do número principal, pelo Deskcomm. Assim, a resposta do assinante cai na Clara.
Hoje essas respostas se perdem, porque a Evolution usa outra instância.

## 1. Peças

| Peça | Onde |
|---|---|
| Agente "Clara · Assinantes" (10ª no número principal, feminina) | `scripts/deskcomm/base_clara.sql` |
| Categoria `assinantes` (apelido `clara`), sem funil e com `espelha_lead = false` | mesmo script |
| Ferramentas `b2w_assinante`, `b2w_segunda_via` e `b2w_registrar_pedido` | `supabase/functions/b2w-mcp/assinante.ts` |
| RPCs `b2w_mcp_assinante`, `b2w_mcp_segunda_via` e `b2w_mcp_registrar_pedido` | `supabase/migrations/20261211a_clara_assinantes.sql` |
| `b2w_identificar_contato` passa a dizer `assinante: true` (e quais UCs) | mesma migration |
| FAQ "Assinantes: perguntas e respostas" | `supabase/functions/deskcomm-base/bases/assinantes-faq.ts` |
| Campo "Enviar por" nos gatilhos + desvio no `fn_dispatch_notification` | `supabase/migrations/20261211b_regua_pelo_deskcomm.sql` |
| Edge Function `aviso-assinante` (envia o aviso pelo Deskcomm e marca a conversa) | `supabase/functions/aviso-assinante/` |
| Tela de Gatilhos: seletor "Enviar por" | `src/pages/settings/components/MessageTriggerModal.jsx` |

Não há funil nem card: suporte não é venda. Os pedidos ficam organizados em **protocolos**, e o
histórico vai para a ficha da UC (`crm_history`, entity_type `uc`).

## 2. Roteamento

| Situação | Vai para |
|---|---|
| Resposta a um aviso da régua (conversa marcada para a Clara pela `aviso-assinante`) | Clara, sempre |
| Telefone de assinante no CRM, falando de conta, fatura, cobrança ou UC | Clara |
| Telefone desconhecido pedindo segunda via ou falando de fatura | Clara (confirma CPF/CNPJ + UC) |
| Interesse comercial, mesmo de quem já é assinante (UC nova, outro produto) | roteador como hoje (Bia e as demais) |
| Parceiro/originador | Paula |

Pré-requisito para publicar: número principal em WORKING (`fn_publish_ai_agent_version` recusa
com o canal offline). Ordem: `base_clara.sql` → `deskcomm-base` (cria a FAQ) → `base_clara.sql`
de novo (anexa a FAQ).

## 3. Ferramentas

Todas as ferramentas são leitura, exceto `b2w_registrar_pedido`. O telefone vem do cabeçalho
`X-Deskcomm-Contato-Telefone`, nunca do modelo.

### `b2w_assinante()`

Responde só pelo titular dono do telefone (match por `central_mesmo_telefone`: DDD + últimos
8 dígitos contra `subscribers.phone`). Se o telefone não for de assinante, devolve
`{ assinante: false }`. Se for, devolve:
- primeiro nome do titular e `billing_mode`;
- por UC: número, endereço resumido (rua e número), concessionária, status, plano e desconto
  (`desconto_assinante`) e dia de vencimento;
- as últimas 6 faturas de cada UC, com mês de referência, valor a pagar, vencimento, `status`,
  `asaas_status` e o detalhamento: consumo kWh, consumo compensado, tarifa, desconto aplicado,
  economia, iluminação pública, outros lançamentos, valor da concessionária e saldo kWh.

Não devolve: CPF/CNPJ completo, credenciais de portal, dados de outro titular, nem os ids
internos além do id da fatura e da UC, que ela usa nas outras ferramentas.

### `b2w_segunda_via({ fatura_id? , cpf_cnpj?, numero_uc? })`

- **Telefone do titular:** recebe `fatura_id`, que precisa ser de uma UC dele, e devolve o link
  do boleto (`asaas_boleto_url`), a linha digitável, o Pix copia-e-cola, o PDF
  (`asaas_pdf_storage_url`), o valor e o vencimento.
- **Outro telefone:** exige `cpf_cnpj` (só dígitos, comparados com o titular da UC) e `numero_uc`.
  Se baterem, devolve **só** a fatura em aberto mais recente: boleto, linha digitável, Pix,
  valor e vencimento. Não devolve o detalhamento, o endereço nem o histórico. Se não baterem,
  responde `{ ok: false, motivo: 'nao_confere' }`. Depois de 3 recusas na mesma conversa por
  hora, devolve `bloqueado`.
- Fatura vencida: devolve `vencida: true`, para ela avisar que pode haver juros e multa, com o
  link do Asaas, que é o boleto atualizado.

### `b2w_registrar_pedido({ tipo, uc_id, fatura_id?, resumo, prioridade? })`

- `tipo` ∈ `contestacao`, `parcelamento`, `alteracao_vencimento`, `cancelamento`,
  `pagamento_nao_compensado` e `outro`.
- A UC precisa ser do titular dono do telefone. Telefone desconhecido não registra pedido;
  nesse caso ela passa para a equipe.
- Cria o registro em `protocols`:
  - `title` = tipo legível + número da UC;
  - `description` = resumo;
  - `linked_entity_type` = `uc` ou `invoice`;
  - `status` = `gerar`;
  - `deadline_days` = 2 dias úteis, ou 1 para cancelamento e para `prioridade = 'alta'`;
  - `due_date` calculada em dias úteis.
- Escreve no `crm_history` da UC.
- Na contestação, a fatura vai para `contestada` (ou `contestada_pago`), como no fluxo atual de
  contestação.
- Devolve `protocol_number` e o prazo, para ela informar ao assinante.

## 4. Comportamento

- **Início:**
  - **Resposta a um aviso:** ela lê o contexto da conversa (gatilho, fatura e texto enviado)
    e entra direto no assunto, sem pedir identificação.
  - **Contato espontâneo:** ela chama `b2w_assinante`. Se o titular tiver mais de uma UC,
    pergunta de qual se trata, citando o endereço resumido.
- **Faz sozinha:**
  - explica o plano, o desconto, a compensação e por que chegam duas contas;
  - detalha a fatura com os números reais da ferramenta;
  - informa o vencimento e envia a segunda via;
  - responde ao "já paguei":
    - se o Asaas mostra a fatura paga, ela confirma;
    - se não, explica que o boleto leva até 3 dias úteis para compensar e o Pix é na hora, e
      pergunta a data e a forma de pagamento;
    - passados 3 dias úteis sem compensação, abre `pagamento_nao_compensado`.
- **Nunca faz:**
  - dar desconto, perdoar juros, prometer prazo extra ou mudar vencimento. Esses pedidos
    sempre viram protocolo;
  - confirmar pagamento que o Asaas não mostra;
  - estimar fatura futura;
  - mostrar dados de outra UC ou de outro titular;
  - usar tom de cobrança ou ameaça;
  - vender.
- **Encaminhamento:**
  1. Coleta o motivo em poucas perguntas.
  2. Chama `b2w_registrar_pedido`.
  3. Informa ao assinante o número do protocolo e o prazo: "até 2 dias úteis", ou 1 dia no
     cancelamento.
  4. Passa a conversa para a equipe com um resumo e fica em silêncio até a equipe devolver.
- **Cancelamento:** ela pergunta o motivo uma vez, sem tentar reter, registra e encaminha.
- **Conta da concessionária com erro:** abre `contestacao` ligada à fatura. A equipe pode
  acionar a distribuidora pela Central de atendimento.
- **Assinante irritado ou falando em Procon, advogado e afins:** protocolo com
  `prioridade = 'alta'` e encaminhamento imediato.

## 5. Base de conhecimento

A FAQ "Assinantes: perguntas e respostas" é escrita a partir do código e das regras de cálculo
(`src/lib/faturaEstado.js`, o cálculo de fatura e os planos de assinatura). O dono aprova antes de
entrar no ar. Ela cobre:
- como funciona a energia por assinatura e a compensação de créditos;
- por que chegam duas contas (concessionária e B2W) e o que cada uma cobra;
- como ler cada linha da fatura B2W: consumo, compensado, desconto, economia, iluminação
  pública, tarifa mínima/custo de disponibilidade e saldo de kWh;
- o que acontece com atraso (juros, multa e suspensão do desconto, conforme a régua);
- segunda via, Pix e o app (`apps.b2wenergia.com.br`);
- quanto tempo leva a compensação de boleto e de Pix;
- o que é desconexão, cancelamento e troca de titularidade.

**Nenhum valor entra na FAQ.** Valores vêm sempre das ferramentas.

## 6. Régua de avisos pelo número principal

- `notification_triggers` ganha `enviar_por text not null default 'evolution'` com o check
  `in ('evolution','deskcomm')`. O valor `deskcomm` só é aceito quando `entity_type` é
  `invoice`, `consumer_unit` ou `subscriber` e `recipient_types` contém `self`.
- Na tela de Gatilhos do CRM, o seletor "Enviar por" tem as opções *Evolution* e *Número
  principal (Clara)*. Ele só aparece nos gatilhos de assinante. Os de fornecedor seguem pela
  Evolution.
- `fn_dispatch_notification`: se o gatilho do log tiver `enviar_por = 'deskcomm'`, chama
  `aviso-assinante` (via `ponte_deskcomm.fn_chamar_funcao`) com o id do log, em vez de
  `send-whatsapp`. O log fica `pending` até a função responder. Os demais gatilhos seguem
  exatamente como hoje.
- `aviso-assinante`:
  1. lê o log e o gatilho;
  2. envia por `crm_start_conversation_and_send` no canal principal, com
     `idempotency_key = notification_logs.id`, para nunca enviar em dobro;
  3. marca a conversa para a Clara e grava no contexto da conversa o gatilho, o
     `entity_type`/`entity_id` (fatura ou UC) e o texto enviado;
  4. marca o log `sent`, ou `retry` / `failed` com o motivo.
- A função antiga `deskcomm-enviar-mensagem` continua desligada; a `aviso-assinante` é separada
  e só envia avisos da régua.

## 7. Erros

| Situação | O que acontece |
|---|---|
| Deskcomm ou WhatsApp fora do ar | Log em `retry`; um cron tenta de novo a cada 10 min, só dentro do horário permitido do gatilho; depois de 6 h vira `failed` e gera alerta para a equipe. **Não há recurso à Evolution.** |
| Telefone inválido ou sem WhatsApp | `failed` com o motivo, sem nova tentativa |
| Conversa com a equipe (bot em silêncio) | O aviso sai normalmente; a Clara não responde |
| Ferramenta do MCP com erro | A Clara diz que vai verificar e passa para a equipe com um resumo; nunca inventa valor |
| CPF/CNPJ + UC não conferem 3 vezes em uma hora | `bloqueado`; ela passa para a equipe |

## 8. Testes

- **vitest (`tests/clara-assinantes.test.ts` e `tests/b2w-mcp.test.ts`):**
  - `b2w_assinante` devolve só as UCs do dono do telefone, e `assinante: false` para um
    desconhecido;
  - `b2w_segunda_via` para telefone desconhecido devolve só boleto, Pix, valor e vencimento;
    recusa quando o CPF/CNPJ ou a UC não conferem; bloqueia na 4ª tentativa;
  - `b2w_registrar_pedido` recusa UC de outro titular; calcula o prazo em dias úteis
    (2, ou 1 para cancelamento e prioridade alta); grava o histórico;
  - `aviso-assinante` não envia duas vezes o mesmo log, respeita o horário do gatilho e faz a
    transição `retry` → `failed` depois de 6 h;
  - `tools/list` inclui as três ferramentas novas.
- **Ensaio real:**
  1. Publicar a Clara com todos os gatilhos ainda na Evolution.
  2. Pelo número de teste: segunda via (titular e terceiro), "já paguei", detalhamento e um
     parcelamento que vira protocolo.
  3. Virar só "Fatura vence amanhã" para o número principal e disparar para um assinante de
     teste.
  4. Responder ao aviso e conferir se a Clara atende com o contexto certo.
  5. O dono vira os outros gatilhos quando quiser.

## 9. Entrega

1. **Etapa 1:** Clara, as três ferramentas, a FAQ, a categoria e o roteador. Ela atende quem
   chama.
2. **Etapa 2:** régua: `enviar_por`, o desvio no `fn_dispatch_notification`, a
   `aviso-assinante`, os retries e o seletor na tela de Gatilhos.

O repositório é público: nada de nome, telefone ou valor de cliente em arquivo, teste, commit
ou PR. Os testes usam dados fictícios.

## 10. Ajustes após a leitura do código (11/12/2026)

Estes itens prevalecem sobre as seções acima.

- **Sem categoria da ponte.** `ponte_deskcomm.categorias` só serve a quem tem funil. A Clara não
  tem funil, então entra só como membro do roteador, com a intenção "Assinantes" e sem
  `pipeline_id`.
- **Marcar a conversa para a Clara** = gravar em `conversations` `active_ai_agent_id` (Clara),
  `active_intent = 'Assinantes'`, `active_agent_set_at` e `active_agent_transfer_at` (now). É a
  passagem explícita do Deskcomm (#4318), que segura a conversa com ela até alguém passar
  adiante ou a equipe assumir. Só grava quando a conversa não está com a equipe.
- **Contexto do aviso:** em vez de metadado na conversa, `b2w_assinante` devolve `ultimo_aviso`:
  o último aviso enviado a esse telefone nos últimos 7 dias, com o nome do gatilho, a entidade
  (fatura ou UC), o id e a data.
- **Protocolo:** `linked_entity_type` usa os valores que a tela já entende: `unidade_consumidora`
  ou `conta_energia`. O número do protocolo informado ao assinante são os 8 primeiros caracteres
  do id, em maiúsculas, como a tela mostra quando `protocol_number` está vazio. O
  `protocol_number` é o número externo, da distribuidora.
- **Contestação:** `b2w_registrar_pedido` recebe `conta` (`b2w` ou `concessionaria`). Só a
  contestação da conta da concessionária marca `energy_bill_status`.
- **Segunda via para telefone desconhecido:** devolve até 3 faturas em aberto (`a_vencer` e
  `atrasado`), da mais antiga para a mais nova, em vez de só a mais recente. Quem paga por outra
  pessoa normalmente quer quitar o que está atrasado.
- **Assinantes atendidos:** status `ativacao`, `contrato_assinado`, `ativo` e
  `cancelado_inadimplente` (este ainda deve e precisa da segunda via).
- **Retry dos avisos:** conta tentativas, não horas corridas. São 36 tentativas dentro da janela
  do gatilho (6 h × 6 por hora). Um aviso gerado de madrugada espera a janela abrir sem ser
  dado como falho.
- **Só o próprio assinante recebe pelo número principal:** logs com `recipient_role` em
  `self`/`subscriber`. Destinatários da lista avulsa e do originador seguem pela Evolution.
- **Achado: a régua de cobrança está parada.** `fn_check_invoice_due_reminders` (vence amanhã e
  vencida há 1/7/15/30 dias) não tem cron. O último aviso de fatura saiu em 02/06/2026. Ligar
  esse cron é decisão do dono e fica como último passo do plano, separado da Clara.
- **Aviso velho e identificação.** Aviso com mais de 48 h é marcado `failed` (expirado) em vez de esperar a janela para sempre. `b2w_mcp_identificar` mantém o `tipo` e o `primeiro_nome` originais para os outros agentes; só o campo novo `assinante` usa o conjunto de status da Clara.
