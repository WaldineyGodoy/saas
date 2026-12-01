-- O robô saj-monitor grava pela chave anon + MONITOR_TOKEN (conferido dentro da função).
-- O EXECUTE do anon caiu por fora das migrações por volta de 07/11/2026 e o robô
-- ficou sem gravar até 01/12/2026. Aplicada em produção em 01/12/2026 com
-- autorização do dono.
grant execute on function public.fn_monitor_registrar(text, text, jsonb) to anon, authenticated;
