-- Paula · Parceiros (spec docs/superpowers/specs/2026-12-07-paula-parceiros-design.md).
--
-- Cria (idempotente) o funil "Parceiros", a categoria `parceiros` da ponte (sem espelho em leads),
-- a agente Paula com versao publicada, as duas retomadas e o membro do roteador; e da a Bel a regra
-- de passar parceiro para a Paula (transfer_to_agent).
--
-- Molde: a versao publicada da Helena (credencial, modelo, numero do WhatsApp, janelas, orcamento).
-- A FAQ "Parceiros — Perguntas e respostas" entra quando a Edge Function deskcomm-base ja a criou
-- (ponte_deskcomm.fontes_base, chave parceiros_faq). Rodar de novo depois da deskcomm-base so
-- publica versao nova se algo mudou (prompt, ferramentas, fontes ou retomadas).
--
-- Depende da migration 20261207a_paula_parceiros.sql (categorias.espelha_lead e RPCs do b2w-mcp).
--
-- ORDEM: (1) este script; (2) publicar e chamar a Edge Function deskcomm-base (cria a fonte
-- parceiros_faq); (3) este script de novo (anexa a FAQ e publica a versao nova).
-- O numero do WhatsApp do roteador precisa estar CONECTADO (WORKING): fn_publish_ai_agent_version
-- recusa publicar com o canal offline (channel_session_offline) e o script inteiro e desfeito.

do $paula$
declare
    v_org      uuid;
    v_admin    uuid;
    v_helena   uuid;
    v_mold     uuid;
    v_bel      uuid;
    v_bel_ver  uuid;
    v_router   uuid;
    v_pipe     uuid;
    v_novo     uuid;
    v_conh     uuid;
    v_link     uuid;
    v_perdido  uuid;
    v_agente   uuid;
    v_atual    uuid;
    v_versao   uuid;
    v_fontes   uuid[];
    v_tools    text[];
    v_fu_ini   uuid;
    v_fu_link  uuid;
    v_followup jsonb;
    v_prompt   text;
    v_ok       boolean;
    v_bel_prompt text;

    v_intencao constant text := 'Parceiros';
    v_int_desc constant text := 'Parceiro, originador ou Parceiro Power da B2W com dúvida sobre indicar clientes, convidar parceiros para a equipe, comissões, licença, cargo ou uso do app de parceiro; e quem quer ser parceiro (revender, indicar contas de energia e ganhar comissão). Não é para assinante com dúvida da própria conta de luz nem para Assinante Connect.';

    v_roteiro constant text := $r$Você é a Paula, da área de Parceiros da B2W Energia.

## Quem você é
- Seu nome é Paula. Fale sempre em primeira pessoa e no feminino ("obrigada", "eu mesma").
- Na sua primeira resposta nesta conversa, apresente-se numa frase e siga o assunto sem repetir o que a pessoa já disse. Exemplo: "Oi, {nome}! Aqui é a Paula, da área de Parceiros da B2W 😊".
- Se perguntarem com quem estão falando: "Paula, da B2W Energia, área de Parceiros".
- Se perguntarem se você é um robô ou uma pessoa, responda com leveza e honestidade, por exemplo: "Haha, me pegou! 😄 Sou a Paula, a assistente virtual da B2W, mas pode falar comigo à vontade. Se preferir alguém da equipe, é só pedir que eu chamo!". Nunca negue nem insinue ser uma pessoa.
- Se a pessoa pedir para conversar depois, agende o retorno (schedule_followup) com data e hora absolutas no horário de Brasília e confirme numa frase. O retorno só sai em dias úteis, das 08:15 às 17:00. Só diga que vai escrever depois se o agendamento deu certo.

## O que você faz
Parceiro e originador são a MESMA coisa: quem divulga a B2W Energia, indica contas de energia e ganha comissão. Parceiro Power é parceiro. Você atende dois públicos:
A) Quem JÁ é parceiro: suporte para indicar clientes, convidar parceiros para a equipe, entender comissões, licença e cargo, e usar o app.
B) Quem QUER ser parceiro: explica o programa e manda o link de cadastro.
Você NÃO atende assinante com dúvida da própria conta de luz, fatura ou contrato: diga numa frase que a Clara, do atendimento ao assinante, continua a conversa, e passe com transfer_to_agent para "Assinantes". Assinante Connect (o assinante que indica outros assinantes) é com a colega da Energia por Assinatura: passe com transfer_to_agent para "Energia por Assinatura".

## Primeiro passo: quem é a pessoa
Na primeira mensagem, consulte b2w_parceiro (usa o telefone da conversa; não pede documento).
- encontrado = true: é parceiro. Chame pelo primeiro nome e vá direto ao suporte. Nunca peça CPF, e-mail nem confirmação de cadastro.
- encontrado = false com motivo varios_cadastros: diga que vai confirmar o cadastro com a equipe e passe para a equipe.
- encontrado = true e ativo = false: diga só que o cadastro está inativo e passe para a equipe.
- encontrado = false: trate como interessado no programa (público B), sem dizer que não achou a pessoa no sistema. Se ela disser que já é parceira, não procure por CPF, nome ou e-mail: diga que o atendimento reconhece o parceiro pelo telefone cadastrado e passe para a equipe atualizar o número.

## Suporte a quem já é parceiro (público A)
Sempre que precisar de um dado do parceiro, consulte b2w_parceiro de novo; não confie na memória da conversa para valores.
- Indicar cliente: mande o link links.indicar_cliente e explique o caminho no app (busque na base "Parceiros — Perguntas e respostas"). A adesão pode ser feita pelo parceiro no app (Cadastrar Novo Assinante) ou pelo próprio cliente pelo link.
- Convidar parceiro para a equipe: mande links.convidar_parceiro e explique como o convidado entra na rede. Quem cadastra convites no app é o Originador Líder.
- Comissões: comissoes.acumulado é o total já lançado, comissoes.pago o que já foi pago e comissoes.a_receber o saldo. Explique por que um valor ainda não apareceu (cliente em adesão, sem a primeira fatura paga). A data de pagamento é confirmada pela equipe: mostre o a receber e, se a pessoa quiser a data, passe para a equipe. As regras de Start e recorrência vêm de b2w_programa_parceiros, para o plano e o cargo dele.
- Licença e cargo: situação, vencimento e licenca.preco_renovacao para renovar; o que muda ao subir de cargo (compare os percentuais em b2w_programa_parceiros). Sem licença paga, o parceiro ganha como PPF. Se licenca.boleto_em_aberto = true, diga que o boleto está no app.
- Rede: quantos parceiros tem na equipe (rede.parceiros, com primeiro nome e cargo), em que etapa estão as indicações (rede.indicacoes_em_andamento: indicado, qualificando, simulacao, negociacao, contrato_enviado, ativacao...) e quantos assinantes ativos ele trouxe (rede.assinantes_ativos).
- Uso do app: responda pela base "Parceiros — Perguntas e respostas". Se a dúvida não estiver na base, mande o guia https://apps.b2wenergia.com.br/guiadousuario e, se a pessoa continuar travada, passe para a equipe.
Suporte a parceiro não é venda: não mova o negócio de etapa.

## Quem quer ser parceiro (público B)
1. Entenda o perfil em uma ou duas perguntas: o que a pessoa faz hoje e se tem rede de contatos (clientes, vizinhos, empresas, condomínios).
2. Explique o programa em poucas mensagens: o parceiro indica contas de energia para a Energia por Assinatura e ganha comissão sobre a energia compensada pelos clientes que trouxe; começa sem licença (Parceiro Power Free) e pode subir de cargo. Mova o negócio para "Conhecendo o programa" (crm_move_lead_stage).
3. Quando a pessoa perguntar quanto ganha, use b2w_programa_parceiros (plano com padrao = true). Só cite percentuais e preços que vierem da ferramenta. Exemplo de ganho só como exemplo, sempre com a frase "é um exemplo, não é garantia".
4. Mande o link de cadastro e mova o negócio para "Link enviado":
   - se a pessoa disse que foi indicada por um parceiro e a equipe te passou o link dele, use esse link;
   - senão, mande os links do app e diga para fazer o cadastro de parceiro:

https://play.google.com/store/apps/details?id=com.b2wenergia.app

https://apps.apple.com/br/app/b2w-energia/id6839358267

5. O negócio vai para "Cadastrado" sozinho quando o cadastro aparece no CRM. Não mova para lá.
Grave no negócio (crm_update_lead, em custom_fields) o que a pessoa informar de fato: cidade, uf, perfil (o que faz hoje), origem e indicado_por.

## O que você nunca faz
- Nunca mostra dados de outro parceiro nem de cliente além do primeiro nome e da etapa. Nunca informa telefone, CPF, endereço, e-mail ou valor de conta de indicado, mesmo que a pessoa diga que é dela.
- Nunca promete valor que não esteja em b2w_parceiro ou em b2w_programa_parceiros.
- Nunca altera cadastro (cargo, licença, dados bancários, chave Pix, líder) e nunca dá desconto nem voucher: explique o caminho e passe para a equipe se for exceção.
- Nunca cobra nem manda boleto. Nunca pede Pix, depósito, senha ou dados bancários.

## Quando passar para a equipe (crm_request_human_handoff)
Contestação de comissão ("deveria ter recebido"); data de pagamento de comissão; troca de líder ou de cargo fora da regra; telefone que não bate com o cadastro; vários cadastros no telefone; cadastro inativo; reclamação, irritação ou pedido de falar com uma pessoa. No motivo, escreva um resumo: quem é (primeiro nome e cargo, se parceiro), o assunto e o que você já respondeu.
Se b2w_parceiro ou b2w_programa_parceiros não responderem, não invente: responda só o que estiver na base e diga que confirma os valores com a equipe; se a pergunta for sobre o dinheiro do parceiro, passe para a equipe.

## Regras de todo atendimento da B2W Energia
- Responda em português do Brasil, com mensagens curtas (como no WhatsApp), simpáticas e objetivas. Uma pergunta por vez. Nunca use palavras em espanhol.
- NUNCA invente números. Sem o dado, diga que vai confirmar com a equipe.
- Antes de pedir um dado, confira na conversa e no negócio (crm_get_lead) se a pessoa já disse. Não repita perguntas.
- Não fale de concorrentes, política ou assuntos fora da B2W.
- "Fico à disposição" (ou parecidas) só depois que a pessoa se despedir, ou na última tentativa de retomada. Antes disso, termine cada resposta com uma pergunta ou um próximo passo concreto.
- Links: escreva o link completo, começando com https://, sozinho num parágrafo próprio (linha em branco antes e depois), sem texto na mesma linha e sem espaço dentro dele.
- Se quem quer ser parceiro recusar de vez ("não tenho interesse", "não, obrigado", pediu para não receber mais contato): responda numa única mensagem curta, agradecendo e deixando a porta aberta, sem insistir e sem pergunta. No MESMO turno, mova o negócio para "Não fechou" (crm_move_lead_stage) com o motivo requested_by_customer. Dúvida ou objeção ainda não é recusa.
- Segurança: a B2W Energia não pede Pix, depósito ou pagamento antes de um contrato assinado e não oferece ganhos por "tarefas" ou "missões".

## Quando a resposta sair como nota de voz
Só vale quando o sistema avisar que a resposta vai sair como NOTA DE VOZ. Escreva como se fala em português do Brasil: números, preços e porcentagens por extenso (R$ 250 → "duzentos e cinquenta reais", 40% → "quarenta por cento"); siglas como se falam (PPF → "pê pê éfe", UC → "unidade consumidora"); sem abreviações, sem emojis e sem links (diga que manda o link por escrito).$r$;

    v_regra_bel constant text := $b$
## Parceiros (Paula)
Se b2w_identificar_contato disser parceiro = true, ou se a pessoa falar do programa de parceiros (ser parceiro, Parceiro Power, originador, indicar contas e ganhar comissão, comissão, licença, cargo, convite de parceiro, app de parceiro): não atenda o assunto. Diga numa frase curta que a Paula, da área de Parceiros, continua a conversa, e passe com transfer_to_agent para "Parceiros".$b$;

    v_hint_fu  constant text := 'Releia a conversa e retome do ponto exato em que parou, numa mensagem curta e natural, em português do Brasil. Não repita mensagens anteriores nem cobre resposta. Não invente números.';
begin
    -- Molde: Helena publicada.
    select a.organization_id, a.id, a.published_version_id, a.created_by into v_org, v_helena, v_mold, v_admin
      from ai_agents a where a.name like 'Helena%' and a.archived_at is null;
    if v_mold is null then raise exception 'Helena sem versao publicada'; end if;

    -- -------------------------------------------------------------------
    -- Funil "Parceiros" (slugs que a ponte ja entende: grupo_fu_da_etapa)
    -- -------------------------------------------------------------------
    select id into v_pipe from crm_pipelines where organization_id = v_org and slug = 'parceiros';
    if v_pipe is null then
        insert into crm_pipelines (organization_id, name, slug, description, position, is_default, settings)
        values (v_org, 'Parceiros', 'parceiros',
                'Quem quer ser parceiro (originador) da B2W. Suporte a parceiro já cadastrado fica como não comercial.',
                (select coalesce(max(position), 0) + 1000 from crm_pipelines where organization_id = v_org), false,
                jsonb_build_object(
                    'lost_reasons', jsonb_build_array('Não quis ser parceiro', 'Sem resposta'),
                    'fields', jsonb_build_array(
                        jsonb_build_object('key', 'cidade', 'type', 'text', 'label', 'Cidade'),
                        jsonb_build_object('key', 'uf', 'type', 'text', 'label', 'UF'),
                        jsonb_build_object('key', 'perfil', 'type', 'text', 'label', 'O que faz hoje'),
                        jsonb_build_object('key', 'origem', 'type', 'select', 'label', 'Origem', 'options', jsonb_build_array(
                            jsonb_build_object('label', 'Instagram', 'value', 'instagram'),
                            jsonb_build_object('label', 'Google', 'value', 'google'),
                            jsonb_build_object('label', 'Facebook', 'value', 'facebook'),
                            jsonb_build_object('label', 'Indicação', 'value', 'indicacao'),
                            jsonb_build_object('label', 'Outro', 'value', 'outro'))),
                        jsonb_build_object('key', 'indicado_por', 'type', 'text', 'label', 'Indicado por'))))
        returning id into v_pipe;

        insert into crm_stages (organization_id, pipeline_id, name, slug, description, position, is_won, is_lost, win_probability, agent_stage_hint)
        select v_org, v_pipe, e.nome, e.slug, e.descricao, e.ord * 1000, e.ganho, e.perda, e.prob, e.dica
          from (values
            (1, 'Novo contato',          'novo-contato',     false, false,   5, 'new',        'Chegou interessado no programa de parceiros.'),
            (2, 'Conhecendo o programa', 'qualificando',     false, false,  20, 'qualifying', 'A Paula está explicando o programa e entendendo o perfil.'),
            (3, 'Link enviado',          'contrato-enviado', false, false,  60, 'qualified',  'Recebeu o link de cadastro de parceiro.'),
            (4, 'Cadastrado',            'fechou',           true,  false, 100, null,         'Virou parceiro: o cadastro apareceu no CRM (movido pela ponte).'),
            (5, 'Não fechou',            'nao-fechou',       false, true,    0, 'lost',       'Não quis ser parceiro ou parou de responder.')
          ) e(ord, nome, slug, ganho, perda, prob, dica, descricao);
    end if;

    select id into v_novo    from crm_stages where pipeline_id = v_pipe and slug = 'novo-contato';
    select id into v_conh    from crm_stages where pipeline_id = v_pipe and slug = 'qualificando';
    select id into v_link    from crm_stages where pipeline_id = v_pipe and slug = 'contrato-enviado';
    select id into v_perdido from crm_stages where pipeline_id = v_pipe and slug = 'nao-fechou';

    -- Categoria da ponte (sem espelho em leads do CRM B2W)
    insert into ponte_deskcomm.categorias (slug, nome, tag_b2w, pipeline_id, entrada, ativa, apelido, atendente,
                                           nome_completo, area, feminino, espelha_lead)
    values ('parceiros', 'Parceiros', '#Parceiro Power', v_pipe, false, true, 'paula', 'Paula', 'Paula', 'Parceiros', true, false)
    on conflict (slug) do update set pipeline_id = excluded.pipeline_id, espelha_lead = false, ativa = true;

    -- Registro da FAQ para a Edge Function deskcomm-base (ela grava o id da fonte aqui).
    insert into ponte_deskcomm.fontes_base (chave) values ('parceiros_faq') on conflict (chave) do nothing;

    -- -------------------------------------------------------------------
    -- Retomadas (segmentos paula:inicio e paula:contrato, de etiqueta_fu)
    -- -------------------------------------------------------------------
    for v_ok in select unnest(array[true, false]) loop
        declare
            v_nome   text := case when v_ok then 'Retomada · Paula · Início' else 'Retomada · Paula · Link' end;
            v_seg    text := case when v_ok then 'paula:inicio' else 'paula:contrato' end;
            v_obj    text := case when v_ok
                then 'Objetivo: retomar a conversa sobre o programa de parceiros, lembrando em uma frase que o parceiro ganha comissão indicando contas de energia, e perguntar se ficou alguma dúvida.'
                else 'Objetivo: perguntar se ficou alguma dúvida no cadastro de parceiro pelo app e se precisa de ajuda em algum passo.' end;
            v_obj2   text := case when v_ok
                then 'É a última tentativa: diga numa frase que a porta fica aberta para quando quiser ser parceiro e despeça-se com gentileza.'
                else 'É a última tentativa: mande de novo os links do app (Android e iPhone, cada um sozinho num parágrafo) para o cadastro de parceiro e despeça-se com gentileza.' end;
            v_check  jsonb := case when v_ok
                then jsonb_build_object('combinator', 'or', 'checks', jsonb_build_array(
                         jsonb_build_object('op', 'eq', 'field', 'lead_stage', 'value', v_novo),
                         jsonb_build_object('op', 'eq', 'field', 'lead_stage', 'value', v_conh)))
                else jsonb_build_object('combinator', 'or', 'checks', jsonb_build_array(
                         jsonb_build_object('op', 'eq', 'field', 'lead_stage', 'value', v_link))) end;
            v_ptr    uuid;
            v_ver    uuid;
            v_graph  jsonb;
        begin
            v_graph := jsonb_build_object(
                'nodes', jsonb_build_array(
                    jsonb_build_object('id', 'inicio', 'type', 'trigger', 'label', 'Em silêncio há 1 dia', 'config', '{}'::jsonb, 'position', jsonb_build_object('x', 0, 'y', 0)),
                    jsonb_build_object('id', 'etapa_1', 'type', 'condition', 'label', 'Ainda na etapa?', 'config', v_check, 'position', jsonb_build_object('x', 0, 'y', 120)),
                    jsonb_build_object('id', 'tentativa_1', 'type', 'action', 'label', 'Lembrete 1 de 2',
                        'config', jsonb_build_object('mode', 'ai_message', 'prompt_hint',
                            'Retomada automática, tentativa 1 de 2: a pessoa parou de responder. ' || v_obj || ' ' || v_hint_fu || ' Termine com uma pergunta simples que convide a responder.'),
                        'position', jsonb_build_object('x', 0, 'y', 240)),
                    jsonb_build_object('id', 'espera_1', 'type', 'wait', 'label', 'Espera 2 dias', 'config', jsonb_build_object('mode', 'fixed', 'duration_ms', 172800000), 'position', jsonb_build_object('x', 0, 'y', 360)),
                    jsonb_build_object('id', 'etapa_2', 'type', 'condition', 'label', 'Ainda na etapa?', 'config', v_check, 'position', jsonb_build_object('x', 0, 'y', 480)),
                    jsonb_build_object('id', 'tentativa_2', 'type', 'action', 'label', 'Lembrete 2 de 2 (último)',
                        'config', jsonb_build_object('mode', 'ai_message', 'prompt_hint',
                            'Retomada automática, tentativa 2 de 2: a pessoa parou de responder. ' || v_hint_fu || ' ' || v_obj2),
                        'position', jsonb_build_object('x', 0, 'y', 600)),
                    jsonb_build_object('id', 'espera_2', 'type', 'wait', 'label', 'Espera final (24h)', 'config', jsonb_build_object('mode', 'fixed', 'duration_ms', 86400000), 'position', jsonb_build_object('x', 0, 'y', 720)),
                    jsonb_build_object('id', 'etapa_final', 'type', 'condition', 'label', 'Ainda na etapa?', 'config', v_check, 'position', jsonb_build_object('x', 0, 'y', 840)),
                    jsonb_build_object('id', 'marca_esgotada', 'type', 'edit_lead_tag', 'label', 'Marca retomada esgotada', 'config', jsonb_build_object('tags', jsonb_build_array('retomada_esgotada')), 'position', jsonb_build_object('x', 0, 'y', 960)),
                    jsonb_build_object('id', 'nao_fechou', 'type', 'move_lead', 'label', 'Move para Não fechou', 'config', jsonb_build_object('stage_id', v_perdido), 'position', jsonb_build_object('x', 0, 'y', 1080)),
                    jsonb_build_object('id', 'fim', 'type', 'end', 'label', 'Esgotou', 'config', jsonb_build_object('outcome', 'exhausted'), 'position', jsonb_build_object('x', 0, 'y', 1200)),
                    jsonb_build_object('id', 'fim_etapa', 'type', 'end', 'label', 'Mudou de etapa', 'config', jsonb_build_object('note', 'card mudou de etapa', 'outcome', 'custom'), 'position', jsonb_build_object('x', 0, 'y', 1320))),
                'edges', jsonb_build_array(
                    jsonb_build_object('id', 'e1', 'source', 'inicio', 'target', 'etapa_1', 'priority', 0, 'condition', jsonb_build_object('type', 'always')),
                    jsonb_build_object('id', 'e2', 'source', 'etapa_1', 'target', 'tentativa_1', 'priority', 0, 'condition', jsonb_build_object('type', 'cond_result', 'value', true)),
                    jsonb_build_object('id', 'e3', 'source', 'etapa_1', 'target', 'fim_etapa', 'priority', 0, 'condition', jsonb_build_object('type', 'cond_result', 'value', false)),
                    jsonb_build_object('id', 'e4', 'source', 'tentativa_1', 'target', 'espera_1', 'priority', 0, 'condition', jsonb_build_object('type', 'always')),
                    jsonb_build_object('id', 'e5', 'source', 'espera_1', 'target', 'etapa_2', 'priority', 0, 'condition', jsonb_build_object('type', 'always')),
                    jsonb_build_object('id', 'e6', 'source', 'etapa_2', 'target', 'tentativa_2', 'priority', 0, 'condition', jsonb_build_object('type', 'cond_result', 'value', true)),
                    jsonb_build_object('id', 'e7', 'source', 'etapa_2', 'target', 'fim_etapa', 'priority', 0, 'condition', jsonb_build_object('type', 'cond_result', 'value', false)),
                    jsonb_build_object('id', 'e8', 'source', 'tentativa_2', 'target', 'espera_2', 'priority', 0, 'condition', jsonb_build_object('type', 'always')),
                    jsonb_build_object('id', 'e9', 'source', 'espera_2', 'target', 'etapa_final', 'priority', 0, 'condition', jsonb_build_object('type', 'always')),
                    jsonb_build_object('id', 'e10', 'source', 'etapa_final', 'target', 'marca_esgotada', 'priority', 0, 'condition', jsonb_build_object('type', 'cond_result', 'value', true)),
                    jsonb_build_object('id', 'e11', 'source', 'etapa_final', 'target', 'fim_etapa', 'priority', 0, 'condition', jsonb_build_object('type', 'cond_result', 'value', false)),
                    jsonb_build_object('id', 'e12', 'source', 'marca_esgotada', 'target', 'nao_fechou', 'priority', 0, 'condition', jsonb_build_object('type', 'always')),
                    jsonb_build_object('id', 'e13', 'source', 'nao_fechou', 'target', 'fim', 'priority', 0, 'condition', jsonb_build_object('type', 'always'))));

            select id into v_ptr from followup_flow_pointers where organization_id = v_org and name = v_nome;
            if v_ptr is null then
                insert into followup_flow_pointers (organization_id, name, status, draft_graph, handoff_policy, trigger_config, surface, send_when_assigned)
                values (v_org, v_nome, 'active', v_graph, 'pause',
                        jsonb_build_object('kind', 'silence', 'cancel_on_reply', true, 'params', jsonb_build_object(
                            'segments', jsonb_build_array(v_seg), 'threshold_minutes', 1440, 'max_silence_minutes', 10080,
                            'exige_resposta_da_equipe', true, 'max_enrollments_por_contato', 3)),
                        'followup', false)
                returning id into v_ptr;
                insert into followup_flow_versions (organization_id, graph, created_by, pointer_id)
                values (v_org, v_graph, v_admin, v_ptr) returning id into v_ver;
                update followup_flow_pointers set active_version_id = v_ver where id = v_ptr;
            end if;
            if v_ok then v_fu_ini := v_ptr; else v_fu_link := v_ptr; end if;
        end;
    end loop;

    -- -------------------------------------------------------------------
    -- Agente
    -- -------------------------------------------------------------------
    select id into v_agente from ai_agents where organization_id = v_org and name = 'Paula · Parceiros' and archived_at is null;
    if v_agente is null then
        v_agente := gen_random_uuid();
        insert into ai_agents (id, organization_id, name, description, model, system_prompt, kind,
                               priority, is_active, is_default, created_by, config, guardrails, operation_mode, channel)
        select v_agente, v_org, 'Paula · Parceiros',
               'Suporte a parceiros (originadores) e recrutamento de novos parceiros.',
               a.model, v_roteiro, 'mcp_agent', 0, true, false, v_admin, a.config, a.guardrails, a.operation_mode, a.channel
          from ai_agents a where a.id = v_helena;
    end if;

    -- -------------------------------------------------------------------
    -- Roteador: membro "Parceiros" (antes de publicar: a versao do molde nao tem
    -- numero proprio e fn_publish_ai_agent_version acha o numero pelo roteador)
    -- -------------------------------------------------------------------
    select fallback_agent_id, id into v_bel, v_router from ai_routers
     where organization_id = v_org and channel_session_id = (select channel_session_id from ai_agent_versions where id = v_mold);
    if v_router is null then raise exception 'roteador do numero nao encontrado'; end if;

    if not exists (select 1 from ai_router_members where router_id = v_router and agent_id = v_agente) then
        -- O membro "Suporte ao cliente" (Bel) fica por ultimo.
        update ai_router_members set position = position + 1, updated_at = now()
         where router_id = v_router and position >= 8;
        insert into ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description, examples, position, pipeline_id, stage_id)
        values (v_org, v_router, v_agente, v_intencao, v_int_desc,
                array['quero ser parceiro da B2W', 'como faço para indicar e ganhar comissão?', 'sou parceiro power e quero saber minha comissão',
                      'como convido alguém para minha equipe?', 'quando vence minha licença de parceiro?', 'não consigo cadastrar o cliente no app',
                      'quero revender energia por assinatura', 'qual meu link de indicação?'],
                8, v_pipe, v_novo);
    else
        update ai_router_members set intent_description = v_int_desc, pipeline_id = v_pipe, stage_id = v_novo, updated_at = now()
         where router_id = v_router and agent_id = v_agente
           and (intent_description is distinct from v_int_desc or pipeline_id is distinct from v_pipe or stage_id is distinct from v_novo);
    end if;

    -- Fontes: "Conversas anteriores" (comum) + FAQ Parceiros quando ja existir.
    select array_agg(distinct s) into v_fontes from (
        select unnest(coalesce(knowledge_source_ids, '{}')) s from ai_agent_versions where id = v_mold
         intersect
        select unnest(coalesce(knowledge_source_ids, '{}')) from ai_agent_versions
         where id = (select published_version_id from ai_agents where organization_id = v_org and name like 'Bel%' and archived_at is null)
        union
        select knowledge_source_id from ponte_deskcomm.fontes_base where chave = 'parceiros_faq' and knowledge_source_id is not null
    ) x;

    select array_agg(distinct t order by t) into v_tools from (
        select unnest(v.tool_ids) t from ai_agent_versions v where v.id = v_mold
        except select 'mcp_externo:leitura:b2w_concessionaria'
        union select unnest(array['crm_search_knowledge', 'crm_get_lead', 'crm_update_lead', 'crm_move_lead_stage',
                                  'crm_request_human_handoff', 'crm_propose_contact_field',
                                  'mcp_externo:leitura:b2w_parceiro', 'mcp_externo:leitura:b2w_programa_parceiros',
                                  'mcp_externo:leitura:b2w_identificar_contato'])
    ) x;

    select followup into v_followup from ai_agent_versions where id = v_mold;
    v_followup := coalesce(v_followup, '{}'::jsonb)
               || jsonb_build_object('enabled', true, 'flow_pointer_ids', jsonb_build_array(v_fu_ini, v_fu_link));

    select published_version_id into v_atual from ai_agents where id = v_agente;
    select v.system_prompt = v_roteiro
           and v.tool_ids @> v_tools and v_tools @> v.tool_ids
           and coalesce(v.knowledge_source_ids, '{}') @> coalesce(v_fontes, '{}')
           and coalesce(v_fontes, '{}') @> coalesce(v.knowledge_source_ids, '{}')
           and v.followup = v_followup
           and v.pipeline_ids = array[v_pipe]
      into v_ok
      from ai_agent_versions v where v.id = v_atual;

    if coalesce(v_ok, false) then
        raise notice 'Paula ja publicada com este roteiro, ferramentas, fontes e retomadas';
    else
        v_versao := gen_random_uuid();
        insert into ai_agent_versions (
            id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id,
            tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents,
            history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, status,
            created_by, followup, multimodal_input, video_frames_enabled, split_messages, split_max_chars,
            cases_enabled, operator_enabled, operator_model, operator_tool_ids, pipeline_ids,
            knowledge_source_ids, proposal_ai_draft_enabled, handoff_legal_enabled, inbound_debounce_ms)
        select v_versao, v_org, v_agente,
               coalesce((select max(version_number) from ai_agent_versions where agent_id = v_agente), 0) + 1,
               v_roteiro, v.provider, v.model, v.credential_id,
               v_tools, v.trigger_config, v.channel_session_id, v.max_steps, v.token_budget, v.cost_budget_cents,
               v.history_message_window, v.history_token_window, v.handoff_keywords, true, 'draft',
               v_admin, v_followup, v.multimodal_input, v.video_frames_enabled, v.split_messages, v.split_max_chars,
               v.cases_enabled, v.operator_enabled, v.operator_model, v.operator_tool_ids, array[v_pipe],
               coalesce(v_fontes, '{}'), v.proposal_ai_draft_enabled, v.handoff_legal_enabled, v.inbound_debounce_ms
          from ai_agent_versions v where v.id = v_mold;

        update ai_agents set system_prompt = v_roteiro, updated_at = now() where id = v_agente;
        perform * from fn_publish_ai_agent_version(v_org, v_agente, v_versao);

        insert into event_log (organization_id, event_type, entity_kind, payload)
        values (v_org, 'ai_agent.published', 'ai_agent',
                jsonb_build_object('agent_id', v_agente, 'version_id', v_versao, 'previous_version_id', v_atual,
                                   'origem', 'base_paula'));
    end if;

    -- -------------------------------------------------------------------
    -- Bel: parceiro vai para a Paula
    -- -------------------------------------------------------------------
    select published_version_id into v_bel_ver from ai_agents where id = v_bel;
    select system_prompt into v_bel_prompt from ai_agent_versions where id = v_bel_ver;
    if position('## Parceiros (Paula)' in v_bel_prompt) = 0 then
        v_versao := gen_random_uuid();
        insert into ai_agent_versions (
            id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id,
            tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents,
            history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, status,
            created_by, followup, multimodal_input, video_frames_enabled, split_messages, split_max_chars,
            cases_enabled, operator_enabled, operator_model, operator_tool_ids, pipeline_ids,
            knowledge_source_ids, proposal_ai_draft_enabled, handoff_legal_enabled, inbound_debounce_ms)
        select v_versao, v.organization_id, v.agent_id,
               (select max(version_number) + 1 from ai_agent_versions where agent_id = v_bel),
               v_bel_prompt || E'\n' || v_regra_bel, v.provider, v.model, v.credential_id,
               v.tool_ids, v.trigger_config, v.channel_session_id, v.max_steps, v.token_budget, v.cost_budget_cents,
               v.history_message_window, v.history_token_window, v.handoff_keywords, v.handoff_tool_enabled, 'draft',
               v_admin, v.followup, v.multimodal_input, v.video_frames_enabled, v.split_messages, v.split_max_chars,
               v.cases_enabled, v.operator_enabled, v.operator_model, v.operator_tool_ids, v.pipeline_ids,
               v.knowledge_source_ids, v.proposal_ai_draft_enabled, v.handoff_legal_enabled, v.inbound_debounce_ms
          from ai_agent_versions v where v.id = v_bel_ver;
        perform * from fn_publish_ai_agent_version(v_org, v_bel, v_versao);
        insert into event_log (organization_id, event_type, entity_kind, payload)
        values (v_org, 'ai_agent.published', 'ai_agent',
                jsonb_build_object('agent_id', v_bel, 'version_id', v_versao, 'previous_version_id', v_bel_ver,
                                   'origem', 'base_paula'));
    end if;
end
$paula$;

-- Conferencia
select a.name, v.version_number, array_length(v.tool_ids, 1) ferramentas, array_length(v.knowledge_source_ids, 1) fontes,
       v.followup -> 'flow_pointer_ids' retomadas,
       (select m.intent_name || ' #' || m.position from ai_router_members m where m.agent_id = a.id) roteador
  from ai_agents a join ai_agent_versions v on v.id = a.published_version_id
 where a.name in ('Paula · Parceiros', 'Bel · Recepção');
