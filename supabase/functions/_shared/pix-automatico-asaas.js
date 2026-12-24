/** Chamada à Asaas que lança erro com o status HTTP. */
export const chamarAsaas = (cfg) => async (metodo, caminho, body) => {
    const r = await fetch(`${cfg.endpoint_url}${caminho}`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'crm', access_token: cfg.api_key },
        body: body ? JSON.stringify(body) : undefined,
    })
    const d = await r.json().catch(() => null)
    if (!r.ok || !d || d.errors) {
        throw Object.assign(new Error(d?.errors?.[0]?.description || `Asaas respondeu ${r.status}`), { status: r.status })
    }
    return d
}
