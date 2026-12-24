-- Liga os lembretes de fatura: textos novos e envio diário às 9h30,
-- a partir de 28/12/2026.
-- Véspera e 1 dia são avisos (Evolution). 7, 15 e 30 dias são conversa: saem
-- pela Clara (Deskcomm), que segue com quem responder.
-- Aplicar só depois da 20261224e e com os textos aprovados.

-- véspera
update public.notification_triggers set message_body = $t$Oi, {{Nome do Assinante}}! Sua fatura da B2W Energia vence em {{Vencimento da Fatura}}. ⏰

Valor: R$ {{Valor da Fatura}}
Boleto e Pix: {{Link do Boleto}}

Pagando até o vencimento, você garante o seu desconto. Suas faturas também ficam no app: https://apps.b2wenergia.com.br

Se já pagou, desconsidere esta mensagem. 💚$t$
 where id = '8783c52b-df6f-4617-b1b3-9ccedc440e5d';

-- 1 dia
update public.notification_triggers set message_body = $t$Oi, {{Nome do Assinante}}! Ainda não identificamos o pagamento da sua fatura da B2W Energia, que venceu em {{Vencimento da Fatura}}. ⏰

Valor: R$ {{Valor da Fatura}}
Boleto e Pix: {{Link do Boleto}}

Se já pagou, desconsidere: o boleto pode levar até 2 dias úteis para ser confirmado. Dúvidas: WhatsApp (31) 99536-7744.$t$
 where id = 'e90d9ec4-2a86-4dd9-bdad-b8eeaca4deed';

-- 7 dias (Clara)
update public.notification_triggers set enviar_por = 'deskcomm', message_body = $t$Oi, {{Primeiro Nome}}! Aqui é a Clara, do atendimento ao assinante da B2W Energia 😊
---
Passei para falar da sua fatura de {{Mês por Extenso}} ({{Imóvel}}), de R$ {{Valor da Fatura}}. Ela venceu em {{Dia do Vencimento}} e ainda não apareceu como paga por aqui.
---
Se ficou para depois na correria, o boleto com o Pix está aqui:

{{Link do Boleto}}
---
Ou aconteceu alguma coisa com o pagamento? Se você já pagou, me conta o dia e se foi por Pix ou boleto, que eu confiro.$t$
 where id = 'e094d029-cae6-4eb5-8e56-3dc6df191c60';

-- 15 dias (Clara)
update public.notification_triggers set enviar_por = 'deskcomm', message_body = $t$Oi, {{Primeiro Nome}}! É a Clara, do atendimento ao assinante da B2W Energia.
---
Sua fatura de {{Mês por Extenso}} ({{Imóvel}}), que venceu em {{Dia do Vencimento}}, continua em aberto. Queria entender o que houve para ver como posso ajudar.
---
Se quiser resolver agora, são R$ {{Valor da Fatura}} neste link:

{{Link do Boleto}}
---
Foi algum imprevisto, ou ficou alguma dúvida sobre o valor? Pode me contar. Se precisar de outra condição para pagar, eu levo o seu pedido para a equipe avaliar.$t$
 where id = '84d5bfa9-364f-467e-8c57-ae794c721d1a';

-- 30 dias (Clara)
update public.notification_triggers set enviar_por = 'deskcomm', message_body = $t$Oi, {{Primeiro Nome}}. É a Clara, do atendimento ao assinante da B2W Energia.
---
Sua fatura de {{Mês por Extenso}} ({{Imóvel}}), de R$ {{Valor da Fatura}}, completou um mês em aberto, e eu quis falar com você antes de qualquer outra medida.
---
Sem a regularização, sua participação na energia por assinatura pode ser suspensa, como previsto no contrato, e o desconto para junto. Prefiro que a gente resolva antes disso.
---
O link para pagar é este:

{{Link do Boleto}}
---
O que está dificultando o pagamento? Me conta, que eu levo para a equipe buscar uma saída com você.$t$
 where id = '18f4678d-c180-4647-8283-573cc194e7cd';

select cron.schedule('lembretes-fatura', '30 12 * * *', $$
    select public.fn_enviar_lembretes_fatura(p_aplicar => true)
     where (now() at time zone 'America/Sao_Paulo')::date >= date '2026-12-28'
$$);
