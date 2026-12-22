// Documenso (auto-hospedado em docs.b2wenergia.com.br): o provedor
// alternativo de assinatura eletrônica, ao lado da Autentique.
//
// Configuração em integrations_config:
//   documenso_api          endpoint_url = https://docs.b2wenergia.com.br/api/v2
//                          api_key      = token de API do time no Documenso
//                          secret_key   = segredo do webhook
//   assinatura_eletronica  variables.provedor_crm / provedor_adesao
//
// O documento é criado com distribuição NONE: o Documenso não manda e-mail
// pedindo assinatura. Quem entrega o link é o CRM (WhatsApp, e-mail próprio)
// ou o app, que abre a página de assinatura dentro dele.
//
// O id guardado em signatures.autentique_doc_id é 'documenso:<id>' (a coluna é
// UNIQUE e divide espaço com os ids da Autentique).

// deno-lint-ignore no-explicit-any
type Admin = any;

export type Provedor = 'autentique' | 'documenso';
export type Fluxo = 'crm' | 'adesao';

export type ConfigDocumenso = {
    api: string;          // https://docs.b2wenergia.com.br/api/v2
    origem: string;       // https://docs.b2wenergia.com.br
    apiKey: string;
    webhookSecret: string | null;
};

/** Posição no padrão da Autentique: x/y em % da página (centro da assinatura), z = página. */
export type Posicao = { x: number | string; y: number | string; z: number | string };

const PREFIXO = 'documenso:';
export const idGuardado = (id: number | string) => `${PREFIXO}${id}`;
export const ehDocumenso = (guardado: string | null | undefined) => String(guardado ?? '').startsWith(PREFIXO);
export const idDoDocumenso = (guardado: string) => Number(String(guardado).slice(PREFIXO.length));

/** Qual provedor um fluxo usa. Sem configuração (ou valor estranho): Autentique. */
export async function provedorDoFluxo(admin: Admin, fluxo: Fluxo): Promise<Provedor> {
    const { data } = await admin
        .from('integrations_config')
        .select('variables')
        .eq('service_name', 'assinatura_eletronica')
        .maybeSingle();
    const valor = data?.variables?.[fluxo === 'adesao' ? 'provedor_adesao' : 'provedor_crm'];
    return valor === 'documenso' ? 'documenso' : 'autentique';
}

export async function lerConfigDocumenso(admin: Admin): Promise<ConfigDocumenso> {
    const { data, error } = await admin
        .from('integrations_config')
        .select('endpoint_url, api_key, secret_key, is_active')
        .eq('service_name', 'documenso_api')
        .maybeSingle();
    if (error || !data) throw new Error('Configuração do Documenso não encontrada.');
    const api = String(data.endpoint_url || 'https://docs.b2wenergia.com.br/api/v2').replace(/\/+$/, '');
    if (!data.api_key) throw new Error('Documenso sem token de API: preencha em Configurações > Assinatura Eletrônica.');
    return {
        api,
        origem: new URL(api).origin,
        apiKey: String(data.api_key).replace(/^Bearer\s+/i, '').trim(),
        webhookSecret: data.secret_key || null,
    };
}

async function chamar(cfg: ConfigDocumenso, caminho: string, init: RequestInit = {}) {
    const resp = await fetch(`${cfg.api}${caminho}`, {
        ...init,
        headers: { Authorization: cfg.apiKey, ...(init.headers || {}) },
    });
    const texto = await resp.text();
    let corpo: any = null;
    try { corpo = texto ? JSON.parse(texto) : null; } catch { corpo = { message: texto.slice(0, 300) }; }
    if (!resp.ok) {
        const detalhe = corpo?.message || corpo?.error || `HTTP ${resp.status}`;
        throw new Error(`Documenso: ${detalhe}`);
    }
    return corpo;
}

/** Confere o token: lista 1 documento. Devolve quantos documentos o time tem. */
export async function testarDocumenso(cfg: ConfigDocumenso) {
    const r = await chamar(cfg, '/document?perPage=1&page=1');
    return { ok: true, total: Number(r?.count ?? r?.totalCount ?? r?.data?.length ?? 0) };
}

const LARGURA = 30; // % da página
const ALTURA = 6;
const limitar = (v: number, max: number) => Math.min(Math.max(v, 0), max);

/** Autentique marca o centro da assinatura; o Documenso, o canto superior esquerdo do campo. */
export function campoDaPosicao(p: Posicao) {
    const x = Number(p.x), y = Number(p.y), pagina = Math.max(1, Math.round(Number(p.z) || 1));
    return {
        type: 'SIGNATURE',
        pageNumber: pagina,
        pageX: limitar((Number.isFinite(x) ? x : 50) - LARGURA / 2, 100 - LARGURA),
        pageY: limitar((Number.isFinite(y) ? y : 80) - ALTURA / 2, 100 - ALTURA),
        width: LARGURA,
        height: ALTURA,
    };
}

/** E-mail é obrigatório no Documenso. Sem e-mail real, um endereço interno
 *  que não recebe nada (a distribuição é NONE e as cópias ficam desligadas). */
export const emailInterno = (chave: string) =>
    `assinatura+${String(chave).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'sem'}@b2wenergia.com.br`;

export type Signatario = {
    nome: string;
    email: string | null;      // null -> endereço interno (emailInterno)
    papel: 'SIGNER' | 'APPROVER';
    posicoes: Posicao[];       // só para SIGNER
};

export type NovoDocumento = {
    titulo: string;
    pdfBase64: string;
    signatarios: Signatario[];
    chaveEmail: string;        // base dos endereços internos
    externalId: string;        // id da linha em signatures
};

const emailValido = (v: string | null | undefined) => !!v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/**
 * Cria o documento, distribui sem e-mail e devolve o link de assinatura de
 * cada signatário (https://docs.../sign/<token>), na ordem recebida.
 */
export async function criarDocumentoDocumenso(cfg: ConfigDocumenso, d: NovoDocumento) {
    if (!d.signatarios.length) throw new Error('Documenso: documento sem signatário.');

    // E-mail é a chave do signatário no Documenso: não pode repetir.
    const usados = new Set<string>();
    const pessoas = d.signatarios.map((s, i) => {
        let email = emailValido(s.email) ? s.email!.trim().toLowerCase() : null;
        const real = !!email && !usados.has(email);
        if (!real) email = emailInterno(`${d.chaveEmail}${i ? `x${i}` : ''}`);
        usados.add(email!);
        return { ...s, email: email!, real };
    });
    const algumReal = pessoas.some((p) => p.real);

    const bin = atob(d.pdfBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    const emailSettings = {
        recipientSigningRequest: false,
        recipientRemoved: false,
        recipientSigned: false,
        documentPending: false,
        // Cópia assinada só faz sentido para quem tem e-mail de verdade.
        documentCompleted: algumReal,
        documentDeleted: false,
        ownerDocumentCompleted: false,
        ownerRecipientExpired: false,
        ownerDocumentCreated: false,
    };

    const payload = {
        title: d.titulo.slice(0, 255),
        externalId: d.externalId,
        recipients: pessoas.map((p) => ({
            email: p.email,
            name: (p.nome || 'Signatário').slice(0, 255),
            role: p.papel,
            ...(p.papel === 'SIGNER'
                ? { fields: (p.posicoes.length ? p.posicoes : [{ x: 50, y: 82, z: 1 }]).map(campoDaPosicao) }
                : {}),
        })),
        meta: {
            language: 'pt-BR',
            timezone: 'America/Sao_Paulo',
            dateFormat: 'dd/MM/yyyy HH:mm',
            distributionMethod: 'NONE',
            drawSignatureEnabled: true,
            typedSignatureEnabled: true,
            uploadSignatureEnabled: false,
            emailSettings,
        },
    };

    const form = new FormData();
    form.append('payload', JSON.stringify(payload));
    form.append('file', new Blob([bytes], { type: 'application/pdf' }), `${d.titulo}.pdf`);

    const criado = await chamar(cfg, '/document/create', { method: 'POST', body: form });
    const id = Number(criado?.id);
    if (!Number.isFinite(id)) throw new Error('Documenso não devolveu o id do documento.');

    try {
        await chamar(cfg, '/document/distribute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ documentId: id, meta: { distributionMethod: 'NONE', language: 'pt-BR', emailSettings } }),
        });
        const doc = await chamar(cfg, `/document/${id}`);
        const recipientes: any[] = doc?.recipients || [];
        const links = pessoas.map((p) => {
            const r = recipientes.find((x) => String(x.email).toLowerCase() === p.email);
            if (!r?.token) throw new Error(`Documenso não devolveu o link de ${p.nome}.`);
            return { nome: p.nome, email: p.email, emailReal: p.real, token: String(r.token), url: `${cfg.origem}/sign/${r.token}` };
        });
        return {
            id,
            guardado: idGuardado(id),
            envelopeId: criado?.envelopeId ?? doc?.envelopeId ?? null,
            links,
        };
    } catch (e) {
        // Documento sem link não pode ficar pendurado no Documenso.
        await chamar(cfg, '/document/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ documentId: id }),
        }).catch(() => null);
        throw e;
    }
}

/** Status atual do documento no Documenso (PENDING, COMPLETED, REJECTED...). */
export async function statusDocumentoDocumenso(cfg: ConfigDocumenso, id: number): Promise<string> {
    const doc = await chamar(cfg, `/document/${id}`);
    return String(doc?.status ?? '');
}

export async function apagarDocumentoDocumenso(cfg: ConfigDocumenso, id: number) {
    const r = await chamar(cfg, '/document/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId: id }),
    });
    return r?.success !== false;
}

/** Segredo do webhook comparado em tempo constante. */
export function segredoConfere(recebido: string | null, esperado: string | null) {
    if (!recebido || !esperado) return false;
    const a = new TextEncoder().encode(recebido), b = new TextEncoder().encode(esperado);
    if (a.length !== b.length) return false;
    let dif = 0;
    for (let i = 0; i < a.length; i++) dif |= a[i] ^ b[i];
    return dif === 0;
}
