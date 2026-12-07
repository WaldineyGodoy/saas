# Paula · Parceiros — agente de suporte e recrutamento de parceiros (originadores)

Data: 07/12/2026. Aprovado em conversa (partes 1 a 3), com ok para todos os passos.

Parceiro e originador são a mesma coisa (`originators_v2`). Parceiro Power é um parceiro
representante. Nada aqui é para assinante nem para Assinante Connect.

## 1. Peças

| Peça | Onde |
|---|---|
| Agente "Paula · Parceiros" (9ª no número atual, feminina) | `scripts/deskcomm/base_paula.sql` |
| Funil "Parceiros" + categoria `parceiros` (apelido `paula`) | mesmo script |
| Ferramentas `b2w_parceiro` e `b2w_programa_parceiros` | `supabase/functions/b2w-mcp/parceiro.ts` |
| RPCs `b2w_mcp_parceiro`, `b2w_mcp_programa_parceiros` | `supabase/migrations/20261207a_paula_parceiros.sql` |
| `b2w_identificar_contato` passa a dizer `parceiro: true` | mesma migration |
| Ponte: card de parceiro já cadastrado = não comercial; cadastro novo = "Cadastrado" | mesma migration |
| FAQ "Parceiros — Perguntas e respostas" | `supabase/functions/deskcomm-base/bases/parceiros-faq.ts` |

## 2. Funil "Parceiros"

Os slugs reaproveitam os que a ponte já entende (retomadas por `grupo_fu_da_etapa`):

| Etapa | slug | Quem move |
|---|---|---|
| Novo contato | `novo-contato` | roteador |
| Conhecendo o programa | `qualificando` | Paula |
| Link enviado | `contrato-enviado` | Paula |
| Cadastrado (ganho) | `fechou` | ponte, quando nasce o originador com o mesmo celular ou e-mail |
| Não fechou (perda) | `nao-fechou` | Paula (recusa) ou a última retomada |

- A categoria tem `espelha_lead = false`: o card **não** cria lead no CRM B2W (quem quer ser
  parceiro não é lead de energia). Coluna nova em `ponte_deskcomm.categorias`, lida por
  `fn_card_para_lead`. As demais categorias seguem `true`. A etiqueta da categoria é
  `#Parceiro Power` (o CHECK da tabela exige etiqueta fora da Recepção; hoje só o Jev a lê).
- "Cadastrado" não tem dica de etapa para a IA: só a ponte move para lá.
- Pré-requisito para publicar: o número do roteador precisa estar conectado (WORKING);
  `fn_publish_ai_agent_version` recusa com o canal offline. Ordem: `base_paula.sql` →
  `deskcomm-base` (cria a FAQ) → `base_paula.sql` de novo (anexa a FAQ).
- Card que nasce no funil para um telefone que já é originador ativo recebe
  `nao_comercial_em` (motivo "Suporte a parceiro já cadastrado"): sai do Radar, das métricas e das
  retomadas, sem virar perda. É o "suporte não abre card" possível no Deskcomm, onde o roteador
  cria o card ao rotear.

## 3. Retomadas (só funil)

- `Retomada · Paula · Início` (segmento `paula:inicio`): 1 dia de silêncio → lembrete leve; +2 dias
  → último lembrete; +24 h → "Não fechou".
- `Retomada · Paula · Link` (segmento `paula:contrato`): 1 dia → "ficou alguma dúvida no cadastro?";
  +2 dias → último lembrete com o link; +24 h → "Não fechou".

## 4. Roteamento

- Membro novo do roteador, intenção **Parceiros**: parceiro, originador ou Parceiro Power com dúvida
  de indicação, convite, comissão, licença, cargo ou app de parceiro; e quem quer ser parceiro
  (revender, indicar e ganhar comissão).
- `b2w_identificar_contato` devolve `parceiro: true` quando o telefone é de originador ativo. A Bel
  ganha a regra: parceiro com assunto do programa → `transfer_to_agent` para "Parceiros".
- Assunto de assinante (conta de luz, fatura, Assinante Connect) não é da Paula: ela passa para a
  equipe (até existir a agente de suporte ao assinante).

## 5. Ferramentas (só leitura; o telefone vem do cabeçalho, nunca do modelo)

`b2w_parceiro` — só o dono do telefone (mesmo DDD e mesmos 8 últimos dígitos):
- `encontrado:false` (e `motivo: "varios_cadastros"` se o telefone casar com mais de um originador);
- nome (primeiro), cargo, ativo, plano, licença (situação, vencimento, preço pago, preço para
  renovar pelo plano, boleto em aberto sim/não);
- links: indicar cliente (`short_url` ou `https://b2wenergia.com.br/convite/?name=…&id=…`) e
  convidar parceiro (`https://apps.b2wenergia.com.br/p/<id>`);
- comissões pelo razão (conta 2.1.2): acumulado, pago, a receber e os últimos 5 lançamentos
  (data, valor, crédito/pagamento — sem descrição, que pode ter nome de cliente);
- rede: parceiros diretos (primeiro nome, cargo, ativo), indicações em andamento (primeiro nome e
  etapa), assinantes ativos indicados (só a contagem).

`b2w_programa_parceiros` — planos ativos de `planos_originador`: tipo de recompensa, percentuais de
Start e recorrência por cargo e nível, preço da licença por cargo, qual é o padrão.

## 6. Comportamento

Roteiro aprovado na parte 2: reconhece pelo telefone, suporte sem pedir documento, recrutamento com
o link `/p/<id>` do parceiro que indicou (quando conhecido) ou as lojas do app. Nunca mostra dado de
terceiro além de primeiro nome e etapa, nunca promete valor fora das ferramentas, nunca altera
cadastro, nunca cobra. Passa para a equipe: contestação de comissão, troca de líder ou cargo fora
da regra, telefone que não bate, vários cadastros, cadastro inativo, reclamação ou pedido de pessoa.

## 7. Erros

Ferramenta fora do ar → só FAQ e plano, sem números do parceiro; dinheiro dele → equipe. Plano sem
configuração para o cargo → sem números, equipe. Ponte que não acha o cadastro → card fica em
"Link enviado" e a equipe move.

## 8. Testes

Vitest (`tests/b2w-mcp.test.ts`): ferramentas listadas, telefone ausente, dono só pelo cabeçalho,
encontrado/não encontrado, programa. Banco: conferência pós-migration com originador de teste
dentro de transação desfeita (rollback). Ensaio no WhatsApp com o número da equipe.
