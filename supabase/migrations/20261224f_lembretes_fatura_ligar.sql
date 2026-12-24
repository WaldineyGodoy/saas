-- Liga os lembretes de fatura: textos novos e envio diário às 9h30.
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

-- 7 dias
update public.notification_triggers set message_body = $t$Olá, {{Nome do Assinante}}. Sua fatura da B2W Energia, vencida em {{Vencimento da Fatura}}, continua em aberto. ⚠️

Valor: R$ {{Valor da Fatura}}
Boleto e Pix: {{Link do Boleto}}

Se houve algum problema com o pagamento, chame a gente no WhatsApp (31) 99536-7744. A fatura também está no app: https://apps.b2wenergia.com.br$t$
 where id = 'e094d029-cae6-4eb5-8e56-3dc6df191c60';

-- 15 dias
update public.notification_triggers set message_body = $t$Olá, {{Nome do Assinante}}. Sua fatura da B2W Energia, vencida em {{Vencimento da Fatura}}, está em aberto há mais de duas semanas. ⚠️

Valor: R$ {{Valor da Fatura}}
Unidade consumidora: {{Unidade Consumidora}}
Boleto e Pix: {{Link do Boleto}}

Se não conseguir pagar agora, chame a gente no WhatsApp (31) 99536-7744 para combinarmos uma solução.$t$
 where id = '84d5bfa9-364f-467e-8c57-ae794c721d1a';

-- 30 dias
update public.notification_triggers set message_body = $t${{Nome do Assinante}}, sua fatura da B2W Energia, vencida em {{Vencimento da Fatura}}, completou um mês em aberto. ⚠️

Valor: R$ {{Valor da Fatura}}
Unidade consumidora: {{Unidade Consumidora}}
Boleto e Pix: {{Link do Boleto}}

Sem a regularização, sua participação na energia por assinatura pode ser suspensa, como previsto no contrato. Para resolver, chame a gente no WhatsApp (31) 99536-7744.$t$
 where id = '18f4678d-c180-4647-8283-573cc194e7cd';

select cron.schedule('lembretes-fatura', '30 12 * * *', $$ select public.fn_enviar_lembretes_fatura(p_aplicar => true) $$);
