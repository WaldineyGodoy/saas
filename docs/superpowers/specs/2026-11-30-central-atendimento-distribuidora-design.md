# Central de atendimento: agente que aciona a distribuidora (design)

Aprovado pelo dono em 30/11/2026, parte por parte, na sessão do DeskcommCRM.

## Objetivo

Um agente que **inicia** uma conversa de WhatsApp com a central de atendimento da
distribuidora, conduz a conversa (menus, explicação do problema, dados, documentos),
abre o chamado e registra o protocolo no CRM da B2W. Primeiro a distribuidora pelo
WhatsApp; depois outras centrais e a URA de voz, reaproveitando as mesmas peças.

## Decisões do dono

- Disparo **manual** pela equipe nesta versão; disparos automáticos depois, um a um.
- Pedidos da versão 1: **consulta** (débitos, leitura, histórico, compensação),
  **reclamação/contestação** (abre chamado e registra protocolo) e **acompanhar
  protocolo** já aberto.
- O agente fala como **B2W, procuradora do titular** da UC, com o CPF/CNPJ do
  titular da conta na distribuidora. Nas UCs da **Associação** fala em primeira pessoa.
- **Número de WhatsApp novo**, só para as centrais (a "linha das centrais").
- Pedido e acompanhamento pelo **CRM**: ficha da UC (com registro no histórico da UC)
  e **Protocolos / Atendimentos**. Integra o fluxo que já existe de **conta
  inconsistente → protocolo de contestação**.
- **Autonomia dentro do pedido**; pode anexar a procuração, a conta e documentos
  quando a distribuidora pedir. Para e chama a equipe no que muda o pedido.
- Arquitetura **C**: agente no Deskcomm conduz a conversa; um coordenador da B2W
  cuida de fila, contexto, vigia e registro.

## Peças

1. **Linha das centrais** (Deskcomm): conexão de WhatsApp própria; não cria negócio
   no funil; só o agente da central atende nela (agente preso à conexão,
   `ai_agent_versions.channel_session_id`).
2. **Agente "Central · Distribuidora"** (Deskcomm): roteiro em
   `scripts/deskcomm/agente_central_distribuidora.sql`. Usa as ferramentas `central_*`
   do servidor MCP da B2W (`b2w-mcp`).
3. **Coordenador** (`supabase/functions/central-coordenador`): fila, início da
   conversa (`crm_start_conversation_and_send` no MCP do Deskcomm), vigia e registro.
   Roda pelo cron a cada 5 minutos e é chamado na hora quando uma tarefa nasce ou termina.
4. **CRM da B2W**: botão "Acionar distribuidora" (ficha da UC e protocolo), opção
   "Abrir e acionar a distribuidora" no fluxo de conta inconsistente, e o estado da
   tarefa no protocolo.
5. **Roteiros** (`central_roteiros`): por distribuidora, o WhatsApp, o horário, os
   dias, o limite diário e as dicas de menu. Outra central = outra linha.

## Dados

- `central_config` (linha única): conexão do Deskcomm (`channel_session_id`), CNPJs
  da Associação (fala em primeira pessoa), chave geral `ativo`.
- `central_roteiros`: ver acima; `concessionarias text[]` casa com
  `consumer_units.concessionaria` (sem acento e sem caixa).
- `central_tarefas`: uma por pedido, ligada ao **protocolo** (`protocols`), à UC e,
  quando houver, à conta (`invoices`). Estado: `na_fila → conversando →
  aguardando → precisa_equipe → registrado | encerrado | cancelado`.
- `central_tarefa_eventos`: o diário da tarefa (início, lembrete, recomeço,
  documento, protocolo, ajuda, fim).

O **protocolo** continua o do CRM: o número da distribuidora vai em
`protocols.protocol_number`, o prazo em `deadline_days`, e o status vai para
**Em Tratativa** quando o protocolo é registrado (a automação que já existe marca a
conta como Contestada quando o protocolo é de conta). Acompanhar um protocolo cria um
**sub-protocolo** encadeado (`parent_protocol_id`).

## Caminho de uma tarefa

1. A equipe aciona: conta inconsistente ("Abrir e acionar a distribuidora") ou botão
   "Acionar distribuidora" na UC/protocolo, com tipo e contexto.
2. A RPC `central_acionar` cria a tarefa (`na_fila`), escreve no histórico da UC, do
   protocolo e da conta, e chama o coordenador.
3. O coordenador, com a linha livre e dentro do horário, abre a conversa com a
   distribuidora ("Olá") e passa a tarefa para `conversando`.
4. O agente lê a tarefa (`central_ler_tarefa`) e conduz a conversa.
5. Protocolo informado → `central_registrar_protocolo` grava número e prazo no
   protocolo, status Em Tratativa, histórico.
6. Fim → `central_concluir` grava o resumo; a tarefa fica `registrado` (com protocolo)
   ou `encerrado`; o coordenador inicia a próxima da fila.
7. Contestação de conta **não** é concluída pelo agente: a equipe confere o
   resultado e marca o protocolo como Concluída.

## Comportamento do agente

Identidade de procuradora (ou primeira pessoa na Associação); objetivo e sem
inventar; menus pelo número/texto exato da opção que aparece; dados só os da tarefa
e o CPF/CNPJ só quando pedirem; documentos um por vez quando pedirem
(`central_enviar_documento`, o agente não vê o arquivo); grava o protocolo na hora e
pede o protocolo se não vier; para e chama a equipe (`central_pedir_ajuda`) em:
acordo/parcelamento/visita, documento que não temos, negativa, não entender duas
vezes ou laço de menu, recusa da procuração.

## Vigia (coordenador, a cada 5 min)

- Distribuidora calada 10 min após mensagem da B2W → um lembrete ("Olá, continua aí?").
- 30 min → recomeça ("Olá"), conta um recomeço.
- Fila humana da distribuidora (mensagem de fila/aguarde) → espera sem lembrete.
- 2 recomeços, ou 2 h desde o início → `precisa_equipe`.
- Falha ao abrir a conversa (número inválido, linha fora) → `precisa_equipe` com o motivo.
- **Ajuste de implementação**: com `precisa_equipe` a fila daquela distribuidora
  **espera** a equipe devolver ou encerrar a tarefa, porque a conversa com a
  distribuidora é uma só e uma tarefa nova cairia no meio da anterior.
- Horário: começa só dentro da janela do roteiro (padrão seg–sex, 8h–17h30,
  Brasília). Limite diário por roteiro (padrão 20).

## Segurança

- Ferramentas `central_*` só valem quando o telefone da conversa
  (`X-Deskcomm-Contato-Telefone`, montado pelo Deskcomm) é o WhatsApp de um roteiro
  com tarefa ativa; em qualquer outra conversa respondem erro. Os outros agentes não
  conseguem usá-las.
- O CPF/CNPJ e o arquivo nunca entram no repositório nem em log. Nada de dado de
  cliente no repositório (ele é público).
- Tudo desligado até o dono ligar: `central_config.ativo = false`,
  `central_roteiros.ativo = false`, agente sem conexão.

## Testes

- Vitest: lógica do coordenador (horário, vigia, fila) e das ferramentas `central_*`
  no `b2w-mcp`.
- Ensaio com um número nosso fazendo o papel da distribuidora antes da Cosern.
- Primeiro caso real: uma consulta numa UC da Associação, com o dono acompanhando.

## Pendências do dono (para ligar)

1. Chip/número novo conectado ao Deskcomm (QR code).
2. WhatsApp oficial de cada distribuidora (começando pela Cosern).
3. Onde fica a procuração de cada assinante no CRM.
