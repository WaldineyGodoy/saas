import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { requireInternoOuServidor } from "../_shared/auth.ts"
import { corsHeaders } from "../_shared/cors.ts"
import { carregarEstrategias } from "../_shared/carregarEstrategias.js"
import { decidirAcao, textoDaAcao } from "../_shared/roboUcSaldo.js"

/**
 * Robô da UC saldo: mantém, em cada usina ativa, a UC saldo e a ordem da fila que
 * evitam overbook, e gera a lista de rateio dias antes do prazo de envio.
 * A regra é a da tela (_shared/estrategiaSaldo.js e roboUcSaldo.js).
 *
 * Não envia nada à distribuidora: isso continua com a equipe, com login no portal.
 *
 * Corpo: { aplicar?: boolean }. Sem aplicar, só diz o que faria, e não grava.
 * Só o cron (token do Vault) aplica; a equipe pode simular. As RPCs que gravam
 * conferem de novo a chave liga/desliga e o estado da usina.
 */
const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
})

/** Meia-noite de hoje em Brasília; a função roda em UTC. */
function hojeEmBrasilia() {
    const [ano, mes, dia] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).split('-').map(Number)
    return new Date(ano, mes - 1, dia)
}

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

    const token = req.headers.get('x-robo-uc-saldo-token')
    if (token) {
        const { data, error } = await supabase.rpc('fn_validar_token_robo_uc_saldo', { p_token: token })
        if (error || data !== true) return resposta({ success: false, error: 'Token inválido.' }, 401)
    } else {
        const auth = await requireInternoOuServidor(req, supabase)
        if (!auth.ok) return resposta({ success: false, error: auth.error }, auth.status)
    }
    const { aplicar } = await req.json().catch(() => ({}))
    if (aplicar === true && !token) return resposta({ success: false, error: 'Só a rotina diária aplica.' }, 403)

    const rpc = async (nome: string, args: Record<string, unknown>) => {
        const { data, error } = await supabase.rpc(nome, args)
        if (error) throw new Error(error.message)
        return data
    }
    const iniciado_em = new Date().toISOString()
    const registrar = async (linha: Record<string, unknown>) => {
        if (aplicar !== true) return
        const { error } = await supabase.from('robo_execucoes')
            .insert({ robo: 'uc-saldo', aplicou: true, iniciado_em, concluido_em: new Date().toISOString(), ...linha })
        if (error) console.error('robo_execucoes:', error.message)
    }

    try {
        const { data: cfg, error } = await supabase.from('robo_uc_saldo_config').select('ativo, antecedencia_dias').single()
        if (error) throw new Error(error.message)
        if (aplicar === true && !cfg.ativo) return resposta({ success: true, aplicado: false, motivo: 'desligado' })

        const hoje = hojeEmBrasilia()
        const usinas = []
        for (const { usina, e } of await carregarEstrategias(supabase, hoje, { usarAnteriores: true })) {
            const d = decidirAcao(e, { hoje, antecedencia: cfg.antecedencia_dias })
            const linha: Record<string, unknown> = { usina: usina.name, usina_id: usina.id, ...d, texto: textoDaAcao(d, e) }
            if (aplicar === true && (d.acao === 'agir' || d.acao === 'sincronizar')) {
                // Uma usina com erro não impede as outras.
                try {
                    linha.resultado = d.acao === 'agir'
                        ? await rpc('fn_robo_uc_saldo_aplicar', {
                            p_usina_id: usina.id, p_uc_saldo: e.ucSaldo.id, p_anteriores: e.anteriores.map((u: any) => u.id),
                        })
                        : await rpc('fn_robo_uc_saldo_sincronizar', { p_usina_id: usina.id })
                } catch (err) {
                    linha.erro = (err as Error).message
                }
            }
            usinas.push(linha)
        }
        const falhas = usinas.filter((u) => u.erro)
        await registrar({
            processados: usinas.length,
            sucesso: usinas.filter((u) => 'resultado' in u).length,
            falha: falhas.length,
            bloqueados: usinas.filter((u) => u.urgente).length,
            erro: falhas.map((u) => `${u.usina}: ${u.erro}`).join(' | ') || null,
            detalhe: { usinas },
        })
        return resposta({ success: true, aplicado: aplicar === true, ligado: cfg.ativo, usinas })
    } catch (err) {
        const erro = (err as Error).message
        await registrar({ falha: 1, erro })
        return resposta({ success: false, error: erro }, 500)
    }
})
