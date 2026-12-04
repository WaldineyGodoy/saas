// Etiqueta da etapa dentro da coluna Ativacao (ver src/lib/etapaAtivacao.js).
const CORES = {
    preparando: { fundo: '#f1f5f9', texto: '#475569', borda: '#cbd5e1' },
    aguardando_assinatura: { fundo: '#fef3c7', texto: '#92400e', borda: '#fcd34d' },
    fase_uc: { fundo: '#e0e7ff', texto: '#3730a3', borda: '#a5b4fc' },
};

const TITULOS = {
    preparando: 'Cadastro em preparação: nenhum contrato enviado para assinatura',
    aguardando_assinatura: 'Contrato enviado, aguardando o cliente assinar',
    fase_uc: 'Contrato assinado: em que passo está a UC antes de ficar ativa',
};

export default function EtapaAtivacaoTag({ etapa, alinhar = 'center' }) {
    if (!etapa) return null;
    const cor = CORES[etapa.etapa] || CORES.preparando;
    const parado = etapa.etapa === 'preparando' && etapa.dias > 0
        ? ` · ${etapa.dias} ${etapa.dias === 1 ? 'dia' : 'dias'}`
        : '';
    return (
        <div style={{ marginTop: '0.35rem', textAlign: alinhar }}>
            <span
                title={TITULOS[etapa.etapa]}
                style={{
                    display: 'inline-block', padding: '0.1rem 0.5rem', borderRadius: '4px',
                    fontSize: '0.68rem', fontWeight: 700,
                    background: cor.fundo, color: cor.texto, border: `1px solid ${cor.borda}`,
                }}
            >
                {etapa.rotulo}{parado}
            </span>
        </div>
    );
}
