import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Check, Download, ExternalLink, Link as LinkIcon, UserPlus } from 'lucide-react';
import { buildReferralUrl, buildRecrutamentoUrl } from '../lib/originador';

/** Nome do arquivo do QR: só letras e números (acento já virou "?" no Windows). */
const nomeArquivoQr = (prefixo, originator) => {
    const slug = String(originator?.name || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return `${prefixo}-${slug || String(originator?.id || '').slice(0, 8)}.png`;
};

/** Um link com QR Code, copiar, baixar PNG e abrir. */
function BlocoLinkQr({ icone, titulo, descricao, link, arquivo, campoId, rodape }) {
    const Icone = icone;
    const [qr, setQr] = useState('');
    const [erro, setErro] = useState('');
    const [copiado, setCopiado] = useState(false);

    useEffect(() => {
        if (!link) return undefined;
        let vivo = true;
        QRCode.toDataURL(link, { width: 320, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#003366ff', light: '#ffffffff' } })
            .then((url) => { if (vivo) { setQr(url); setErro(''); } })
            .catch((e) => { if (vivo) setErro(e?.message || 'Não foi possível gerar o QR Code.'); });
        return () => { vivo = false; };
    }, [link]);

    const copiar = async () => {
        try {
            await navigator.clipboard.writeText(link);
            setCopiado(true);
            setTimeout(() => setCopiado(false), 2000);
        } catch {
            const campo = document.getElementById(campoId);
            if (campo) { campo.focus(); campo.select(); }
            setErro('Não foi possível copiar automaticamente. O link está selecionado: use Ctrl+C.');
        }
    };

    const botao = { display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.55rem 0.95rem', borderRadius: '10px', fontWeight: 700, fontSize: '0.84rem', cursor: 'pointer', textDecoration: 'none' };

    return (
        <div style={{ background: '#f8fafc', padding: '1.25rem', borderRadius: '20px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Icone size={18} color="#003366" />
                <strong style={{ fontSize: '0.95rem', color: '#1e293b' }}>{titulo}</strong>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.25rem', alignItems: 'center' }}>
                <div style={{ width: '152px', height: '152px', flexShrink: 0, background: 'white', borderRadius: '14px', border: '1px solid #e2e8f0', display: 'grid', placeItems: 'center', padding: '8px', boxSizing: 'border-box' }}>
                    {qr
                        ? <img src={qr} alt={`QR Code: ${titulo}`} width={136} height={136} style={{ display: 'block' }} />
                        : <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Gerando…</span>}
                </div>
                <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <p style={{ margin: 0, fontSize: '0.85rem', color: '#475569', lineHeight: 1.5 }}>{descricao}</p>
                    <input
                        id={campoId}
                        readOnly
                        value={link}
                        onFocus={(e) => e.target.select()}
                        aria-label={titulo}
                        style={{ width: '100%', boxSizing: 'border-box', padding: '0.6rem 0.8rem', border: '1px solid #e2e8f0', borderRadius: '10px', background: 'white', fontSize: '0.88rem', color: '#0f172a', fontWeight: 600 }}
                    />
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <button type="button" onClick={copiar} style={{ ...botao, border: 'none', background: '#003366', color: 'white' }}>
                            {copiado ? <Check size={15} /> : <Copy size={15} />} {copiado ? 'Copiado' : 'Copiar link'}
                        </button>
                        {qr && (
                            <a href={qr} download={arquivo} style={{ ...botao, border: '1px solid #cbd5e1', background: 'white', color: '#334155' }}>
                                <Download size={15} /> Baixar QR Code
                            </a>
                        )}
                        <a href={link} target="_blank" rel="noreferrer" style={{ ...botao, border: '1px solid #cbd5e1', background: 'white', color: '#334155' }}>
                            <ExternalLink size={15} /> Abrir
                        </a>
                    </div>
                    {rodape && <p style={{ margin: 0, fontSize: '0.76rem', color: '#64748b' }}>{rodape}</p>}
                    {erro && <p style={{ margin: 0, fontSize: '0.78rem', color: '#b91c1c' }}>{erro}</p>}
                </div>
            </div>
        </div>
    );
}

/**
 * Links do originador com QR Code (23/11/2026):
 *  - indicação de clientes (curto do YOURLS ou o convite completo);
 *  - recrutamento de Parceiros Power, só para Líder (30/11/2026): quem se
 *    cadastra por ele, pelo site ou pelo app, nasce na equipe deste Líder.
 */
export default function LinkIndicacaoOriginador({ originator }) {
    if (!originator) {
        return (
            <div style={{ background: '#f8fafc', padding: '1.25rem', borderRadius: '20px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <LinkIcon size={18} color="#003366" />
                    <strong style={{ fontSize: '0.95rem', color: '#1e293b' }}>Link de indicação</strong>
                </div>
                <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748b' }}>Salve o originador para gerar o link e o QR Code de indicação.</p>
            </div>
        );
    }

    const primeiro = originator.name?.split(' ')[0] || 'este parceiro';
    const ehLider = String(originator.cargo || '').toLowerCase() === 'lider';

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <BlocoLinkQr
                icone={LinkIcon}
                titulo="Link de indicação de clientes"
                descricao={`Quem se cadastrar por este link ou pelo QR Code fica vinculado a ${primeiro}.`}
                link={buildReferralUrl(originator)}
                arquivo={nomeArquivoQr('qrcode-parceiro', originator)}
                campoId="originador-link-campo"
                rodape={originator.short_url ? null : 'O link curto ainda não foi gerado; este é o convite completo e funciona igual.'}
            />
            {ehLider && (
                <BlocoLinkQr
                    icone={UserPlus}
                    titulo="Link para recrutar Parceiros Power"
                    descricao={`Quem se cadastrar como Parceiro Power por este link, pelo site ou pelo app, entra na equipe de ${primeiro} automaticamente.`}
                    link={buildRecrutamentoUrl(originator)}
                    arquivo={nomeArquivoQr('qrcode-recrutamento', originator)}
                    campoId="originador-recrutamento-campo"
                    rodape="No celular o cadastro segue pelo app; no computador a pessoa escolhe entre o site e o app."
                />
            )}
        </div>
    );
}
