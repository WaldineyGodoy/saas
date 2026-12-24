/**
 * Enviador — entrega autônoma da fatura ao assinante.
 *
 * Terceiro robô da casa, irmão do faturista (scraper.js) e do recuperador
 * (recuperar.js). Ele não emite cobrança nenhuma: pega o que já tem boleto e
 * ainda não chegou ao cliente, monta o PDF completo e manda.
 *
 * Por que existe: até 01/09/2026 o boleto só chegava ao assinante se alguém
 * clicasse em "Gerar Faturamento" na tela — emissão e envio eram o mesmo
 * clique. Quem emitisse por outro caminho deixava o cliente sem aviso até a
 * fatura vencer, e aí ele descobria pelos três gatilhos de cobrança de uma vez.
 *
 * O que o robô faz, por fatura:
 *   1. lê a decomposição gravada  (fn_demonstrativo_fatura — mesma fonte do boleto)
 *   2. renderiza o demonstrativo em PDF  (Chromium, página A4 de verdade)
 *   3. gruda boleto e conta(s) de energia  (Edge Function merge-pdf)
 *   4. manda por WhatsApp e e-mail
 *   5. marca a fatura como entregue
 *
 * Segurança, porque aqui a saída é para cliente real:
 *   - SIMULA por padrão. Só envia com --aplicar.
 *   - Teto por execução (LIMITE_PADRAO), para um engano não virar disparo em massa.
 *   - Nunca envia duas vezes: `fatura_enviada_em` é o cadeado, e a tentativa é
 *     contada ANTES do disparo — processo que morre no meio volta para a fila
 *     com uma tentativa a menos, nunca com o contador intacto.
 *   - Não envia demonstrativo que não fecha com o boleto (a fila já barra).
 *   - Ambiente sandbox redireciona tudo para o telefone/e-mail de teste.
 *
 * Uso:
 *   node enviador.js                 # simula, mostra o que sairia
 *   node enviador.js --aplicar       # envia de verdade
 *   node enviador.js --fatura <uuid> # uma só
 *   node enviador.js --limite 5
 *   node enviador.js --so-whatsapp --fatura <uuid>[,<uuid>] --aplicar
 *       reenvia SÓ pelo WhatsApp faturas já entregues por e-mail cujo WhatsApp
 *       falhou. Exige a lista explícita: sem ela, uma queda do WhatsApp viraria
 *       um reenvio em massa de tudo que falhou no passado.
 */

const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();
const { montarHtml, textoWhatsapp, emailSemBoleto, moeda, dataBR } = require('./demonstrativo');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

const LIMITE_PADRAO = 30;

// ---------------------------------------------------------------- argumentos
const argv = process.argv.slice(2);
const APLICAR = argv.includes('--aplicar');
const opcao = (nome) => {
    const i = argv.indexOf(nome);
    return i >= 0 ? argv[i + 1] : null;
};
const FATURA_ALVO = opcao('--fatura');
const FATURAS_ALVO = FATURA_ALVO ? FATURA_ALVO.split(',').map((s) => s.trim()).filter(Boolean) : [];
const SO_WHATSAPP = argv.includes('--so-whatsapp');
const LIMITE = Number(opcao('--limite')) || LIMITE_PADRAO;

// --------------------------------------------------------------- ferramentas
async function chamarFuncao(nome, corpo) {
    const resp = await fetch(`${process.env.SUPABASE_URL}/functions/v1/${nome}`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.SUPABASE_KEY}`,
            apikey: process.env.SUPABASE_KEY,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(corpo),
    });

    // merge-pdf devolve o PDF cru; as demais devolvem JSON.
    const tipo = resp.headers.get('content-type') || '';
    if (tipo.includes('application/pdf')) {
        if (!resp.ok) throw new Error(`${nome}: HTTP ${resp.status}`);
        return Buffer.from(await resp.arrayBuffer());
    }

    const texto = await resp.text();
    let dados = {};
    try { dados = JSON.parse(texto); } catch (_) { dados = { raw: texto }; }
    if (!resp.ok || dados.error) {
        throw new Error(`${nome}: ${dados.error || dados.raw || `HTTP ${resp.status}`}`);
    }
    return dados;
}

/** Caminho no Storage vira URL assinada; link externo passa direto. */
async function urlAssinada(caminho, bucket = 'energy-bills') {
    if (!caminho) return null;
    let alvo = caminho;
    if (caminho.startsWith('http')) {
        const m = caminho.match(/\/object\/(?:public|authenticated)\/([^/]+)\/(.+)$/);
        if (!m) return caminho;
        bucket = m[1];
        alvo = decodeURIComponent(m[2]);
    }
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(alvo, 3600);
    if (error) {
        console.warn(`   [aviso] conta de energia sem URL assinada (${error.message})`);
        return null;
    }
    return data?.signedUrl || null;
}

// -------------------------------------------------------------------- envio
async function enviarUm(item, navegador, contexto) {
    const { branding, config } = contexto;
    const rotulo = `${item.subscriber_name} · ${item.referencia} · ${moeda(item.valor)}`;

    if (item.impedimento) {
        console.log(`   [pulado] ${rotulo} — ${item.impedimento}`);
        return { estado: 'pulado' };
    }

    // Pix Automático: quem vai ser debitado não recebe boleto. Enquanto o
    // vencimento não entra na janela da Asaas, o débito ainda não existe; a
    // fatura espera, para não prometer o que pode não acontecer.
    const { modo } = item;
    if (modo === 'aguardar') {
        console.log(`   [aguardando débito automático] ${rotulo}`);
        return { estado: 'aguardando' };
    }

    // 1. decomposição gravada de cada UC
    const demonstrativos = [];
    for (const invoiceId of item.invoice_ids) {
        const { data, error } = await supabase.rpc('fn_demonstrativo_fatura', { p_invoice_id: invoiceId });
        if (error) throw new Error(`demonstrativo ${invoiceId}: ${error.message}`);
        if (!data) throw new Error(`demonstrativo ${invoiceId}: fatura nao encontrada`);
        demonstrativos.push(data);
    }

    const somaBlocos = demonstrativos.reduce((s, d) => s + Number(d.total || 0), 0);
    if (Math.abs(somaBlocos - Number(item.valor)) > 0.05) {
        throw new Error(
            `demonstrativo ${moeda(somaBlocos)} nao fecha com o boleto ${moeda(item.valor)}`
        );
    }

    if (!APLICAR) {
        const canais = [item.subscriber_phone && 'whatsapp', !SO_WHATSAPP && item.subscriber_email && 'e-mail']
            .filter(Boolean).join(' + ');
        console.log(`   [simulado] ${rotulo} -> ${canais || 'NENHUM CANAL'}${modo ? ` (${modo})` : ''}`);
        demonstrativos.forEach((d) =>
            console.log(`        UC ${d.numero_uc}: ${moeda(d.total)} (economia ${moeda(d.desconto)})`));
        return { estado: 'simulado' };
    }

    // A tentativa é contada antes do disparo. Se o processo morrer entre o
    // envio e a marcação, o cliente recebe uma vez e a fatura não volta para
    // a fila cinco vezes.
    await supabase.rpc('fn_registrar_tentativa_envio', { p_tipo: item.tipo, p_id: item.id });

    // 2. demonstrativo -> PDF
    const pagina = await navegador.newPage();
    let demonstrativoBase64;
    try {
        await pagina.setContent(
            montarHtml({
                demonstrativos,
                assinante: item.subscriber_name,
                referencia: item.referencia,
                vencimento: item.vencimento,
                total: item.valor,
                branding,
                modo,
                link: item.boleto_url,
            }),
            { waitUntil: 'load' }
        );
        const pdf = await pagina.pdf({ format: 'A4', printBackground: true });
        demonstrativoBase64 = pdf.toString('base64');
    } finally {
        await pagina.close();
    }

    // 3. gruda boleto e conta(s) de energia
    const contas = [];
    for (const d of demonstrativos) {
        const url = await urlAssinada(d.concessionaria_pdf_url);
        if (url) contas.push(url);
    }

    const nomeArquivo = `Fatura_${String(item.subscriber_name).normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '_')}_${item.referencia.replace('/', '_')}.pdf`;

    const pdfCompleto = await chamarFuncao('merge-pdf', {
        summaryBase64: demonstrativoBase64,
        asaasUrl: item.boleto_url,
        semBoleto: !!modo,
        energyBillUrls: contas,
        fileName: nomeArquivo,
    });
    const anexoBase64 = pdfCompleto.toString('base64');

    // 4. canais. Em sandbox tudo é desviado para os contatos de teste — a mesma
    //    regra da tela, repetida aqui porque este robô não passa por ela.
    const sandbox = config.asaas?.environment === 'sandbox';
    const telefoneTeste = config.evolution?.variables?.test_phone;
    const emailTeste = config.resend?.variables?.test_email;

    const telefone = sandbox ? telefoneTeste : item.subscriber_phone;
    const email = sandbox ? emailTeste : item.subscriber_email;

    const resultados = { whatsapp: null, email: null };

    if (telefone) {
        try {
            await chamarFuncao('send-whatsapp', {
                phone: String(telefone).replace(/\D/g, ''),
                text: textoWhatsapp({
                    empresa: branding.company_name || 'B2W Energia',
                    assinante: item.subscriber_name,
                    vencimento: item.vencimento,
                    valor: item.valor,
                    consolidado: item.tipo === 'consolidada',
                    qtdUCs: demonstrativos.length,
                    modo,
                    link: item.boleto_url,
                }),
                mediaBase64: `data:application/pdf;base64,${anexoBase64}`,
                fileName: nomeArquivo,
            });
            resultados.whatsapp = 'enviado';
        } catch (e) {
            resultados.whatsapp = `falhou: ${e.message}`;
        }
    } else {
        resultados.whatsapp = 'sem telefone';
    }

    if (SO_WHATSAPP) {
        resultados.email = 'não reenviado (só WhatsApp)';
    } else if (email) {
        try {
            await chamarFuncao('send-email', {
                to: email,
                subject: 'Sua fatura B2W Energia chegou!',
                attachments: [{ filename: nomeArquivo, content: anexoBase64 }],
                ...(modo ? {
                    html: emailSemBoleto({
                        assinante: item.subscriber_name, vencimento: item.vencimento, valor: item.valor,
                        modo, link: item.boleto_url, logoUrl: branding.logo_url,
                    }),
                } : {
                    variables: {
                        nome: item.subscriber_name,
                        vencimento: dataBR(item.vencimento),
                        valor: moeda(item.valor),
                    },
                }),
            });
            resultados.email = 'enviado';
        } catch (e) {
            resultados.email = `falhou: ${e.message}`;
        }
    } else {
        resultados.email = 'sem e-mail';
    }

    const waOk = resultados.whatsapp === 'enviado';
    const emailOk = resultados.email === 'enviado';
    const algumSaiu = waOk || emailOk;

    // 5. marcação e histórico
    //
    // Os canais vão SEPARADOS. `fatura_enviada_em` continua significando "algum
    // canal saiu" — é dele que a fila do enviador depende — mas ele nunca
    // respondeu "o WhatsApp foi?", e essa pergunta apareceu três vezes numa
    // semana. Agora `enviado_whatsapp_em` e `enviado_email_em` respondem.
    // No reenvio só por WhatsApp a marcação é outra: fn_marcar_fatura_enviada
    // regrava envio_canais inteiro e apagaria o registro do e-mail que já saiu.
    if (SO_WHATSAPP) {
        await supabase.rpc('fn_marcar_whatsapp_reenvio', {
            p_tipo: item.tipo,
            p_id: item.id,
            p_invoice_ids: item.invoice_ids,
            p_ok: waOk,
            p_erro: waOk ? null : resultados.whatsapp,
        });
    } else {
        await supabase.rpc('fn_marcar_fatura_enviada', {
            p_tipo: item.tipo,
            p_id: item.id,
            p_invoice_ids: item.invoice_ids,
            p_erro: algumSaiu ? null : `WhatsApp ${resultados.whatsapp} | E-mail ${resultados.email}`,
            p_whatsapp_ok: waOk,
            p_whatsapp_erro: waOk ? null : resultados.whatsapp,
            p_email_ok: emailOk,
            p_email_erro: emailOk ? null : resultados.email,
        });
    }

    await supabase.from('crm_history').insert({
        entity_type: 'subscriber',
        entity_id: item.subscriber_id,
        content: `${SO_WHATSAPP ? 'Reenvio por WhatsApp' : 'Envio automático'} de fatura ${item.referencia}: WhatsApp [${resultados.whatsapp}] | E-mail [${resultados.email}]`,
        metadata: {
            origem: SO_WHATSAPP ? 'enviador-reenvio-whatsapp' : 'enviador',
            tipo: item.tipo,
            referencia: item.referencia,
            valor: Number(item.valor),
            invoice_ids: item.invoice_ids,
            sandbox,
            resultados,
        },
    });

    console.log(`   ${algumSaiu ? '[enviado]' : '[FALHOU]'} ${rotulo}`
        + ` — WhatsApp ${resultados.whatsapp} | E-mail ${resultados.email}`);

    return { estado: algumSaiu ? 'enviado' : 'falhou' };
}

// ---------------------------------------------------------------------- main
// ------------------------------------------------------------------ rastro
/**
 * Registro da execução, no mesmo formato do emissor.
 *
 * Em 04/09/2026 nem o emissor nem o enviador escreviam nada ao rodar, e quando
 * nada saiu foi impossível saber se tinham sido acionados. `envio_tentativas`
 * respondia só pela fatura; não respondia pelo robô.
 */
const origemDaExecucao = () =>
    process.env.GITHUB_ACTIONS === 'true' ? (process.env.GITHUB_EVENT_NAME || 'ci') : 'local';

async function abrirExecucao() {
    const { data, error } = await supabase
        .from('robo_execucoes')
        .insert({ robo: 'enviador', aplicou: APLICAR, detalhe: { origem: origemDaExecucao() } })
        .select('id')
        .single();
    if (error) {
        console.log(`[aviso] não consegui registrar a execução: ${error.message}`);
        return null;
    }
    return data.id;
}

/** Fecha pela RPC, para os dois carimbos virem do relógio do banco. */
async function fecharExecucao(id, campos = {}) {
    if (!id) return;
    const { error } = await supabase.rpc('fn_fechar_execucao_robo', {
        p_id: id,
        p_processados: campos.processados ?? 0,
        p_sucesso: campos.sucesso ?? 0,
        p_falha: campos.falha ?? 0,
        p_bloqueados: campos.bloqueados ?? 0,
        p_erro: campos.erro ?? null,
        p_detalhe: campos.detalhe ?? null,
    });
    if (error) console.log(`[aviso] não consegui fechar o registro: ${error.message}`);
}

async function run(execucaoId) {
    console.log(`\nEnviador de faturas — ${APLICAR ? 'ENVIO REAL' : 'SIMULAÇÃO (use --aplicar para enviar)'}`
        + (SO_WHATSAPP ? ' — REENVIO SÓ POR WHATSAPP' : ''));

    let itens;
    if (SO_WHATSAPP) {
        if (!FATURAS_ALVO.length) throw new Error('--so-whatsapp exige --fatura <uuid>[,<uuid>]');
        const { data, error } = await supabase.rpc('fn_itens_reenvio_whatsapp', { p_ids: FATURAS_ALVO });
        if (error) throw new Error(`reenvio: ${error.message}`);
        itens = (data || []).slice(0, LIMITE);
    } else {
        const { data: fila, error } = await supabase.rpc('fn_fila_envio_faturas', { p_limite: LIMITE });
        if (error) throw new Error(`fila: ${error.message}`);
        itens = fila || [];
        if (FATURAS_ALVO.length) {
            itens = itens.filter((i) => FATURAS_ALVO.includes(i.id)
                || (i.invoice_ids || []).some((id) => FATURAS_ALVO.includes(id)));
        }
    }

    if (itens.length === 0) {
        console.log('Nada na fila. Toda fatura com boleto já foi entregue.\n');
        await fecharExecucao(execucaoId, {
            detalhe: { origem: origemDaExecucao(), motivo: 'fila vazia' },
        });
        return;
    }

    // Se a consulta falhar, sai tudo como boleto: ele continua valendo até a
    // troca, e nenhuma fatura deixa de ser entregue por causa do débito.
    const { data: modos, error: erroModos } = await supabase.rpc('fn_pix_automatico_envio', {
        p_consolidadas: itens.filter((i) => i.tipo === 'consolidada').map((i) => i.id),
    });
    if (erroModos) console.warn(`[aviso] débito automático não consultado: ${erroModos.message}`);
    for (const m of modos || []) {
        const item = itens.find((i) => i.id === m.consolidated_invoice_id);
        // Fatura que já saiu por e-mail não tem o que esperar.
        if (item && !(SO_WHATSAPP && m.modo === 'aguardar')) item.modo = m.modo;
    }

    console.log(`${itens.length} fatura(s) na fila (teto de ${LIMITE} por execução).\n`);

    const [{ data: branding }, { data: configs }] = await Promise.all([
        supabase.from('branding_settings').select('company_name, logo_url').single(),
        supabase.from('integrations_config').select('service_name, environment, variables')
            .in('service_name', ['financial_api', 'evolution_api', 'resend_api']),
    ]);

    const contexto = {
        branding: branding || {},
        config: {
            asaas: (configs || []).find((c) => c.service_name === 'financial_api'),
            evolution: (configs || []).find((c) => c.service_name === 'evolution_api'),
            resend: (configs || []).find((c) => c.service_name === 'resend_api'),
        },
    };

    if (contexto.config.asaas?.environment === 'sandbox') {
        console.log('[sandbox] destinatários serão desviados para os contatos de teste.\n');
    }

    const navegador = await chromium.launch({ headless: true });
    const contagem = { enviado: 0, falhou: 0, pulado: 0, aguardando: 0, simulado: 0, erro: 0 };

    try {
        for (const item of itens) {
            try {
                const r = await enviarUm(item, navegador, contexto);
                contagem[r.estado] = (contagem[r.estado] || 0) + 1;
            } catch (e) {
                contagem.erro += 1;
                console.error(`   [erro] ${item.subscriber_name} · ${item.referencia}: ${e.message}`);
                if (APLICAR) {
                    await supabase.rpc('fn_marcar_fatura_enviada', {
                        p_tipo: item.tipo,
                        p_id: item.id,
                        p_invoice_ids: item.invoice_ids,
                        p_erro: e.message,
                    }).catch(() => {});
                }
            }
        }
    } finally {
        await navegador.close();
    }

    console.log(`\nResumo: ${Object.entries(contagem)
        .filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(', ') || 'nada a fazer'}\n`);

    await fecharExecucao(execucaoId, {
        processados: contagem.enviado + contagem.simulado + contagem.falhou + contagem.erro,
        sucesso: contagem.enviado + contagem.simulado,
        falha: contagem.falhou + contagem.erro,
        bloqueados: contagem.pulado + contagem.aguardando,
        detalhe: { origem: origemDaExecucao(), contagem },
    });

    if (contagem.falhou > 0 || contagem.erro > 0) process.exitCode = 1;
}

// Exposto para inspecao do demonstrativo sem disparar envio nenhum
// (scripts de conferencia renderizam o HTML e olham o PDF).
module.exports = { montarHtml, moeda, dataBR };

// So roda quando chamado direto. Sem esta guarda, um `require` deste arquivo
// para inspecionar o demonstrativo dispararia a fila inteira.
if (require.main === module) {
    // O registro abre ANTES de tudo que pode falhar, para que morte precoce
    // também deixe rastro.
    abrirExecucao().then((id) =>
        run(id).catch(async (e) => {
            console.error('Erro fatal no enviador:', e.message);
            await fecharExecucao(id, { erro: String(e.message).slice(0, 1000) });
            process.exit(1);
        })
    );
}
