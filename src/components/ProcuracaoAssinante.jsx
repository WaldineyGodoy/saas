import { identificadorDocumento, tituloContrato } from '../lib/contratoBase';
import {
    CONTRATO_PROCURACAO, QUALIFICACAO_OUTORGADO, TITULO_PROCURACAO,
    folhasProcuracao, localidadeUc, poderesProcuracao, qualificacaoOutorgante, textoProcuracao
} from '../lib/procuracaoAssinante';
import { FolhaContrato } from './FolhaContrato';

const corpo = { fontSize: '10pt', lineHeight: '1.5', textAlign: 'justify' };
const celula = { padding: '2.5mm 0', textAlign: 'left' };

/**
 * Procuração do assinante, fora da tela, pronta para o html2canvas de
 * `gerarPdfProcuracaoBase64`. Documento próprio desde 30/11/2026 — antes
 * era a última folha do Termo de Adesão (ver src/lib/procuracaoAssinante.js).
 *
 * A tabela de UCs continua nas folhas seguintes quando não cabe na
 * primeira; o carimbo da Autentique vai na última.
 */
export default function ProcuracaoAssinante({ subscriber, consumerUnits = [], branding }) {
    const folhas = folhasProcuracao(consumerUnits);
    const total = folhas.length;
    const identificador = identificadorDocumento(textoProcuracao(subscriber, consumerUnits));

    const tabela = (ucs, continua) => (
        <div style={{ marginTop: continua ? 0 : '8mm', padding: '5mm 6mm', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <p style={{ fontWeight: 'bold', margin: '0 0 3mm', fontSize: '9pt', color: '#475569', textTransform: 'uppercase' }}>
                Unidades consumidoras vinculadas{continua ? ' (continuação)' : ''}:
            </p>
            <table style={{ width: '100%', fontSize: '10pt', borderCollapse: 'collapse' }}>
                <thead>
                    <tr style={{ borderBottom: '2px solid #e2e8f0' }}>
                        <th style={celula}>Nº Unidade (UC)</th>
                        <th style={celula}>Concessionária</th>
                        <th style={celula}>Localidade</th>
                    </tr>
                </thead>
                <tbody>
                    {ucs.map((u, idx) => (
                        <tr key={u.id || `${u.numero_uc}-${idx}`} style={{ borderBottom: '1px solid #e2e8f0' }}>
                            <td style={{ ...celula, fontWeight: 'bold' }}>{u.numero_uc}</td>
                            <td style={celula}>{u.concessionaria}</td>
                            <td style={celula}>{localidadeUc(u)}</td>
                        </tr>
                    ))}
                    {ucs.length === 0 && (
                        <tr><td colSpan={3} style={{ ...celula, color: '#94a3b8' }}>Nenhuma unidade consumidora vigente vinculada.</td></tr>
                    )}
                </tbody>
            </table>
        </div>
    );

    return (
        <div style={{ position: 'absolute', left: '-9999px', top: 0, width: '210mm', zIndex: -1 }}>
            {folhas.map((ucs, i) => (
                <FolhaContrato
                    key={i}
                    contrato={CONTRATO_PROCURACAO}
                    branding={branding}
                    titulo={TITULO_PROCURACAO}
                    pagina={i + 1}
                    total={total}
                    identificador={identificador}
                >
                    {i === 0 ? (
                        <>
                            <h1 style={{ ...tituloContrato, marginBottom: '8mm' }}>{TITULO_PROCURACAO}</h1>
                            <div style={corpo}>
                                <p style={{ margin: '0 0 5mm' }}><strong>OUTORGANTE:</strong> {qualificacaoOutorgante(subscriber)}</p>
                                <p style={{ margin: '0 0 5mm' }}><strong>OUTORGADO:</strong> {QUALIFICACAO_OUTORGADO}</p>
                                <p style={{ margin: 0 }}><strong>PODERES:</strong> {poderesProcuracao(consumerUnits)}</p>
                            </div>
                            {tabela(ucs, false)}
                        </>
                    ) : tabela(ucs, true)}

                    {i === total - 1 && (
                        <p style={{ marginTop: '8mm', textAlign: 'center', fontStyle: 'italic', color: '#94a3b8', fontSize: '8pt' }}>
                            Documento gerado eletronicamente para fins de assinatura digital na plataforma Autentique.
                        </p>
                    )}
                </FolhaContrato>
            ))}
        </div>
    );
}
